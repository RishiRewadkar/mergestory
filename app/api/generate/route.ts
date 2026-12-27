/**
 * POST /api/generate — run the agent on Contributions without a Story.
 *
 * Changed in Day-1 upgrade: previously a single-shot Claude call.
 * Now runs a tool-use agent per PR; each agent investigates via GitHub
 * tools (diff, reviews, commits, related issues) before writing STAR.
 *
 * Why lower the per-call limit from 10 to 5:
 *   Each agent run takes 15–45s of wall time and 5–15 Claude calls,
 *   so 5 PRs is the safe ceiling for Vercel's 60s function timeout.
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getUserAccessToken, makeOctokit } from "@/lib/github";
import { runStoryAgent } from "@/lib/agent/story-agent";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 10;

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  const body = await req.json().catch(() => ({}));
  const limit = Math.min(Math.max(Number(body?.limit ?? DEFAULT_LIMIT), 1), MAX_LIMIT);

  const token = await getUserAccessToken(userId);
  if (!token) {
    return NextResponse.json({ error: "no_github_token" }, { status: 400 });
  }
  const octokit = makeOctokit(token);

  const pending = await prisma.contribution.findMany({
    where: { userId, story: null },
    orderBy: { mergedAt: "desc" },
    take: limit,
    include: { repository: true },
  });

  const results: Array<
    | { contributionId: string; ok: true; storyId: string; iterations: number; costUsd: number }
    | { contributionId: string; ok: false; error: string }
  > = [];

  for (const c of pending) {
    const [owner, repo] = c.repository.fullName.split("/");
    if (!owner || !repo) {
      results.push({ contributionId: c.id, ok: false, error: "malformed_repo_fullName" });
      continue;
    }

    try {
      const run = await runStoryAgent(
        {
          title: c.title,
          bodyMd: c.bodyMd,
          repoFullName: c.repository.fullName,
          primaryLanguage: c.repository.primaryLanguage,
          additions: c.additions,
          deletions: c.deletions,
          url: c.url,
        },
        {
          octokit,
          owner,
          repo,
          prNumber: Number(c.githubId),
        },
      );

      const story = await prisma.story.create({
        data: {
          userId,
          contributionId: c.id,
          oneLiner: run.story.oneLiner,
          situation: run.story.situation,
          task: run.story.task,
          action: run.story.action,
          result: run.story.result,
          tags: run.story.tags,
          model: run.model,
          agentTrace: run.trace as unknown as object, // Prisma Json
          agentIterations: run.iterations,
          tokenUsage: run.tokenUsage as unknown as object,
        },
      });

      results.push({
        contributionId: c.id,
        ok: true,
        storyId: story.id,
        iterations: run.iterations,
        costUsd: Number(run.tokenUsage.estCostUsd.toFixed(4)),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      results.push({ contributionId: c.id, ok: false, error: message });
    }
  }

  const succeeded = results.filter((r) => r.ok).length;
  const failed = results.length - succeeded;
  const costUsd = results
    .filter((r): r is Extract<typeof r, { ok: true }> => r.ok)
    .reduce((sum, r) => sum + r.costUsd, 0);

  return NextResponse.json({
    processed: results.length,
    succeeded,
    failed,
    totalCostUsd: Number(costUsd.toFixed(4)),
    results,
  });
}
