# mergestory — how it actually works

**Audience**: a 20-year-old who's a decent programmer but has never built an AI agent, never deployed to Vercel, and has never heard of MCP.

This doc walks through what every piece of mergestory does, why it exists, and — specifically — why running the hosted MCP server costs the portfolio owner **zero dollars** no matter how many strangers use it.

> **🔄 Architecture update (Dec 2026).**
>
> 1. The in-browser playground (§7 below) was replaced with a **live server-side Claude Sonnet agent** at `/api/chat` streaming tool calls as SSE, guarded by a $0.25/day budget cap and 5/hr/IP limit.
>
> 2. **MCP is now the actual backbone**, not a side-channel. The system has **two MCP servers**: `/api/mcp` (public HTTPS, 8 tools + 3 resources + 3 prompts, read-only against public data) and `lib/mcp-github-dispatch.ts` (in-process only, 4 privileged GitHub tools used by the write agent). **Both agents** in the system — write + chat — are **MCP clients** speaking JSON-RPC 2.0 to their respective server. External Claude Desktop is the third MCP client.
>
> See [BUILD.md §8.4](./BUILD.md#84-two-mcp-servers-two-agents-one-protocol--the-actual-backbone) for the symmetric-MCP architecture. The walkthroughs below (§5–§8) still describe the general shape correctly.

---

## Table of contents

1. [The one-sentence summary](#1-the-one-sentence-summary)
2. [Why this exists](#2-why-this-exists)
3. [The three big ideas](#3-the-three-big-ideas)
4. [What "an agent" actually means](#4-what-an-agent-actually-means)
5. [Walk-through #1 — a merged PR becomes a story](#5-walk-through-1--a-merged-pr-becomes-a-story)
6. [Walk-through #2 — someone visits your portfolio page](#6-walk-through-2--someone-visits-your-portfolio-page)
7. [Walk-through #3 — someone uses the in-browser playground](#7-walk-through-3--someone-uses-the-in-browser-playground)
8. [Walk-through #4 — you ask a question in Claude Desktop (MCP)](#8-walk-through-4--you-ask-a-question-in-claude-desktop-mcp)
9. [The big MCP + tokens question, answered carefully](#9-the-big-mcp--tokens-question-answered-carefully)
10. [The architecture diagram, annotated](#10-the-architecture-diagram-annotated)
11. [What's in the database](#11-whats-in-the-database)
12. [Security: who can do what](#12-security-who-can-do-what)
13. [Where my Anthropic dollars actually go](#13-where-my-anthropic-dollars-actually-go)
14. [What's novel here, honestly](#14-whats-novel-here-honestly)

---

## 1. The one-sentence summary

mergestory is **a Next.js app plus an AI agent that watches my merged GitHub pull requests, writes a STAR-format story for each one, and publishes the whole collection as a public portfolio page that updates itself every day.**

That's the elevator pitch. The rest of this document is the *how*.

---

## 2. Why this exists

I'm a software engineer at Cisco. Most of my work lands as **upstream pull requests** to the [SONiC](https://github.com/sonic-net) open-source network OS — specifically in `sonic-mgmt`, `sonic-buildimage`, and `sonic-sairedis`. By the end of a quarter I've typically merged 20–30 PRs across those repos.

Now imagine it's interview season. A recruiter at Stripe asks me:

> "Tell me about a time you debugged a race condition in production."

I **have** debugged race conditions. Several times. But under interview pressure I cannot for the life of me remember which PR was *the ACL counter race* vs *the VRF neighbor restore flake* vs *the ordered-ECMP map thing*. The information is in my GitHub history. I just can't recall it in 10 seconds.

mergestory is the fix. An AI agent reads every merged PR, writes a short STAR story for it (Situation → Task → Action → Result), tags it (`race-conditions`, `debugging`, `flaky-tests`, etc.), and lets me — or Claude Desktop — search the collection later.

---

## 3. The three big ideas

The whole project is three ideas stacked.

### Idea 1 — Don't prompt an LLM. Build an agent.

A plain LLM prompt is one-shot: you send "here's a PR, write a STAR story." The model does the best it can with the information you gave it.

An **agent** is different: Claude gets handed a toolbox (4 custom functions that each hit GitHub) and gets to decide which tool to call next based on what it's already learned. It can call `get_pr_diff` to see the code change, then (if confused about impact) call `get_pr_reviews` to see what reviewers said, then (if iteration matters) call `list_pr_commits` to see the fix history. It keeps looping until it's confident enough to write the story.

In practice this runs for ~3 iterations on average, max 8 (hard safety cap). We **persist every tool call** to the database, so you can see exactly how the agent reasoned about any given PR.

### Idea 2 — Separate write from read.

One Claude Sonnet agent **writes** stories into Postgres on a cron schedule.

Three independent consumers **read** those stories, all through the same `GET /api/public/users/:slug/stories` endpoint:

- The **HTML portfolio page** (`/u/rishirewadkarcisco`) — for humans scrolling.
- The **in-browser playground** — a text input on the portfolio where you type "tell me about a time I..." and see the top 3 matching stories. Zero install.
- **Two MCP servers.** The public one (`mergestory-hosted`, at `/api/mcp`) is HTTP-reachable and exposes 8 read-only tools, 3 resources, and 3 prompts over your portfolio — Claude Desktop/Cursor plug it in by URL. The internal one (`mergestory-github-internal`) is in-process only and exposes 4 privileged GitHub tools that the write agent speaks to while investigating PRs.

Same data. One API. Three consumer shapes.

### Idea 3 — Prove it's real with a live trace.

The portfolio doesn't just claim "an agent wrote this" — it **shows you a real trace**, pulled live from the database:

```
[00] agent →    tool_use    get_pr_diff() (812ms)
[01] ← tool     tool_result get_pr_diff
[02] agent →    tool_use    get_pr_reviews() (443ms)
[03] ← tool     tool_result get_pr_reviews
[04] agent →    tool_use    list_pr_commits() (378ms)
[05] ← tool     tool_result list_pr_commits
[06] agent ✓    answer      "wrote STAR story"
```

That ordering is Claude's choice, not a hardcoded script. It's visible on the portfolio because every call is stored to `Story.agentTrace` as JSON.

---

## 4. What "an agent" actually means

Buzzword alert. "Agent" is overloaded. Here's the precise technical meaning in this project.

An **agent** is an LLM that, inside a single task, can:

1. Receive a prompt from the application code
2. Decide to call a **tool** (a function with a defined input schema and return type)
3. Read the tool's output
4. Decide based on that output whether to call another tool OR finish
5. Loop until it decides it has enough information, then output a final answer

Claude's API supports this natively — there's a "tool use" feature where you describe your tools to Claude at the start of a conversation and Claude returns structured JSON asking you to run one, instead of returning plain text. You run it, feed the result back, and Claude continues.

In code:

```ts
// lib/agent/story-agent.ts (sketch)
const tools = [
  { name: "search_prs",      description: "...", input_schema: {...} },
  { name: "get_pr_diff",     description: "...", input_schema: {...} },
  { name: "get_pr_reviews",  description: "...", input_schema: {...} },
  { name: "get_pr_commits",  description: "...", input_schema: {...} },
];

let messages = [{ role: "user", content: `Write a STAR story for PR #${prNumber}` }];
for (let iter = 0; iter < 8; iter++) {
  const response = await claude.messages.create({
    model: "claude-sonnet-5-6",
    tools,
    messages,
  });
  if (response.stop_reason === "end_turn") {
    return response;  // Claude is done. We have the story.
  }
  // Claude asked to call a tool. Run it and feed the result back.
  const toolUse = response.content.find(b => b.type === "tool_use");
  const result = await runTool(toolUse.name, toolUse.input);
  messages.push({ role: "assistant", content: response.content });
  messages.push({ role: "user", content: [{ type: "tool_result", tool_use_id: toolUse.id, content: result }] });
}
```

**Why this is better than a one-shot prompt**:

- The initial prompt would need to pre-fetch every piece of context the model *might* want. Most of it would be irrelevant waste.
- An agent fetches only what it needs, when it needs it.
- The "reasoning trace" (tool call order) becomes inspectable — we persist it.

---

## 5. Walk-through #1 — a merged PR becomes a story

This is the write path. It runs at 3am UTC daily, triggered by Vercel Cron.

```
3:00am UTC — Vercel Cron hits /api/cron/sync with a secret header
       │
       ▼
   The route authenticates the secret (CRON_SECRET env var).
   Then it iterates over every user in the allowlist
   (currently just: rishirewadkar + rishirewadkarcisco).
       │
       ▼
   For each linked GitHub account, call Octokit with the user's OAuth token:
       GET /search/issues?q=author:rishirewadkar+is:pr+is:merged+created:>3y
   This returns PRs merged in the last 3 years.
       │
       ▼
   For each PR we haven't seen before:
     1. Insert a Contribution row (PR metadata)
     2. Kick off the agent (see §4 — the tool-use loop)
     3. The agent picks tools, investigates, writes a STAR story
     4. Insert a Story row with:
          - oneLiner (1 sentence for a resume)
          - situation / task / action / result
          - tags (perf, debugging, etc.)
          - agentTrace (JSON of every tool call)
          - agentIterations (count)
          - tokenUsage (input + output tokens)
       │
       ▼
   Update SyncRun row with "last sync at X, Y new stories".
```

**Key properties of the write path:**

- Nothing can trigger this except Vercel Cron (via the `CRON_SECRET` header). If a visitor tried to hit `/api/cron/sync`, they'd get 401.
- Every agent invocation is persisted — we can audit later.
- Rate-limited by Anthropic's own API quotas; we don't need extra plumbing.

---

## 6. Walk-through #2 — someone visits your portfolio page

This is the simplest read path.

```
Someone clicks https://brag-three.vercel.app/u/rishirewadkarcisco
       │
       ▼
Vercel routes the request to the Next.js App Router. The route is
app/u/[slug]/page.tsx — a Server Component.
       │
       ▼
Server Component runs, calls prisma.user.findUnique + 4 other queries
(stories, projects, lastSync, sampleTraceStory).
       │
       ▼
React renders the entire page server-side to HTML.
That HTML plus some small JS bundles ship back to the browser.
       │
       ▼
The browser displays a static-looking page. (The AI heartbeat, mermaid
diagrams, and the playground are client components that hydrate.)
```

**Cost per visit**: 1 connection to Neon Postgres, a few SELECTs, zero Anthropic calls. Essentially free.

---

## 7. Walk-through #3 — someone uses the in-browser playground

This is the box on the portfolio where you type a question and see matching stories.

```
Visitor loads the portfolio page.
       │
       ▼
The <AskMergestory /> client component mounts. On mount, it calls:
     GET /api/public/users/rishirewadkarcisco/stories?limit=100
     (returns ~25 published stories as JSON, ~30KB)
       │
       ▼
Visitor types "debugged a test flake" and clicks "match →".
       │
       ▼
rankStories(all, query, 3) runs INSIDE the browser:
   for each story:
     terms = query.toLowerCase().split(/[^a-z0-9]+/).filter(len >= 3)
     score = 0
     for each term:
       if any tag includes term:    score += 3
       if PR title includes term:   score += 2
       if any STAR field has term:  score += 1
   sort by score, take top 3.
       │
       ▼
React re-renders. Visitor sees the 3 matching stories with expandable STAR.
```

**Cost per playground query**: ONE HTTP GET to a cached JSON endpoint, then pure JavaScript keyword matching in the visitor's browser. **Zero Anthropic involvement.**

Why in the browser instead of on the server? Two reasons:

1. **Simplicity** — 30KB of JSON cached in memory means every subsequent search is instant, no network.
2. **Cost control** — moving the CPU work to the visitor's browser means a thousand visitors don't hit my Vercel for a thousand queries. They hit it once for the JSON and then spin their own CPUs.

---

## 8. Walk-through #4 — you ask a question in Claude Desktop (MCP)

This is the interesting one. Buckle up.

### Setup (one-time)

You edit `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "mergestory": {
      "transport": {
        "type": "http",
        "url": "https://brag-three.vercel.app/api/mcp"
      }
    }
  }
}
```

> No install, no local build, no path to configure. The hosted HTTP endpoint handles JSON-RPC 2.0 directly — Claude Desktop just needs the URL.

You restart Claude Desktop. At startup, Claude Desktop:

1. Reads your config file.
2. For each `mcpServers` entry, **spawns a child process** — in our case `node /path/to/mergestory-mcp/dist/index.js`.
3. Opens two pipes: Claude Desktop writes JSON-RPC requests to the process's stdin, reads JSON-RPC responses from its stdout.
4. Sends an `initialize` request. The MCP server replies with its name + version.
5. Sends a `tools/list` request. The MCP server replies with the 5 tool definitions (name, description, input schema).
6. Claude Desktop now shows you a 🔌 icon with "mergestory — 8 tools, 3 resources, 3 prompts" in the input bar.

**Key point**: that mergestory-mcp Node process is running **on YOUR laptop**, as a subprocess of YOUR Claude Desktop. It does not run on Vercel. It does not run on Rishi's server. It runs on *your* computer.

### Actually asking a question

You type into Claude Desktop:

> *"Tell me about a time Rishi debugged a test flake in a distributed system."*

Here's the full chain, step by step. Pay attention to who's paying for what.

```
STEP 1 — Claude Desktop builds a request to the Anthropic API.
         It includes:
           - your message (the question)
           - the system prompt (hidden, baked into Claude Desktop)
           - the list of available tools (5 from mergestory + any
             others you have installed, like filesystem MCP)
         Claude Desktop sends this to api.anthropic.com using
         YOUR Anthropic account's API key (part of your Claude
         subscription).

         💳 YOUR tokens spent: ~800 input tokens

STEP 2 — Claude the LLM (running on Anthropic's servers) reads
         your question. It sees the available tools. It decides
         to call `match_for_behavioral_question`. The API response
         comes back to Claude Desktop with:
           {
             "stop_reason": "tool_use",
             "content": [{
               "type": "tool_use",
               "name": "match_for_behavioral_question",
               "input": { "question": "debugged a test flake..." }
             }]
           }

         💳 YOUR tokens spent: ~50 output tokens

STEP 3 — Claude Desktop sees Claude asked to call a mergestory tool.
         Claude Desktop writes a JSON-RPC message to the mergestory-mcp
         process's stdin:
           {"jsonrpc":"2.0","id":4,"method":"tools/call",
            "params":{"name":"match_for_behavioral_question",
                      "arguments":{"question":"debugged..."}}}

         💰 ZERO tokens spent. This is local IPC on your laptop.

STEP 4 — The mergestory-mcp Node process reads that message, calls
         its own match_for_behavioral_question handler:
           - Does an HTTP GET to:
               https://brag-three.vercel.app/api/public/users/.../stories?limit=100
           - Vercel runs the route handler at
               app/api/public/users/[slug]/stories/route.ts
           - Prisma queries Neon Postgres: SELECT * FROM "Story"
             WHERE user.publicSlug = $1 AND published = true LIMIT 100
           - Returns JSON back through Vercel to the mergestory-mcp
             process on YOUR laptop.

         💰 ZERO Anthropic tokens spent.
         (This step only costs Vercel bandwidth and Neon DB compute —
          and those are on the free tier for Rishi.)

STEP 5 — mergestory-mcp runs rankStories(stories, question, 3) — pure
         keyword ranking, no LLM. Picks the top 3. Writes a JSON-RPC
         response to stdout:
           {"jsonrpc":"2.0","id":4,"result":{"content":[{
             "type":"text","text":"# Top 3 stories...\n\n## Fix test_vrf1... \nPR: ..."
           }]}}

         💰 ZERO tokens spent.

STEP 6 — Claude Desktop reads the response. It makes a SECOND
         Anthropic API call, this time with:
           - the previous history (your question, the tool call)
           - the tool result (the top 3 stories as text)
         So Claude can turn those stories into a natural-language
         answer for you.

         💳 YOUR tokens spent: ~3000 input (the 3 stories) + ~400 output

STEP 7 — Claude's response (a natural-language summary of the 3
         stories) streams back to Claude Desktop, which shows it
         in the chat UI.
         Done.
```

### What just happened, cost-wise

| Account | Tokens spent | Why |
|---|---|---|
| **YOUR Claude subscription** | ~4,250 tokens | Normal conversation with Claude — exactly what you'd spend asking anything else. |
| **Rishi's Anthropic account** | **ZERO** | No API call to Anthropic ever went through Rishi's API key. |
| **Rishi's Vercel bill** | +1 HTTP request, ~30KB bandwidth | Still fits comfortably in the free tier (100GB/mo). |
| **Rishi's Neon Postgres bill** | +1 SELECT query | Also free tier. |

**The mergestory-mcp process on your laptop is a JSON ↔ HTTP adapter. It never talks to Anthropic. The only place Anthropic gets called is between Claude Desktop (your side) and api.anthropic.com (their side).** That call uses YOUR API key because it's YOUR conversation.

---

## 9. The big MCP + tokens question, answered carefully

Let me say this four different ways because it's the single most-asked thing about MCP.

**Way 1 — The mental model.**

> The MCP server is a phone book. Claude Desktop looks up phone numbers in the phone book. The phone book itself does not make calls.

**Way 2 — The code-level truth.**

> `grep -r "anthropic" mcp-server/src/` returns nothing. `grep -r "Anthropic" app/api/public/` returns nothing. The code path that MCP traverses never touches Anthropic.

**Way 3 — The architecture truth.**

> Anthropic's API is only called from two places in this project: (a) the story-generation agent at `lib/agent/story-agent.ts`, which runs inside the authenticated `/api/cron/sync` and `/api/generate` routes, and (b) the resume parser at `lib/resume-parser.ts`, which runs inside the authenticated `/api/resume/upload` route. All three endpoints require either the user's own session OR the `CRON_SECRET` header. **The public read API has no LLM involvement whatsoever.**

**Way 4 — The money truth.**

> Even if 10,000 random strangers installed mergestory-mcp tomorrow and spammed it with queries, Rishi's Anthropic bill would be unchanged. The strangers would burn through their own Claude Desktop subscription tokens, and Rishi's Vercel might see increased traffic (still free up to 100GB bandwidth), but his Anthropic dashboard would show zero additional spend.

### Where people get confused

"But isn't MCP an AI feature? How is there no AI involved?"

MCP is a **protocol** for how LLMs talk to tools. It is not itself an LLM. It's the USB cable, not the computer at the other end. The LLM (Claude) is the thing that *uses* the MCP server — but it uses it over local IPC on the user's machine, not by calling my servers.

The clearest way to think about it: **MCP server = REST API that speaks JSON-RPC over stdio instead of HTTP.** Nothing more mystical than that. Just happens to be the format Claude Desktop knows how to talk.

---

## 10. The architecture diagram, annotated

```
          WRITE PATH                              READ PATH (3 surfaces)
        ──────────────                          ───────────────────────

                                            ┌─ /u/slug  (HTML, server-rendered)
                                            │     humans scrolling · no LLM
                                            │
Daily       ╔═══════════════╗                             ┌─ /u/slug  (HTML, server-rendered)
Vercel ──▶  ║ WRITE-AGENT   ║─────STAR+trace─────▶ DB ◀───┤     humans scrolling · no LLM
Cron        ║ Claude Sonnet ║                             │
  │         ║ MCP client    ║                             ├─ /api/chat (live hosted CHAT-AGENT)
  │         ╚═══════╤═══════╝                             │     ╔══════════════════════════╗
  │                 │ tools/call JSON-RPC                 │     ║ CHAT-AGENT               ║
  │                 ▼  (in-process)                       │     ║ Claude Sonnet            ║
  │         ╔═══════════════╗                             │     ║ MCP client · SSE stream  ║
  │         ║ GITHUB MCP    ║                             │     ║ $0.25/day · 5/hr/IP      ║
  │         ║ lib/mcp-github║                             │     ║ 24h cache · ≤6 iters     ║
  │         ║ -dispatch.ts  ║                             │     ╚═════════╤════════════════╝
  │         ║ 4 priv. tools ║                             │               │ tools/call JSON-RPC
  │         ║ in-process    ║                             │               ▼  (in-process)
  │         ║ ONLY          ║                             │     ╔══════════════════════════╗
  │         ╚═══════╤═══════╝                             │     ║ STORIES MCP              ║
  │                 │ HTTPS                               │     ║ lib/mcp-dispatch.ts      ║
  │                 ▼                                     │     ║ 8 tools · 3 resources    ║
  │          GitHub REST                                  │     ║ 3 prompts                ║
  │          (read-only OAuth)                            └─────║ ALSO at /api/mcp HTTP    ║◀── Claude Desktop
  │                                                             ║ JSON-RPC 2.0 · no auth   ║    (JSON-RPC over
  │   (writes gated by allowlist:                               ║ read-only public data    ║     HTTPS)
  │    2 GitHub logins)                                         ╚═════════╤════════════════╝
  │                                                                       │
  └───────────────────────────────────────────────────────────── SQL ─────┘
```

**Left half — write path.** Runs under cron or an authenticated session (allowlisted to 2 GitHub logins). Spends real Anthropic tokens. The **write-agent is an MCP client** — every tool call becomes a JSON-RPC 2.0 envelope dispatched to `lib/mcp-github-dispatch.ts` in-process.

**Right half — read surfaces, with the stories MCP server as the actual hub.**

1. **`/u/slug` HTML** — plain SQL + server-rendered React. No LLM in the request path.
2. **The stories MCP server (`lib/mcp-dispatch.ts`)** — JSON-RPC 2.0 dispatcher implementing `tools/*`, `resources/*`, `prompts/*`, `initialize`, `ping`. **Two consumers:**
   - **`/api/chat`** — the live chat agent, an MCP client. When Claude picks a tool, we build a `tools/call` JSON-RPC envelope and hand it to the dispatcher *in-process*.
   - **`/api/mcp`** (HTTP wrapper) — same dispatcher, HTTPS front door for external Claude Desktop / Cursor / mcp-inspector.

The central insight: **MCP is not a side feature — it's the actual IPC layer every agent in this system uses.** Both agents are MCP clients. Adding a new consumer surface (REST, CLI, WebSocket) means writing one more thin adapter on top of a dispatcher that already exists.

---

## 11. What's in the database

Simplified schema. Full version at [`prisma/schema.prisma`](./prisma/schema.prisma).

```
User              — one per allowlist entry (you)
├── publicSlug    — appears in /u/<slug>
├── name, headline, bioMd
└── resume        — Json (education, experience, skills, links...)

Account           — NextAuth; one per linked GitHub identity
└── access_token  — used by the agent to call GitHub

Repository        — a GitHub repo you've touched
Contribution      — a merged PR (metadata: title, url, languages, kind)
Story             — the STAR story the agent wrote
├── oneLiner
├── situation / task / action / result
├── tags[]
├── agentTrace    — Json — every tool call the agent made
├── agentIterations
├── tokenUsage    — Json — how many tokens this story cost to generate
└── published     — only published stories show on /u/<slug> + public API

Project           — repos you own (vs. upstream OSS)
├── featured      — shows on portfolio when true
├── pitch, highlights, techStack
├── diagramMermaid
└── enrichmentLocked — if true, auto-enricher skips this project

ChatUsage         — rolling counters for /api/chat guardrails
├── key           — "daily:YYYY-MM-DD" or "ip:x.x.x.x:YYYY-MM-DDTHH"
├── count         — how many /api/chat requests credited to this bucket
├── costUsd       — $ spent on Anthropic (only populated for daily keys)
└── expiresAt     — when the row can be GC'd

ChatCache         — 24-hour response cache for /api/chat
├── questionHash  — sha256(slug + normalized_question)
├── events        — Json — the SSE events to replay (zero-cost re-serve)
├── tokensIn / tokensOut / costUsd
└── expiresAt     — 24h from first write

SyncRun           — last-run metadata (for the AgentHeartbeat live tick)
```

The model is intentionally narrow. No user-generated content from strangers. No multi-tenancy in a real sense (one allowlisted user per deployment).

---

## 12. Security: who can do what

| Action | Who can trigger | How it's gated |
|---|---|---|
| View portfolio HTML `/u/<slug>` | **Anyone** | Public, no secrets involved |
| Fetch stories via public API | **Anyone** | Public, CORS wide open, SQL-only |
| Chat with hosted agent `/api/chat` | **Anyone** | Capped: $0.25/day budget, 5/hr/IP, 24h cache |
| Call hosted MCP `/api/mcp` | **Anyone** | Read-only; zero LLM on this path so no cap needed |
| Sign in to the dashboard | **Only `rishirewadkar` + `rishirewadkarcisco`** | `BRAG_ALLOWED_LOGINS` env + `signIn` callback rejects everyone else |
| Trigger sync `/api/sync` | **Only you** (signed in) | Session cookie required |
| Trigger write-side agent `/api/generate` | **Only you** | Session cookie required |
| Upload a resume PDF | **Only you** | Session cookie required |
| Enrich a project | **Only you** | Session cookie required |
| Trigger the daily cron | **Only Vercel's cron** | `CRON_SECRET` header check |

The pattern: **anything that spends unbounded Anthropic tokens is behind auth or a secret header**. The one public path that *does* spend tokens (`/api/chat`) is hard-capped at $0.25/day — about 15 queries — and will return 429 past that. The MCP server is public but LLM-free on my side.

Allowlist code (simplified):

```ts
// lib/auth.ts
const allowed = (process.env.BRAG_ALLOWED_LOGINS ?? "")
  .split(",")
  .map(s => s.trim().toLowerCase())
  .filter(Boolean);

callbacks: {
  async signIn({ profile }) {
    const login = (profile?.login ?? "").toLowerCase();
    return allowed.includes(login);  // false → 403 redirect to /?error=not_allowed
  }
}
```

---

## 13. Where my Anthropic dollars actually go

Measured actual costs on Claude Sonnet 5.6, averaged over my 25 published stories:

| Operation | Avg tokens (in + out) | Avg cost |
|---|---|---|
| **One STAR story generation** (write-agent, 3 iterations, 4 tools) | ~8,000 in + ~1,200 out | **~$0.025 per PR** |
| **One resume PDF parse** (document input, one-shot) | ~3,000 in + ~1,500 out | **~$0.015 per upload** |
| **One project enrichment** (pitch + highlights + mermaid diagram) | ~4,000 in + ~1,000 out | **~$0.015 per repo** |
| **One /api/chat visitor question** (chat-agent, 2 iterations, 8 tools via MCP, uncached) | ~4,000 in + ~300 out | **~$0.017 per question** |
| **One /api/chat visitor question** (cache hit, replayed from DB) | 0 | **$0.00** |
| **One /api/mcp JSON-RPC call** (zero LLM on my side) | 0 | **$0.00** |
| **One HTML portfolio pageview** | 0 | **$0.00** |

Total spend to get this portfolio into its current state: **~$1.50**. Monthly steady-state (daily cron + modest chat traffic): **~$0.50-1/month**. Hard ceiling (someone exploits the per-IP limit AND the daily cap trips every single day for a month): **$7.50/month** max (30 days × $0.25/day).

The HTML page, the hosted MCP server, and cached chat responses — they add **$0.00**.

---

## 14. What's novel here, honestly

Nothing in isolation. But the combination is uncommon:

| Feature | How rare? |
|---|---|
| Claude tool-use loop writing content | Common in 2026 |
| Persisting the agent trace and rendering it | Uncommon |
| Two independent Claude agents in one app (write + chat) sharing tool definitions | Rare |
| A live hosted chat that streams tool calls to the browser as proof-of-work | Rare — most demos hide the reasoning |
| Hosted MCP server at `/api/mcp` (HTTP JSON-RPC) that external Claude Desktops plug into | Very rare in 2026 |
| Zero-install playground that mimics the MCP contract | Not seen elsewhere |
| Multi-identity GitHub account merge | Rare, system-design problem most people dodge |
| `enrichmentLocked` as an architectural pattern (pin auto-generated content) | Niche but pragmatic |

When someone asks me what makes mergestory different, this is the honest list. It's not that any one piece is revolutionary. It's that nobody else has bothered to stitch all of them together.

---

## Further reading

- [`README.md`](./README.md) — short pitch + install
- [`mcp-server/README.md`](./mcp-server/README.md) — MCP server install + per-tool docs
- [`prisma/schema.prisma`](./prisma/schema.prisma) — full data model
- [`lib/project-enricher.ts`](./lib/project-enricher.ts) — the one-shot Claude call per repo
- [`lib/resume-parser.ts`](./lib/resume-parser.ts) — PDF → structured JSON via native document input
- [`components/AskMergestory.tsx`](./components/AskMergestory.tsx) — the in-browser playground
- [`mcp-server/src/index.ts`](./mcp-server/src/index.ts) — the MCP server, 380 lines of commented TypeScript
