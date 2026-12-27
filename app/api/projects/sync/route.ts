/**
 * POST /api/projects/sync — pull repos the user OWNS from every linked identity.
 *
 * This is distinct from /api/sync (which pulls merged PRs across all repos).
 * Owned repos become Project rows that the user can toggle `featured` on,
 * and that render on the public portfolio as "My projects".
 */

import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  getLinkedGithubIdentities,
  listOwnedRepos,
  persistProjects,
} from "@/lib/github";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  const identities = await getLinkedGithubIdentities(userId);
  if (identities.length === 0) {
    return NextResponse.json({ error: "no_github_identities" }, { status: 400 });
  }

  // Dedupe across identities by githubRepoId — a user's two GitHub accounts
  // won't share owned repos, but it costs us nothing to be safe.
  const seen = new Set<number>();
  const allOwned = [];
  for (const id of identities) {
    const repos = await listOwnedRepos(id.octokit, { includeForks: false });
    for (const r of repos) {
      if (seen.has(r.githubRepoId)) continue;
      seen.add(r.githubRepoId);
      allOwned.push(r);
    }
  }

  const { created, updated } = await persistProjects(userId, allOwned);

  return NextResponse.json({
    identities: identities.map((i) => i.login),
    totalOwned: allOwned.length,
    created,
    updated,
  });
}
