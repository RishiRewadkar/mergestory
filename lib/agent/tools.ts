/**
 * Agent tools: structured interfaces the Claude agent can call while
 * investigating a pull request.
 *
 * Design rules:
 *   1. Every tool is READ-ONLY. We never mutate GitHub state.
 *   2. Every tool returns a compact, model-friendly string — not raw JSON walls.
 *   3. Every tool has a hard output cap so a huge PR can't blow Claude's context.
 *   4. Every tool call is traced (name, input, output, error) and persisted on
 *      the resulting Story so we can show the agent's work in the UI.
 */

import type { Octokit } from "@octokit/rest";

// =====================================================================
// Tool schemas (what Claude sees).
// =====================================================================

export const AGENT_TOOLS = [
  {
    name: "get_pr_diff",
    description:
      "Get the unified diff of a pull request, truncated to the most relevant chunks. Use this when you need to understand what code actually changed.",
    input_schema: {
      type: "object" as const,
      properties: {
        max_lines: {
          type: "number",
          description: "Max lines of diff to return (default 400, cap 1000). Prefer smaller when possible.",
        },
      },
      required: [],
    },
  },
  {
    name: "get_pr_reviews",
    description:
      "Get review comments and review states on this PR (approvals, change-requests, inline nits). Useful for understanding what the reviewer thought was important.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "list_pr_commits",
    description:
      "List the commit messages on this PR in order. Useful for seeing the author's problem-solving trajectory (false starts, fixes, refactors).",
    input_schema: {
      type: "object" as const,
      properties: {
        max: { type: "number", description: "Max commits to return (default 10)." },
      },
      required: [],
    },
  },
  {
    name: "search_related_issues",
    description:
      "Search for issues or PRs in the same repository that match a query. Use this to find the original bug report, related RFC, or prior art.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: {
          type: "string",
          description:
            "Short search string (e.g. 'packet drops', 'ARS routing'). GitHub search is keyword-based.",
        },
        max: { type: "number", description: "Max results (default 5)." },
      },
      required: ["query"],
    },
  },
  {
    name: "finish",
    description:
      "Return the final STAR story. Call this when you have enough evidence from the other tools. The arguments are the story fields.",
    input_schema: {
      type: "object" as const,
      properties: {
        oneLiner: {
          type: "string",
          description:
            "One-sentence resume bullet, starts with a verb, ≤120 chars, no fabricated numbers.",
        },
        situation: { type: "string", description: "Context (team/project state, what triggered this work)." },
        task: { type: "string", description: "What the author was asked / chose to do." },
        action: {
          type: "string",
          description:
            "Specific engineering steps. Name actual technologies and trade-offs. Cite reviewer feedback if relevant.",
        },
        result: {
          type: "string",
          description:
            "What shipped. Only quantify if the numbers are IN the PR body or diff; otherwise use qualitative language.",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "3–6 short lowercase slugs (e.g. 'perf', 'grpc', 'debugging', 'refactor', 'distributed').",
        },
      },
      required: ["oneLiner", "situation", "task", "action", "result", "tags"],
    },
  },
] as const;

export type ToolName = (typeof AGENT_TOOLS)[number]["name"];

// =====================================================================
// Tool implementations (what we run when Claude calls a tool).
// =====================================================================

export type PrContext = {
  octokit: Octokit;
  owner: string;
  repo: string;
  prNumber: number;
};

const DIFF_LINE_CAP = 1000;

export async function execTool(
  name: Exclude<ToolName, "finish">,
  input: Record<string, unknown>,
  ctx: PrContext,
): Promise<string> {
  switch (name) {
    case "get_pr_diff":
      return await getPrDiff(ctx, clampNum(input.max_lines, 400, 50, DIFF_LINE_CAP));
    case "get_pr_reviews":
      return await getPrReviews(ctx);
    case "list_pr_commits":
      return await listPrCommits(ctx, clampNum(input.max, 10, 1, 30));
    case "search_related_issues":
      return await searchRelatedIssues(
        ctx,
        String(input.query ?? ""),
        clampNum(input.max, 5, 1, 10),
      );
    default:
      // Exhaustiveness check
      const _exhaustive: never = name;
      return `unknown tool ${_exhaustive}`;
  }
}

function clampNum(v: unknown, def: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : def;
  return Math.max(min, Math.min(max, n));
}

async function getPrDiff(ctx: PrContext, maxLines: number): Promise<string> {
  // GitHub returns the diff as text/plain when the diff media type is requested;
  // Octokit's generated types don't model that, so we narrow via unknown.
  const resp = await ctx.octokit.request(
    "GET /repos/{owner}/{repo}/pulls/{pull_number}",
    {
      owner: ctx.owner,
      repo: ctx.repo,
      pull_number: ctx.prNumber,
      headers: { accept: "application/vnd.github.v3.diff" },
    },
  );
  const data = resp.data as unknown;
  const diff = typeof data === "string" ? data : "";
  if (!diff) return "(no diff available)";
  const lines = diff.split("\n");
  const truncated = lines.length > maxLines;
  const out = lines.slice(0, maxLines).join("\n");
  return truncated
    ? `${out}\n\n--- [truncated: showing ${maxLines} of ${lines.length} lines] ---`
    : out;
}

async function getPrReviews(ctx: PrContext): Promise<string> {
  const [{ data: reviews }, { data: comments }] = await Promise.all([
    ctx.octokit.pulls.listReviews({
      owner: ctx.owner,
      repo: ctx.repo,
      pull_number: ctx.prNumber,
    }),
    ctx.octokit.pulls.listReviewComments({
      owner: ctx.owner,
      repo: ctx.repo,
      pull_number: ctx.prNumber,
      per_page: 30,
    }),
  ]);
  if (reviews.length === 0 && comments.length === 0) return "(no reviews or review comments)";
  const lines: string[] = [];
  for (const r of reviews.slice(0, 10)) {
    lines.push(
      `[REVIEW] @${r.user?.login ?? "?"} ${r.state} — ${(r.body ?? "").slice(0, 300).trim()}`,
    );
  }
  for (const c of comments.slice(0, 20)) {
    lines.push(
      `[INLINE] @${c.user?.login ?? "?"} on ${c.path}:${c.line ?? c.original_line ?? "?"}: ${(c.body ?? "").slice(0, 200).trim()}`,
    );
  }
  return lines.join("\n");
}

async function listPrCommits(ctx: PrContext, max: number): Promise<string> {
  const { data } = await ctx.octokit.pulls.listCommits({
    owner: ctx.owner,
    repo: ctx.repo,
    pull_number: ctx.prNumber,
    per_page: max,
  });
  if (data.length === 0) return "(no commits)";
  return data
    .slice(0, max)
    .map((c) => `${c.sha.slice(0, 7)}  ${c.commit.message.split("\n")[0].slice(0, 160)}`)
    .join("\n");
}

async function searchRelatedIssues(
  ctx: PrContext,
  query: string,
  max: number,
): Promise<string> {
  if (!query.trim()) return "(empty query)";
  const q = `repo:${ctx.owner}/${ctx.repo} ${query}`;
  const { data } = await ctx.octokit.search.issuesAndPullRequests({
    q,
    per_page: max,
    sort: "updated",
    order: "desc",
  });
  if (data.items.length === 0) return `(no matches for "${query}")`;
  return data.items
    .slice(0, max)
    .map(
      (i) =>
        `#${i.number} [${i.state}] ${i.title}${i.body ? ` — ${i.body.slice(0, 160).replace(/\s+/g, " ").trim()}` : ""}`,
    )
    .join("\n");
}

// =====================================================================
// Trace type (persisted on Story.agentTrace).
// =====================================================================

export type AgentTraceEntry =
  | { step: number; type: "thought"; text: string }
  | {
      step: number;
      type: "tool_use";
      name: string;
      input: Record<string, unknown>;
      durationMs?: number;
    }
  | { step: number; type: "tool_result"; name: string; output: string; error?: string }
  | { step: number; type: "answer"; oneLiner: string };
