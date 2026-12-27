/**
 * The allowlist is the one thing standing between you and someone draining
 * your Anthropic bill. It is read from env at request time (not module load)
 * so the Vercel dashboard can edit it without a redeploy.
 *
 *   BRAG_ALLOWED_LOGINS="rishirewadkar,RishiRewadkarCisco"
 *
 * Comma-separated, case-insensitive. Empty = allowlist is *disabled* (dev mode).
 * In prod this env var MUST be set — see `isAllowlistEnforced()`.
 */

import { prisma } from "@/lib/db";

export function getAllowedLogins(): string[] {
  const raw = process.env.BRAG_ALLOWED_LOGINS ?? "";
  return raw
    .toLowerCase()
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function isAllowlistEnforced(): boolean {
  return getAllowedLogins().length > 0;
}

export function isLoginAllowed(login: string | undefined | null): boolean {
  if (!login) return false;
  const allowed = getAllowedLogins();
  // If no allowlist is set, allow everyone. This is the DEV default so you
  // can scaffold without touching env; in production the Vercel cron will
  // fail-closed because we set the env there.
  if (allowed.length === 0) return true;
  return allowed.includes(login.toLowerCase());
}

/**
 * Identity merge.
 *
 * After each sign-in, we look for any OTHER User rows whose `githubLogin`
 * is also in the allowed list. All of those represent the same human, so
 * we fold them into one — keeping the oldest row as the canonical User
 * and moving all their data over.
 *
 * Idempotent: if there's nothing to merge (first sign-in), no-op.
 *
 * Returns the canonical user id (which may differ from the id that just
 * signed in — callers should treat this as the new "you").
 */
export async function mergeLinkedAccounts(currentUserId: string): Promise<string> {
  const allowed = getAllowedLogins();
  if (allowed.length < 2) return currentUserId;

  // All users whose githubLogin is in the link list, sorted oldest-first.
  const candidates = await prisma.user.findMany({
    where: {
      githubLogin: { in: allowed, mode: "insensitive" },
    },
    select: { id: true, githubLogin: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  if (candidates.length < 2) return currentUserId;

  const primary = candidates[0];
  const secondaries = candidates.slice(1);

  // Fold every secondary into the primary. We do each merge in its own
  // transaction so a partial failure doesn't leave orphan rows.
  for (const sec of secondaries) {
    await prisma.$transaction([
      // Move sessions FIRST so the active cookie still resolves after the
      // secondary User row is deleted.
      prisma.session.updateMany({
        where: { userId: sec.id },
        data: { userId: primary.id },
      }),
      prisma.account.updateMany({
        where: { userId: sec.id },
        data: { userId: primary.id },
      }),
      prisma.repository.updateMany({
        where: { userId: sec.id },
        data: { userId: primary.id },
      }),
      prisma.contribution.updateMany({
        where: { userId: sec.id },
        data: { userId: primary.id },
      }),
      prisma.story.updateMany({
        where: { userId: sec.id },
        data: { userId: primary.id },
      }),
      prisma.syncRun.updateMany({
        where: { userId: sec.id },
        data: { userId: primary.id },
      }),
      prisma.user.delete({ where: { id: sec.id } }),
    ]);
  }

  return primary.id;
}
