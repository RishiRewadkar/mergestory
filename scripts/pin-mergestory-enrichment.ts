import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// Hand-curated, agent-focused enrichment for the featured self-project.
// Pinned (enrichmentLocked=true) so the auto-enricher never overwrites.

const PITCH = `Two AI agents, two MCP servers, one protocol. Both agents are MCP clients — the WRITE agent speaks JSON-RPC 2.0 to an internal GitHub MCP server while investigating merged PRs, and the CHAT agent speaks the same protocol to a public stories MCP server while answering visitors. External Claude Desktop/Cursor hit that same stories server over HTTPS. One wire protocol for every tool call in the system; the MCP layer is the real architectural backbone, not a side-channel.`;

const HIGHLIGHTS = [
  `Two symmetric agents, each an MCP client. The WRITE agent (lib/agent/story-agent.ts) speaks JSON-RPC 2.0 in-process to lib/mcp-github-dispatch.ts while investigating merged PRs with 4 GitHub tools. The CHAT agent (POST /api/chat) speaks the same protocol to lib/mcp-dispatch.ts while answering visitors. Zero code paths bypass MCP; the protocol is how every tool call in this system gets made.`,
  `Two MCP servers with different scopes. mergestory-hosted (/api/mcp, public HTTPS) exposes 8 read-only tools, 3 resources, 3 prompts against already-public portfolio data — no auth. mergestory-github-internal (in-process only) exposes 4 privileged tools over a GitHub OAuth session — unsafe to publicly HTTP-expose, so kept internal. Same protocol; different deployment postures.`,
  `The hosted stories MCP server has real MCP capabilities, not just tool stubs. tools/list returns 8 tools (list, search, get, 2 matchers, list_tags, portfolio_stats, compare). resources/list + resources/read expose the full portfolio Markdown, structured stats, and the latest agent trace via mergestory:// URIs. prompts/list + prompts/get return 3 interview-facing prompt templates (interview_prep, jd_fit, screen_for_role) that any MCP client can surface in its UI.`,
  `The chat agent streams SSE to the browser. Every JSON-RPC tool_use + tool_result gets emitted live so visitors watch the agent reason. The exact same JSON-RPC envelope that flows to the SSE stream is what gets dispatched to the MCP server — the "protocol as lingua franca" story is visible at the pixel level.`,
  `Guardrails the public MCP path + chat agent enforce in code: $0.25/day hard Anthropic budget cap, 5 questions/hour per IP, 24-hour response cache (same question → replayed free), max 6 agent iterations, 800 output tokens per turn. DB-backed limits fail open on DB errors (logged loud, requests allowed through) so a Neon hiccup never 500s a visitor.`,
  `A golden-set eval harness (scripts/eval-tools.ts + 15 entries) hits the live MCP endpoint over JSON-RPC on every push, exercising tools/call, resources/read, and prompts/list. The CI deploy pipeline (GitHub Actions) blocks a broken build, auto-ships to Vercel on main, and gates the deploy's "healthy" badge on the eval suite passing against live prod — observability-light but regression-proof.`,
  `Daily Vercel cron re-syncs merged PRs across multi-linked GitHub identities (Cisco + personal), re-runs the write agent on new work, and republishes the portfolio without any manual intervention.`,
];

const TECH_STACK = [
  "Next.js 15 App Router",
  "TypeScript",
  "Anthropic Claude Sonnet 5.6",
  "Claude tool use (2 independent agents)",
  "Server-Sent Events (SSE)",
  "Model Context Protocol (JSON-RPC 2.0 over HTTP)",
  "NextAuth v5",
  "Prisma 6",
  "Neon Postgres",
  "Vercel Cron",
  "Vercel Blob",
  "Octokit REST",
  "Zod",
  "Tailwind CSS",
  "Mermaid diagrams",
];

// Architecture diagram — TWO agents, TWO MCP servers, symmetric.
//
//   WRITE path:
//     story-agent → (JSON-RPC in-process) → github MCP server → GitHub REST
//   CHAT path:
//     chat-agent  → (JSON-RPC in-process) → stories MCP server → DB (SQL)
//     visitor browser ← SSE ← chat-agent
//   EXTERNAL path:
//     Claude Desktop → (JSON-RPC over HTTPS) → stories MCP server → DB (SQL)
//
// The MCP layer is the hub. Both agents and the external client all speak
// the same protocol. Zero code paths bypass it.
const DIAGRAM = `flowchart LR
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
    class MCPClient external`;

async function main() {
  const proj = await prisma.project.findFirst({
    where: { fullName: "RishiRewadkar/mergestory" },
    select: { id: true },
  });
  if (!proj) throw new Error("mergestory project not found");

  await prisma.project.update({
    where: { id: proj.id },
    data: {
      pitch: PITCH,
      highlights: HIGHLIGHTS,
      techStack: TECH_STACK,
      diagramMermaid: DIAGRAM,
      diagramType: "architecture",
      enrichedAt: new Date(),
      enrichedBy: "hand-curated",
      enrichmentLocked: true,
    },
  });

  console.log("✓ mergestory enrichment pinned (enrichmentLocked=true)");
  console.log("  pitch:", PITCH.slice(0, 80) + "...");
  console.log("  highlights:", HIGHLIGHTS.length);
  console.log("  techStack:", TECH_STACK.length);
  console.log("  diagram first line:", DIAGRAM.split("\n")[0]);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
