/**
 * POST /api/generate — generate STAR stories for the signed-in user's Contributions
 * that don't have one yet.
 *
 * Body: { limit?: number } — defaults to 10 per call to keep under Vercel timeout.
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { generateStory } from "@/lib/llm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  const body = await req.json().catch(() => ({}));
  const limit = Math.min(Number(body?.limit ?? 10), 30);

  const pending = await prisma.contribution.findMany({
    where: { userId, story: null },
    orderBy: { mergedAt: "desc" },
    take: limit,
    include: { repository: true },
  });

  const results: { contributionId: string; ok: boolean; error?: string }[] = [];

  for (const c of pending) {
    try {
      const { story, model } = await generateStory({
        title: c.title,
        bodyMd: c.bodyMd,
        repoFullName: c.repository.fullName,
        primaryLanguage: c.repository.primaryLanguage,
        languages: c.languages,
        additions: c.additions,
        deletions: c.deletions,
        url: c.url,
      });
      await prisma.story.create({
        data: {
          userId,
          contributionId: c.id,
          oneLiner: story.oneLiner,
          situation: story.situation,
          task: story.task,
          action: story.action,
          result: story.result,
          tags: story.tags,
          model,
        },
      });
      results.push({ contributionId: c.id, ok: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      results.push({ contributionId: c.id, ok: false, error: message });
    }
  }

  return NextResponse.json({
    processed: results.length,
    succeeded: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
  });
}
