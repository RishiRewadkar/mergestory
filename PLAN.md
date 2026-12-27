# brag — build plan (short version)

**One-liner:** AI turns your GitHub activity into STAR-format interview stories, on demand.

**Status:** Day 1 scaffold.

---

## End goal (Day 2)

1. Public URL (Vercel). I sign in with GitHub, hit "Sync," wait 30s, and see a page of interview-ready stories from my own PRs/commits.
2. I paste a job description, hit "Prep," and get a ranked list of my most relevant stories for *that* role.
3. In Claude Desktop with `brag-mcp` installed I type *"Give me a story about a performance optimization"* and Claude returns a cited STAR answer sourced from my actual GitHub history.
4. `RishiRewadkar/brag` is public, pinned, Loom in README, old repos archived.

## What's in Day 1 MVP (shippable tonight/tomorrow)

- Next.js 15 (App Router) + TypeScript + Tailwind + shadcn/ui scaffold
- NextAuth v5 with GitHub OAuth
- Prisma schema: `User`, `Repository`, `Contribution`, `Story`
- `/api/sync` — pulls your merged PRs from GitHub (last 365 days, across all repos)
- `/api/generate` — for each `Contribution` without a `Story`, call Claude to generate STAR story
- `/stories` page — list, filter by language/tag, copy-to-clipboard
- Deploy to Vercel + Neon

## What's deferred to Day 2

- pgvector semantic search ("concurrency")
- `/prep` page (paste JD → ranked stories)
- Python MCP server + Claude Desktop config
- Weekly cron re-sync
- Public portfolio page
- Loom + README polish

## What I'm NOT building

- LinkedIn import
- Resume parsing
- Multi-tenant / team mode
- Stripe / billing
- Mobile app

## Tech choices (each justified)

| Tech | Why |
|---|---|
| Next.js 15 App Router + TypeScript | One deploy, server components for data-heavy pages, Vercel $0 |
| NextAuth v5 (Auth.js) + GitHub OAuth | GitHub is both the auth source and the data source — one grant |
| Prisma + Neon Postgres | Typed queries, free tier (0.5 GB — plenty for personal use) |
| pgvector (Day 2) | Semantic search on stories without a separate vector DB |
| Upstash Redis | Cache GitHub API responses (5000 req/hr limit), job queue |
| Anthropic Claude Sonnet via `@anthropic-ai/sdk` | STAR summarization + nuanced tone |
| `text-embedding-3-small` via OpenAI | Cheapest good embeddings (~pennies for 1000s of PRs) |
| Octokit | Official GitHub SDK, typed, handles pagination |
| Tailwind + shadcn/ui | Polished UI without CSS |
| Vercel Cron (Day 2) | Weekly auto-resync |
| Python MCP SDK (Day 2) | Claude Desktop integration |

**Hosting cost: $0/month.** LLM cost: ~$0.50 for initial sync of your entire GitHub history.

## Day-by-day acceptance

### Day 1 ✅ when:
- [ ] `pnpm dev` loads landing page
- [ ] "Sign in with GitHub" works end-to-end (OAuth → redirect → DB user created)
- [ ] `/api/sync` pulls my PRs and writes `Contribution` rows
- [ ] `/api/generate` produces at least one `Story` per Contribution
- [ ] `/stories` page renders my stories
- [ ] Deployed to Vercel with public URL
- [ ] Pushed to `RishiRewadkar/brag` on GitHub
- [ ] Old 14 repos archived; brag pinned

### Day 2 ✅ when:
- [ ] Vector embedding generated per story
- [ ] `/prep` page: paste JD → top 10 ranked stories
- [ ] Python MCP server runs and lists tools via `mcp-inspector`
- [ ] Claude Desktop config in README; walkthrough GIF
- [ ] README has architecture Mermaid, Loom link, deploy guide

## What I need from you

1. **GitHub**: `gh auth login` interactively, OR a classic PAT with `repo` + `delete_repo` + `read:user` scopes exported as `GH_TOKEN`
2. **Neon account** (free): sign up at [neon.tech](https://neon.tech) with GitHub OAuth, create a database, copy the `DATABASE_URL`
3. **Anthropic API key**: `ANTHROPIC_API_KEY` env var
4. **OpenAI API key** (only for embeddings, pennies): `OPENAI_API_KEY` env var
5. **Vercel account** (free): deploy via `vercel` CLI or Vercel dashboard

None of 1–5 blocks writing the code right now. 2–4 block running it locally; 5 blocks deploying.

---

**End.**
