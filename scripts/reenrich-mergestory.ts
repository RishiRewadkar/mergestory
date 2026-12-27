import { PrismaClient } from "@prisma/client";
import { enrichProject } from "../lib/project-enricher";

const prisma = new PrismaClient();

async function main() {
  // Re-enrich every featured project so they all get the new architecture-only prompt.
  const projects = await prisma.project.findMany({
    where: { featured: true },
    orderBy: { fullName: "asc" },
  });

  for (const project of projects) {
    const account = await prisma.account.findFirst({
      where: { userId: project.userId, provider: "github" },
    });
    if (!account?.access_token) {
      console.log(`[skip] ${project.fullName}: no github token`);
      continue;
    }

    console.log(`\n→ ${project.fullName}`);
    const enrichment = await enrichProject({
      fullName: project.fullName,
      description: project.description,
      language: project.primaryLanguage,
      topics: project.topics,
      token: account.access_token,
    });
    if (!enrichment) {
      console.log(`  [fail] enrichment returned null`);
      continue;
    }

    await prisma.project.update({
      where: { id: project.id },
      data: {
        pitch: enrichment.pitch,
        highlights: enrichment.highlights,
        techStack: enrichment.techStack,
        diagramMermaid: enrichment.diagramMermaid,
        diagramType: enrichment.diagramType,
        enrichedAt: new Date(),
        enrichedBy: process.env.LLM_MODEL ?? "claude-sonnet-5-6",
      },
    });

    console.log(`  diagramType: ${enrichment.diagramType}`);
    console.log(`  mermaid header: ${enrichment.diagramMermaid.split("\n")[0]}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
