/**
 * GET /api/cron/sync — the daily auto-ingest job.
 *
 * Runs daily on Vercel Cron (see vercel.json). For every user that has a
 * GitHub token on file, it:
 *   1. Pulls PRs merged in the last 2 days (small window — we ran yesterday).
 *   2. Upserts any new Contributions.
 *   3. Runs the agent on up to N new ones; writes stories as **drafts**.
 *
 * Draft-by-default is intentional. Nothing lands on the public portfolio
 * until the owner clicks Publish on /stories. The cron just builds the queue.
 *
 * Auth: Vercel Cron includes `Authorization: Bearer $CRON_SECRET`. We reject
 * anything else, so this endpoint is not accessible from the internet.
 */

import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  getLinkedGithubIdentities,
  listMergedPrsAcrossIdentities,
  listOwnedRepos,
  persistProjects,
  persistPrs,
} from "@/lib/github";
import { runStoryAgent } from "@/lib/agent/story-agent";

export const dynamic = "force-dynamic";
// Allow longer wall time: Vercel Hobby cron caps at 60s, Pro at 300s. We request
// the hobby max and partition work with per-user caps to stay under.
export const maxDuration = 60;

// Per-cron caps. These exist so a single run can't blow our budget.
const MAX_USERS_PER_RUN = 10;           // alphabetical by userId cursor
const MAX_NEW_PRS_PER_USER = 5;         // same cap as /api/generate
const DAYS_BACK = 2;                    // we run daily, 2-day overlap for safety
const MAX_PRS_SCAN_PER_USER = 50;       // search API ceiling per user per run

export async function GET(req: Request) {
  // Vercel cron sends `Authorization: Bearer {CRON_SECRET}`. Local calls can
  // use the same header.
  const authHeader = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${process.env.CRON_SECRET ?? ""}`;
  if (!process.env.CRON_SECRET || authHeader !== expected) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const started = Date.now();
  const users = await prisma.user.findMany({
    where: {
      githubLogin: { not: null },
      // Only process users that have at least one Account with a GitHub token.
      accounts: { some: { provider: "github", access_token: { not: null } } },
    },
    select: { id: true, githubLogin: true },
    take: MAX_USERS_PER_RUN,
    orderBy: { id: "asc" },
  });

  const summary: Array<{
    userId: string;
    login: string | null;
    prsFound: number;
    newContributions: number;
    storiesCreated: number;
    projectsSynced: number;
    costUsd: number;
    error?: string;
  }> = [];

  for (const u of users) {
    const perUser: (typeof summary)[number] = {
      userId: u.id,
      login: u.githubLogin,
      prsFound: 0,
      newContributions: 0,
      storiesCreated: 0,
      projectsSynced: 0,
      costUsd: 0,
    };

    try {
      if (!u.githubLogin) throw new Error("no_github_login");
      const identities = await getLinkedGithubIdentities(u.id);
      if (identities.length === 0) throw new Error("no_github_identities");

      const run = await prisma.syncRun.create({ data: { userId: u.id } });
      // Use the first identity's token for the agent's own GitHub tool calls
      // (PR diffs, reviews, etc.) — any valid token on this user works.
      const octokit = identities[0].octokit;

      // 1a. Pull repos the user owns across every linked identity and persist.
      //     This surfaces newly-created repos on the portfolio (as drafts —
      //     `featured` stays false until the user flips it).
      const seenOwned = new Set<number>();
      const allOwned = [];
      for (const id of identities) {
        const repos = await listOwnedRepos(id.octokit, { includeForks: false });
        for (const r of repos) {
          if (seenOwned.has(r.githubRepoId)) continue;
          seenOwned.add(r.githubRepoId);
          allOwned.push(r);
        }
      }
      const projResult = await persistProjects(u.id, allOwned);
      perUser.projectsSynced = projResult.created + projResult.updated;

      // 1b. Pull recent merged PRs across every linked identity.
      const prs = await listMergedPrsAcrossIdentities(identities, {
        daysBack: DAYS_BACK,
        maxPrs: MAX_PRS_SCAN_PER_USER,
      });
      perUser.prsFound = prs.length;

      // 2. Upsert Contributions. persistPrs returns the IDs of inserted rows.
      const contribIds = await persistPrs(u.id, prs);
      perUser.newContributions = contribIds.length;

      // 3. Draft stories for any contribution that doesn't have one yet.
      const pending = await prisma.contribution.findMany({
        where: { userId: u.id, story: null },
        orderBy: { mergedAt: "desc" },
        take: MAX_NEW_PRS_PER_USER,
        include: { repository: true },
      });

      for (const c of pending) {
        const [owner, repo] = c.repository.fullName.split("/");
        if (!owner || !repo) continue;
        try {
          const agentRun = await runStoryAgent(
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

          await prisma.story.create({
            data: {
              userId: u.id,
              contributionId: c.id,
              oneLiner: agentRun.story.oneLiner,
              situation: agentRun.story.situation,
              task: agentRun.story.task,
              action: agentRun.story.action,
              result: agentRun.story.result,
              tags: agentRun.story.tags,
              model: agentRun.model,
              agentTrace: agentRun.trace as unknown as object,
              agentIterations: agentRun.iterations,
              tokenUsage: agentRun.tokenUsage as unknown as object,
              // DRAFT by design — see file header.
              published: false,
            },
          });
          perUser.storiesCreated += 1;
          perUser.costUsd += agentRun.tokenUsage.estCostUsd;
        } catch {
          // Individual PR failures shouldn't stop the whole cron. The failing
          // Contribution stays in the queue and we'll retry tomorrow.
        }

        // Soft wall-time guard so one user doesn't eat the whole function budget.
        if (Date.now() - started > 50_000) break;
      }

      await prisma.syncRun.update({
        where: { id: run.id },
        data: {
          finishedAt: new Date(),
          prsScanned: prs.length,
          storiesCreated: perUser.storiesCreated,
        },
      });
    } catch (err) {
      perUser.error = err instanceof Error ? err.message : String(err);
    }

    summary.push(perUser);

    if (Date.now() - started > 55_000) break; // leave 5s to return cleanly
  }

  const totalCost = summary.reduce((s, r) => s + r.costUsd, 0);
  return NextResponse.json({
    ok: true,
    durationMs: Date.now() - started,
    usersProcessed: summary.length,
    storiesCreated: summary.reduce((s, r) => s + r.storiesCreated, 0),
    totalCostUsd: Number(totalCost.toFixed(4)),
    perUser: summary,
  });
}
