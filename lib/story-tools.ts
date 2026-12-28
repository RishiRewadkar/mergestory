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
  {
    name: "list_tags",
    description:
      "List every tag used across stories, with the number of stories per tag. Useful for discovering what domains the engineer has shipped in before deciding what to ask about.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "get_portfolio_stats",
    description:
      "Return summary statistics for the portfolio: total stories, unique repos, unique languages, average agent iterations per story, and top-5 tags. Call this first for a 'tell me about Rishi's work in 30 seconds' answer.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "compare_stories",
    description:
      "Compare two stories side-by-side by ID. Returns a Markdown table of one-liner, repo, languages, tags, and PR URL for each, plus a diff of their tag sets. Use when the user asks 'which of these two PRs is more impressive' or 'how are these two pieces of work different'.",
    input_schema: {
      type: "object" as const,
      properties: {
        storyIdA: { type: "string", description: "First story ID." },
        storyIdB: { type: "string", description: "Second story ID." },
      },
      required: ["storyIdA", "storyIdB"],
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

/**
 * Small hand-curated synonym map for the SWE / networking domain. The right
 * long-term fix is embeddings (pgvector), but until that lands, mapping a
 * handful of near-synonyms beats pure substring matching for free.
 *
 * Each key expands to extra terms added to the candidate set at query time.
 * One-direction only (we don't expand both sides) to keep the index small.
 */
const QUERY_SYNONYMS: Record<string, string[]> = {
  perf: ["performance", "latency", "throughput", "optimization", "optimize"],
  performance: ["perf", "latency", "throughput", "optimize"],
  bug: ["debug", "debugging", "fix", "flake", "flakiness"],
  debug: ["debugging", "bug", "flake"],
  test: ["testing", "tests", "pytest", "unittest", "flake"],
  testing: ["test", "tests", "pytest", "flake"],
  flake: ["flakiness", "intermittent", "race", "nondeterministic"],
  network: ["networking", "routing", "switch", "switching", "vrf", "ecmp", "acl"],
  networking: ["network", "routing", "switching"],
  distributed: ["distsys", "consensus", "quorum", "replication", "cluster"],
  concurrency: ["race", "lock", "mutex", "atomic", "async"],
  python: ["py", "pytest"],
  rust: ["rs", "rustlang"],
  go: ["golang"],
  grpc: ["protobuf", "rpc"],
  db: ["database", "sql", "postgres", "mysql"],
  database: ["db", "sql", "postgres"],
  k8s: ["kubernetes"],
  kubernetes: ["k8s"],
  infra: ["infrastructure", "devops", "ci", "cicd"],
  sonic: ["sonic-mgmt", "sonic-net", "nos"],
  backend: ["server", "api", "service"],
  frontend: ["ui", "react", "web"],
};

/** Tokenize a query / document into alpha-numeric terms ≥3 chars, lowercased. */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);
}

/** Generate bigrams from a token list ("go mod init" → ["gomod","modinit"]). */
function bigrams(tokens: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    out.push(tokens[i] + tokens[i + 1]);
  }
  return out;
}

/** Expand a token with synonyms, deduped. */
function expand(token: string): string[] {
  const syns = QUERY_SYNONYMS[token];
  if (!syns) return [token];
  return Array.from(new Set([token, ...syns]));
}

/**
 * Improved keyword ranker.
 *
 * Changes from the previous "contains" ranker:
 *   - Tokenizes both sides into words (not substring-match), so "go" won't
 *     fire on "gRPC" or "forgot".
 *   - Expands query terms with hand-curated synonyms (QUERY_SYNONYMS).
 *   - Uses bigram matching ("test teardown", "vrf restore") for phrase hits.
 *   - Weights: tag hit 5, PR-title hit 3, one-liner hit 2, body hit 1,
 *     bigram hit 2 (anywhere).
 *   - Normalizes by log(doc_length) so long stories don't win by default
 *     (very light-weight BM25-ish mass balancing).
 *
 * Returned ordering is stable (higher score first, then original index).
 */
export function rankStories(stories: Story[], query: string, topN: number): Story[] {
  const rawTokens = tokenize(query);
  if (rawTokens.length === 0) return stories.slice(0, topN);

  // Flatten synonym expansions into unique candidate terms.
  const terms = new Set<string>();
  for (const t of rawTokens) for (const expanded of expand(t)) terms.add(expanded);

  const queryBigrams = new Set(bigrams(rawTokens));

  const scored = stories.map((s, idx) => {
    const tagTokens = new Set(s.tags.flatMap((t) => tokenize(t)));
    const titleTokens = new Set(tokenize(s.pr.title));
    const oneLinerTokens = new Set(tokenize(s.oneLiner));
    const bodyTokens = new Set(
      tokenize([s.situation, s.task, s.action, s.result].join(" ")),
    );
    const allBodyBigrams = new Set(
      bigrams(tokenize([s.oneLiner, s.pr.title, s.situation, s.task, s.action, s.result].join(" "))),
    );

    let score = 0;
    for (const t of terms) {
      if (tagTokens.has(t)) score += 5;
      if (titleTokens.has(t)) score += 3;
      if (oneLinerTokens.has(t)) score += 2;
      if (bodyTokens.has(t)) score += 1;
    }
    for (const bg of queryBigrams) {
      if (allBodyBigrams.has(bg)) score += 2;
    }

    // Light length normalization: longer stories get a small damping factor.
    const docLen = tagTokens.size + titleTokens.size + oneLinerTokens.size + bodyTokens.size;
    const norm = docLen > 0 ? 1 / Math.log2(docLen + 4) : 1;
    const normalizedScore = score * norm;

    return { story: s, score: normalizedScore, idx };
  });
  return scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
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
        const limit = numOrUndef(input.limit) ?? 10;
        // Previously we did a SQL CONTAINS on the raw query string, which
        // meant a verbose question ("What Python code has Rishi written?")
        // never matched because the full string didn't appear verbatim in
        // any story. Instead, fetch the whole candidate set once and run
        // our keyword ranker — same behavior as match_for_*, consistent
        // across all three retrieval tools.
        const data = await fetchStories(slug, { limit: 100 });
        const top = rankStories(data.stories, query, limit);
        return {
          text: formatStoriesList({ user: data.user, stories: top }),
        };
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
      case "list_tags": {
        const data = await fetchStories(slug, { limit: 500 });
        return { text: formatTagCounts(data) };
      }
      case "get_portfolio_stats": {
        const data = await fetchStories(slug, { limit: 500 });
        return { text: formatPortfolioStats(data) };
      }
      case "compare_stories": {
        const idA = requireStr(input.storyIdA, "storyIdA");
        const idB = requireStr(input.storyIdB, "storyIdB");
        const [a, b] = await Promise.all([
          fetchStoryDetail(slug, idA),
          fetchStoryDetail(slug, idB),
        ]);
        return { text: formatStoryCompare(a.story, b.story) };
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

// ============================================================
// list_tags, get_portfolio_stats, compare_stories formatters
// ============================================================

function tagHistogram(stories: Story[]): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();
  for (const s of stories) {
    for (const t of s.tags) {
      const key = t.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

function formatTagCounts(d: {
  user: { name: string | null; slug: string; portfolioUrl: string };
  stories: Story[];
}): string {
  if (d.stories.length === 0) {
    return `No stories (and no tags). Portfolio: ${d.user.portfolioUrl}`;
  }
  const hist = tagHistogram(d.stories);
  const lines = hist.map((h) => `${String(h.count).padStart(3)}  ${h.tag}`);
  return [
    `Tags used across ${d.stories.length} stor${d.stories.length === 1 ? "y" : "ies"} from ${d.user.name ?? d.user.slug}:`,
    "",
    "count  tag",
    ...lines,
  ].join("\n");
}

function formatPortfolioStats(d: {
  user: { name: string | null; slug: string; portfolioUrl: string };
  stories: Story[];
}): string {
  const s = d.stories;
  const repos = new Set(s.map((x) => x.pr.repo));
  const languages = new Set(s.flatMap((x) => x.pr.languages));
  const iters = s
    .map((x) => x.agentIterations)
    .filter((n): n is number => typeof n === "number" && n > 0);
  const avgIter = iters.length > 0 ? iters.reduce((a, b) => a + b, 0) / iters.length : 0;
  const topTags = tagHistogram(s).slice(0, 5);

  return [
    `Portfolio stats — ${d.user.name ?? d.user.slug}`,
    `  URL:                ${d.user.portfolioUrl}`,
    `  Total stories:      ${s.length}`,
    `  Unique repos:       ${repos.size}`,
    `  Unique languages:   ${languages.size}  (${[...languages].sort().join(", ") || "—"})`,
    `  Avg agent iters:    ${avgIter.toFixed(1)}  (over ${iters.length} stories with trace)`,
    `  Top tags:           ${topTags.map((t) => `${t.tag}×${t.count}`).join(", ") || "—"}`,
    `  Most recent repos:  ${[...repos].slice(0, 5).join(", ") || "—"}`,
  ].join("\n");
}

function formatStoryCompare(a: Story, b: Story): string {
  const tagsA = new Set(a.tags.map((t) => t.toLowerCase()));
  const tagsB = new Set(b.tags.map((t) => t.toLowerCase()));
  const shared = [...tagsA].filter((t) => tagsB.has(t));
  const onlyA = [...tagsA].filter((t) => !tagsB.has(t));
  const onlyB = [...tagsB].filter((t) => !tagsA.has(t));

  return [
    `Comparing two stories:`,
    "",
    `| field       | story A                                                   | story B                                                   |`,
    `| ----------- | --------------------------------------------------------- | --------------------------------------------------------- |`,
    `| id          | ${a.id} | ${b.id} |`,
    `| one-liner   | ${trimCol(a.oneLiner)} | ${trimCol(b.oneLiner)} |`,
    `| repo        | ${trimCol(a.pr.repo)} | ${trimCol(b.pr.repo)} |`,
    `| languages   | ${trimCol(a.pr.languages.join(", "))} | ${trimCol(b.pr.languages.join(", "))} |`,
    `| iterations  | ${trimCol(String(a.agentIterations ?? "—"))} | ${trimCol(String(b.agentIterations ?? "—"))} |`,
    `| PR          | ${trimCol(a.pr.url)} | ${trimCol(b.pr.url)} |`,
    "",
    `Tag overlap:`,
    `  shared: ${shared.length > 0 ? shared.join(", ") : "(none)"}`,
    `  only A: ${onlyA.length > 0 ? onlyA.join(", ") : "(none)"}`,
    `  only B: ${onlyB.length > 0 ? onlyB.join(", ") : "(none)"}`,
  ].join("\n");
}

function trimCol(s: string, n = 55): string {
  if (s.length <= n) return s.padEnd(n);
  return s.slice(0, n - 1) + "…";
}
