# Agent handoff — brag

**Current state:** Day 1 scaffold complete. Code written, not yet run (no `pnpm install` yet; no DB; no GitHub OAuth app yet).

## Pick up from here

1. Read `PLAN.md` (short, promise).
2. Read this file.

## What exists

| Area | Status | File |
|---|---|---|
| Next.js app shell | ✅ | `app/layout.tsx`, `app/page.tsx`, `app/globals.css` |
| Dashboard shell + sidebar/nav | ✅ | `app/(dashboard)/layout.tsx` |
| Sync page (client component) | ✅ | `app/(dashboard)/sync/page.tsx` |
| Stories page (server component) | ✅ | `app/(dashboard)/stories/page.tsx` |
| Prep page stub | ✅ | `app/(dashboard)/prep/page.tsx` |
| NextAuth config | ✅ | `lib/auth.ts` |
| Auth route handler | ✅ | `app/api/auth/[...nextauth]/route.ts` |
| Prisma schema | ✅ | `prisma/schema.prisma` |
| Prisma client | ✅ | `lib/db.ts` |
| GitHub ingestion | ✅ | `lib/github.ts` |
| Claude STAR generator | ✅ | `lib/llm.ts` |
| `/api/sync` | ✅ | `app/api/sync/route.ts` |
| `/api/generate` | ✅ | `app/api/generate/route.ts` |
| `/api/stories` | ✅ | `app/api/stories/route.ts` |

## What doesn't exist yet (Day 1 finish-line)

- [ ] `pnpm install` has been run (needs user or next session)
- [ ] GitHub OAuth app created (user does this at github.com/settings/developers)
- [ ] Neon DB created, URL in `.env.local`
- [ ] `pnpm db:push` ran successfully
- [ ] `pnpm dev` loads locally and OAuth login works end-to-end
- [ ] GitHub repo `RishiRewadkar/brag` created and pushed
- [ ] 14 old repos archived
- [ ] Deployed to Vercel

## Key design decisions baked in

- **Full Next.js monolith**, not Python backend. One Vercel deploy.
- **NextAuth v5** (Auth.js). Note the different API from v4.
- **`session: { strategy: "database" }`** — needed so we can read the GitHub access token from the `Account` table in server actions.
- **Scope is `read:user user:email repo`** so we can see private PRs too. Change to `public_repo` if that's a concern.
- **`listMergedPrs` searches issues API** instead of listing repos, because meaningful work often lives in org/upstream repos the user doesn't own (Cisco, SONiC, etc.). For Rishi specifically: his SONiC PRs live under the sonic-net org, not his personal GitHub.
- **LLM output is JSON-mode-ish** — we ask Claude to return bare JSON and strip code fences in `extractJson`. If Claude refuses or wraps weirdly, we throw and let the row stay pending (retry later).
- **Zod validates the LLM output** — type safety at the LLM boundary.

## Known gotchas

- **BigInt in Prisma + JSON**: `contribution.githubId` is `BigInt`. When serializing to JSON in `/api/stories`, we call `.toString()` explicitly on BigInt fields. Next.js will error on raw BigInt serialization otherwise.
- **Dynamic routes**: `app/api/auth/[...nextauth]/route.ts` must export both GET and POST because NextAuth v5 wants both.
- **Prisma binaryTargets**: we include `rhel-openssl-3.0.x` for Vercel's Linux runtime. Don't remove it.
- **Neon pooler vs. direct**: `DATABASE_URL` uses the pooler (works in serverless); `DIRECT_URL` is for migrations (which don't tolerate the pooler).

## Day 2 additions (next session)

- `lib/embed.ts` — call OpenAI embeddings, store as pgvector `vector(1536)` column
- Raw SQL Prisma migration to add `vector` column on `Story`
- `/api/prep` route — embed JD, do cosine similarity search
- `/prep` page UI
- `mcp-server/` — Python `mcp` SDK server with 5 tools:
  - `search_stories(query, k)`
  - `list_recent_stories(days)`
  - `get_story_by_url(pr_url)`
  - `stats()` (total count, breakdown by language, top tags)
  - `recent_activity(days)`
- `vercel.json` with cron `/api/cron/resync` weekly
- MCP Docker image + PyPI publish

## Quick commands

```bash
cd ~/Projects/brag
pnpm install              # first time
pnpm db:push              # after schema changes
pnpm dev                  # localhost:3000

# One-off DB inspect
pnpm db:studio
```

## If something is broken

1. `pnpm install` failures: check Node ≥ 20. `node --version`
2. NextAuth "AUTH_URL mismatch": set `AUTH_URL=http://localhost:3000` in `.env.local`
3. Prisma "P1001 can't reach database": check `DATABASE_URL` sslmode + copy pooler URL from Neon
4. GitHub 401 during sync: your OAuth app probably doesn't have `repo` scope, or the token expired. Sign out + back in.
5. Claude 401: `ANTHROPIC_API_KEY` missing in `.env.local`
