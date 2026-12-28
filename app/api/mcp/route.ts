/**
 * POST /api/mcp — the HTTP transport for the MCP server.
 * GET  /api/mcp — human-friendly banner for curl/browser.
 *
 * This route is deliberately thin. All MCP protocol logic lives in
 * lib/mcp-dispatch.ts, which is ALSO called in-process by the chat agent
 * (app/api/chat). So this file is the HTTP front door, not the server itself —
 * the server is dispatchMcpRequest().
 *
 * Add to Claude Desktop's config:
 *   {
 *     "mcpServers": {
 *       "mergestory": {
 *         "transport": {
 *           "type": "http",
 *           "url": "https://brag-three.vercel.app/api/mcp"
 *         }
 *       }
 *     }
 *   }
 *
 * No auth. CORS wide open. Safe because:
 *   - Every tool in the dispatcher is read-only.
 *   - Tools only query already-public stories (published=true,
 *     portfolioHidden=false).
 *   - Zero LLM calls on this path — nothing to drain.
 */

import { NextRequest, NextResponse } from "next/server";
import { TOOL_SCHEMAS } from "@/lib/story-tools";
import {
  dispatchMcpRequest,
  makeError,
  MCP_ERR,
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from "@/lib/mcp-dispatch";
import { createLogger, newRequestId } from "@/lib/log";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET() {
  return NextResponse.json(
    {
      name: MCP_SERVER_NAME,
      version: MCP_SERVER_VERSION,
      protocol_version: MCP_PROTOCOL_VERSION,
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
      // Confirms what the architecture diagram shows: /api/chat is a
      // first-party consumer of this very dispatcher.
      consumers: [
        "External MCP clients (Claude Desktop, Cursor, mcp-inspector) over HTTP",
        "The server-side chat agent at /api/chat (in-process)",
      ],
    },
    { headers: CORS_HEADERS },
  );
}

export async function POST(req: NextRequest) {
  const requestId = newRequestId("mcp");
  const log = createLogger("mcp", { request_id: requestId });
  const t0 = Date.now();

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    log.warn("parse_error");
    return jsonResponse(makeError(null, MCP_ERR.PARSE_ERROR, "Invalid JSON"));
  }

  // JSON-RPC 2.0 allows batch requests (an array of request objects).
  if (Array.isArray(payload)) {
    log.info("batch_request", { size: payload.length });
    const results = await Promise.all(
      (payload as JsonRpcRequest[]).map((item) => dispatchMcpRequest(item)),
    );
    log.info("batch_done", { duration_ms: Date.now() - t0 });
    return jsonResponse(results.filter(Boolean) as JsonRpcResponse[]);
  }

  const single = payload as JsonRpcRequest;
  const method = typeof single?.method === "string" ? single.method : "unknown";
  log.info("rpc_call", { method });
  const result = await dispatchMcpRequest(single);
  const isError = result !== null && "error" in result;
  log.info("rpc_done", {
    method,
    is_error: isError,
    duration_ms: Date.now() - t0,
  });
  return jsonResponse(result);
}

function jsonResponse(body: unknown) {
  return NextResponse.json(body, { headers: CORS_HEADERS });
}
