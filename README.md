# mergestory

> **An AI agent that turns your merged GitHub PRs into STAR-format interview stories — and publishes a self-updating portfolio.**
> Live demo: **[brag-three.vercel.app/u/rishirewadkarcisco](https://brag-three.vercel.app/u/rishirewadkarcisco)**
> Plain-English docs: **[DOCS.md](./DOCS.md)** (how it works) · **[BUILD.md](./BUILD.md)** (why every design choice) · Hosted MCP: **[`/api/mcp`](https://brag-three.vercel.app/api/mcp)**

**Two independent AI agents, two MCP servers, one wire protocol.** Both agents are MCP clients. External Claude Desktop is the third MCP client. One protocol (JSON-RPC 2.0) carries every tool call in the system — the MCP layer is the actual architectural backbone, not a side-channel.

- **Write agent** — for each merged PR, Claude Sonnet autonomously picks which of 4 GitHub tools to invoke next (`get_pr_diff`, `get_pr_reviews`, `list_pr_commits`, `search_related_issues`), inspects the result, and iterates (max 8, avg ~3) until it has enough context to defend a STAR story. The agent **speaks JSON-RPC 2.0 in-process to [`lib/mcp-github-dispatch.ts`](./lib/mcp-github-dispatch.ts)** — a second (internal-only) MCP server holding the privileged GitHub tools. The full tool-use trace is persisted to `Story.agentTrace` so every story is auditable.
- **Live chat agent** — a *second* Claude agent at [`/api/chat`](https://brag-three.vercel.app/api/chat) answers visitor questions on the portfolio. **Speaks JSON-RPC 2.0 in-process to [`lib/mcp-dispatch.ts`](./lib/mcp-dispatch.ts)** — the public stories MCP server. Every `tool_use` and `tool_result` streams back as SSE so visitors literally watch the agent reason. Guarded by a $0.25/day budget cap, 5 questions/hour/IP, and a 24-hour response cache.
- **Two MCP servers.** [`/api/mcp`](https://brag-three.vercel.app/api/mcp) is the **public** hosted MCP server — 8 tools, 3 resources, 3 prompts, speaking JSON-RPC 2.0 over HTTP. Claude Desktop and Cursor users plug it in **by URL** — no npm install. `lib/mcp-github-dispatch.ts` is the **internal** MCP server used only by the write agent (its tools require privileged OAuth tokens, so no HTTP surface).

> **You (in Claude Desktop with `/api/mcp` configured):** "Tell me about a time Rishi debugged a test flake in distributed systems."
>
> **Claude Desktop:** *calls `match_for_behavioral_question` → gets 3 cited stories → writes an answer. Rishi's Anthropic bill spent **$0.00**, because the LLM is yours.*

---

## Why this exists

Before every system-design or behavioral interview, I need to answer *"tell me about a time you..."* questions. I always freeze — I've shipped dozens of PRs this year and can't remember which one was the right example. `mergestory` solves this three ways:

1. A **write agent** investigates each merged PR and writes a STAR story (not a template, not a one-shot LLM).
2. The stories are **published on a portfolio page** that auto-updates daily.
3. A **live chat agent** on the portfolio + a **hosted MCP server** at `/api/mcp` let anyone (including me, mid-interview) query those stories in natural language — from the browser, from Claude Desktop, or from Cursor.

## What it does

1. **Sign in with GitHub** (one click — OAuth, read-only scope on your repos).
2. **Sync** — pulls every merged PR you've authored in the last 3 years, across every linked GitHub identity (personal + work).
3. **Agent writes** — Claude Sonnet runs a tool-use loop per PR (max 8 iterations, ~3 avg) and produces:
   - A **one-line brag** you can paste into your resume
   - A full **STAR-format story** (Situation / Task / Action / Result)
   - Topic **tags** (`perf`, `grpc`, `distributed`, `debugging`, ...)
   - A **persisted trace** of every tool call the agent made
4. **Browse, search, copy** — filter by tag, language, repo. One click to copy to clipboard.
5. **Public portfolio** — `/u/{slug}` page with resume, projects (architecture diagrams), and STAR stories. Auto-updates daily via Vercel Cron.
6. **Resume PDF upload** — Claude reads it natively (no pdf-parse), auto-fills the portfolio.
7. **Live chat on the portfolio** — second Claude agent, SSE-streaming `tool_use`/`tool_result` events, capped at $0.25/day. Visitors watch the agent work.
8. **Hosted MCP server at `/api/mcp`** — JSON-RPC 2.0 over HTTP. Claude Desktop/Cursor plug in by URL. **8 tools** (`list_stories`, `search_stories`, `get_story` with agent trace, `match_for_job_description`, `match_for_behavioral_question`, `list_tags`, `get_portfolio_stats`, `compare_stories`), **3 resources** (`mergestory://portfolio`, `mergestory://stats`, `mergestory://agent-trace/latest`), **3 prompts** (`interview_prep`, `jd_fit`, `screen_for_role`). There's also a second, internal-only MCP server (`lib/mcp-github-dispatch.ts`) exposing 4 privileged GitHub tools — the write agent is an MCP client against it.

## Run locally

```bash
# 1. Install
pnpm install

# 2. Copy env + fill in GitHub OAuth, Anthropic, Neon DB
cp .env.example .env.local

# 3. Push schema to Neon
pnpm db:push

# 4. Dev server
pnpm dev
```

Open http://localhost:3000.

## Required accounts / keys

| Service | Free tier? | What you need |
|---|---|---|
| [Neon](https://neon.tech) | ✅ (0.5 GB Postgres) | `DATABASE_URL` + `DIRECT_URL` |
| [GitHub OAuth App](https://github.com/settings/developers) | ✅ (always free) | `AUTH_GITHUB_ID` + `AUTH_GITHUB_SECRET` |
| [Anthropic](https://console.anthropic.com) | pay-as-you-go | `ANTHROPIC_API_KEY` (~$0.50 for a 200-PR history) |
| [Vercel](https://vercel.com) (deploy only) | ✅ (hobby) | one `vercel` command |

## Architecture

**Two agents, two MCP servers, one wire protocol.** Both agents are MCP clients speaking JSON-RPC 2.0 in-process. The `lib/mcp-dispatch.ts` server is also HTTP-exposed at `/api/mcp` for external Claude Desktop/Cursor. The `lib/mcp-github-dispatch.ts` server stays in-process because it holds privileged GitHub tools. Every tool call in the system flows through MCP — zero code paths bypass it.

```mermaid
flowchart LR
    Cron["Daily Vercel cron"]
    GH["GitHub REST API"]
    Anthropic["Anthropic<br/>Claude Sonnet 5.6"]
    DB[("Neon Postgres<br/>stories · agentTrace<br/>ChatUsage · ChatCache")]
    Visitor["Portfolio visitor<br/>in a browser"]
    MCPClient["Claude Desktop<br/>or Cursor"]

    subgraph BuiltByMe ["★ Hosted on Vercel · what I built"]
      direction TB

      subgraph WritePath ["① WRITE PATH · auth-gated"]
        direction LR
        WriteAgent{{"story-agent<br/>Claude Sonnet · tool-use loop<br/>MCP client · ≤8 iters"}}
        subgraph GithubMcp ["★ GitHub MCP server · in-process only ★"]
          direction TB
          GhDispatcher[["lib/mcp-github-dispatch.ts<br/>JSON-RPC 2.0 · initialize<br/>tools/list · tools/call · ping"]]
          GhTools["4 privileged tools:<br/>get_pr_diff · get_pr_reviews<br/>list_pr_commits · search_related_issues"]
          GhDispatcher -->|"dispatch"| GhTools
        end
        WriteAgent ==>|"tools/call<br/>in-process JSON-RPC"| GhDispatcher
      end

      HTML["HTML page /u/slug<br/>server-rendered · no LLM"]

      subgraph ChatPath ["② CHAT PATH · POST /api/chat · public · capped"]
        direction LR
        ChatAgent{{"chat-agent<br/>Claude Sonnet · tool-use loop<br/>MCP client · SSE · $-cap · 24h cache"}}
      end

      subgraph StoriesMcp ["★ ③ STORIES MCP server · PUBLIC HTTPS + in-process ★"]
        direction TB
        MCPHttp[["GET/POST /api/mcp<br/>HTTP transport · JSON-RPC 2.0<br/>CORS open · no auth · read-only"]]
        MCPDispatcher[["lib/mcp-dispatch.ts<br/>initialize · tools/list · tools/call<br/>resources/list · resources/read<br/>prompts/list · prompts/get · ping"]]
        StoryTools["lib/story-tools.ts<br/>8 tools · list · search · get · 2 matchers<br/>list_tags · portfolio_stats · compare"]
        Resources["3 resources<br/>mergestory://portfolio<br/>mergestory://stats<br/>mergestory://agent-trace/latest"]
        Prompts["3 prompts<br/>interview_prep<br/>jd_fit<br/>screen_for_role"]
        MCPHttp -->|"parse JSON-RPC"| MCPDispatcher
        MCPDispatcher --> StoryTools
        MCPDispatcher --> Resources
        MCPDispatcher --> Prompts
      end

      ChatAgent ==>|"tools/call · in-process JSON-RPC"| MCPDispatcher
    end

    Cron ==>|"trigger daily"| WriteAgent
    GhTools -->|"HTTPS"| GH
    WriteAgent -->|"LLM"| Anthropic
    WriteAgent -->|"STAR + trace"| DB

    HTML -->|"SQL"| DB
    StoryTools -->|"SQL"| DB
    ChatAgent -->|"LLM"| Anthropic

    Visitor -->|"GET HTML"| HTML
    Visitor -->|"POST question<br/>SSE stream back"| ChatAgent
    MCPClient ==>|"JSON-RPC over HTTPS<br/>plug in by URL · no install"| MCPHttp

    classDef agent fill:#d1fae5,stroke:#047857,stroke-width:2.5px,color:#064e3b
    classDef tools fill:#ecfdf5,stroke:#10b981,stroke-width:1.5px,color:#064e3b
    classDef mcp fill:#fef3c7,stroke:#d97706,stroke-width:3px,color:#78350f
    classDef surface fill:#dbeafe,stroke:#1d4ed8,stroke-width:1.5px,color:#1e3a8a
    classDef store fill:#fde68a,stroke:#f59e0b,stroke-width:1.5px,color:#78350f
    classDef external fill:#f3f4f6,stroke:#6b7280,stroke-width:1px,color:#374151
    class WriteAgent agent
    class ChatAgent agent
    class MCPHttp mcp
    class MCPDispatcher mcp
    class GhDispatcher mcp
    class StoryTools tools
    class GhTools tools
    class Resources tools
    class Prompts tools
    class HTML surface
    class DB store
    class Cron external
    class GH external
    class Anthropic external
    class Visitor external
    class MCPClient external
```

## Tech stack

See [`PLAN.md`](./PLAN.md) for the full justification. Short version:

- **Next.js 15 App Router + TypeScript** — one deploy, server components for fast data pages
- **NextAuth v5 (Auth.js) + GitHub OAuth** — GitHub is both the login and the data source
- **Prisma + Neon Postgres + pgvector** — typed queries, free tier, semantic search
- **Anthropic Claude** — STAR summarization with stricter factuality rules
- **Tailwind + shadcn/ui** — polished UI without CSS

## Repo layout

```
brag/
├── app/
│   ├── page.tsx                     Landing / sign-in
│   ├── (dashboard)/
│   │   ├── stories/                 Your generated stories
│   │   ├── sync/                    Pull PRs + generate
│   │   └── prep/                    (Day 2) Match stories to a JD
│   └── api/
│       ├── auth/[...nextauth]/      OAuth handler
│       ├── sync/                    Pull GitHub → DB
│       ├── generate/                DB → Claude → stories
│       └── stories/                 List w/ filters
├── lib/
│   ├── auth.ts                      NextAuth config
│   ├── db.ts                        Prisma client
│   ├── github.ts                    Octokit helpers
│   └── llm.ts                       Claude STAR prompt + parser
├── prisma/schema.prisma             DB schema
└── PLAN.md
```

## Roadmap

See [`PLAN.md`](./PLAN.md).

## License

MIT
