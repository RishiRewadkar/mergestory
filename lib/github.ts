/**
 * GitHub ingestion helpers.
 *
 * Strategy for Day 1 MVP:
 *   1. List all repos the user has contributed to in the last 365 days by searching
 *      their merged PRs (`search/issues?q=is:pr author:LOGIN is:merged created:>DATE`).
 *   2. For each PR, fetch the full PR with files + commits to get language + additions.
 *   3. Upsert Repository and Contribution rows. Never delete.
 *
 * Why not list user's own repos only? Because meaningful work often lives in orgs
 * (Cisco, SONiC upstream, etc.) where the user is a contributor, not the owner.
 */

import { Octokit } from "@octokit/rest";
import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";

export type PrSummary = {
  number: number;
  title: string;
  bodyMd: string | null;
  url: string;
  repoFullName: string;
  repoId: number;
  repoLanguage: string | null;
  mergedAt: Date;
  additions: number;
  deletions: number;
  languages: string[];
};

export function makeOctokit(accessToken: string): Octokit {
  return new Octokit({
    auth: accessToken,
    // We're read-only; keep these conservative.
    request: {
      timeout: 15_000,
    },
  });
}

/** Fetch the user's access token from the Account row. */
export async function getUserAccessToken(userId: string): Promise<string | null> {
  const account = await prisma.account.findFirst({
    where: { userId, provider: "github" },
    select: { access_token: true },
  });
  return account?.access_token ?? null;
}

/**
 * Represents one linked GitHub identity for a brag user: the `login` we
 * query the search API with, plus an Octokit bound to its token so we can
 * see that identity's private repos (if any).
 */
export type GhIdentity = { login: string; octokit: Octokit };

/**
 * Return every GitHub identity linked to this brag user.
 *
 * We fetch /user with each Account's token to discover the login — the
 * adapter only stores `providerAccountId` (the numeric id) so this is the
 * cheapest way to recover the human-readable login. One API call per
 * linked account per sync; negligible.
 */
export async function getLinkedGithubIdentities(
  userId: string,
): Promise<GhIdentity[]> {
  const accounts = await prisma.account.findMany({
    where: { userId, provider: "github", access_token: { not: null } },
    select: { access_token: true, providerAccountId: true },
  });
  const out: GhIdentity[] = [];
  for (const acc of accounts) {
    if (!acc.access_token) continue;
    const octokit = makeOctokit(acc.access_token);
    try {
      const { data } = await octokit.users.getAuthenticated();
      out.push({ login: data.login, octokit });
    } catch {
      // Token is invalid or revoked — skip. (We don't delete the Account
      // row; the user can revoke-and-relink via /settings/accounts.)
    }
  }
  return out;
}

/**
 * ============================================================
 * Project sync — fetch repos the user OWNS (not just contributed to).
 * ============================================================
 */

export type ProjectSummary = {
  githubRepoId: number;
  fullName: string;
  description: string | null;
  homepageUrl: string | null;
  primaryLanguage: string | null;
  stars: number;
  forks: number;
  topics: string[];
  isFork: boolean;
  isArchived: boolean;
  isPrivate: boolean;
  pushedAt: Date | null;
  createdAtGh: Date | null;
};

/**
 * List repos owned by the authenticated identity. Includes private ones
 * (the `repo` scope grants this). Filters out forks by default — they're
 * rarely portfolio-worthy and usually belong on the "contributions" side.
 */
export async function listOwnedRepos(
  octokit: Octokit,
  { includeForks = false, perPage = 100 } = {},
): Promise<ProjectSummary[]> {
  const results: ProjectSummary[] = [];
  let page = 1;
  // paginate through everything the user owns
  // we cap at 10 pages (1000 repos) to be safe
  while (page <= 10) {
    const { data } = await octokit.repos.listForAuthenticatedUser({
      affiliation: "owner",
      per_page: perPage,
      page,
      sort: "pushed",
      direction: "desc",
    });
    if (data.length === 0) break;
    for (const r of data) {
      if (!includeForks && r.fork) continue;
      results.push({
        githubRepoId: r.id,
        fullName: r.full_name,
        description: r.description ?? null,
        homepageUrl: r.homepage ?? null,
        primaryLanguage: r.language ?? null,
        stars: r.stargazers_count ?? 0,
        forks: r.forks_count ?? 0,
        topics: r.topics ?? [],
        isFork: r.fork,
        isArchived: r.archived ?? false,
        isPrivate: r.private ?? false,
        pushedAt: r.pushed_at ? new Date(r.pushed_at) : null,
        createdAtGh: r.created_at ? new Date(r.created_at) : null,
      });
    }
    if (data.length < perPage) break;
    page += 1;
  }
  return results;
}

/**
 * Persist project rows for one user across all identities, preserving any
 * manual `featured` and `sortOrder` the user has already set.
 */
export async function persistProjects(
  userId: string,
  projects: ProjectSummary[],
): Promise<{ created: number; updated: number }> {
  let created = 0;
  let updated = 0;
  for (const p of projects) {
    const existing = await prisma.project.findUnique({
      where: { userId_githubRepoId: { userId, githubRepoId: BigInt(p.githubRepoId) } },
      select: { id: true },
    });
    if (existing) {
      await prisma.project.update({
        where: { id: existing.id },
        data: {
          fullName: p.fullName,
          description: p.description,
          homepageUrl: p.homepageUrl,
          primaryLanguage: p.primaryLanguage,
          stars: p.stars,
          forks: p.forks,
          topics: p.topics,
          isFork: p.isFork,
          isArchived: p.isArchived,
          isPrivate: p.isPrivate,
          pushedAt: p.pushedAt,
          createdAtGh: p.createdAtGh,
          lastSyncedAt: new Date(),
        },
      });
      updated += 1;
    } else {
      await prisma.project.create({
        data: {
          userId,
          githubRepoId: BigInt(p.githubRepoId),
          fullName: p.fullName,
          description: p.description,
          homepageUrl: p.homepageUrl,
          primaryLanguage: p.primaryLanguage,
          stars: p.stars,
          forks: p.forks,
          topics: p.topics,
          isFork: p.isFork,
          isArchived: p.isArchived,
          isPrivate: p.isPrivate,
          pushedAt: p.pushedAt,
          createdAtGh: p.createdAtGh,
        },
      });
      created += 1;
    }
  }
  return { created, updated };
}

/**
 * Fetch merged PRs from every linked identity, dedupe by (repo, number),
 * and return the union. Each identity uses its own token (for private repo
 * visibility) and searches for PRs authored by that identity's login.
 */
export async function listMergedPrsAcrossIdentities(
  identities: GhIdentity[],
  opts: { daysBack?: number; maxPrs?: number } = {},
): Promise<PrSummary[]> {
  const perIdentityCap = Math.ceil((opts.maxPrs ?? 300) / Math.max(identities.length, 1));
  const seen = new Set<string>(); // "owner/repo#number"
  const merged: PrSummary[] = [];
  for (const id of identities) {
    const prs = await listMergedPrs(id.octokit, id.login, {
      daysBack: opts.daysBack,
      maxPrs: perIdentityCap,
    });
    for (const pr of prs) {
      const key = `${pr.repoFullName}#${pr.number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(pr);
    }
  }
  return merged;
}

/**
 * List merged PRs by this user in the last `daysBack` days, up to `maxPrs`.
 * Uses GitHub's search API (100 results per page, max 1000 results total).
 */
export async function listMergedPrs(
  octokit: Octokit,
  login: string,
  { daysBack = 365, maxPrs = 300 } = {},
): Promise<PrSummary[]> {
  const since = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10); // YYYY-MM-DD
  const q = `is:pr author:${login} is:merged merged:>${since}`;

  const results: PrSummary[] = [];
  let page = 1;
  while (results.length < maxPrs) {
    const { data } = await octokit.search.issuesAndPullRequests({
      q,
      per_page: 100,
      page,
      sort: "created",
      order: "desc",
    });
    if (data.items.length === 0) break;

    for (const item of data.items) {
      // The search API returns issue-shaped PRs; we need full PR data for files/additions.
      // URL shape: https://api.github.com/repos/{owner}/{repo}/pulls/{number}
      const match = item.pull_request?.url?.match(
        /repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)/,
      );
      if (!match) continue;
      const [, owner, repo, numberStr] = match;
      const number = Number(numberStr);

      const { data: full } = await octokit.pulls.get({ owner, repo, pull_number: number });
      if (!full.merged_at) continue;

      // files call; cheap and gives us language proxy via file extensions
      const { data: files } = await octokit.pulls.listFiles({
        owner,
        repo,
        pull_number: number,
        per_page: 100,
      });
      const languages = inferLanguages(files.map((f) => f.filename));

      results.push({
        number,
        title: full.title,
        bodyMd: full.body ?? null,
        url: full.html_url,
        repoFullName: `${owner}/${repo}`,
        repoId: full.base.repo.id,
        repoLanguage: full.base.repo.language ?? null,
        mergedAt: new Date(full.merged_at),
        additions: full.additions,
        deletions: full.deletions,
        languages,
      });

      if (results.length >= maxPrs) break;
    }
    if (data.items.length < 100) break;
    page += 1;
  }
  return results;
}

/**
 * Best-effort language inference from filenames.
 * Avoids an extra API call per repo; precise enough for "tag my stories."
 */
function inferLanguages(filenames: string[]): string[] {
  const map: Record<string, string> = {
    ts: "TypeScript",
    tsx: "TypeScript",
    js: "JavaScript",
    jsx: "JavaScript",
    py: "Python",
    rs: "Rust",
    go: "Go",
    java: "Java",
    kt: "Kotlin",
    rb: "Ruby",
    php: "PHP",
    c: "C",
    h: "C",
    cpp: "C++",
    cc: "C++",
    hpp: "C++",
    cs: "C#",
    swift: "Swift",
    scala: "Scala",
    sh: "Shell",
    yaml: "YAML",
    yml: "YAML",
    tf: "Terraform",
    sql: "SQL",
    proto: "Protobuf",
  };
  const found = new Set<string>();
  for (const name of filenames) {
    const ext = name.split(".").pop()?.toLowerCase();
    if (ext && map[ext]) found.add(map[ext]);
  }
  return [...found];
}

/** Persist a list of PR summaries. Returns the created contribution IDs. */
export async function persistPrs(
  userId: string,
  prs: PrSummary[],
): Promise<string[]> {
  const ids: string[] = [];

  for (const pr of prs) {
    const repo = await prisma.repository.upsert({
      where: {
        userId_githubRepoId: { userId, githubRepoId: BigInt(pr.repoId) },
      },
      create: {
        userId,
        githubRepoId: BigInt(pr.repoId),
        fullName: pr.repoFullName,
        primaryLanguage: pr.repoLanguage,
      },
      update: {
        fullName: pr.repoFullName,
        primaryLanguage: pr.repoLanguage,
        lastSyncedAt: new Date(),
      },
    });

    const contribution = await prisma.contribution.upsert({
      where: {
        userId_repositoryId_kind_githubId: {
          userId,
          repositoryId: repo.id,
          kind: "PR",
          githubId: BigInt(pr.number),
        },
      },
      create: {
        userId,
        repositoryId: repo.id,
        kind: "PR",
        githubId: BigInt(pr.number),
        title: pr.title,
        url: pr.url,
        bodyMd: pr.bodyMd,
        languages: pr.languages,
        additions: pr.additions,
        deletions: pr.deletions,
        mergedAt: pr.mergedAt,
      },
      update: {
        title: pr.title,
        bodyMd: pr.bodyMd,
        languages: pr.languages,
        additions: pr.additions,
        deletions: pr.deletions,
        mergedAt: pr.mergedAt,
      },
    });
    ids.push(contribution.id);
  }
  return ids;
}
