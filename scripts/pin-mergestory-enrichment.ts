import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// Hand-curated, agent-focused enrichment for the featured self-project.
// Pinned (enrichmentLocked=true) so the auto-enricher never overwrites.

const PITCH = `Two AI agents, not one. A WRITE agent turns every merged GitHub PR into a defensible STAR-format story. A READ agent serves visitors live on the portfolio, calling a hosted MCP server in real time while every tool call streams to the browser. Zero manual curation; zero install step for anyone.`;

const HIGHLIGHTS = [
  `Write-side agent on Claude Sonnet: a tool-use loop where Claude picks which of 4 GitHub inspection tools to call next (get_pr_diff, get_pr_reviews, list_pr_commits, search_related_issues) and keeps iterating until it has enough context. ~3 avg, 8 max iterations per PR. Full trace persisted to Story.agentTrace for audit.`,
  `Read-side agent live on the portfolio (POST /api/chat): a second Claude Sonnet loop that answers visitor questions by calling 5 read-only story tools. Every tool_use and tool_result streams to the browser as SSE — visitors literally watch the agent reason.`,
  `Hosted MCP server at /api/mcp speaking JSON-RPC 2.0 over HTTP — no npm install, no stdio subprocess. Claude Desktop and Cursor users plug in by URL. Zero LLM tokens on this path no matter the load.`,
  `One source of truth: lib/story-tools.ts defines the 5 read-side tools, and BOTH /api/chat and /api/mcp dispatch to it. Change the ranker in one place, both surfaces update.`,
  `Guardrails the /api/chat agent enforces in code: $0.25/day hard Anthropic budget cap, 5 questions/hour per IP, 24-hour response cache (same question → same answer at $0), max 6 agent iterations, 800 output tokens per turn.`,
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

// Architecture diagram — two agents, three read surfaces, one shared tool lib.
//   WRITE: story-agent (Claude + 4 GitHub tools) → DB
//   READ:
//     1. HTML at /u/slug (server-rendered, no LLM)
//     2. /api/chat — live hosted agent (Claude + 5 story tools, SSE, capped)
//     3. /api/mcp — hosted MCP server (JSON-RPC 2.0 HTTP, no LLM on this side)
//   /api/chat and /api/mcp both dispatch to lib/story-tools.ts.
const DIAGRAM = `flowchart LR
    Cron["Daily Vercel cron"]
    GH["GitHub REST"]
    Anthropic["Anthropic<br/>Claude Sonnet 5.6"]
    DB[("Neon Postgres<br/>stories + agentTrace<br/>ChatUsage + ChatCache")]
    Visitor["Portfolio visitor"]
    MCPClient["Claude Desktop<br/>or Cursor"]

    subgraph WritePath ["WRITE agent · 2 allowlisted logins only"]
      direction TB
      WriteAgent{{"story-agent<br/>Claude Sonnet"}}
      WriteTools["get_pr_diff<br/>get_pr_reviews<br/>list_pr_commits<br/>search_related_issues"]
      WriteAgent -->|"picks next"| WriteTools
      WriteTools -->|"observation"| WriteAgent
    end

    subgraph ReadPath ["READ · public · lib/story-tools.ts shared below"]
      direction TB
      HTML["HTML /u/slug<br/>server-rendered · no LLM"]
      ChatAgent{{"POST /api/chat<br/>chat-agent Claude Sonnet<br/>daily cap · SSE · 24h cache"}}
      MCPNode["GET/POST /api/mcp<br/>hosted MCP JSON-RPC 2.0<br/>zero LLM on this side"]
      SharedTools["lib/story-tools.ts<br/>list_stories · search_stories<br/>get_story · match_for_jd<br/>match_for_behavioral"]
      ChatAgent -->|"calls"| SharedTools
      MCPNode -->|"calls"| SharedTools
    end

    Cron ==>|"trigger"| WriteAgent
    WriteTools -->|"HTTPS"| GH
    WriteAgent -->|"LLM"| Anthropic
    WriteAgent -->|"STAR + trace"| DB

    HTML -->|"SQL"| DB
    SharedTools -->|"SQL"| DB
    ChatAgent -->|"LLM"| Anthropic

    Visitor -->|"GET HTML"| HTML
    Visitor -->|"POST question<br/>SSE back"| ChatAgent
    MCPClient -->|"JSON-RPC over HTTPS"| MCPNode

    classDef agent fill:#d1fae5,stroke:#047857,stroke-width:2.5px,color:#064e3b
    classDef tools fill:#ecfdf5,stroke:#10b981,stroke-width:1.5px,color:#064e3b
    classDef surface fill:#dbeafe,stroke:#1d4ed8,stroke-width:1.5px,color:#1e3a8a
    classDef store fill:#fef3c7,stroke:#f59e0b,stroke-width:1.5px,color:#78350f
    classDef external fill:#f3f4f6,stroke:#6b7280,stroke-width:1px,color:#374151
    class WriteAgent agent
    class ChatAgent agent
    class WriteTools tools
    class SharedTools tools
    class HTML surface
    class MCPNode surface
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
