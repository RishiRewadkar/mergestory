import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// Hand-curated, agent-focused enrichment for the featured self-project.
// Pinned (enrichmentLocked=true) so the auto-enricher never overwrites.

const PITCH = `Two AI agents, one hosted MCP server. A WRITE agent turns every merged GitHub PR into a STAR story. A CHAT agent serves visitors live — and it dispatches every tool call through the MCP server itself (same in-process JSON-RPC code path Claude Desktop uses), so the MCP server is the real backbone of the system, not just an optional side-channel.`;

const HIGHLIGHTS = [
  `Write-side agent on Claude Sonnet: a tool-use loop where Claude picks which of 4 GitHub inspection tools to call next (get_pr_diff, get_pr_reviews, list_pr_commits, search_related_issues) and keeps iterating until it has enough context. ~3 avg, 8 max iterations per PR. Full trace persisted to Story.agentTrace for audit.`,
  `MCP server at /api/mcp speaks JSON-RPC 2.0 over HTTP. It is NOT a side-channel — both the server-side chat agent AND external Claude Desktop/Cursor clients dispatch every tool call through the same lib/mcp-dispatch.ts code path. One MCP server, two consumers.`,
  `The chat agent at POST /api/chat answers visitor questions by constructing tools/call JSON-RPC envelopes and handing them to the MCP dispatcher in-process. Every tool_use and tool_result streams to the browser as SSE so visitors watch the agent reason in real time.`,
  `Shared tool library lib/story-tools.ts holds the 5 read-side handlers (list_stories, search_stories, get_story, match_for_job_description, match_for_behavioral_question). The MCP dispatcher is the only caller — change the ranker in one place, both surfaces update.`,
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
    Visitor["Portfolio visitor<br/>in a browser"]
    MCPClient["Claude Desktop<br/>or Cursor"]

    subgraph BuiltByMe ["★ Hosted on Vercel · what I built"]
      direction TB

      subgraph WriteBox ["① WRITE AGENT · auth-gated"]
        direction TB
        WriteAgent{{"story-agent<br/>Claude Sonnet · tool-use loop<br/>up to 8 iterations"}}
        WriteTools["4 GitHub tools:<br/>get_pr_diff · get_pr_reviews<br/>list_pr_commits · search_related_issues"]
        WriteAgent -->|"picks next"| WriteTools
        WriteTools -->|"observation"| WriteAgent
      end

      HTML["HTML page /u/slug<br/>server-rendered · no LLM"]

      subgraph ChatBox ["② CHAT AGENT · POST /api/chat · public · capped"]
        direction TB
        ChatAgent{{"chat-agent<br/>Claude Sonnet · tool-use loop<br/>SSE · daily cap · 24h cache"}}
      end

      subgraph McpHub ["★ ③ MCP SERVER · the backbone of all reads ★"]
        direction TB
        MCPHttp[["GET/POST /api/mcp<br/>HTTP transport · JSON-RPC 2.0"]]
        MCPDispatcher[["lib/mcp-dispatch.ts<br/>initialize · tools/list · tools/call<br/>resources/list · prompts/list · ping"]]
        SharedTools["lib/story-tools.ts<br/>list_stories · search_stories · get_story<br/>match_for_job_description · match_for_behavioral_question"]
        MCPHttp -->|"parses JSON-RPC"| MCPDispatcher
        MCPDispatcher -->|"executeTool()"| SharedTools
      end

      ChatAgent ==>|"tools/call<br/>in-process JSON-RPC"| MCPDispatcher
    end

    Cron ==>|"trigger"| WriteAgent
    WriteTools -->|"HTTPS"| GH
    WriteAgent -->|"LLM"| Anthropic
    WriteAgent -->|"STAR + trace"| DB

    HTML -->|"SQL"| DB
    SharedTools -->|"SQL"| DB
    ChatAgent -->|"LLM"| Anthropic

    Visitor -->|"GET HTML"| HTML
    Visitor -->|"POST question<br/>SSE stream back"| ChatAgent
    MCPClient ==>|"JSON-RPC over HTTPS<br/>plug in by URL"| MCPHttp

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
    class WriteTools tools
    class SharedTools tools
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
