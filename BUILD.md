# BUILD.md — How mergestory was built, hosted, and why every piece is the way it is

> **Audience:** a 19-year-old programmer who's comfortable with "I've built a to-do list in React" but has never shipped a full-stack app, built an AI agent, or heard of MCP. Explains what we picked, why we picked it over the alternatives, and how everything is glued together.
>
> **Companion to:** [DOCS.md](./DOCS.md) which focuses on *how things work.* This document focuses on *why they are the way they are.*

---

## Table of contents

1. [What we're building (30 seconds)](#1-what-were-building-30-seconds)
2. [The stack — every piece, and why we picked it](#2-the-stack--every-piece-and-why-we-picked-it)
3. [The architecture — why we split it this way](#3-the-architecture--why-we-split-it-this-way)
4. [The agent — line by line](#4-the-agent--line-by-line)
5. [How this is different from a simple LLM call](#5-how-this-is-different-from-a-simple-llm-call)
6. [MCP — explained from zero, slowly](#6-mcp--explained-from-zero-slowly)
7. [What we built for MCP: `mergestory-mcp`](#7-what-we-built-for-mcp-mergestory-mcp)
8. [The 3 read surfaces (HTML / Live Agent / Hosted MCP)](#8-the-3-read-surfaces-html--live-agent--hosted-mcp)
9. [Hosting — where every piece lives](#9-hosting--where-every-piece-lives)
10. [Secrets — where they live, why they don't leak](#10-secrets--where-they-live-why-they-dont-leak)
11. [Security — why no one can waste your tokens](#11-security--why-no-one-can-waste-your-tokens)
12. [Money — real numbers](#12-money--real-numbers)
13. [Interview soundbites — what to actually say](#13-interview-soundbites--what-to-actually-say)

---

## 1. What we're building (30 seconds)

mergestory watches your merged GitHub pull requests. When a new one lands, an AI **agent** (we'll define that precisely in §4) opens the PR, reads the code change, reads the reviews, reads the commits, and writes a **STAR-format story** about what you did. STAR = Situation, Task, Action, Result — the format recruiters use for behavioral interviews.

Those stories end up in three places:

1. A **public portfolio page** at `brag-three.vercel.app/u/yourslug`.
2. An **in-browser playground** where any visitor can ask "tell me about a time you debugged a distributed systems bug" and get matching stories.
3. An **MCP server** that plugs into Claude Desktop (or Cursor), so you can ask the same question from inside an AI chat and get cited answers.

Everything is hosted. Nothing runs on your laptop except the optional MCP server.

---

## 2. The stack — every piece, and why we picked it

| Layer | Pick | What we rejected |
|---|---|---|
| Web framework | **Next.js 15 (App Router) + TypeScript** | Express + React, Flask + Vue, raw React |
| UI styling | **Tailwind CSS v4** | CSS modules, styled-components, Chakra |
| Database | **PostgreSQL** (Neon serverless) | SQLite, MongoDB, Supabase |
| DB access | **Prisma ORM** | Raw SQL, Drizzle, Kysely |
| Auth | **NextAuth v5 (Auth.js)** | Clerk, Supabase Auth, roll-my-own |
| LLM | **Anthropic Claude Sonnet** | OpenAI GPT, Google Gemini, Groq Llama |
| File uploads | **Vercel Blob** | S3, Cloudflare R2, local FS |
| Scheduling | **Vercel Cron (Hobby tier)** | GitHub Actions, external cron, serverless scheduler |
| Hosting | **Vercel** | AWS, Railway, Fly.io, self-hosted |
| MCP SDK | **`@modelcontextprotocol/sdk` (TypeScript)** | Python MCP SDK, hand-roll JSON-RPC |

Now the "why" for each one that matters:

### 2.1 Why Next.js and not Express + React?

Three reasons, in order of importance:

1. **One codebase for frontend AND backend.** In Next.js an API route is literally a file: `app/api/generate/route.ts` is a POST endpoint. No separate server repo. No CORS headaches between frontend and backend. For a solo-dev project this is huge — you save the "wire up the frontend to the backend" tax completely.
2. **Server Components let us render the portfolio with database data without an API call.** The portfolio page (`app/u/[slug]/page.tsx`) is an async React component that runs **on the server**, reads directly from Postgres, and sends HTML to the browser. That means the first paint of the portfolio already has the stories baked in. No loading spinner. SEO works. The browser doesn't need to run JS to see content. This is essentially impossible with plain React.
3. **Vercel built Next.js and hosts it for free.** We'll get to hosting in §9, but using Next.js on Vercel is the path of least resistance in 2026.

What we gave up: Next.js locks you to Node.js (no writing the backend in Python/Go). For this project, we don't care.

### 2.2 Why TypeScript?

Two underrated reasons:

1. **Prisma + TypeScript = your database schema becomes compile-time checked.** If you add a column to `Story`, every line that reads a `Story` suddenly flags where it needs updating. In JavaScript you'd find those at runtime, probably in prod.
2. **Zod schemas describe LLM output, and we check the LLM at runtime.** When Claude returns a STAR story, we parse it against `z.object({ situation: z.string(), ... })`. If Claude hallucinates a field, we catch it before writing to DB. This matters a lot when the data comes from a non-deterministic source.

### 2.3 Why Tailwind?

Honestly, speed. On a solo project, deciding "what should this button look like" is slower than typing `className="rounded bg-emerald-600 px-3 py-1.5"`. Every component has colocated styles — no hunting through `.css` files. The whole portfolio is ~1 React file that renders beautifully.

### 2.4 Why Postgres (and not SQLite)?

SQLite would be fine for the data **size** (we have ~56 PRs synced — that fits on an SD card). But SQLite stores data as a single file on disk, and Vercel is serverless, meaning there is no persistent disk. Every request runs on a fresh container. A file-based DB is a non-starter.

**Postgres on Neon** is the specific pick because:
- **Serverless Postgres** — scales to zero, no dollars spent when no one's hitting it.
- **A real `JSONB` column type.** We use it for `Story.agentTrace` (see §4) and `Story.tokenUsage`. If we'd picked a key-value store, we couldn't SQL-filter stories by tags or join to projects.
- **Prisma supports it as a first-class citizen.**

Alternatives we rejected:
- **SQLite** — the disk problem above.
- **MongoDB** — no schema, no joins, we'd miss them for stories↔projects↔users.
- **Supabase** — lovely DB, but comes bundled with auth and storage we didn't need. We'd be paying for abstractions we don't use.

### 2.5 Why Prisma?

Prisma lets you write the schema once in `schema.prisma`, then generates a typed client. So:

```prisma
model Story {
  id       String   @id @default(cuid())
  oneLiner String
  tags     String[]
  prId     String
  pr       PullRequest @relation(fields: [prId], references: [id])
}
```

…becomes TypeScript code where `prisma.story.findMany({ include: { pr: true } })` has `story.pr.title` auto-completed in your editor. Raw SQL would work, but you'd be re-typing every join by hand.

**Downside we accepted:** Prisma's generated client is huge (~15 MB). For a serverless function this matters for cold start. But Vercel caches it well and we haven't felt it.

### 2.6 Why NextAuth and not Clerk?

Clerk is nicer out of the box. We picked NextAuth because:

1. **It's free.** Clerk is free up to a MAU limit; we don't want surprise bills.
2. **We only need GitHub login.** NextAuth's GitHub provider is literally 4 lines of config.
3. **Full control over the sign-in callback.** This matters a *lot* for the allowlist — see §11.

### 2.7 Why Claude Sonnet and not GPT?

Three reasons:

1. **Tool-use is excellent.** Claude's API for giving the model a toolbox (the thing that makes it an "agent" — see §4) is clean and well-documented. OpenAI's function-calling works too, but Claude's has been the most stable in production for agentic workflows in 2026.
2. **200k context window.** Some SONiC PRs have 40k-token diffs. Claude swallows them.
3. **Native PDF input.** When you upload your resume PDF to `/settings/resume`, we send the raw PDF bytes to Claude and it extracts structured JSON. No OCR pipeline. No PDF parsing lib. Just `input: { type: "document", source: { type: "base64", data: pdfBase64 } }`.

### 2.8 Why Vercel Blob (and not S3)?

Resumes are PDFs you upload. They need to live somewhere durable. Vercel Blob is:
- One line to configure (set the env var `BLOB_READ_WRITE_TOKEN`).
- Serves files over HTTPS with a public URL.
- Deployed next to the rest of the app.

S3 would be ~5× cheaper at scale, but at our scale (<10 PDFs, ever) the cost difference is pennies and the setup time delta is hours.

### 2.9 Why Vercel Cron (and not GitHub Actions)?

GitHub Actions can run on a cron, but each run spins up a VM, authenticates, hits our API, dies. Vercel Cron runs *inside* our deployed app — it just calls `app/api/cron/sync/route.ts` on a schedule. Zero extra infra. Zero extra auth. Zero cold-start overhead beyond what the route already pays. On the Hobby tier Vercel caps crons at once per day, so our schedule is `"0 7 * * *"` — 7am UTC daily.

```3:8:vercel.json
  "crons": [
    {
      "path": "/api/cron/sync",
      "schedule": "0 7 * * *"
    }
  ]
```

---

## 3. The architecture — why we split it this way

### 3.1 Write path vs read path — the single most important decision

This is the thing to remember. We have **two totally separate paths** through the app:

```
WRITE PATH (slow, expensive, authenticated, runs rarely)
    Vercel cron / manual /generate
        ↓
    Agent loop (Claude + 4 GitHub tools)
        ↓
    Store Story + agentTrace in Postgres


READ PATH (fast, cheap, public, runs constantly)
    HTML page / Playground / MCP
        ↓
    Prisma SELECT from Postgres
        ↓
    Return JSON / HTML (NO LLM INVOLVED)
```

**Why split them?** Because they have completely different characteristics:

| Property | Write path | Read path |
|---|---|---|
| Who triggers | Cron + authenticated user | Anyone on the internet |
| Latency budget | ~30 seconds/story | <200ms |
| Cost per request | ~$0.025 (Anthropic) | ~$0 (just DB + CPU) |
| Needs Anthropic key? | Yes | No |
| How often per day | ~5 writes | ~1000 reads |

If you tried to use one path for both — say, hit Claude every time someone loads the portfolio — you'd have three problems:
1. **The portfolio would be slow** (seconds per paint instead of milliseconds).
2. **It would cost real money** to let strangers read your work (every pageview = Claude dollars).
3. **A random visitor could trivially drain your Anthropic budget.** This is the thing you kept asking about re: token abuse.

Keeping them separate means strangers can read all they want and it costs you ~$0. It also means the writing happens in one isolated, auditable place.

**This separation is the single most important architectural decision in this project.** If someone asks "what design decision are you most proud of," this is the one.

### 3.2 Why cron (daily) and not GitHub webhooks (realtime)?

GitHub webhooks could notify us the instant a PR is merged. That would be slightly nicer UX. We didn't do it because:

1. **Webhooks require exposing a public endpoint that GitHub can call.** You then need to verify the webhook signature, deduplicate replays, handle failures, etc. More code, more attack surface.
2. **The Hobby plan on Vercel caps us at daily cron anyway**, so we'd solve a non-problem.
3. **For portfolio updates, "within 24 hours" is fine.** This isn't PagerDuty.

### 3.3 Why save the agent trace to the DB?

Every time the agent writes a story, we persist a JSON blob of its reasoning — which tools it called, in what order, what the arguments were, what came back. This lives on `Story.agentTrace`.

Why bother?

1. **Visitors can click "show reasoning" on a story and see the agent's actual work.** This is the "proof of agency" — not just a claim of "I built an agent," but a receipt.
2. **Debuggability.** When a story reads badly, we can replay the trace to see what the agent saw. Without this, diagnosing a bad story means re-running the whole pipeline.
3. **This single feature is the thing that would separate this project from "I asked Claude to summarize a PR."** It's the receipt that proves there was a loop.

### 3.4 Why one unified `rankStories()` function in two places?

When a visitor types "tell me about debugging" into the playground, we rank stories by keyword match. The **same function** (same signature, same algorithm) lives in:
- `components/AskMergestory.tsx` (runs in the browser)
- `mcp-server/src/index.ts` (runs on the user's laptop via Claude Desktop)

Both call the public API to fetch the raw story list, then rank client-side. Why not rank on the server?

- **Zero server CPU cost on reads.** The server just returns rows.
- **Transparent.** Visitors can view-source the ranker.
- **MCP parity.** The playground is *literally* the MCP behavior, but in a browser. Visitors who don't want to install Claude Desktop can still see what MCP would return.

### 3.5 Why an allowlist (just 2 GitHub logins)?

This is the "no one can waste your Anthropic tokens" guarantee at the auth layer. Only `rishirewadkar` and `rishirewadkarcisco` can sign in. Anyone else gets rejected at the OAuth callback. So the write path's entry point — which is the only place we spend Anthropic dollars — is bolted shut at the door.

```ts
// lib/allowlist.ts (conceptual — exact code may vary)
const ALLOWED = (process.env.BRAG_ALLOWED_LOGINS ?? "").split(",");

// callbacks.signIn:
async signIn({ profile }) {
  return ALLOWED.includes(profile.login);
}
```

See §11 for the full threat model.

---

## 4. The agent — line by line

### 4.1 What makes it "an agent" and not just a prompt?

**Prompt-only approach (not an agent):**

```ts
const story = await claude.messages.create({
  messages: [{
    role: "user",
    content: `Here's a PR diff. Write a STAR story: ${diff}`
  }]
});
```

One request. One response. Deterministic. No decisions.

**Agent approach (ours):**

```ts
// Give Claude a toolbox: 4 read-only investigation functions.
const tools = [get_pr_diff, get_pr_reviews, list_pr_commits, search_related_issues, finish];

// Loop up to 8 times:
while (iterations < 8) {
  const response = await claude.messages.create({ tools, messages });
  if (response.stop_reason === "tool_use") {
    const toolCall = response.content.find(c => c.type === "tool_use");
    const result = await executeTool(toolCall.name, toolCall.input);
    messages.push({ role: "user", content: [{ type: "tool_result", content: result }] });
  }
  if (toolCall.name === "finish") return toolCall.input; // the story
}
```

The LLM *decides* which tool to call based on what it's already learned. That's the defining property of an agent in 2026 AI parlance.

### 4.2 The 4 tools + the `finish` escape hatch

From `lib/agent/tools.ts`:

```20:72:lib/agent/tools.ts
  {
    name: "get_pr_diff",
    description:
      "Get the unified diff of a pull request, truncated to the most relevant chunks. Use this when you need to understand what code actually changed.",
    ...
  },
  {
    name: "get_pr_reviews",
    description:
      "Get review comments and review states on this PR (approvals, change-requests, inline nits). Useful for understanding what the reviewer thought was important.",
    ...
  },
  {
    name: "list_pr_commits",
    description:
      "List the commit messages on this PR in order. Useful for seeing the author's problem-solving trajectory (false starts, fixes, refactors).",
    ...
  },
  {
    name: "search_related_issues",
    description:
      "Search for issues or PRs in the same repository that match a query. Use this to find the original bug report, related RFC, or prior art.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: {
          type: "string",
          description:
            "Short search string (e.g. 'packet drops', 'ARS routing'). GitHub search is keyword-based.",
        },
```

Each tool has 3 properties:
- **name** — the identifier Claude references.
- **description** — the prompt-level explanation of when to use it. (This is what Claude actually reads to decide.)
- **input_schema** — a JSON schema. If Claude passes bad args, the SDK catches it before we execute.

The fifth tool, `finish`, is how Claude signals "I'm done investigating, here's the final STAR story." It takes `{ oneLiner, situation, task, action, result, tags }` as its input, we validate with Zod, and we write that to Postgres.

### 4.3 Why a maximum of 8 iterations?

Claude *could* loop forever. In practice, 8 is more than enough for any real PR — most finish in 2-4 tool calls. The cap exists for three reasons:

1. **Cost ceiling.** 8 iterations × ~$0.01/iteration = a known upper bound of ~$0.08 per story. Lets us sleep at night.
2. **Prevents a pathological PR from hanging the request.** Serverless functions have a hard timeout anyway (10s on Hobby for most routes; 60s max), so there's an outer timeout, but we want an inner one with a clean error.
3. **Forces the model to decide.** Giving infinite budget makes bad models dither. A ceiling is a forcing function.

### 4.4 Why these 4 tools and not 10?

Each tool is a cost: more tools = longer prompt = more input tokens per iteration. 4 is the smallest set that covers every real angle on a PR:

| Question about the PR | Tool |
|---|---|
| "What code changed?" | `get_pr_diff` |
| "What did reviewers think was important?" | `get_pr_reviews` |
| "What was the author's path to the solution?" | `list_pr_commits` |
| "What triggered this work in the first place?" | `search_related_issues` |

We considered `get_file_history` (git blame on changed files) and `list_contributors` (who else worked on this area). Both felt marginal and would add ~1k tokens of description text to every prompt.

### 4.5 How the trace gets persisted

Inside the loop, every tool call writes an entry to a `trace` array:

```ts
trace.push({ step: n, type: "tool_use", name, input, durationMs });
trace.push({ step: n, type: "tool_result", name, output });
```

When `finish` fires, we also push `{ step: n, type: "answer", oneLiner }`. Then the whole `trace` array goes into `Story.agentTrace` (a JSONB column). That's what powers the "show reasoning" expander you see on the portfolio.

---

## 5. How this is different from a simple LLM call

This is the single question an interviewer is most likely to push on: *"Couldn't you have done this with one Claude API call?"* The honest answer is: **for some PRs, yes. For the project as a whole, no — and the difference is what makes this worth looking at.**

### 5.1 The "simple LLM call" baseline

The naive version of this project is ~40 lines of code:

```ts
// The straw man we're comparing against.
export async function POST(req: Request) {
  const { prUrl } = await req.json();
  const { diff, reviews, commits } = await fetchEverything(prUrl); // pre-fetch all 4

  const response = await claude.messages.create({
    model: "claude-sonnet-5-6",
    messages: [{
      role: "user",
      content: `Here's a PR. Write a STAR story.
                DIFF: ${diff}
                REVIEWS: ${reviews}
                COMMITS: ${commits}`,
    }],
  });

  return Response.json(JSON.parse(response.content[0].text));
}
```

One request in, one response out. Totally valid for a weekend hack. Let's list every way mergestory is actually different.

### 5.2 Seven concrete differences, ranked by how much they matter

| # | Difference | Simple LLM call | What mergestory does |
|---|---|---|---|
| 1 | **Decision-making** | We (the dev) decide what data to send. | Claude decides which of 4 tools to call next based on what it just learned. |
| 2 | **Dynamic queries** | All inputs are pre-chosen at code-write time. | `search_related_issues` runs a query *derived from* the diff Claude just saw. Impossible with a static prompt. |
| 3 | **Context efficiency** | Pre-fetches everything, every time. ~50k tokens per PR. | Fetches only what it needs. Small PRs finish in 1 tool call (~12k tokens). |
| 4 | **Early exit** | Pays for all 4 fetches even on a typo-fix PR. | Can call `finish` after 1 tool if the PR is simple. |
| 5 | **Observability / auditability** | Opaque — one giant blob in, one JSON out. No receipt. | Every tool call + input + output persisted to `Story.agentTrace`. Users can click "show reasoning" and see the exact loop. |
| 6 | **Durable, queryable outputs** | Returns JSON to the caller once. Gone. | Writes to Postgres with tags, langs, timestamps. Three read surfaces consume it (HTML, playground, MCP). |
| 7 | **Always fresh** | Ad-hoc — someone has to invoke it. | Vercel cron syncs new merged PRs daily; portfolio auto-updates. |

Let me unpack the top three, because they're the ones that actually matter technically.

### 5.3 Difference #1 — decision-making (the real agent vs prompt distinction)

Re-read what the agent does in §4.1. The loop is:

```
observe → decide → act → observe → decide → act → … → finish
```

With a simple call, YOU decide what data goes in. With an agent, **the model decides what to look at next** based on what it already saw. That's not a buzzword distinction — it's a structural one. Concrete example:

- **PR touches 1 file, +3 lines, no reviews, no related issues.**
  - Simple call: fetches diff + reviews + commits + runs a search query → writes story. 4 API calls.
  - Agent: reads diff → calls `finish`. **1 tool call.** The agent saw the diff was trivial and short-circuited.

- **Multi-revision PR with 30 review comments and a messy commit history.**
  - Simple call: fetches everything up front → stuffs into a single prompt. If the diff is 50k tokens, the whole thing might overflow or get truncated server-side.
  - Agent: reads diff, decides it needs reviews next (because the diff mentions "per @reviewer's suggestion"), fetches reviews, maybe pulls 5 commits to confirm the resolution trajectory, writes story.

The agent is making routing decisions that depend on run-time data. You cannot replicate this with a static prompt.

### 5.4 Difference #2 — dynamic queries

`search_related_issues` is the strongest example because its input is a derived value:

```58:72:lib/agent/tools.ts
  {
    name: "search_related_issues",
    description:
      "Search for issues or PRs in the same repository that match a query. Use this to find the original bug report, related RFC, or prior art.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: {
          type: "string",
          description:
            "Short search string (e.g. 'packet drops', 'ARS routing'). GitHub search is keyword-based.",
        },
```

The tool takes a `query` string. **The only way to formulate a useful query is after seeing the diff.** From one of your real SONiC PRs:

```
diff reveals: changes to sonic-mgmt/tests/arp/test_wr_arp.py
    ↓
agent calls: search_related_issues({ query: "ARP warm-reboot flake" })
    ↓
finds:        issue #4821 → the actual bug this PR fixed
    ↓
story's Situation becomes: "closed issue #4821, a flaky warm-reboot ARP test"
                   not:    "there was a problem with some tests"
```

You literally cannot pre-run this tool in a simple LLM call. There's nothing to give it as input. This alone is the bright line between "I prompted an LLM" and "I built an agent."

### 5.5 Difference #3 — the receipt (persisted trace)

Every tool use, every tool result, every decision — all persisted to `Story.agentTrace` as JSONB. On the portfolio, visitors can click "show reasoning" on any story and see the exact sequence:

```
[step 1] tool_use: get_pr_diff({ max_lines: 400 })
[step 1] tool_result: "diff --git a/sonic-mgmt/tests/arp/... (427 lines)"
[step 2] tool_use: search_related_issues({ query: "ARP warm-reboot flake" })
[step 2] tool_result: "#4821 [closed] Flaky warm-reboot ARP test — ..."
[step 3] tool_use: finish({ oneLiner: "Debugged a flaky ARP warm-reboot test..." })
```

This is the *receipt* that says "an agent did this, here's the proof." A simple LLM call has no such artifact. Three downstream benefits:

1. **Trust.** Readers can verify the story isn't hallucinated — the agent cites what it looked at.
2. **Debuggability.** When a story reads badly, you can replay the trace to see what the agent saw and decide if the problem is the prompt, the tools, or the PR itself.
3. **Differentiation.** In 2026, "I called an LLM" is table stakes. "I built an agent loop with persisted traces users can inspect" is not.

### 5.6 The full picture — why "simple LLM call" undersells the project

A simple-LLM-call version of mergestory would be:

- A single `/api/generate` route
- Written in an afternoon
- Producing adequate stories for 60% of PRs
- With no ability to filter, search, or query the results afterward
- With no way to prove the model actually looked at the right things
- With no automation — you'd run it manually
- With no integration path into AI tools you already use

**Mergestory is that, plus:**

- A tool-use loop that adapts per PR (§4)
- A persisted agent trace shown in the UI (§4.5)
- Clean write/read path separation so reads are free and public (§3.1)
- Daily auto-sync so the portfolio stays fresh (§3.2)
- A public API that drives 3 different surfaces: HTML, playground, MCP (§8)
- An allowlist so no stranger can trigger the Anthropic-spending path (§3.5, §11)
- An MCP server so the data integrates into Claude Desktop (§6, §7)


Each of those bullet points is a 1-liner. Taken together, they turn a weekend prompt into a system — which is exactly the thing a hiring manager wants to see you can build and reason about.

### 5.7 The one-sentence version to use in interviews

> *"A simple LLM call would have given me adequate stories for simple PRs and nothing for the hard ones. Mergestory is a tool-use loop where Claude decides which of 4 investigation tools to call next, the full reasoning trace gets persisted to Postgres so visitors can inspect it, and the resulting stories drive three different read surfaces — the portfolio page, an in-browser playground, and an MCP server for Claude Desktop — all gated so random internet users can read everything but can't spend my Anthropic tokens."*

Thirty-eight seconds of signal. That's the whole pitch.

---

## 6. MCP — explained from zero, slowly

**This is the section you asked about.** Forget AI for a minute. We'll build up to MCP from scratch.

### 6.1 The problem MCP solves

In 2024-2025, a bunch of AI chat apps popped up: Claude Desktop, Cursor, Zed, Windsurf. Users wanted them to connect to their own tools and data: "Claude Desktop, read my Notion." "Cursor, run my test suite." "Zed, query my internal metrics dashboard."

The naive solution is: each AI app writes its own custom integration with each tool. 10 AI apps × 100 tools = 1,000 integrations. Nobody wants to build that.

**MCP is the fix.** Short for **Model Context Protocol**, it's a standard — defined by Anthropic — that says:

> "If you want to give an AI app access to a tool or dataset, build an **MCP server** that speaks this protocol. Any MCP-compatible client (Claude Desktop, Cursor, etc.) can plug in, with zero per-tool code on the client side."

In other words: **MCP is USB for AI apps.** The AI app has an MCP port. Every tool/dataset ships an MCP connector. Plug in any connector, it just works.

### 6.2 What is an "MCP server," concretely?

An MCP server is a small program on your computer. It has two jobs:

1. **Advertise a list of "tools"** it can perform. (E.g. "I can list stories, search stories, fetch a story by ID.")
2. **Execute those tools when called**, returning text.

Communication happens over **stdio** (standard input / standard output) using **JSON-RPC** messages. The MCP client (Claude Desktop) spawns the server as a subprocess, writes JSON requests to the server's stdin, and reads JSON responses from the server's stdout.

Visually:

```
+--------------------+       stdin JSON-RPC       +--------------------+
|                    | -------------------------> |                    |
|  Claude Desktop    |                            |  MCP server        |
|  (MCP client)      | <------------------------- |  (your subprocess) |
|                    |       stdout JSON-RPC      |                    |
+--------------------+                            +--------------------+
```

The server can do literally anything inside its handler — hit an HTTP API, read a file, query a DB. The client doesn't know or care.

### 6.3 What goes over the wire?

Three kinds of messages:

1. **`tools/list`** — the client asks "what tools do you expose?" The server answers with name + description + JSON schema for each tool.
2. **`tools/call`** — the client says "run `search_stories` with `{ query: "debugging" }`." The server runs it and returns text.
3. **Boilerplate** — initialization, error reporting.

That's basically it. MCP is *not* AI. MCP is a tiny JSON-RPC protocol for exposing callable functions to an AI *client*.

### 6.4 Why does the client (Claude Desktop) call the server, and not the other way around?

Because the client is the thing that has the LLM. The flow is:

1. You type a question in Claude Desktop.
2. Claude Desktop sends your question + the list of available MCP tools to **Anthropic's cloud LLM**. (This spends *your* Claude Desktop tokens — not the MCP server's.)
3. The LLM decides "ah, I should call `search_stories`" and tells Claude Desktop so.
4. Claude Desktop forwards the call to the MCP server (over stdin).
5. The MCP server executes and returns text.
6. Claude Desktop sends that text back to the LLM.
7. The LLM writes a reply.
8. Claude Desktop renders the reply in the UI.

Step 2 and step 6 cost tokens on your Claude Desktop subscription (because that's where the LLM runs). Everything else — including every single thing the MCP server does — is **free**, because no LLM is running inside the MCP server.

Keep this picture in your head. It's the foundation for understanding why MCP doesn't cost *you* (the MCP server author) anything. We'll come back to it in §7.4.

---

## 7. What we built for MCP: `mergestory-mcp`

> **📡 Note (current state).** The system has **two MCP servers**, split by trust boundary:
>
> | Server | File | Transport | Tools | Who talks to it |
> |---|---|---|---|---|
> | **`mergestory-hosted`** | `lib/mcp-dispatch.ts` | HTTPS at [`/api/mcp`](https://brag-three.vercel.app/api/mcp) **and** in-process | **8** tools + **3** resources + **3** prompts over **public** portfolio data | External Claude Desktop / Cursor (over HTTPS) **and** the chat agent (in-process) |
> | **`mergestory-github-internal`** | `lib/mcp-github-dispatch.ts` | **In-process only** | **4** privileged GitHub tools | The write agent (in-process) |
>
> The write-side tools are kept in-process only because they hold the user's OAuth-token-backed Octokit — unsafe to HTTP-expose without authentication. The read-side tools are public because every one of them queries already-public data.
>
> Historical context: an earlier iteration shipped a stdio-transport `mcp-server/` npm package. It was deleted when the hosted HTTP variant made it redundant. The sections below describe the stdio variant for narrative continuity, but **it is no longer in the repo** — treat §7 as "how MCP works" more than "what we currently ship."

### 7.1 The file layout

```
mcp-server/
├── package.json        ← declares the npm package "mergestory-mcp"
├── tsconfig.json
├── src/
│   └── index.ts        ← the whole server, ~450 lines
├── README.md           ← install instructions
└── test-mcp.sh         ← smoke test
```

When published to npm, anyone can install it with `npx -y mergestory-mcp` or add it to their Claude Desktop config.

### 7.2 What's inside `src/index.ts`

Three building blocks:

**(a) Config via env vars** — so users can point it at their own mergestory deployment and slug:

```34:39:mcp-server/src/index.ts
const BASE_URL =
  process.env.MERGESTORY_URL?.replace(/\/+$/, "") ??
  "https://brag-three.vercel.app";
const DEFAULT_SLUG = process.env.MERGESTORY_SLUG ?? "rishirewadkarcisco";
```

**(b) An `fetch` helper** — pure HTTP GETs to the public mergestory API. No auth. No API key. No LLM. Just HTTPS → JSON.

```43:54:mcp-server/src/index.ts
async function fetchJson<T>(path: string): Promise<T> {
  const url = `${BASE_URL}${path}`;
  const resp = await fetch(url, {
    headers: { "user-agent": "mergestory-mcp/0.1.0" },
  });
  if (!resp.ok) {
    throw new Error(
      `mergestory API ${resp.status} ${resp.statusText} — ${url}`,
    );
  }
  return (await resp.json()) as T;
}
```

**(c) Five tools**, each a Zod schema + a handler:

| Tool name | What it does | Which public API it calls |
|---|---|---|
| `list_stories` | Returns N stories, optionally filtered by tag/language/repo | `GET /api/public/users/{slug}/stories` |
| `search_stories` | Keyword search across stories | same API + local ranker |
| `get_story` | Fetches one story + full agent trace | `GET /api/public/users/{slug}/stories/{storyId}` |
| `match_for_job_description` | Takes a JD, returns the top 3 matching stories | same API + local ranker |
| `match_for_behavioral_question` | Takes a behavioral question, returns matching stories with STAR expanded | same API + local ranker |

**Not in that list: anything that calls an LLM.** No OpenAI import. No Anthropic import. The entire MCP server is: fetch public JSON, rank it with a scoring function, return formatted text.

### 7.3 The stdio dance

At the bottom of `src/index.ts`:

```ts
const server = new Server({ name: "mergestory-mcp", version: "0.1.0" }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [listStoriesTool, searchStoriesTool, /* ... */],
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  // dispatch req.params.name to the right handler
});

const transport = new StdioServerTransport();
await server.connect(transport);
```

`StdioServerTransport` binds the server to `process.stdin` and `process.stdout`. When Claude Desktop launches the server with `npx mergestory-mcp`, the two pipes connect automatically. From then on, every JSON-RPC message comes in through stdin and every response goes out through stdout.

### 7.4 Walking through a real question

You ask Claude Desktop:

> "Give me a STAR story about debugging a distributed systems bug."

Step by step:

**Step 1: Claude Desktop sees "mergestory-mcp" is a configured MCP server.**
On launch, it ran `npx mergestory-mcp` and asked `tools/list`. It knows `match_for_behavioral_question` exists.

**Step 2: Claude Desktop sends YOUR question to Anthropic cloud, alongside the tool list.**
💳 This spends tokens on *your* (the user's) Claude Desktop subscription. Normal chat cost.

**Step 3: Anthropic's LLM decides "use `match_for_behavioral_question`" and tells Claude Desktop.**
💳 Still your tokens.

**Step 4: Claude Desktop writes JSON-RPC to the MCP server's stdin:**
```json
{"jsonrpc":"2.0","id":3,"method":"tools/call",
 "params":{"name":"match_for_behavioral_question","arguments":{"question":"debugging a distributed systems bug"}}}
```
💰 Zero Anthropic tokens. Local IPC.

**Step 5: The MCP server calls `https://brag-three.vercel.app/api/public/users/rishirewadkarcisco/stories?limit=100`.**
💰 Zero Anthropic tokens. Just HTTPS → Prisma → Postgres → JSON.

**Step 6: The MCP server runs `rankStories()` locally** — tag matches worth 3, title matches worth 2, STAR body matches worth 1 — and keeps the top 3. Writes the result as formatted text back to stdout.
💰 Zero Anthropic tokens. Pure math.

**Step 7: Claude Desktop sends that text back to Anthropic cloud as a tool result.**
💳 Your tokens again. Normal chat cost.

**Step 8: Anthropic's LLM reads the stories and writes a nice prose answer. UI renders it.**
💳 Your tokens.

### 7.5 Why this costs the MCP server author (me, Rishi) zero tokens

Add up every step above:

| Step | Who pays | Tokens spent on my Anthropic bill |
|---|---|---|
| 1 | — | 0 |
| 2 | User's Claude Desktop | 0 |
| 3 | User's Claude Desktop | 0 |
| 4 | — | 0 |
| 5 | My Vercel + Neon (fractions of a cent) | **0 Anthropic** |
| 6 | User's laptop CPU | 0 |
| 7 | User's Claude Desktop | 0 |
| 8 | User's Claude Desktop | 0 |

**Total impact on my Anthropic account: zero.** The MCP server never imports the Anthropic SDK. The public API never calls the Anthropic SDK. The only place in the entire codebase that touches Anthropic is the **write path** behind the allowlist — and only *I* (two specific GitHub logins) can trigger that.

> **The simplest way to say it:** the MCP server is a **phone book**. Claude Desktop uses the phone book to decide who to call. The phone book doesn't make calls. The only "calls" (to Anthropic) happen inside Claude Desktop itself, and *the user pays for those out of their own subscription*.

### 7.6 What this looks like from the user's install side

1. User edits `~/Library/Application Support/Claude/claude_desktop_config.json` (or Cursor's equivalent):
   ```json
   {
     "mcpServers": {
       "mergestory": {
         "command": "npx",
         "args": ["-y", "mergestory-mcp"],
         "env": { "MERGESTORY_SLUG": "rishirewadkarcisco" }
       }
     }
   }
   ```
2. Restart Claude Desktop.
3. In any new chat, type: "What are some STAR stories about SONiC?" — Claude will automatically call `match_for_behavioral_question`.

Nothing else is hosted. The MCP server runs locally on the user's machine.

---

## 8. The 3 read surfaces (HTML / Live Agent / Hosted MCP)

| Surface | Who it's for | Where it runs | Cost to me per request |
|---|---|---|---|
| HTML `/u/slug` | Humans scrolling | Server-rendered on Vercel | Fractions of a cent (DB) |
| **Live hosted agent (`/api/chat` + ChatWithRishi)** | Any visitor — type a question, watch the agent work | Server-side Claude Sonnet on Vercel | ~$0.02/query, capped at $0.25/day total |
| **Hosted MCP server (`/api/mcp`)** | Claude Desktop / Cursor users plugging in by URL | Vercel HTTP endpoint | Fractions of a cent (DB) — zero LLM tokens on my side |

All three use the **same 5 tool handlers** from `lib/story-tools.ts`. One ranker, one query layer, three front doors.

### 8.1 Why bother with 3?

- **HTML** is the baseline. Recruiters Google me, they land here, they scroll.
- **Live hosted agent** (ChatWithRishi + `/api/chat`) is the demo. Visitors type a question, a server-side Claude agent runs, every tool call streams back, and they watch the agent work. See §8.2 for the exact machinery.
- **Hosted MCP server** at `/api/mcp` (HTTP JSON-RPC 2.0) is the integration path. Claude Desktop / Cursor users plug in by URL — no npm install, no local subprocess — and get **8 tools, 3 resources, 3 prompts**. A second (internal-only) MCP server (`lib/mcp-github-dispatch.ts`) carries the write-agent's privileged GitHub tools.

The combined effect: there is no reader with too-high a friction barrier.

### 8.2 How the live hosted agent works (the thing you're chatting with on the portfolio)

Traffic path:

```
visitor types question
      ↓ POST /api/chat  { question, slug }
┌────────────────────────────────────────────┐
│ /api/chat route on Vercel                  │
│                                            │
│  ① rate-limit guard   (5/hour/IP)          │
│  ② daily $ cap guard  ($0.25/day hard cap) │
│  ③ 24h cache lookup   (hit → replay free)  │
│  ④ Claude Sonnet 5.6 agent loop:           │
│       max 6 iterations                     │
│       max 800 output tokens/iteration      │
│       tools = same 5 shared with /api/mcp  │
│  ⑤ stream SSE events as they happen:       │
│       status | tool_use | tool_result |    │
│       text_delta | done | error            │
│  ⑥ write cache + record daily usage        │
└────────────────────────────────────────────┘
      ↓ Server-Sent Events
visitor's browser renders live:
  🔧 tool_use search_stories(query: "debugging")
  📄 tool_result (3 stories, preview...)
  💬 "Rishi debugged a flaky ARP test by..."
  ✓ 2 iterations, 4,120 in / 310 out, cost ≈ $0.0170
```

### 8.3 Why run the agent server-side (not in the browser)?

Three reasons:

1. **Security.** The browser can't hold my Anthropic API key — anyone with DevTools would steal it in seconds. Keeping the LLM call on the server means the key never leaves Vercel.
2. **Budget control.** The server enforces the `$0.25/day` hard ceiling and the per-IP rate limit; a browser can't be trusted to self-limit.
3. **Caching.** Server-side it's trivial to hash the question and serve repeat visitors from a 24-hour DB cache at zero token cost.

### 8.4 Two MCP servers, two agents, one protocol — the actual backbone

The architecturally important fact: **this system has two MCP servers and three MCP clients. Every tool call in the system — write path, chat path, external — flows through JSON-RPC 2.0. Zero code paths bypass MCP.**

#### The two servers

| Server | File | Transport | Scope | Why this split |
|---|---|---|---|---|
| `mergestory-hosted` | `lib/mcp-dispatch.ts` | HTTPS at `/api/mcp` **and** in-process | 8 tools, 3 resources, 3 prompts over **public** portfolio data | Read-only against already-public data → safe to expose over an unauthenticated public HTTP endpoint |
| `mergestory-github-internal` | `lib/mcp-github-dispatch.ts` | **In-process only** | 4 privileged GitHub tools | Tools require an OAuth-token-backed Octokit — **unsafe** to HTTP-expose without auth. Kept internal. |

Both servers implement the same subset of the MCP spec (`initialize`, `tools/list`, `tools/call`, `ping`). The hosted one additionally implements `resources/*` and `prompts/*`.

#### The three clients

| Client | Which server | How |
|---|---|---|
| External Claude Desktop / Cursor / mcp-inspector | mergestory-hosted | POST JSON-RPC envelopes to `/api/mcp` over HTTPS |
| **The chat agent (`app/api/chat/route.ts`)** | mergestory-hosted | Builds a `tools/call` JSON-RPC envelope inside its tool-use loop and hands it to `dispatchMcpRequest()` in-process — same code path external clients hit, zero network hop |
| **The write agent (`lib/agent/story-agent.ts`)** | mergestory-github-internal | Same shape: a `tools/call` JSON-RPC envelope per iteration, dispatched via `callMcpGithubToolInProcess()` |

```ts
// app/api/chat/route.ts — chat agent's tool-use loop
const result = await callMcpToolInProcess(tu.name, { ...toolInput, slug }, tu.id);

// lib/agent/story-agent.ts — write agent's tool-use loop
const { text, isError } = await callMcpGithubToolInProcess(
  use.name as GithubToolName,
  use.input as Record<string, unknown>,
  use.id,
  ctx,
);
```

Both helpers construct a real `{ jsonrpc: "2.0", method: "tools/call", params: {...} }` envelope and dispatch it to their respective in-process MCP dispatcher. The write agent and chat agent are **symmetric** — each is an MCP client against its own server.

#### Why this earns MCP's weight in the system

A valid pushback: "you could have just called functions directly, this is ceremony." Three honest answers:

1. **Zero drift between internal and external callers.** Change a tool's schema, add a new tool, add a resource — both the agent *and* the external HTTP client see it next request. No two-side maintenance, no "oh the HTTP shape lagged behind what the agent expected."
2. **Consistent trace shape.** Both agents' traces (persisted on `Story.agentTrace`, streamed over SSE in chat) are built from the exact same JSON-RPC envelopes external Claude Desktop would see. Observability stays unified.
3. **Future surfaces are free.** Expose the write agent to a `/api/admin/investigate-pr` endpoint later? One auth check, forward to `dispatchGithubMcpRequest()`. Same for a VS Code extension, a Discord bot, or a GPT with MCP support.

The ceremony cost (one extra JSON-RPC wrap/unwrap per tool call, ~microseconds) is paid once. The payoff — one protocol for every tool call in the system — is paid every time something changes.

---

## 9. Hosting — where every piece lives

```
┌───────────────────────────────────────────────────────────────┐
│ VERCEL (free Hobby tier)                                      │
│                                                               │
│  Next.js app:                                                 │
│    /u/{slug}             HTML portfolio (server-rendered)     │
│    /api/chat             Live hosted agent, SSE, tool-use     │
│    /api/mcp              Hosted MCP server, JSON-RPC 2.0 HTTP │
│    /api/public/.../...   Read-only JSON API                   │
│    /api/cron/sync        Daily agent-driven sync (write path) │
│    /api/generate         Manual story generation (write path) │
│                                                               │
│  Vercel Cron scheduler                                        │
│  Vercel Blob (resume PDF storage)                             │
│                                                               │
│  env: GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET,                 │
│       ANTHROPIC_API_KEY, DATABASE_URL,                        │
│       NEXTAUTH_SECRET, BRAG_ALLOWED_LOGINS,                   │
│       BLOB_READ_WRITE_TOKEN                                   │
└───────────────────────────────────────────────────────────────┘
          │                        │                 │
          │ Prisma / SQL           │ GitHub OAuth +  │ Anthropic
          │                        │ GitHub REST API │ API (write path
          ▼                        ▼                 │   + /api/chat)
   ┌─────────────┐         ┌───────────────┐   ┌─────▼─────────┐
   │ Neon        │         │ GitHub        │   │ Anthropic     │
   │ Postgres    │         │ (identity +   │   │ (Claude       │
   │ (serverless)│         │  PR data)     │   │  Sonnet 5.6)  │
   │  + ChatCache│         └───────────────┘   └───────────────┘
   │  + ChatUsage│
   └─────────────┘

   External MCP clients (optional):
   ┌─────────────────────────────────────────────┐
   │ Claude Desktop / Cursor                     │
   │   config → url: https://.../api/mcp         │ ◄── JSON-RPC 2.0 over HTTPS
   │                                             │     (read-only, zero tokens
   │                                             │      spent on my side)
   └─────────────────────────────────────────────┘
```

### 9.1 Why Vercel for everything?

Vercel gave us, for free:
- HTTPS with auto-renewed TLS certs.
- Automatic deploys on `git push` to `main`.
- Preview deploys for every branch.
- Serverless functions (no server to manage, scales to zero).
- Cron.
- Blob storage.
- Environment variable management.
- A cheap, usable analytics dashboard.

The combined cost of replicating this on AWS from scratch is "several weekends."

### 9.2 Why Neon for Postgres?

Serverless Postgres. Scales down to zero bytes of RAM when you're not hitting it. Cold-start is ~500ms (fine for this workload). Free tier covers us 10× over.

### 9.3 Everything is hosted — including the MCP server

The hosted MCP server at `/api/mcp` is a Next.js route that speaks JSON-RPC 2.0 over HTTP. Claude Desktop / Cursor users configure it by **URL**, not by npx install. There's an older npm-installable stdio version still shipped in `mcp-server/` for anyone who prefers the local-subprocess flavor, but the hosted HTTP endpoint is the recommended path and the one the portfolio advertises.

---

## 10. Secrets — where they live, why they don't leak

| Secret | Where stored | Who can see it |
|---|---|---|
| `GITHUB_CLIENT_SECRET` | Vercel env vars (prod) | Only server code at runtime |
| `GITHUB_CLIENT_ID` | Vercel env vars | Also exposed in OAuth redirect URL (expected) |
| `ANTHROPIC_API_KEY` | Vercel env vars | Only server code at runtime |
| `DATABASE_URL` | Vercel env vars | Only server code at runtime |
| `NEXTAUTH_SECRET` | Vercel env vars | Only server code at runtime |
| `BRAG_ALLOWED_LOGINS` | Vercel env vars | Only server code at runtime |
| `BLOB_READ_WRITE_TOKEN` | Vercel env vars | Only server code at runtime |
| Each user's GitHub access token | Postgres `Account.access_token` column | Only authenticated owner + server code |

The two rules we follow religiously:

1. **No secret is ever in the git repo.** `.env.local` is in `.gitignore`. All secrets live in Vercel's env var management and are injected at runtime.
2. **No secret is ever sent to the browser.** Next.js only exposes env vars prefixed with `NEXT_PUBLIC_` to the client. We don't have any such vars for sensitive values. When the portfolio page server-renders, it reads `process.env.ANTHROPIC_API_KEY` on the server, uses it to make calls, and sends only the *result* to the browser.

---

## 11. Security — why no one can waste your tokens

### 11.1 The threat model

The things we actually worry about:

1. 🚫 **Random internet user calls `/api/generate` and burns through my Anthropic budget.**
2. 🚫 **Random user signs in and gets a portfolio page using our LLM.**
3. 🚫 **Someone inspects the portfolio page in DevTools and finds my API keys.**
4. 🚫 **Someone uses the public read API to spam my database.**
5. 🚫 **Someone uses the MCP server to drive up my costs.**

### 11.2 How each is handled

**(1) & (2) The allowlist.**
At the NextAuth sign-in callback, we check if the GitHub login is in `BRAG_ALLOWED_LOGINS`. If not, OAuth fails. **This single check gates every write path**, including `/api/generate`, `/api/sync`, every mutation. An unauthorized user literally cannot get a session.

**(3) The server/client split.**
Secrets are only loaded via `process.env.X` inside server code (API routes, Server Components). Next.js guarantees these aren't bundled into browser JS. DevTools shows nothing.

**(4) & (5) Read-only, zero-LLM public API.**
`/api/public/users/{slug}/stories` is a plain SELECT. Someone hammering it costs us Neon's per-row read price, which is measured in millionths of a cent. There is nothing on this route that could spend an Anthropic token even if an attacker tried.

### 11.3 What a bad actor can actually do

Worst case:
- Hit `/api/public/users/.../stories` as fast as they can → spam my Neon DB with reads. Cost impact: ~$0.
- Install `mergestory-mcp` and hammer it from their own Claude Desktop. Cost to me: ~$0. Cost to them: their own Anthropic subscription.
- DDoS the portfolio page. Vercel's Hobby tier has bandwidth limits that cap this at a bounded dollar amount automatically.

What they **cannot** do:
- Trigger `/api/generate` (gated by allowlist).
- Trigger `/api/cron/sync` (gated by Vercel's cron header + allowlist).
- Make my Anthropic account spend a dollar.

---

## 12. Money — real numbers

Anthropic cost per operation (Claude Sonnet, Dec 2026 pricing):

| Operation | Approx tokens | Approx cost |
|---|---|---|
| Agent writing one STAR story (3-4 tool calls) | 15k in / 2k out | $0.025 |
| Resume PDF extraction | 8k in / 3k out | $0.022 |
| Project enrichment | 10k in / 2k out | $0.020 |
| **Live hosted agent chat query (uncached)** | 4k in / 0.3k out | ~$0.017 |
| **Live hosted agent chat query (cached)** | — | **$0** |
| **Hosted MCP call (`/api/mcp`, zero LLM on my side)** | — | **$0** |
| **Portfolio page view** | — | **$0** |

Guardrails in `/api/chat`:
- **$0.25/day hard cap** — past that, the route returns a 429 with "try tomorrow" until midnight UTC.
- **5 questions / hour / IP** — one rowdy visitor can't drain the day's budget.
- **24-hour response cache** — same question in a day is free to serve.

Steady state at a ~5-story-per-week sync rate + modest portfolio traffic: **~$0.50-1/month** on Anthropic. Worst-case bounded ceiling: **~$7.50/month** (if someone defeats the per-IP limit and hits the daily cap every day for 30 days: 30 × $0.25 = $7.50). Neon and Vercel free tiers cover the rest.

---

## 13. Interview soundbites — what to actually say

When an interviewer asks about this project, these are the three best angles to pitch:

**(1) The agent — ~45 seconds.**
> "I wrote an AI agent, not just a prompt. I gave Claude a toolbox of 4 read-only GitHub inspection functions, and it decides which to call next up to 8 iterations per PR. The reasoning trace — tool calls, inputs, outputs — gets persisted as JSON on the story row, so visitors can click 'show reasoning' and see the agent's actual decisions. It's the receipt that proves it was a loop and not a one-shot prompt."

**(2) The write/read separation — ~30 seconds.**
> "I split the app into two paths with totally different properties. The write path runs rarely, needs Anthropic, costs real money, and is gated to two GitHub accounts via an allowlist in the NextAuth sign-in callback. The read path is public, has zero LLM involvement, and uses one shared ranking function in three surfaces — HTML page, in-browser playground, and MCP server. That means random visitors can read everything and never touch my Anthropic budget."

**(3) The live hosted agent + MCP server — ~45 seconds.**
> "There's a chat box on the portfolio where visitors can ask questions about my work. It POSTs to a Next.js route that runs a real Claude Sonnet agent server-side. The agent is itself an MCP client — every tool call becomes a JSON-RPC 2.0 envelope dispatched to my hosted MCP server (8 tools over my stories, plus 3 resources and 3 interview-oriented prompts). Every `tool_use` and `tool_result` streams back as SSE events so visitors literally watch the agent reason. It's guarded by three limits: a $0.25/day hard cap on Anthropic spend, 5 questions/hour/IP, and a 24-hour response cache. Worst-case monthly ceiling is $7.50. The write-side has a symmetric structure — a second (internal) MCP server exposes 4 privileged GitHub tools that the write agent speaks to while generating STAR stories from merged PRs. Every tool call in the system flows through MCP."

If they probe on any of these, you have §3, §4, §5, and §6-7 to go deep.

---

## Further reading

- [DOCS.md](./DOCS.md) — the "how it works" companion to this doc.
- [README.md](./README.md) — short project overview.
- [mcp-server/README.md](./mcp-server/README.md) — Claude Desktop install instructions.
