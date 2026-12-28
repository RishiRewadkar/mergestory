/**
 * Spend + rate controls for the public-facing /api/chat endpoint.
 *
 * Two orthogonal limits:
 *
 *   1. Daily $ cap          — hard ceiling on Anthropic spend per UTC day.
 *                             Default $0.25/day. Past this, /api/chat returns 429.
 *
 *   2. Per-IP hourly count  — max 5 chat starts per IP per UTC hour.
 *                             Prevents one misbehaving visitor from eating the
 *                             whole daily budget. Returns 429.
 *
 * Both are backed by the ChatUsage table (one row per bucket, with an
 * `expiresAt` for easy cleanup).
 *
 * Why DB instead of in-memory: Vercel's serverless functions run in short-lived
 * containers; an in-memory Map would reset constantly. Postgres is already
 * provisioned; one tiny row per bucket is noise.
 */

import { prisma } from "@/lib/db";
import { createHash } from "node:crypto";
import { createLogger } from "@/lib/log";

const log = createLogger("chat-limits");

// Hard caps — change here only.
export const DAILY_BUDGET_USD = 0.25;
export const PER_IP_PER_HOUR = 5;

// Claude Sonnet 5.6 pricing (per million tokens). Update when Anthropic changes.
const PRICE_IN_PER_MTOKEN = 3.0;
const PRICE_OUT_PER_MTOKEN = 15.0;

export function estimateCostUsd(tokensIn: number, tokensOut: number): number {
  return (
    (tokensIn * PRICE_IN_PER_MTOKEN + tokensOut * PRICE_OUT_PER_MTOKEN) /
    1_000_000
  );
}

// --- Bucket keys ---
function utcDayKey(d = new Date()): string {
  return `daily:${d.toISOString().slice(0, 10)}`; // daily:2026-12-28
}

function utcHourKey(d = new Date()): string {
  return d.toISOString().slice(0, 13); // 2026-12-28T14
}

function ipHourKey(ip: string, d = new Date()): string {
  return `ip:${ip}:${utcHourKey(d)}`;
}

// --- Checks ---

export type LimitVerdict =
  | { ok: true }
  | { ok: false; reason: "daily_budget" | "ip_hourly"; retryAfterSec: number };

/**
 * Called BEFORE dispatching a chat request. Returns ok=true if the request
 * should proceed; otherwise a 429-ready verdict with the reason.
 */
export async function checkLimits(ip: string): Promise<LimitVerdict> {
  const now = new Date();
  const dailyKey = utcDayKey(now);
  const ipKey = ipHourKey(ip, now);

  // Fail-open policy:
  //   If the DB itself is unreachable, we can't enforce caps. Returning 500
  //   to every user because our *monitoring* layer failed is worse than
  //   letting the request through — the Anthropic bill is still bounded by
  //   the daily budget which will be observed again on the next successful
  //   read. We log loudly so the operator can see it.
  let daily: Awaited<ReturnType<typeof prisma.chatUsage.findUnique>> = null;
  let ipBucket: Awaited<ReturnType<typeof prisma.chatUsage.findUnique>> = null;
  try {
    [daily, ipBucket] = await Promise.all([
      prisma.chatUsage.findUnique({ where: { key: dailyKey } }),
      prisma.chatUsage.findUnique({ where: { key: ipKey } }),
    ]);
  } catch (err) {
    log.error("check_limits_db_error", {
      err: err instanceof Error ? err.message : String(err),
    });
    return { ok: true }; // fail open
  }

  if (daily && daily.costUsd >= DAILY_BUDGET_USD) {
    const retryAfterSec = Math.max(
      60,
      Math.floor((endOfUtcDay(now).getTime() - now.getTime()) / 1000),
    );
    return { ok: false, reason: "daily_budget", retryAfterSec };
  }

  if (ipBucket && ipBucket.count >= PER_IP_PER_HOUR) {
    const retryAfterSec = Math.max(
      60,
      Math.floor((endOfUtcHour(now).getTime() - now.getTime()) / 1000),
    );
    return { ok: false, reason: "ip_hourly", retryAfterSec };
  }

  return { ok: true };
}

/**
 * Called AFTER the chat finishes (or at request start to pre-reserve a slot).
 * We bump the per-IP count once per request, and add the actual $ cost to
 * the daily bucket once we know it.
 */
export async function recordUsage(args: {
  ip: string;
  costUsd: number;
}): Promise<void> {
  const now = new Date();
  const dailyKey = utcDayKey(now);
  const ipKey = ipHourKey(args.ip, now);
  const dailyExpires = endOfUtcDay(now);
  const ipExpires = endOfUtcHour(now);

  await prisma.$transaction([
    prisma.chatUsage.upsert({
      where: { key: dailyKey },
      update: { count: { increment: 1 }, costUsd: { increment: args.costUsd } },
      create: {
        key: dailyKey,
        count: 1,
        costUsd: args.costUsd,
        expiresAt: dailyExpires,
      },
    }),
    prisma.chatUsage.upsert({
      where: { key: ipKey },
      update: { count: { increment: 1 } },
      create: { key: ipKey, count: 1, expiresAt: ipExpires },
    }),
  ]);
}

function endOfUtcDay(d: Date): Date {
  const x = new Date(d);
  x.setUTCHours(23, 59, 59, 999);
  return x;
}
function endOfUtcHour(d: Date): Date {
  const x = new Date(d);
  x.setUTCMinutes(59, 59, 999);
  return x;
}

// --- Response cache (24h) ---

/**
 * A short, intentionally lossy stoplist. English stopwords that rarely change
 * question intent — "a", "the", "is" etc. Dropping them raises cache hit rate
 * without changing the retrieved answer. Keep this list small on purpose; we
 * don't want to merge semantically different questions.
 */
const STOPWORDS = new Set([
  "a","an","the","is","are","was","were","be","been","being","am",
  "do","does","did","to","of","in","on","at","for","with","by","as",
  "and","or","but","if","then","else","this","that","these","those",
  "it","its","i","me","my","mine","you","your","yours","he","she","him","her",
  "please","can","could","would","should","will","shall","may","might",
  "tell","show","me","about","some","any","what","whats","whose","how",
  "why","when","where","there","here","hey","hi","hello",
]);

/**
 * Normalize a question into a canonical cache key input. Steps, in order:
 *
 *   1. Lowercase.
 *   2. Replace anything that isn't a letter, digit, or space with a space.
 *      (Kills ?,!, quotes, em-dashes — question marks were killing our
 *      hit rate because "what work?" ≠ "what work" ≠ "What  work").
 *   3. Collapse whitespace.
 *   4. Split into tokens, drop stopwords, drop single chars.
 *   5. De-duplicate (preserving first-seen order): "python python python"
 *      and "python" should cache as the same question.
 *   6. Sort alphabetically. "python what rishi" and "what rishi python"
 *      ask the same thing; order shouldn't matter for a cache key.
 *   7. Re-join with single spaces.
 *
 * Trade-off: #6 could theoretically collide "did X cause Y" with "did Y
 * cause X". That's rare for portfolio questions and worth the hit-rate gain.
 */
export function normalizeQuestionForCache(q: string): string {
  const stripped = q
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const tokens = stripped.split(" ").filter((t) => t.length > 1 && !STOPWORDS.has(t));
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const t of tokens) {
    if (!seen.has(t)) {
      seen.add(t);
      unique.push(t);
    }
  }
  unique.sort();
  return unique.join(" ");
}

export function hashQuestion(slug: string, q: string): string {
  const normalized = normalizeQuestionForCache(q);
  return createHash("sha256").update(`${slug}::${normalized}`).digest("hex");
}

export type CachedAnswer = {
  events: unknown; // array of SSE events to replay
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
};

export async function readCache(hash: string): Promise<CachedAnswer | null> {
  let row: Awaited<ReturnType<typeof prisma.chatCache.findUnique>>;
  try {
    row = await prisma.chatCache.findUnique({ where: { questionHash: hash } });
  } catch (err) {
    // Cache read failure must never block the request; just treat it as miss.
    log.error("read_cache_db_error", {
      err: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
  if (!row) return null;
  if (row.expiresAt < new Date()) return null;
  return {
    events: row.events,
    tokensIn: row.tokensIn,
    tokensOut: row.tokensOut,
    costUsd: row.costUsd,
  };
}

export async function writeCache(args: {
  hash: string;
  question: string;
  events: unknown;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  ttlHours?: number;
}): Promise<void> {
  const ttl = args.ttlHours ?? 24;
  const expiresAt = new Date(Date.now() + ttl * 3600 * 1000);
  await prisma.chatCache.upsert({
    where: { questionHash: args.hash },
    update: {
      question: args.question,
      events: args.events as object,
      model: args.model,
      tokensIn: args.tokensIn,
      tokensOut: args.tokensOut,
      costUsd: args.costUsd,
      expiresAt,
    },
    create: {
      questionHash: args.hash,
      question: args.question,
      events: args.events as object,
      model: args.model,
      tokensIn: args.tokensIn,
      tokensOut: args.tokensOut,
      costUsd: args.costUsd,
      expiresAt,
    },
  });
}

/**
 * Best-effort IP extraction. Vercel forwards the client IP in
 * x-forwarded-for; we take the first entry.
 */
export function clientIpFromHeaders(headers: Headers): string {
  const xff = headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  const real = headers.get("x-real-ip");
  if (real) return real.trim();
  return "unknown";
}
