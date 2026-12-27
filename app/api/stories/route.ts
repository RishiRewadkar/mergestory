/**
 * GET /api/stories — list the signed-in user's stories.
 * Query: ?q=foo (free-text), ?tag=perf, ?lang=Python, ?limit=50
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q")?.trim();
  const tag = searchParams.get("tag")?.trim();
  const lang = searchParams.get("lang")?.trim();
  const limit = Math.min(Number(searchParams.get("limit") ?? 50), 200);

  const stories = await prisma.story.findMany({
    where: {
      userId,
      ...(tag ? { tags: { has: tag } } : {}),
      ...(q
        ? {
            OR: [
              { oneLiner: { contains: q, mode: "insensitive" } },
              { situation: { contains: q, mode: "insensitive" } },
              { action: { contains: q, mode: "insensitive" } },
              { result: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
      ...(lang
        ? { contribution: { languages: { has: lang } } }
        : {}),
    },
    include: {
      contribution: {
        include: { repository: true },
      },
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  return NextResponse.json({
    count: stories.length,
    stories: stories.map((s) => ({
      id: s.id,
      oneLiner: s.oneLiner,
      situation: s.situation,
      task: s.task,
      action: s.action,
      result: s.result,
      tags: s.tags,
      published: s.published,
      publishedAt: s.publishedAt,
      agentIterations: s.agentIterations,
      agentTrace: s.agentTrace,
      tokenUsage: s.tokenUsage,
      createdAt: s.createdAt,
      source: {
        repo: s.contribution.repository.fullName,
        title: s.contribution.title,
        url: s.contribution.url,
        mergedAt: s.contribution.mergedAt,
        languages: s.contribution.languages,
        kind: s.contribution.kind,
      },
    })),
  });
}
