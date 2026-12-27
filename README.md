# brag

> AI turns your GitHub activity into STAR-format interview stories. Sign in, click sync, get interview answers from your own code.

**Status:** 🟡 Day 1 scaffold. [Roadmap → `PLAN.md`](./PLAN.md).

---

## Why this exists

Before every system-design or behavioral interview I have, I need to answer *"tell me about a time you..."* questions. I always freeze — I've shipped dozens of PRs this year and can't remember which one was the right example. `brag` reads my GitHub history, has Claude turn each PR into a STAR-format story, and gives me a searchable brag doc I can pull from in 10 seconds.

This is open source. Fork it and point it at your own GitHub.

## What it does

1. **Sign in with GitHub** (one click — OAuth, read-only scope on your repos).
2. **Sync** — pulls every merged PR you've authored in the last 3 years, across every repo and org.
3. **Generate** — Claude Sonnet reads each PR's title, body, and diff stats, and writes:
   - A **one-line brag** you can paste into your resume
   - A full **STAR-format story** (Situation / Task / Action / Result)
   - Topic **tags** (`perf`, `grpc`, `distributed`, `debugging`, ...)
4. **Browse, search, copy** — filter by tag, language, repo. One click to copy to clipboard.
5. **(Day 2) Prep for a role** — paste a JD, get your top 10 most relevant stories via semantic search.
6. **(Day 2) MCP server** — install in Claude Desktop → *"Give me a story about a perf fix"* → cited STAR answer from your actual history.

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

```mermaid
flowchart LR
    U[User browser] -->|OAuth| GH[GitHub]
    U -->|REST| APP[Next.js app<br/>Vercel]
    APP -->|read-only| GH
    APP -->|SQL| DB[(Postgres + pgvector<br/>Neon)]
    APP -->|LLM| CLAUDE[Anthropic Claude]
    MCP[brag-mcp<br/>Claude Desktop] -->|REST| APP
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
