/**
 * Claude wrapper for STAR-format story generation.
 *
 * We send: PR title, body, repo language, diff stats.
 * We ask for: oneLiner + situation + task + action + result + tags.
 *
 * Model choice is centralized here so it can be swapped via env.
 */

import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

const MODEL = process.env.LLM_MODEL ?? "claude-sonnet-4-5-20251022";

export const StorySchema = z.object({
  oneLiner: z.string().min(5).max(160),
  situation: z.string().min(10).max(600),
  task: z.string().min(10).max(600),
  action: z.string().min(10).max(1200),
  result: z.string().min(10).max(600),
  tags: z.array(z.string()).max(10),
});
export type GeneratedStory = z.infer<typeof StorySchema>;

export type StoryInput = {
  title: string;
  bodyMd: string | null;
  repoFullName: string;
  primaryLanguage: string | null;
  languages: string[];
  additions?: number | null;
  deletions?: number | null;
  url: string;
};

export async function generateStory(input: StoryInput): Promise<{
  story: GeneratedStory;
  model: string;
}> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const systemPrompt = `You are an interview coach. Given a GitHub pull request authored by the user, produce a crisp, truthful STAR-format interview story they can use when asked "tell me about a challenging technical problem you solved."

Rules:
- Base every claim on facts in the PR title, body, and diff metadata. Do NOT invent numbers, dates, or outcomes that aren't stated.
- If the PR body is thin, the Result section should be modest ("improved X" rather than "improved X by 42%").
- Keep it specific. Avoid generic phrases ("I worked hard", "I learned a lot").
- "Action" should name specific technologies and the engineering decisions, not generic verbs.
- "Tags" should be short lowercase slugs like "perf", "grpc", "distributed", "debugging", "refactor", "ci".
- The "oneLiner" is a resume bullet: one sentence, starts with a verb, ≤ 120 chars.

Return ONLY a JSON object matching this TypeScript type, no prose, no code fences:
{ "oneLiner": string, "situation": string, "task": string, "action": string, "result": string, "tags": string[] }`;

  const userPrompt = [
    `Repo: ${input.repoFullName}`,
    `Primary language: ${input.primaryLanguage ?? "unknown"}`,
    `Languages touched: ${input.languages.join(", ") || "unknown"}`,
    `Diff: +${input.additions ?? "?"} / -${input.deletions ?? "?"}`,
    `URL: ${input.url}`,
    "",
    `PR title: ${input.title}`,
    "",
    "PR body:",
    input.bodyMd?.trim() || "(empty)",
  ].join("\n");

  const resp = await client.messages.create({
    model: MODEL,
    max_tokens: 1200,
    system: systemPrompt,
    messages: [{ role: "user", content: userPrompt }],
  });

  const text = resp.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();

  const parsed = extractJson(text);
  const story = StorySchema.parse(parsed);
  return { story, model: MODEL };
}

/** Claude sometimes wraps JSON in ```json fences or prepends a sentence. Strip. */
function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const firstBrace = body.indexOf("{");
  const lastBrace = body.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1) {
    throw new Error("LLM output did not contain a JSON object");
  }
  return JSON.parse(body.slice(firstBrace, lastBrace + 1));
}
