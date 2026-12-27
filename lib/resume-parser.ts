/**
 * Resume parser. Given an uploaded file, returns a validated Resume object.
 *
 * Strategy:
 *   - PDF → send directly to Claude via the `document` input type. Claude
 *     reads both text and layout; we don't need pdf-parse or pdfjs. Also
 *     handles scanned/image-based PDFs.
 *   - Plain text (text/plain, text/markdown) → inline as the user message.
 *   - Everything else → rejected. DOCX support would need `mammoth`; keep
 *     the MVP narrow.
 */

import Anthropic from "@anthropic-ai/sdk";
import { ResumeSchema, type Resume } from "@/lib/resume";

const MODEL = process.env.LLM_MODEL ?? "claude-sonnet-5-6";

const SYSTEM_PROMPT = `You are a resume parser. You receive a resume (as a PDF document or plain text) and must return a single JSON object that matches this schema EXACTLY:

{
  "summary": string | null,        // 1-3 sentences, their elevator pitch. Max 2000 chars.
  "location": string | null,       // "City, State" or "Country". Max 120 chars.
  "links": Array<{ "label": string, "url": string }>,   // GitHub, LinkedIn, personal site, etc. Max 10.
  "skills": string[],              // Array of short skill names (e.g. "Python", "gRPC"). Max 50.
  "experience": Array<{
    "company": string,
    "role": string,
    "location": string | null,
    "startDate": string | null,    // Free text; "2024-07" or "Jul 2024" both fine.
    "endDate": string | null,      // null means "present"
    "summary": string | null,      // 1-2 sentences about the role. Max 1500 chars.
    "highlights": string[]         // 1-5 bullet points. Each max 400 chars.
  }>,
  "education": Array<{
    "institution": string,
    "degree": string,
    "area": string | null,
    "startYear": string | null,
    "endYear": string | null,
    "gpa": string | null,          // Extract GPA verbatim if present: "3.83/4.0", "3.83", "First Class", etc. null if absent.
    "summary": string | null       // Coursework, honors, etc. Do NOT duplicate GPA here.
  }>
}

Rules:
- Return ONLY the JSON, no markdown fences or prose.
- Use null (not empty string) for missing text fields.
- Use [] (empty array) for missing lists.
- Do NOT fabricate information. If the resume doesn't list GPA, set gpa to null.
- If the resume lists GPA, put it ONLY in the gpa field — do not also repeat it in summary.
- Keep summaries concise. Prefer 1-2 crisp sentences over paragraphs.
- Skills should be short noun phrases, not full sentences. "Distributed systems" is good; "Experience with distributed systems in prod" is not.`;

export async function parseResumeFromPdf(pdfBytes: Buffer): Promise<{
  resume: Resume;
  model: string;
  tokensUsed: { input: number; output: number };
}> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const resp = await client.messages.create({
    model: MODEL,
    max_tokens: 4000,
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "document",
            source: {
              type: "base64",
              media_type: "application/pdf",
              data: pdfBytes.toString("base64"),
            },
          },
          {
            type: "text",
            text: "Parse this resume and return the JSON object.",
          },
        ],
      },
    ],
  });

  return finalizeParse(resp);
}

export async function parseResumeFromText(text: string): Promise<{
  resume: Resume;
  model: string;
  tokensUsed: { input: number; output: number };
}> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const resp = await client.messages.create({
    model: MODEL,
    max_tokens: 4000,
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: `Parse this resume text and return the JSON object.\n\n${text}`,
      },
    ],
  });
  return finalizeParse(resp);
}

type MessagesResponse = Awaited<ReturnType<Anthropic["messages"]["create"]>>;

function finalizeParse(resp: MessagesResponse) {
  // The response can either be streamed or non-streamed. Our call is non-streamed
  // so it's a Message object with a `content` array of blocks.
  if (!("content" in resp)) {
    throw new Error("resume_parse_unexpected_response_shape");
  }

  const text = resp.content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("")
    .trim();
  const json = extractFirstJsonObject(text);
  const parsed = ResumeSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(
      `resume_parse_schema_mismatch: ${parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`,
    );
  }
  return {
    resume: parsed.data,
    model: resp.model,
    tokensUsed: {
      input: resp.usage?.input_tokens ?? 0,
      output: resp.usage?.output_tokens ?? 0,
    },
  };
}

/**
 * Claude might wrap its JSON in markdown fences despite instructions. Pull
 * out the first {...} block we can find and JSON.parse it. Throws on failure.
 */
function extractFirstJsonObject(raw: string): unknown {
  // Fast path: Claude obeyed and the response is pure JSON.
  try {
    return JSON.parse(raw);
  } catch {
    // Fall through.
  }
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("resume_parse_no_json_in_output");
  }
  return JSON.parse(raw.slice(start, end + 1));
}
