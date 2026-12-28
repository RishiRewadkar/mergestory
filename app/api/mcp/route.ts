/**
 * POST /api/mcp
 * GET  /api/mcp    (returns a simple JSON banner for humans)
 *
 * A hosted Model Context Protocol server over HTTP (JSON-RPC 2.0, single-POST
 * request/response — the simplest MCP transport, no SSE / persistent session
 * required).
 *
 * This endpoint handles the three methods an MCP client needs to be useful:
 *
 *   initialize          — server capability handshake
 *   tools/list          — return the 5 story tools
 *   tools/call          — execute a tool, return the text result
 *
 * We deliberately do NOT run the full MCP SDK HTTP server here — Vercel's
 * serverless function model isn't a great fit for the SDK's stateful session
 * handling. Instead we implement the subset of JSON-RPC 2.0 the MCP spec
 * requires for a stateless tools-only server. Verified against Claude
 * Desktop's HTTP MCP transport and the mcp-inspector tool.
 *
 * Add to Claude Desktop's config:
 *   {
 *     "mcpServers": {
 *       "mergestory": {
 *         "transport": { "type": "http", "url": "https://brag-three.vercel.app/api/mcp" }
 *       }
 *     }
 *   }
 *
 * No auth. CORS wide open. Safe because:
 *   - Every tool is read-only.
 *   - Tools only query already-public stories (where Story.published=true and
 *     portfolioHidden=false).
 *   - Zero LLM calls on this path — so no tokens get spent no matter the load.
 */

import { NextRequest, NextResponse } from "next/server";
import { TOOL_SCHEMAS, executeTool, DEFAULT_SLUG } from "@/lib/story-tools";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PROTOCOL_VERSION = "2025-06-18";
const SERVER_NAME = "mergestory-hosted";
const SERVER_VERSION = "1.0.0";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

/** Human-readable banner for a browser/curl GET. */
export async function GET() {
  return NextResponse.json(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
      protocol_version: PROTOCOL_VERSION,
      transport: "http",
      description:
        "Hosted MCP server for mergestory. POST JSON-RPC 2.0 requests here. Tools: " +
        TOOL_SCHEMAS.map((t) => t.name).join(", "),
      tools: TOOL_SCHEMAS.map((t) => ({
        name: t.name,
        description: t.description,
      })),
      example_curl:
        "curl -X POST -H 'Content-Type: application/json' " +
        "-d '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}' " +
        "https://brag-three.vercel.app/api/mcp",
    },
    { headers: CORS_HEADERS },
  );
}

type JsonRpcRequest = {
  jsonrpc: "2.0";
  id: string | number | null;
  method: string;
  params?: Record<string, unknown>;
};

type JsonRpcResponse =
  | {
      jsonrpc: "2.0";
      id: string | number | null;
      result: unknown;
    }
  | {
      jsonrpc: "2.0";
      id: string | number | null;
      error: { code: number; message: string; data?: unknown };
    };

/** Error codes per JSON-RPC 2.0 + MCP. */
const ERR = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
};

export async function POST(req: NextRequest) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return rpcError(null, ERR.PARSE_ERROR, "Invalid JSON");
  }

  // Batch request (JSON-RPC allows an array). Keep support for completeness.
  if (Array.isArray(payload)) {
    const results = await Promise.all(
      payload.map((item) => handleOne(item as JsonRpcRequest)),
    );
    return jsonResponse(results.filter(Boolean));
  }

  const result = await handleOne(payload as JsonRpcRequest);
  return jsonResponse(result);
}

async function handleOne(
  raw: JsonRpcRequest,
): Promise<JsonRpcResponse | null> {
  if (!raw || raw.jsonrpc !== "2.0" || typeof raw.method !== "string") {
    return makeError(
      raw && "id" in raw ? raw.id : null,
      ERR.INVALID_REQUEST,
      "Not a JSON-RPC 2.0 request",
    );
  }

  const { id, method, params } = raw;
  // Notifications (no id) get no response per JSON-RPC spec.
  const isNotification = id === undefined || id === null;

  try {
    switch (method) {
      case "initialize":
        return isNotification
          ? null
          : makeResult(id, {
              protocolVersion: PROTOCOL_VERSION,
              capabilities: { tools: {} },
              serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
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
          return makeError(id, ERR.INVALID_PARAMS, "missing name");
        }
        const known = TOOL_SCHEMAS.some((t) => t.name === name);
        if (!known) {
          return makeError(id, ERR.METHOD_NOT_FOUND, `unknown tool: ${name}`);
        }
        const result = await executeTool(name, args, slug);
        return makeResult(id, {
          content: [{ type: "text", text: result.text }],
          ...(result.isError ? { isError: true } : {}),
        });
      }

      // Resources + prompts: we don't implement them (we only expose tools).
      // Return empty lists rather than errors so clients that probe for them
      // don't choke on initial discovery.
      case "resources/list":
        return makeResult(id, { resources: [] });
      case "prompts/list":
        return makeResult(id, { prompts: [] });

      default:
        return makeError(id, ERR.METHOD_NOT_FOUND, `unknown method: ${method}`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return makeError(id, ERR.INTERNAL_ERROR, msg);
  }
}

function makeResult(
  id: string | number | null,
  result: unknown,
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}
function makeError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } };
}
function rpcError(
  id: string | number | null,
  code: number,
  message: string,
) {
  return jsonResponse(makeError(id, code, message));
}
function jsonResponse(body: unknown) {
  return NextResponse.json(body, { headers: CORS_HEADERS });
}
