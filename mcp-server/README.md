# mergestory-mcp (local stdio variant)

> A Model Context Protocol server that lets Claude Desktop (or any other MCP client) read your AI-written GitHub PR stories from a [mergestory](https://brag-three.vercel.app) portfolio.

> **💡 Recommended path: the hosted MCP server.** Most people should use the **hosted HTTP endpoint** at [`https://brag-three.vercel.app/api/mcp`](https://brag-three.vercel.app/api/mcp) instead of installing this package locally. Add it to Claude Desktop with:
>
> ```json
> {
>   "mcpServers": {
>     "mergestory": {
>       "transport": { "type": "http", "url": "https://brag-three.vercel.app/api/mcp" }
>     }
>   }
> }
> ```
>
> This local stdio variant exists for people who prefer subprocess-based MCP servers, want to run offline against a local mergestory instance, or are learning how to build an MCP server end-to-end. Both expose the exact same 5 tools and hit the same public API.

Install it in Claude Desktop, then ask natural-language interview-prep questions that get answered with your real merged PRs:

> **You:** "Give me a story about a time I debugged a distributed systems bug."
>
> **Claude:** *"Here are three PRs from your mergestory portfolio that match…"*

## Why

[mergestory](https://brag-three.vercel.app) is an AI agent that turns your merged GitHub PRs into STAR-format interview stories. This MCP server is the other side of the loop — so instead of browsing a portfolio page, you can **ask Claude Desktop directly** and get cited answers from your real history. It also exposes the full agent trace for any story, so you can see *how* the story was reasoned about.

## Install

```bash
# From source (for now)
git clone https://github.com/RishiRewadkar/mergestory.git
cd mergestory/mcp-server
pnpm install
pnpm build
```

Then add it to **Claude Desktop** by editing `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "mergestory": {
      "command": "node",
      "args": ["/absolute/path/to/mergestory/mcp-server/dist/index.js"],
      "env": {
        "MERGESTORY_URL": "https://brag-three.vercel.app",
        "MERGESTORY_SLUG": "rishirewadkarcisco"
      }
    }
  }
}
```

Restart Claude Desktop. You'll see a 🔌 icon in the input box — click it and you should see **mergestory** with 5 tools listed.

## Tools

| Tool | What it does |
|---|---|
| `list_stories` | List all stories for a portfolio. Filterable by `tag`, `language`, `repo`, `limit`. |
| `search_stories` | Free-text search across STAR fields + PR titles. |
| `get_story` | Full STAR + the actual agent trace (every tool call the agent made writing it). |
| `match_for_job_description` | Paste a JD, get the top 5 most relevant stories. |
| `match_for_behavioral_question` | Ask "tell me about a time you…", get the top 3 stories with reasoning. |

## Config

Either per-call (via arguments) or via env:

| Env | Default | Notes |
|---|---|---|
| `MERGESTORY_URL` | `https://brag-three.vercel.app` | Base URL of the mergestory deployment. Override if self-hosting. |
| `MERGESTORY_SLUG` | `rishirewadkarcisco` | Public slug on the portfolio to query. Override to point at your own. |

## Use cases

- **Interview prep for a specific role.** "Paste this JD and find my 5 strongest stories for it." → `match_for_job_description`
- **Behavioral practice.** "Give me a 3-minute answer to 'tell me about a conflict with a reviewer.'" → `match_for_behavioral_question`
- **Peek inside the agent.** "Show me how the agent reasoned about PR 22389." → `get_story` returns the full tool-use trace.
- **Topic browse.** "What have I shipped in gRPC land?" → `search_stories { query: "gRPC" }`

## How it works

Transport: **stdio**, standard for Claude Desktop MCP servers.
Backend: calls the public mergestory REST API (`/api/public/users/:slug/stories[/:id]`), no auth needed. CORS is wide open.
Ranking: `match_*` tools use a lightweight keyword-ranking (tag match 3×, PR title match 2×, STAR body 1×). No vector DB required — works out of the box.

## License

MIT
