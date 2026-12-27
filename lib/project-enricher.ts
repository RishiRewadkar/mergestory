/**
 * Project enricher — one-shot Claude call per repo.
 *
 * Reads:
 *   - repo metadata (name, description, topics, language)
 *   - README.md (first 20KB)
 *   - top-level file/dir list
 *   - optional: package.json / pyproject.toml / go.mod for stack hints
 *
 * Returns:
 *   - pitch: 1 sentence
 *   - highlights: 3-5 bullets of what the engineer did
 *   - techStack: curated list of 5-15 technologies
 *   - diagramMermaid: a Mermaid architecture diagram (flowchart or erDiagram)
 *   - diagramType: "architecture" | "erd" | "flow"
 *
 * Non-fatal on failure: returns null so the UI can fall back to description.
 */

import Anthropic from "@anthropic-ai/sdk";
import { Octokit } from "@octokit/rest";
import { z } from "zod";

const MODEL = process.env.LLM_MODEL ?? "claude-sonnet-5-6";

export const EnrichmentSchema = z.object({
  pitch: z.string().min(1).max(280),
  highlights: z.array(z.string().min(1).max(280)).min(1).max(5),
  techStack: z.array(z.string().min(1).max(50)).max(15),
  diagramType: z.literal("architecture"),
  diagramMermaid: z.string().min(10).max(6000),
});
export type Enrichment = z.infer<typeof EnrichmentSchema>;

const SYSTEM_PROMPT = `You are a senior engineer writing a portfolio blurb for a developer's public portfolio page.

You are given a GitHub repository (README, file tree, metadata). Produce a JSON object:

{
  "pitch": string,              // 1 sentence explaining what the project IS and why it's interesting. Max 280 chars.
  "highlights": string[],       // 3-5 bullets of "what the engineer built" — technical specifics, not fluff. Each max 280 chars.
  "techStack": string[],        // 5-15 curated technologies. Prefer specifics ("Next.js App Router", "Prisma 6", "pgvector") over generic ("web dev", "database").
  "diagramType": "architecture",
  "diagramMermaid": string       // Mermaid source. See rules below.
}

Diagram rules:
- diagramType MUST be "architecture". Do NOT produce erDiagram or sequenceDiagram.
- Mermaid header MUST be "flowchart LR" (left-to-right component diagram).
- Show the project's major components and how they connect: clients, services, data stores, external APIs, background jobs, etc.
  * For a web app: Browser --> Next.js API --> Database. Show auth providers, external APIs, caches, queues as separate nodes.
  * For a networking/systems project: processes, daemons, kernel/hardware boundaries, message buses.
  * For an ML/data project: input -> preprocessing -> model -> output store.
  * For a game: player input -> engine subsystems -> renderer -> screen.
- Keep diagrams SMALL: 5-10 nodes. Clarity > completeness.
- Use short labels. Example good node: 'User[User Browser]'. Example bad: 'User[User Browser clicking on button to submit form to server with authentication token]'.
- Do NOT use parentheses in node labels — Mermaid parser is strict.
- Do NOT use HTML entities. ASCII only.
- No comments inside the Mermaid.

Rules:
- Return ONLY the JSON. No markdown fences, no prose.
- Use [] for empty lists, not omitted keys.
- Prefer concrete technical statements over marketing. "Uses pgvector with HNSW index for semantic search" > "Innovative AI-powered search".
- Do NOT fabricate features that aren't in the README/tree. If you can't tell what it does, say so in pitch and keep highlights honest.`;

export async function enrichProject({
  fullName,
  description,
  language,
  topics,
  token,
}: {
  fullName: string;
  description: string | null;
  language: string | null;
  topics: string[];
  token: string;
}): Promise<Enrichment | null> {
  const [owner, repo] = fullName.split("/");
  const octokit = new Octokit({ auth: token });

  // 1. Pull README (first 20KB)
  let readme = "";
  try {
    const { data } = await octokit.repos.getReadme({ owner, repo });
    const content = Buffer.from(data.content, "base64").toString("utf8");
    readme = content.slice(0, 20_000);
  } catch {
    // no README — fine, still try
  }

  // 2. Pull top-level file/dir list
  let tree = "";
  try {
    const { data } = await octokit.repos.getContent({ owner, repo, path: "" });
    if (Array.isArray(data)) {
      tree = data
        .slice(0, 60)
        .map((e) => `${e.type === "dir" ? "📁 " : "📄 "}${e.name}`)
        .join("\n");
    }
  } catch {
    // ignore
  }

  // 3. Pull package.json if it exists for stack hints
  let packageJson = "";
  try {
    const { data } = await octokit.repos.getContent({ owner, repo, path: "package.json" });
    if ("content" in data && data.content) {
      const raw = Buffer.from(data.content, "base64").toString("utf8").slice(0, 4000);
      packageJson = `\n\nPACKAGE.JSON:\n${raw}`;
    }
  } catch {
    // not a node project
  }

  const userMessage = `REPO: ${fullName}
DESCRIPTION: ${description || "(none)"}
PRIMARY LANGUAGE: ${language || "(unknown)"}
TOPICS: ${topics.join(", ") || "(none)"}

TOP-LEVEL FILES/DIRS:
${tree || "(empty)"}

README (first 20KB):
${readme || "(no README)"}${packageJson}

Return the JSON now.`;

  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const resp = await client.messages.create({
    model: MODEL,
    max_tokens: 2500,
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: userMessage }],
  });

  const text = resp.content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("")
    .trim();

  const parsed = parseJson(text);
  const validated = EnrichmentSchema.safeParse(parsed);
  if (!validated.success) {
    console.error("[brag] enrichment schema mismatch:", validated.error.issues);
    return null;
  }
  return validated.data;
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start === -1 || end === -1) throw new Error("no_json_in_output");
    return JSON.parse(raw.slice(start, end + 1));
  }
}
