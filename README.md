# mergestory

> **An AI agent that turns your merged GitHub PRs into STAR-format interview stories — and publishes a self-updating portfolio.**
> Live demo: **[brag-three.vercel.app/u/rishirewadkarcisco](https://brag-three.vercel.app/u/rishirewadkarcisco)**
> Plain-English docs: **[DOCS.md](./DOCS.md)** (how it works) · **[BUILD.md](./BUILD.md)** (why every design choice) · MCP server: **[mcp-server/](./mcp-server)**

Not a one-shot LLM call. For each merged PR, Claude autonomously picks which of 4 GitHub tools to invoke next (`search_prs`, `get_pr_diff`, `get_pr_reviews`, `get_pr_commits`), inspects the result, and iterates until it has enough context to defend a STAR story. The full tool-use trace is persisted so every story is auditable.

Then comes the trick: **[the MCP server](./mcp-server)** closes the loop. Install it in Claude Desktop and ask natural-language interview questions:

> **You:** "Tell me about a time I debugged a test flake in distributed systems."
>
> **Claude Desktop:** *"Here are 3 PRs from your mergestory portfolio that match — ..."*

---

## Why this exists

Before every system-design or behavioral interview, I need to answer *"tell me about a time you..."* questions. I always freeze — I've shipped dozens of PRs this year and can't remember which one was the right example. `mergestory` solves this three ways:

1. An AI **agent** investigates each merged PR and writes a STAR story (not a template, not a one-shot LLM).
2. The stories get **published to a portfolio page** that updates itself daily.
3. An **MCP server** exposes the same stories to Claude Desktop so you can ask questions in natural language mid-interview-prep.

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
7. **MCP server for Claude Desktop** — `list_stories`, `search_stories`, `get_story` (with agent trace), `match_for_job_description`, `match_for_behavioral_question`. [See mcp-server/README.md](./mcp-server/README.md).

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

One write path, three read surfaces, one shared ranker.

```mermaid
flowchart LR
    Cron[Daily Vercel cron]
    APP[Next.js app on Vercel<br/>/api/public/users/.../stories]
    DB[(Neon Postgres<br/>stories + traces + resume)]
    GH[GitHub REST API<br/>read-only OAuth]
    ClaudeDesktop[Claude Desktop<br/>or Cursor]

    subgraph LoopGroup [AI Agent: tool-use loop · max 8 iterations]
      direction TB
      Agent{{Claude Sonnet}}
      Tools[search_prs<br/>get_pr_diff<br/>get_pr_reviews<br/>list_pr_commits]
      Agent -->|picks next| Tools
      Tools -->|observation| Agent
    end

    subgraph Readers [3 read surfaces · one API · one rankStories]
      direction TB
      HTML[HTML page /u/slug<br/>humans scrolling]
      Playground[In-browser playground<br/>anyone, zero install]
      MCP[mergestory-mcp<br/>MCP server over stdio]
    end

    Cron -->|daily trigger| APP
    APP -->|new merged PR| Agent
    Tools -->|HTTPS| GH
    Agent -->|STAR + trace| DB
    APP -->|SQL| DB

    HTML -->|fetch| APP
    Playground -->|fetch| APP
    MCP -->|fetch| APP
    ClaudeDesktop -.spawns.-> MCP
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
├── mcp-server/                      (Day 2) Python MCP server
└── PLAN.md
```

## Roadmap

See [`PLAN.md`](./PLAN.md).

## License

MIT
