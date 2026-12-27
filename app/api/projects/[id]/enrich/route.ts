/**
 * POST /api/projects/{id}/enrich
 *
 * Runs the project enricher (Claude reads README + file tree) and writes
 * pitch / highlights / techStack / Mermaid diagram into the Project row.
 *
 * Requires the user to own the project.
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { enrichProject } from "@/lib/project-enricher";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;

  const project = await prisma.project.findFirst({
    where: { id, userId: session.user.id },
  });
  if (!project) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  if (project.enrichmentLocked) {
    return NextResponse.json(
      {
        error: "enrichment_locked",
        message:
          "This project has hand-curated enrichment that must not be overwritten.",
      },
      { status: 409 },
    );
  }

  // Use any valid linked identity's token to read the repo (we need a token
  // that can see the repo — for public repos any works, for private ones we
  // need one that has access).
  const account = await prisma.account.findFirst({
    where: { userId: session.user.id, provider: "github" },
  });
  if (!account?.access_token) {
    return NextResponse.json({ error: "no_github_token" }, { status: 400 });
  }

  const enrichment = await enrichProject({
    fullName: project.fullName,
    description: project.description,
    language: project.primaryLanguage,
    topics: project.topics,
    token: account.access_token,
  });

  if (!enrichment) {
    return NextResponse.json(
      { error: "enrichment_failed", message: "Claude returned invalid data" },
      { status: 500 },
    );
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

  return NextResponse.json({ enrichment });
}
