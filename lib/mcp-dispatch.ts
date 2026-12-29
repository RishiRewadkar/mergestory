/**
 * In-process MCP (Model Context Protocol) dispatcher.
 *
 * This is the actual MCP server, protocol-level. It handles JSON-RPC 2.0
 * methods — initialize, tools/list, tools/call, resources/list, prompts/list,
 * ping — and returns JSON-RPC responses.
 *
 * It has TWO consumers in this codebase:
 *
 *   1. /api/mcp (HTTP wrapper)
 *        External MCP clients — Claude Desktop, Cursor, MCP Inspector —
 *        POST JSON-RPC requests over HTTPS. The route just parses the
 *        request body, calls dispatchMcpRequest(), and returns the
 *        JSON-RPC response as a JSON HTTP body.
 *
 *   2. /api/chat (chat agent)
 *        When the server-side chat-agent decides to use a tool, it
 *        constructs a tools/call JSON-RPC request and hands it to
 *        dispatchMcpRequest() directly (no HTTP hop). Same code path
 *        as external clients, zero latency added.
 *
 * Why in-process instead of making /api/chat fetch its own /api/mcp
 * endpoint over HTTP: avoids a second Vercel invocation per tool call
 * (cold-start risk, serialization overhead). The chat agent IS an MCP
 * client, it just happens to be running in the same process as the server.
 *
 * This file knows nothing about HTTP, SSE, or Vercel. Only JSON-RPC and
 * the stories tool library — 8 tools, 3 resources, 3 prompts.
 */

import { TOOL_SCHEMAS, executeTool, DEFAULT_SLUG } from "@/lib/story-tools";

export const MCP_PROTOCOL_VERSION = "2025-06-18";
export const MCP_SERVER_NAME = "mergestory-hosted";
export const MCP_SERVER_VERSION = "2.0.0"; // bumped for resources+prompts

// ============================================================
// MCP resources — read-only data surfaces that an MCP client (like
// Claude Desktop) can @mention or "attach to context" via its UI.
//
// Unlike tools (which are verbs — "do a search"), resources are
// nouns — "the whole portfolio as a markdown doc", "the stats
// dashboard as JSON". They're what the user *references*, not what
// the model *invokes*.
// ============================================================

export const MCP_RESOURCES = [
  {
    uri: "mergestory://portfolio",
    name: "Portfolio (full)",
    description:
      "Every published STAR story in Markdown, suitable for pasting into a resume editor or grounding a long conversation.",
    mimeType: "text/markdown",
  },
  {
    uri: "mergestory://stats",
    name: "Portfolio stats (JSON)",
    description:
      "Counts and aggregates — total stories, unique repos/languages, tag histogram. Use when you want structured context about scope.",
    mimeType: "application/json",
  },
  {
    uri: "mergestory://agent-trace/latest",
    name: "Latest agent trace",
    description:
      "The full step-by-step tool-use trace the write agent produced for the most recently published story. Demonstrates the investigation process.",
    mimeType: "application/json",
  },
] as const;

// ============================================================
// MCP prompts — reusable prompt templates an MCP client surfaces
// in its UI (Claude Desktop renders them as a picker). Each has
// named arguments the client prompts the user to fill in.
// ============================================================

export const MCP_PROMPTS = [
  {
    name: "interview_prep",
    description:
      "Generate STAR-style talking points from Rishi's portfolio for a list of expected interview questions. Fills the full behavioral loop.",
    arguments: [
      {
        name: "questions",
        description:
          "Newline-separated list of behavioral or technical interview questions.",
        required: true,
      },
    ],
  },
  {
    name: "jd_fit",
    description:
      "Given a pasted job description, show how Rishi's portfolio maps to each requirement and surface the 3-5 strongest stories to cite.",
    arguments: [
      {
        name: "job_description",
        description: "The full JD text (role title, requirements, nice-to-haves).",
        required: true,
      },
      {
        name: "role",
        description:
          "Role name for header context (e.g. 'Senior SWE, Networking').",
        required: false,
      },
    ],
  },
  {
    name: "screen_for_role",
    description:
      "Play a screening-interviewer persona for a specific role. Asks one question at a time, probes depth, and grounds every claim in the portfolio.",
    arguments: [
      {
        name: "role",
        description:
          "Target role (e.g. 'Senior SRE at a networking-adjacent startup').",
        required: true,
      },
    ],
  },
] as const;

// JSON-RPC 2.0 standard error codes.
export const MCP_ERR = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
} as const;

export type JsonRpcRequest = {
  jsonrpc: "2.0";
  id: string | number | null;
  method: string;
  params?: Record<string, unknown>;
};

export type JsonRpcSuccess<T = unknown> = {
  jsonrpc: "2.0";
  id: string | number | null;
  result: T;
};

export type JsonRpcErrorResponse = {
  jsonrpc: "2.0";
  id: string | number | null;
  error: { code: number; message: string; data?: unknown };
};

export type JsonRpcResponse<T = unknown> = JsonRpcSuccess<T> | JsonRpcErrorResponse;

/** JSON-RPC envelope that MCP tool results use. */
export type McpToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

export function makeResult<T>(
  id: string | number | null,
  result: T,
): JsonRpcSuccess<T> {
  return { jsonrpc: "2.0", id, result };
}

export function makeError(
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

/**
 * Dispatch one JSON-RPC 2.0 MCP request. Returns a JSON-RPC response,
 * or `null` for notifications (requests without an `id`).
 */
export async function dispatchMcpRequest(
  raw: JsonRpcRequest,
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
              capabilities: {
                tools: {},
                resources: { listChanged: false },
                prompts: { listChanged: false },
              },
              serverInfo: {
                name: MCP_SERVER_NAME,
                version: MCP_SERVER_VERSION,
              },
              instructions:
                "Read-only MCP server over Rishi Rewadkar's portfolio. " +
                "8 tools (list/search/match/stats/compare), 3 resources (portfolio, stats, latest-trace), " +
                "3 prompts (interview_prep, jd_fit, screen_for_role). No auth; public data.",
            });

      case "notifications/initialized":
      case "notifications/cancelled":
      case "ping":
        return isNotification ? null : makeResult(id, {});

      case "tools/list":
        return makeResult(id, {
          tools: TOOL_SCHEMAS.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.input_schema,
          })),
        });

      case "tools/call": {
        const name = (params?.name ?? "") as string;
        const args = (params?.arguments ?? {}) as Record<string, unknown>;
        const slug =
          typeof args.slug === "string" && args.slug.length > 0
            ? args.slug
            : DEFAULT_SLUG;
        if (!name) {
          return makeError(id, MCP_ERR.INVALID_PARAMS, "missing name");
        }
        const known = TOOL_SCHEMAS.some((t) => t.name === name);
        if (!known) {
          return makeError(
            id,
            MCP_ERR.METHOD_NOT_FOUND,
            `unknown tool: ${name}`,
          );
        }
        const result = await executeTool(name, args, slug);
        const toolResult: McpToolResult = {
          content: [{ type: "text", text: result.text }],
          ...(result.isError ? { isError: true } : {}),
        };
        return makeResult(id, toolResult);
      }

      case "resources/list":
        return makeResult(id, {
          resources: MCP_RESOURCES.map((r) => ({ ...r })),
        });

      case "resources/read": {
        const uri = (params?.uri ?? "") as string;
        if (!uri) {
          return makeError(id, MCP_ERR.INVALID_PARAMS, "missing uri");
        }
        const slug =
          typeof params?.slug === "string" && params.slug.length > 0
            ? params.slug
            : DEFAULT_SLUG;
        const body = await readResource(uri, slug);
        if (!body) {
          return makeError(id, MCP_ERR.METHOD_NOT_FOUND, `unknown resource: ${uri}`);
        }
        return makeResult(id, {
          contents: [
            {
              uri,
              mimeType: body.mimeType,
              text: body.text,
            },
          ],
        });
      }

      case "prompts/list":
        return makeResult(id, {
          prompts: MCP_PROMPTS.map((p) => ({ ...p })),
        });

      case "prompts/get": {
        const promptName = (params?.name ?? "") as string;
        const args = (params?.arguments ?? {}) as Record<string, string>;
        const prompt = MCP_PROMPTS.find((p) => p.name === promptName);
        if (!prompt) {
          return makeError(
            id,
            MCP_ERR.METHOD_NOT_FOUND,
            `unknown prompt: ${promptName}`,
          );
        }
        const messages = buildPromptMessages(promptName, args);
        return makeResult(id, {
          description: prompt.description,
          messages,
        });
      }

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

// ============================================================
// resources/read helpers
// ============================================================

async function readResource(
  uri: string,
  slug: string,
): Promise<{ text: string; mimeType: string } | null> {
  // mergestory://story/{id}
  const storyMatch = uri.match(/^mergestory:\/\/story\/([a-z0-9_-]+)$/i);
  if (storyMatch) {
    const storyId = storyMatch[1];
    const result = await executeTool("get_story", { storyId }, slug);
    return { text: result.text, mimeType: "text/markdown" };
  }

  switch (uri) {
    case "mergestory://portfolio": {
      const result = await executeTool("list_stories", { limit: 100 }, slug);
      return { text: result.text, mimeType: "text/markdown" };
    }
    case "mergestory://stats": {
      const result = await executeTool("get_portfolio_stats", {}, slug);
      return { text: result.text, mimeType: "text/plain" };
    }
    case "mergestory://agent-trace/latest": {
      // Fetch the newest story and surface its trace. Small enough — a single
      // get_story call via the stories dispatcher.
      const list = await executeTool("list_stories", { limit: 1 }, slug);
      const idMatch = list.text.match(/^ID:\s*([a-z0-9_-]+)/im);
      if (!idMatch) return { text: "No stories yet.", mimeType: "text/plain" };
      const detail = await executeTool(
        "get_story",
        { storyId: idMatch[1] },
        slug,
      );
      return { text: detail.text, mimeType: "text/markdown" };
    }
    default:
      return null;
  }
}

// ============================================================
// prompts/get helpers
//
// Each prompt returns a messages array the MCP client sends to the model.
// We return role=user messages the client can prepend to its own chat.
// ============================================================

type PromptMessage = {
  role: "user";
  content: { type: "text"; text: string };
};

function buildPromptMessages(
  name: string,
  args: Record<string, string>,
): PromptMessage[] {
  switch (name) {
    case "interview_prep": {
      const questions = (args.questions ?? "").trim();
      const body = [
        "You are helping Rishi Rewadkar prepare for behavioral interviews.",
        "",
        "For each question below, do THREE things in order:",
        "  1. Call `match_for_behavioral_question` on the mergestory MCP server to retrieve the top 3 matching STAR stories.",
        "  2. Pick the ONE story that best answers the question (name it by one-liner + repo).",
        "  3. Deliver the answer in STAR form, 4 bullet points max, ≤120 words, citing the PR URL.",
        "",
        "Rules:",
        "  - Never invent facts. If the matched stories don't support a strong answer, say 'no good match in the portfolio for this question' and move on.",
        "  - Prefer concrete technologies and trade-offs over generic language.",
        "",
        "Questions:",
        questions || "(no questions provided)",
      ].join("\n");
      return [{ role: "user", content: { type: "text", text: body } }];
    }

    case "jd_fit": {
      const jd = (args.job_description ?? "").trim();
      const role = (args.role ?? "the role").trim();
      const body = [
        `Evaluate how well Rishi Rewadkar's portfolio fits ${role}.`,
        "",
        "Steps:",
        "  1. Call `match_for_job_description` on the mergestory MCP server with the JD below.",
        "  2. Call `get_portfolio_stats` to size the portfolio.",
        "  3. Produce:",
        "     - A one-sentence fit verdict (strong / moderate / weak / mismatched) with reasoning.",
        "     - A markdown table mapping each JD requirement to the STRONGEST matching story (one-liner + repo + PR URL).",
        "     - 'Notable gaps' — requirements with no matching story.",
        "",
        "Rules:",
        "  - Cite story one-liners; don't just say 'yes he has'.",
        "  - If a 'nice-to-have' has no match, say so plainly.",
        "",
        "Job description:",
        jd || "(no JD provided)",
      ].join("\n");
      return [{ role: "user", content: { type: "text", text: body } }];
    }

    case "screen_for_role": {
      const role = (args.role ?? "a Senior SWE role").trim();
      const body = [
        `You are a senior screening interviewer. Your candidate is Rishi Rewadkar, interviewing for ${role}.`,
        "",
        "Interview protocol:",
        "  1. Start with `get_portfolio_stats` to orient yourself.",
        "  2. Ask ONE question at a time. Wait for the user's answer. Probe depth with a follow-up before moving on.",
        "  3. Cover: (a) one behavioral, (b) one deep-dive on a specific story, (c) one systems/design question grounded in the portfolio stack.",
        "  4. Use `match_for_behavioral_question`, `search_stories`, or `get_story` to ground follow-ups in actual PRs.",
        "",
        "Rules:",
        "  - Never fabricate details about Rishi. If the portfolio doesn't support a claim he makes, probe politely.",
        "  - End with a 2-line screening verdict grounded in evidence.",
      ].join("\n");
      return [{ role: "user", content: { type: "text", text: body } }];
    }

    default:
      return [
        { role: "user", content: { type: "text", text: `unknown prompt: ${name}` } },
      ];
  }
}

/**
 * Convenience wrapper used by the chat agent: call a tool by name through the
 * MCP dispatcher and return the extracted text. The agent constructs a real
 * JSON-RPC tools/call request so this takes the same code path as an external
 * Claude Desktop tool invocation.
 *
 * Returns `{ text, isError }` so the agent can forward to Claude with the
 * right is_error flag.
 */
export async function callMcpToolInProcess(
  name: string,
  input: Record<string, unknown>,
  toolUseId: string,
): Promise<{ text: string; isError: boolean }> {
  const resp = await dispatchMcpRequest({
    jsonrpc: "2.0",
    id: toolUseId,
    method: "tools/call",
    params: { name, arguments: input },
  });

  if (!resp) {
    return { text: "mcp_no_response", isError: true };
  }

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
