/**
 * POST /api/sync — pull the signed-in user's merged PRs from GitHub into the DB.
 *
 * This is synchronous for the MVP (keeps things simple + Vercel Pro's 60s timeout
 * is plenty for a few hundred PRs). Day-2 upgrade: move to a background job.
 */

import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getUserAccessToken, listMergedPrs, makeOctokit, persistPrs } from "@/lib/github";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  const token = await getUserAccessToken(userId);
  if (!token) {
    return NextResponse.json({ error: "no_github_token" }, { status: 400 });
  }

  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { githubLogin: true },
  });
  if (!user.githubLogin) {
    return NextResponse.json({ error: "no_github_login" }, { status: 400 });
  }

  const run = await prisma.syncRun.create({ data: { userId } });

  try {
    const octokit = makeOctokit(token);
    const prs = await listMergedPrs(octokit, user.githubLogin, {
      daysBack: 365 * 3, // 3 years of history on first run
      maxPrs: 300,
    });
    const ids = await persistPrs(userId, prs);

    const repoIds = await prisma.contribution.findMany({
      where: { id: { in: ids } },
      select: { repositoryId: true },
      distinct: ["repositoryId"],
    });

    await prisma.syncRun.update({
      where: { id: run.id },
      data: {
        finishedAt: new Date(),
        prsScanned: prs.length,
        reposScanned: repoIds.length,
      },
    });

    return NextResponse.json({
      syncRunId: run.id,
      prsScanned: prs.length,
      reposScanned: repoIds.length,
      contributionsPersisted: ids.length,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.syncRun.update({
      where: { id: run.id },
      data: { finishedAt: new Date(), errorMessage: message },
    });
    return NextResponse.json({ error: "sync_failed", message }, { status: 500 });
  }
}
