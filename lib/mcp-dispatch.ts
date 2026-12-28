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
 * the 5 story tools.
 */

import { TOOL_SCHEMAS, executeTool, DEFAULT_SLUG } from "@/lib/story-tools";

export const MCP_PROTOCOL_VERSION = "2025-06-18";
export const MCP_SERVER_NAME = "mergestory-hosted";
export const MCP_SERVER_VERSION = "1.0.0";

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
              capabilities: { tools: {} },
              serverInfo: {
                name: MCP_SERVER_NAME,
                version: MCP_SERVER_VERSION,
              },
              instructions:
                "This server exposes read-only tools over Rishi Rewadkar's portfolio. " +
                "All operations are free (no API key needed) and read already-public data.",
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

      // We don't expose resources/prompts, but return empty arrays rather
      // than errors so probing clients don't choke on discovery.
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
