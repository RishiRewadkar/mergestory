#!/bin/bash
# Smoke test: pipe MCP initialize + list_tools + call_tool via JSON-RPC over stdio.
set -euo pipefail

cd "$(dirname "$0")"

INIT='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"0"}}}'
INIT_NOTIF='{"jsonrpc":"2.0","method":"notifications/initialized"}'
LIST='{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
CALL1='{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_stories","arguments":{"limit":2}}}'
CALL2='{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"match_for_behavioral_question","arguments":{"question":"Tell me about a time you debugged a test flake in distributed systems"}}}'

printf '%s\n%s\n%s\n%s\n%s\n' "$INIT" "$INIT_NOTIF" "$LIST" "$CALL1" "$CALL2" | \
  node dist/index.js 2>/tmp/mcp.stderr
echo ""
echo "--- stderr ---"
cat /tmp/mcp.stderr
