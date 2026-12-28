/**
 * The 5 story-matching tools, shared between:
 *   - /api/chat        the hosted Claude agent (ChatWithRishi on the portfolio)
 *   - /api/mcp         the hosted MCP server (HTTP transport, for Claude Desktop/Cursor
 *                      configured with a URL rather than a local npm install)
 *
 * Why share:
 *   One ranker, one schema, one source of truth. Changing a tool updates both
 *   surfaces at once.
 *
 * Why direct Prisma (not fetch our own public API):
 *   Same-process is strictly faster and cheaper than looping through HTTPS →
 *   Vercel → back to Prisma. Behaviorally identical (same filters, same shape).
 *
 * No Claude calls inside this file. These are read-only query + rank helpers.
 */

import { prisma } from "@/lib/db";

export const DEFAULT_SLUG = "rishirewadkarcisco";

// ============================================================
// Types
// ============================================================

export type Story = {
  id: string;
  oneLiner: string;
  situation: string;
  task: string;
  action: string;
  result: string;
  tags: string[];
  agentIterations: number | null;
  publishedAt: Date | string | null;
  pr: {
    repo: string;
    title: string;
    url: string;
    mergedAt: Date | string | null;
    languages: string[];
    kind: string;
  };
};

// ============================================================
// JSON Schemas (what Anthropic + MCP clients see)
// ============================================================

export const TOOL_SCHEMAS = [
  {
    name: "list_stories",
    description:
      "List STAR-format stories from the portfolio. Each story is one merged GitHub PR, written by an AI agent that inspected the diff/reviews/commits. Use to browse what the engineer has shipped. Optional filters: tag (e.g. 'perf'), language (e.g. 'Python'), repo (owner/name).",
    input_schema: {
      type: "object" as const,
      properties: {
        limit: {
          type: "number",
          description: "Max stories to return. Default 20, max 100.",
        },
        tag: { type: "string", description: "Filter by tag." },
        language: { type: "string", description: "Filter by PR language." },
        repo: { type: "string", description: "Filter by owner/name." },
      },
      required: [],
    },
  },
  {
    name: "search_stories",
    description:
      "Free-text search across STAR fields + PR titles. Use when the user asks for a specific topic ('kernel debugging', 'gRPC', 'test flakes').",
    input_schema: {
      type: "object" as const,
      properties: {
        query: {
          type: "string",
          description: "Search terms.",
        },
        limit: { type: "number", description: "Max results. Default 10." },
      },
      required: ["query"],
    },
  },
  {
    name: "get_story",
    description:
      "Fetch one full story by ID, including the agent trace (every tool call the agent made while investigating the PR). Use after list/search to show deep provenance.",
    input_schema: {
      type: "object" as const,
      properties: {
        storyId: {
          type: "string",
          description: "Story ID returned by list_stories/search_stories.",
        },
      },
      required: ["storyId"],
    },
  },
  {
    name: "match_for_job_description",
    description:
      "Given a job description, return the top 5 stories whose STAR content best matches the role's requirements. Use when the user pastes a JD or asks 'how does Rishi fit this role'.",
    input_schema: {
      type: "object" as const,
      properties: {
        jobDescription: {
          type: "string",
          description: "The job description or role requirements.",
        },
      },
      required: ["jobDescription"],
    },
  },
  {
    name: "match_for_behavioral_question",
    description:
      "Given a behavioral interview question ('tell me about a time you...'), return the top 3 stories that best answer it. Use for any behavioral prompt.",
    input_schema: {
      type: "object" as const,
      properties: {
        question: {
          type: "string",
          description: "The behavioral question.",
        },
      },
      required: ["question"],
    },
  },
] as const;

export type ToolName = (typeof TOOL_SCHEMAS)[number]["name"];

// ============================================================
// Data fetch (Prisma)
// ============================================================

async function fetchStories(
  slug: string,
  opts: {
    limit?: number;
    tag?: string;
    language?: string;
    repo?: string;
    query?: string;
  } = {},
): Promise<{ user: { name: string | null; slug: string; portfolioUrl: string }; stories: Story[] }> {
  const user = await prisma.user.findUnique({
    where: { publicSlug: slug.toLowerCase() },
    select: {
      id: true,
      name: true,
      publicSlug: true,
      portfolioHidden: true,
    },
  });
  if (!user || user.portfolioHidden || !user.publicSlug) {
    throw new Error(`portfolio_not_found: ${slug}`);
  }

  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);

  const rows = await prisma.story.findMany({
    where: {
      userId: user.id,
      published: true,
      ...(opts.tag ? { tags: { has: opts.tag } } : {}),
      ...(opts.repo
        ? {
            contribution: {
              repository: { fullName: { equals: opts.repo, mode: "insensitive" } },
            },
          }
        : {}),
      ...(opts.language
        ? { contribution: { languages: { has: opts.language } } }
        : {}),
      ...(opts.query
        ? {
            OR: [
              { oneLiner: { contains: opts.query, mode: "insensitive" } },
              { situation: { contains: opts.query, mode: "insensitive" } },
              { task: { contains: opts.query, mode: "insensitive" } },
              { action: { contains: opts.query, mode: "insensitive" } },
              { result: { contains: opts.query, mode: "insensitive" } },
              {
                contribution: {
                  title: { contains: opts.query, mode: "insensitive" },
                },
              },
            ],
          }
        : {}),
    },
    include: { contribution: { include: { repository: true } } },
    orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
    take: limit,
  });

  return {
    user: {
      name: user.name,
      slug: user.publicSlug,
      portfolioUrl: `https://brag-three.vercel.app/u/${user.publicSlug}`,
    },
    stories: rows.map((s) => ({
      id: s.id,
      oneLiner: s.oneLiner,
      situation: s.situation,
      task: s.task,
      action: s.action,
      result: s.result,
      tags: s.tags,
      agentIterations: s.agentIterations,
      publishedAt: s.publishedAt,
      pr: {
        repo: s.contribution.repository.fullName,
        title: s.contribution.title,
        url: s.contribution.url,
        mergedAt: s.contribution.mergedAt,
        languages: s.contribution.languages,
        kind: s.contribution.kind,
      },
    })),
  };
}

async function fetchStoryDetail(slug: string, storyId: string): Promise<{
  story: Story & { agentTrace: unknown };
}> {
  const user = await prisma.user.findUnique({
    where: { publicSlug: slug.toLowerCase() },
    select: { id: true, portfolioHidden: true },
  });
  if (!user || user.portfolioHidden) {
    throw new Error(`portfolio_not_found: ${slug}`);
  }

  const s = await prisma.story.findFirst({
    where: { id: storyId, userId: user.id, published: true },
    include: { contribution: { include: { repository: true } } },
  });
  if (!s) throw new Error(`story_not_found: ${storyId}`);

  return {
    story: {
      id: s.id,
      oneLiner: s.oneLiner,
      situation: s.situation,
      task: s.task,
      action: s.action,
      result: s.result,
      tags: s.tags,
      agentIterations: s.agentIterations,
      publishedAt: s.publishedAt,
      agentTrace: s.agentTrace,
      pr: {
        repo: s.contribution.repository.fullName,
        title: s.contribution.title,
        url: s.contribution.url,
        mergedAt: s.contribution.mergedAt,
        languages: s.contribution.languages,
        kind: s.contribution.kind,
      },
    },
  };
}

// ============================================================
// Ranking
// ============================================================

function rankStories(stories: Story[], query: string, topN: number): Story[] {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);
  if (terms.length === 0) return stories.slice(0, topN);

  const scored = stories.map((s) => {
    const text = [
      s.oneLiner,
      s.situation,
      s.task,
      s.action,
      s.result,
      s.pr.title,
      ...s.tags,
    ]
      .join(" ")
      .toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (s.tags.some((t) => t.toLowerCase().includes(term))) score += 3;
      if (s.pr.title.toLowerCase().includes(term)) score += 2;
      if (text.includes(term)) score += 1;
    }
    return { story: s, score };
  });
  return scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topN)
    .map((x) => x.story);
}

// ============================================================
// Tool handlers (returns text content that the LLM / MCP client will see)
// ============================================================

export type ToolResult = { text: string; isError?: boolean };

export async function executeTool(
  name: string,
  input: Record<string, unknown>,
  slug: string = DEFAULT_SLUG,
): Promise<ToolResult> {
  try {
    switch (name as ToolName) {
      case "list_stories": {
        const data = await fetchStories(slug, {
          limit: numOrUndef(input.limit),
          tag: strOrUndef(input.tag),
          language: strOrUndef(input.language),
          repo: strOrUndef(input.repo),
        });
        return { text: formatStoriesList(data) };
      }
      case "search_stories": {
        const query = requireStr(input.query, "query");
        const data = await fetchStories(slug, {
          query,
          limit: numOrUndef(input.limit) ?? 10,
        });
        return { text: formatStoriesList(data) };
      }
      case "get_story": {
        const storyId = requireStr(input.storyId, "storyId");
        const data = await fetchStoryDetail(slug, storyId);
        return { text: formatStoryDetail(data.story) };
      }
      case "match_for_job_description": {
        const jd = requireStr(input.jobDescription, "jobDescription");
        const data = await fetchStories(slug, { limit: 100 });
        const top = rankStories(data.stories, jd, 5);
        return {
          text:
            `Top ${top.length} matches for the job description:\n\n` +
            top.map(formatStorySummary).join("\n\n---\n\n"),
        };
      }
      case "match_for_behavioral_question": {
        const q = requireStr(input.question, "question");
        const data = await fetchStories(slug, { limit: 100 });
        const top = rankStories(data.stories, q, 3);
        return {
          text:
            `Top ${top.length} matches for "${q}":\n\n` +
            top.map(formatStorySummary).join("\n\n---\n\n"),
        };
      }
      default:
        return { text: `unknown_tool: ${name}`, isError: true };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { text: `tool_error: ${msg}`, isError: true };
  }
}

// ============================================================
// Helpers
// ============================================================

function strOrUndef(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
}
function numOrUndef(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
function requireStr(v: unknown, field: string): string {
  const s = strOrUndef(v);
  if (!s) throw new Error(`missing_or_invalid: ${field}`);
  return s;
}

function formatStoriesList(d: {
  user: { name: string | null; slug: string; portfolioUrl: string };
  stories: Story[];
}): string {
  if (d.stories.length === 0) {
    return `No stories match. Portfolio: ${d.user.portfolioUrl}`;
  }
  return (
    `${d.stories.length} stor${d.stories.length === 1 ? "y" : "ies"} from ${d.user.name ?? d.user.slug}:\n\n` +
    d.stories.map(formatStorySummary).join("\n\n---\n\n")
  );
}

function formatStorySummary(s: Story): string {
  return [
    `# ${s.oneLiner}`,
    `ID: ${s.id}`,
    `PR: ${s.pr.title} (${s.pr.repo}) — ${s.pr.url}`,
    s.tags.length > 0 ? `Tags: ${s.tags.join(", ")}` : null,
    s.agentIterations ? `Agent iterations: ${s.agentIterations}` : null,
    "",
    `Situation: ${s.situation}`,
    `Task: ${s.task}`,
    `Action: ${s.action}`,
    `Result: ${s.result}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function formatStoryDetail(s: Story & { agentTrace: unknown }): string {
  const trace = Array.isArray(s.agentTrace) ? s.agentTrace : [];
  const traceSummary = trace
    .map((raw, i) => {
      const o = raw as { type?: string; name?: string; oneLiner?: string };
      if (o.type === "tool_use") return `[${i}] tool_use ${o.name ?? "?"}`;
      if (o.type === "tool_result") return `[${i}] tool_result ${o.name ?? "?"}`;
      if (o.type === "answer")
        return `[${i}] answer "${(o.oneLiner ?? "").slice(0, 80)}"`;
      return `[${i}] ${o.type ?? "?"}`;
    })
    .join("\n");

  return [
    formatStorySummary(s),
    "",
    `Agent trace (${trace.length} steps):`,
    traceSummary || "(no trace recorded)",
  ].join("\n");
}
