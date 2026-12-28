import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// Hand-curated, agent-focused enrichment for the featured self-project.
// Pinned (enrichmentLocked=true) so the auto-enricher never overwrites.

const PITCH = `An AI agent — not a one-shot LLM call — that autonomously investigates every merged GitHub PR with a 4-tool loop and writes defensible STAR-format interview stories, then publishes a self-updating portfolio.`;

const HIGHLIGHTS = [
  `Built an autonomous investigation agent on Claude Sonnet: a tool-use loop where Claude picks which of 4 GitHub tools to call next, reads the result, and keeps iterating until it has enough context to write a story (~3 avg, 8 max iterations per PR).`,
  `Designed 4 custom agent tools: search_prs for context, get_pr_diff for the actual code change, get_pr_reviews for impact signal, and get_pr_commits for iteration history — each returns typed JSON the agent can reason over.`,
  `Persist the full trace of every tool call to Story.agentTrace so visitors can audit exactly how each story was reasoned about — not a black box.`,
  `Daily Vercel cron re-syncs merged PRs across multi-linked GitHub identities (Cisco + personal), re-runs the agent on new work, and republishes the portfolio without any manual intervention.`,
  `Resume-aware: upload a PDF, Claude's native document input parses it into structured JSON, which merges into the portfolio layout alongside the agent-written stories.`,
];

const TECH_STACK = [
  "Next.js 15 App Router",
  "TypeScript",
  "Anthropic Claude Sonnet 5.6",
  "Claude tool use",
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

// Architecture diagram — the full three-surface story:
//   WRITE: Claude agent runs tool-use loop, writes to DB
//   READ (3 surfaces, all share /api/public + rankStories):
//     1. HTML portfolio at /u/slug — humans scroll
//     2. In-browser playground — anyone can query, zero install
//     3. mergestory-mcp — for Claude Desktop / Cursor conversations
const DIAGRAM = `flowchart LR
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

    classDef agent fill:#d1fae5,stroke:#047857,stroke-width:2.5px,color:#064e3b
    classDef tools fill:#ecfdf5,stroke:#10b981,stroke-width:1.5px,color:#064e3b
    classDef mcp fill:#fef3c7,stroke:#f59e0b,stroke-width:2px,color:#78350f
    classDef reader fill:#dbeafe,stroke:#1d4ed8,stroke-width:1.5px,color:#1e3a8a
    class Agent agent
    class Tools tools
    class MCP mcp
    class ClaudeDesktop mcp
    class HTML reader
    class Playground reader`;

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
