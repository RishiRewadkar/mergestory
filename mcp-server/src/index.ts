#!/usr/bin/env node
/**
 * mergestory-mcp
 *
 * A Model Context Protocol server that gives Claude Desktop (or any other
 * MCP client) read-only access to a mergestory portfolio's STAR stories,
 * agent traces, and PR context.
 *
 * Why this exists:
 *   mergestory itself is an agent that turns merged GitHub PRs into STAR
 *   stories. This MCP server closes the loop — so you can ask Claude
 *   Desktop "give me a story about a time I debugged a distributed systems
 *   bug" and get a cited answer from your real history.
 *
 * Transport: stdio (standard for Claude Desktop MCP servers).
 *
 * Config (env):
 *   MERGESTORY_URL     — base URL of the mergestory deployment.
 *                        Default: https://brag-three.vercel.app
 *   MERGESTORY_SLUG    — public slug on the portfolio to query.
 *                        Default: rishirewadkarcisco
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

// ============================================================
// Config
// ============================================================
const BASE_URL =
  process.env.MERGESTORY_URL?.replace(/\/+$/, "") ??
  "https://brag-three.vercel.app";
const DEFAULT_SLUG = process.env.MERGESTORY_SLUG ?? "rishirewadkarcisco";

// ============================================================
// HTTP helpers
// ============================================================
async function fetchJson<T>(path: string): Promise<T> {
  const url = `${BASE_URL}${path}`;
  const resp = await fetch(url, {
    headers: { "user-agent": "mergestory-mcp/0.1.0" },
  });
  if (!resp.ok) {
    throw new Error(
      `mergestory API ${resp.status} ${resp.statusText} — ${url}`,
    );
  }
  return (await resp.json()) as T;
}

type Story = {
  id: string;
  oneLiner: string;
  situation: string;
  task: string;
  action: string;
  result: string;
  tags: string[];
  agentIterations: number | null;
  publishedAt: string | null;
  pr: {
    repo: string;
    title: string;
    url: string;
    mergedAt: string | null;
    languages: string[];
    kind: string;
  };
};

type StoriesResponse = {
  user: {
    name: string | null;
    githubLogin: string | null;
    slug: string;
    headline: string | null;
    portfolioUrl: string;
  };
  count: number;
  stories: Story[];
};

type StoryDetailResponse = {
  user: { name: string | null; githubLogin: string | null; slug: string };
  story: Story & { agentTrace: unknown; tokenUsage: unknown };
};

// ============================================================
// Tools — each has a Zod schema, a JSON-schema (derived), and a handler.
// ============================================================

const ListStoriesInput = z.object({
  slug: z
    .string()
    .describe("Portfolio slug, e.g. 'rishirewadkarcisco'. Defaults to configured user.")
    .optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .describe("Max stories to return. Default 20.")
    .optional(),
  tag: z.string().describe("Filter by tag (e.g. 'perf', 'grpc').").optional(),
  language: z
    .string()
    .describe("Filter by primary PR language (e.g. 'Python', 'Go').")
    .optional(),
  repo: z
    .string()
    .describe("Filter by repo in 'owner/name' format.")
    .optional(),
});

const SearchStoriesInput = z.object({
  query: z
    .string()
    .min(2)
    .describe("Free-text search across STAR fields + PR title."),
  slug: z.string().optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

const GetStoryInput = z.object({
  storyId: z.string().min(1).describe("Story CUID (returned by list_stories)."),
  slug: z.string().optional(),
});

const MatchForJdInput = z.object({
  jobDescription: z
    .string()
    .min(20)
    .describe(
      "A job description or interview prompt. Returns the top 5 stories whose situation/action text best matches.",
    ),
  slug: z.string().optional(),
});

const MatchForBehavioralInput = z.object({
  question: z
    .string()
    .min(10)
    .describe(
      "A behavioral interview question like 'tell me about a time you resolved a conflict with a reviewer' or 'describe a system design tradeoff'. Returns the top 3 stories with reasoning.",
    ),
  slug: z.string().optional(),
});

// Simple keyword-ranking matcher — no vector DB required, works out of
// the box. Scores by: tag-match (3x), title-match (2x), situation/action-match (1x).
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
// Server
// ============================================================
const server = new Server(
  { name: "mergestory-mcp", version: "0.1.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "list_stories",
      description:
        "List STAR-format stories from a mergestory portfolio. Each story is one merged GitHub PR, written by an AI agent. Use this to browse what the engineer has shipped. Filter by tag, language, or repo.",
      inputSchema: zodToJsonSchema(ListStoriesInput),
    },
    {
      name: "search_stories",
      description:
        "Free-text search across STAR fields + PR titles. Use when the user asks for a specific topic ('kernel bugs', 'gRPC', 'test flakes'). Returns matches sorted by relevance.",
      inputSchema: zodToJsonSchema(SearchStoriesInput),
    },
    {
      name: "get_story",
      description:
        "Fetch one full story plus the actual AI-agent trace that generated it — every tool call the agent made while investigating the PR. Great for 'show me HOW the story was written'.",
      inputSchema: zodToJsonSchema(GetStoryInput),
    },
    {
      name: "match_for_job_description",
      description:
        "Given a job description, return the top 5 stories whose STAR content best matches the role's requirements. Use when prepping for a specific role.",
      inputSchema: zodToJsonSchema(MatchForJdInput),
    },
    {
      name: "match_for_behavioral_question",
      description:
        "Given a behavioral interview question ('tell me about a time you...'), return the top 3 stories that best answer it, each with its one-line resume bullet. The caller should cite story IDs in their answer.",
      inputSchema: zodToJsonSchema(MatchForBehavioralInput),
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;

  try {
    switch (name) {
      case "list_stories": {
        const input = ListStoriesInput.parse(args ?? {});
        const slug = input.slug ?? DEFAULT_SLUG;
        const params = new URLSearchParams();
        if (input.limit) params.set("limit", String(input.limit));
        if (input.tag) params.set("tag", input.tag);
        if (input.language) params.set("lang", input.language);
        if (input.repo) params.set("repo", input.repo);
        const qs = params.toString();
        const data = await fetchJson<StoriesResponse>(
          `/api/public/users/${slug}/stories${qs ? `?${qs}` : ""}`,
        );
        return toolText(formatStoriesList(data));
      }

      case "search_stories": {
        const input = SearchStoriesInput.parse(args);
        const slug = input.slug ?? DEFAULT_SLUG;
        const params = new URLSearchParams({ q: input.query });
        if (input.limit) params.set("limit", String(input.limit));
        const data = await fetchJson<StoriesResponse>(
          `/api/public/users/${slug}/stories?${params.toString()}`,
        );
        return toolText(formatStoriesList(data));
      }

      case "get_story": {
        const input = GetStoryInput.parse(args);
        const slug = input.slug ?? DEFAULT_SLUG;
        const data = await fetchJson<StoryDetailResponse>(
          `/api/public/users/${slug}/stories/${input.storyId}`,
        );
        return toolText(formatStoryDetail(data));
      }

      case "match_for_job_description": {
        const input = MatchForJdInput.parse(args);
        const slug = input.slug ?? DEFAULT_SLUG;
        const all = await fetchJson<StoriesResponse>(
          `/api/public/users/${slug}/stories?limit=100`,
        );
        const top = rankStories(all.stories, input.jobDescription, 5);
        return toolText(
          `# Top ${top.length} stories matching the job description\n\n` +
            `_Portfolio: ${all.user.portfolioUrl}_\n\n` +
            top.map(formatStorySummary).join("\n\n---\n\n"),
        );
      }

      case "match_for_behavioral_question": {
        const input = MatchForBehavioralInput.parse(args);
        const slug = input.slug ?? DEFAULT_SLUG;
        const all = await fetchJson<StoriesResponse>(
          `/api/public/users/${slug}/stories?limit=100`,
        );
        const top = rankStories(all.stories, input.question, 3);
        return toolText(
          `# Top ${top.length} stories for the question\n\n> ${input.question}\n\n` +
            top.map(formatStorySummary).join("\n\n---\n\n"),
        );
      }

      default:
        return toolText(`unknown_tool: ${name}`, true);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return toolText(`Error: ${msg}`, true);
  }
});

// ============================================================
// Formatters
// ============================================================
function formatStoriesList(d: StoriesResponse): string {
  const header = `# ${d.user.name ?? d.user.slug} — ${d.user.headline ?? "engineer"}\n_${d.user.portfolioUrl}_\n\n${d.count} stor${d.count === 1 ? "y" : "ies"}\n\n`;
  if (d.count === 0)
    return (
      header +
      "No stories match the filter. Try removing a filter or calling list_stories with no arguments."
    );
  return header + d.stories.map(formatStorySummary).join("\n\n---\n\n");
}

function formatStorySummary(s: Story): string {
  return [
    `## ${s.oneLiner}`,
    `**ID:** \`${s.id}\``,
    `**PR:** [${s.pr.title}](${s.pr.url}) · ${s.pr.repo}`,
    s.tags.length > 0 ? `**Tags:** ${s.tags.join(", ")}` : null,
    s.agentIterations
      ? `**Agent iterations:** ${s.agentIterations}`
      : null,
    "",
    `**Situation.** ${s.situation}`,
    `**Task.** ${s.task}`,
    `**Action.** ${s.action}`,
    `**Result.** ${s.result}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function formatStoryDetail(d: StoryDetailResponse): string {
  const s = d.story;
  const trace = s.agentTrace as unknown;
  const steps =
    trace && typeof trace === "object"
      ? Object.keys(trace)
          .filter((k) => /^\d+$/.test(k))
          .sort((a, b) => Number(a) - Number(b))
          .map((k) => (trace as Record<string, unknown>)[k])
      : [];

  return [
    formatStorySummary(s),
    "",
    `## Agent trace (${steps.length} steps)`,
    "```",
    ...steps.map((step, i) => {
      const o = step as {
        type?: string;
        name?: string;
        durationMs?: number;
        oneLiner?: string;
      };
      if (o.type === "tool_use") {
        return `[${String(i).padStart(2, "0")}] agent → tool_use    ${o.name}()${o.durationMs ? ` (${o.durationMs}ms)` : ""}`;
      }
      if (o.type === "tool_result") {
        return `[${String(i).padStart(2, "0")}] ← tool   tool_result ${o.name}`;
      }
      if (o.type === "answer") {
        return `[${String(i).padStart(2, "0")}] agent ✓ answer       "${(o.oneLiner ?? "(wrote story)").slice(0, 80)}"`;
      }
      return `[${String(i).padStart(2, "0")}] ${o.type ?? "?"} ${o.name ?? ""}`;
    }),
    "```",
  ].join("\n");
}

function toolText(text: string, isError = false) {
  return {
    content: [{ type: "text" as const, text }],
    ...(isError ? { isError: true } : {}),
  };
}

// ============================================================
// Zod → JSON Schema (minimal, inlined — avoids a 500KB dep)
// ============================================================
function zodToJsonSchema(schema: z.ZodType): Record<string, unknown> {
  // We only use z.object with string/number/int fields — keep it tiny.
  if (schema instanceof z.ZodObject) {
    const shape = schema.shape as Record<string, z.ZodType>;
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const [key, field] of Object.entries(shape)) {
      properties[key] = zodFieldToJsonSchema(field);
      if (!field.isOptional()) required.push(key);
    }
    return {
      type: "object",
      properties,
      ...(required.length > 0 ? { required } : {}),
    };
  }
  return { type: "object" };
}

function zodFieldToJsonSchema(field: z.ZodType): Record<string, unknown> {
  // Unwrap optionals.
  let actual: z.ZodType = field;
  let description: string | undefined;
  while (
    actual instanceof z.ZodOptional ||
    actual instanceof z.ZodDefault ||
    actual instanceof z.ZodNullable
  ) {
    actual = actual._def.innerType;
  }
  const descAny = (field._def as { description?: string }).description;
  if (descAny) description = descAny;

  if (actual instanceof z.ZodString) {
    return { type: "string", ...(description ? { description } : {}) };
  }
  if (actual instanceof z.ZodNumber) {
    return { type: "number", ...(description ? { description } : {}) };
  }
  if (actual instanceof z.ZodBoolean) {
    return { type: "boolean", ...(description ? { description } : {}) };
  }
  return { type: "string", ...(description ? { description } : {}) };
}

// ============================================================
// Boot
// ============================================================
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // No stdout logging — stdio transport reserves stdout for protocol frames.
  console.error(
    `[mergestory-mcp] ready · base=${BASE_URL} · default-slug=${DEFAULT_SLUG}`,
  );
}

main().catch((err) => {
  console.error("[mergestory-mcp] fatal:", err);
  process.exit(1);
});
