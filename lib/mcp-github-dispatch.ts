/**
 * The GitHub MCP server — in-process only.
 *
 * This is the second MCP server in the system. It exposes the 4 GitHub
 * investigation tools that the WRITE agent uses while turning a merged PR
 * into a STAR story:
 *
 *   - get_pr_diff           read the unified diff
 *   - get_pr_reviews        read review states + inline comments
 *   - list_pr_commits       walk the commit trajectory
 *   - search_related_issues find the original bug/RFC
 *
 * Why MCP for this (and not just a function call)?
 *
 *   1. Both agents in the system (write + chat) now speak the SAME protocol
 *      to call tools. One wire format, one dispatch surface, two agents,
 *      zero drift. If I add a 5th write-agent tool tomorrow, it shows up in
 *      `tools/list` automatically; the agent prompt doesn't need a code
 *      change to discover it.
 *
 *   2. The write-agent's trace entries can be recorded as JSON-RPC envelopes
 *      (same shape as what you'd see in a Claude Desktop MCP trace), which
 *      gives us a unified observability story.
 *
 *   3. Future optionality: if I ever want a human (me) to invoke these
 *      GitHub-digging tools manually — say, from an admin dashboard where I
 *      inspect a specific PR before enriching — I can expose this behind
 *      an authenticated HTTP endpoint without rewriting the handlers.
 *
 * Why in-process only (not HTTP-exposed)?
 *
 *   The GitHub tools require a per-request PrContext (user's Octokit, which
 *   is backed by the user's OAuth token). That token is NOT safe to expose
 *   over an unauthenticated public HTTP endpoint. The stories MCP server
 *   is public because every tool there is read-only against already-public
 *   data. This server is privileged, so we keep it behind the agent loop.
 *
 * This file knows nothing about HTTP, SSE, or Anthropic. Only JSON-RPC and
 * the 4 GitHub tools.
 */

import type { Octokit } from "@octokit/rest";
import {
  type JsonRpcRequest,
  type JsonRpcResponse,
  type JsonRpcSuccess,
  type JsonRpcErrorResponse,
  type McpToolResult,
  MCP_ERR,
  MCP_PROTOCOL_VERSION,
} from "@/lib/mcp-dispatch";

export const GITHUB_MCP_SERVER_NAME = "mergestory-github-internal";
export const GITHUB_MCP_SERVER_VERSION = "1.0.0";

// =====================================================================
// Tool schemas — what Claude sees when it calls tools/list.
// Same shape as the stories MCP server + the previous AGENT_TOOLS list.
// =====================================================================

export const GITHUB_TOOL_SCHEMAS = [
  {
    name: "get_pr_diff",
    description:
      "Get the unified diff of a pull request, truncated to the most relevant chunks. Use this when you need to understand what code actually changed.",
    input_schema: {
      type: "object" as const,
      properties: {
        max_lines: {
          type: "number",
          description:
            "Max lines of diff to return (default 400, cap 1000). Prefer smaller when possible.",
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
] as const;

export type GithubToolName = (typeof GITHUB_TOOL_SCHEMAS)[number]["name"];

// =====================================================================
// Tool implementations — same handlers as the old lib/agent/tools.ts
// execTool switch, now wrapped by the JSON-RPC dispatcher below.
// =====================================================================

export type PrContext = {
  octokit: Octokit;
  owner: string;
  repo: string;
  prNumber: number;
};

const DIFF_LINE_CAP = 1000;

function clampNum(v: unknown, def: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : def;
  return Math.max(min, Math.min(max, n));
}

async function getPrDiff(ctx: PrContext, maxLines: number): Promise<string> {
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
  if (reviews.length === 0 && comments.length === 0) {
    return "(no reviews or review comments)";
  }
  const lines: string[] = [];
  for (const r of reviews.slice(0, 10)) {
    lines.push(
      `[REVIEW] @${r.user?.login ?? "?"} ${r.state} — ${(r.body ?? "")
        .slice(0, 300)
        .trim()}`,
    );
  }
  for (const c of comments.slice(0, 20)) {
    lines.push(
      `[INLINE] @${c.user?.login ?? "?"} on ${c.path}:${c.line ?? c.original_line ?? "?"}: ${(c.body ?? "")
        .slice(0, 200)
        .trim()}`,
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
    .map(
      (c) =>
        `${c.sha.slice(0, 7)}  ${c.commit.message.split("\n")[0].slice(0, 160)}`,
    )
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
        `#${i.number} [${i.state}] ${i.title}${
          i.body ? ` — ${i.body.slice(0, 160).replace(/\s+/g, " ").trim()}` : ""
        }`,
    )
    .join("\n");
}

// =====================================================================
// JSON-RPC dispatcher — mirrors lib/mcp-dispatch.ts but for GitHub tools.
// Accepts a PrContext as a side-channel (not part of the JSON-RPC envelope).
// =====================================================================

function makeResult<T>(
  id: string | number | null,
  result: T,
): JsonRpcSuccess<T> {
  return { jsonrpc: "2.0", id, result };
}

function makeError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcErrorResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: { code, message, ...(data ? { data } : {}) },
  };
}

export async function dispatchGithubMcpRequest(
  raw: JsonRpcRequest,
  ctx: PrContext,
): Promise<JsonRpcResponse | null> {
  if (!raw || raw.jsonrpc !== "2.0" || typeof raw.method !== "string") {
    return makeError(
      raw && "id" in raw ? raw.id : null,
      MCP_ERR.INVALID_REQUEST,
      "Not a JSON-RPC 2.0 request",
    );
  }

  const { id, method, params } = raw;
  const isNotification = id === undefined || id === null;

  try {
    switch (method) {
      case "initialize":
        return isNotification
          ? null
          : makeResult(id, {
              protocolVersion: MCP_PROTOCOL_VERSION,
              capabilities: { tools: {} },
              serverInfo: {
                name: GITHUB_MCP_SERVER_NAME,
                version: GITHUB_MCP_SERVER_VERSION,
              },
              instructions:
                "Internal MCP server exposing read-only GitHub tools over the current PR context. Used by the write agent only.",
            });

      case "notifications/initialized":
      case "notifications/cancelled":
      case "ping":
        return isNotification ? null : makeResult(id, {});

      case "tools/list":
        return makeResult(id, {
          tools: GITHUB_TOOL_SCHEMAS.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.input_schema,
          })),
        });

      case "tools/call": {
        const name = (params?.name ?? "") as string;
        const args = (params?.arguments ?? {}) as Record<string, unknown>;
        const known = GITHUB_TOOL_SCHEMAS.some((t) => t.name === name);
        if (!known) {
          return makeError(
            id,
            MCP_ERR.METHOD_NOT_FOUND,
            `unknown tool: ${name}`,
          );
        }
        const text = await runTool(name as GithubToolName, args, ctx);
        const toolResult: McpToolResult = {
          content: [{ type: "text", text }],
        };
        return makeResult(id, toolResult);
      }

      // No resources/prompts on this server — it's tool-only.
      case "resources/list":
        return makeResult(id, { resources: [] });
      case "prompts/list":
        return makeResult(id, { prompts: [] });

      default:
        return makeError(
          id,
          MCP_ERR.METHOD_NOT_FOUND,
          `unknown method: ${method}`,
        );
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return makeError(id, MCP_ERR.INTERNAL_ERROR, msg);
  }
}

async function runTool(
  name: GithubToolName,
  input: Record<string, unknown>,
  ctx: PrContext,
): Promise<string> {
  switch (name) {
    case "get_pr_diff":
      return getPrDiff(ctx, clampNum(input.max_lines, 400, 50, DIFF_LINE_CAP));
    case "get_pr_reviews":
      return getPrReviews(ctx);
    case "list_pr_commits":
      return listPrCommits(ctx, clampNum(input.max, 10, 1, 30));
    case "search_related_issues":
      return searchRelatedIssues(
        ctx,
        String(input.query ?? ""),
        clampNum(input.max, 5, 1, 10),
      );
  }
}

/**
 * Convenience wrapper used by the write agent: call a GitHub tool through
 * the MCP dispatcher and return the extracted text. The agent constructs a
 * real JSON-RPC tools/call request so this takes the same code path an
 * external MCP client would (if we were ever to HTTP-expose this server).
 */
export async function callMcpGithubToolInProcess(
  name: string,
  input: Record<string, unknown>,
  toolUseId: string,
  ctx: PrContext,
): Promise<{ text: string; isError: boolean }> {
  const resp = await dispatchGithubMcpRequest(
    {
      jsonrpc: "2.0",
      id: toolUseId,
      method: "tools/call",
      params: { name, arguments: input },
    },
    ctx,
  );

  if (!resp) return { text: "mcp_no_response", isError: true };
  if ("error" in resp) {
    return {
      text: `mcp_error[${resp.error.code}]: ${resp.error.message}`,
      isError: true,
    };
  }
  const toolResult = resp.result as McpToolResult;
  const text = toolResult?.content?.[0]?.text ?? "";
  return { text, isError: toolResult?.isError === true };
}
