/**
 * Legacy home of the write-agent's GitHub tool handlers.
 *
 * As of the MCP-backbone refactor, the actual tool schemas, execution, and
 * JSON-RPC dispatch all live in `lib/mcp-github-dispatch.ts`. The write agent
 * is now an MCP client that speaks JSON-RPC 2.0 to that dispatcher
 * in-process, mirroring the chat agent's relationship with the stories MCP
 * server.
 *
 * This file is kept only for the shared `AgentTraceEntry` type, which is
 * persisted on `Story.agentTrace` and read by the UI. Moving it to the
 * dispatcher would couple the UI to MCP internals; better to keep the
 * trace shape here as a lightweight contract.
 */

export type AgentTraceEntry =
  | { step: number; type: "thought"; text: string }
  | {
      step: number;
      type: "tool_use";
      name: string;
      input: Record<string, unknown>;
      durationMs?: number;
    }
  | {
      step: number;
      type: "tool_result";
      name: string;
      output: string;
      error?: string;
    }
  | { step: number; type: "answer"; oneLiner: string };
