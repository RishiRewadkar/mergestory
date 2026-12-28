/**
 * Retry wrapper for Anthropic SDK calls.
 *
 * Anthropic's API returns transient errors with well-known codes:
 *   - 429 (rate_limit_error)   — org or per-API-key rate limit hit
 *   - 500 (api_error)          — generic server error
 *   - 502/503/504              — upstream/gateway
 *   - 529 (overloaded_error)   — Anthropic is intentionally shedding load
 *
 * For a public portfolio chat, surfacing any of these as a hard failure is
 * terrible UX. This wrapper applies exponential backoff with full jitter —
 * Peter Welch's "Exponential Backoff And Jitter" (AWS Arch Blog, 2015).
 *
 * Non-retryable errors (400 bad request, 401 auth, 404 not found) fail fast.
 *
 * Usage:
 *   const resp = await withAnthropicRetry(
 *     () => anthropic.messages.create({ ... }),
 *     { context: "chat-agent", log: (e) => emit(...) },
 *   );
 */

const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504, 529]);

const DEFAULT_MAX_RETRIES = 3;
// Base is 250ms. With jitter the sequence is roughly 0-250 / 0-500 / 0-1000 ms.
// Plus the server-honored Retry-After header when present.
const BASE_DELAY_MS = 250;
const MAX_DELAY_MS = 8_000;

export type RetryObserver = (ev: {
  phase: "attempt" | "retry" | "giveup";
  attempt: number; // 1-indexed
  waitMs?: number;
  status?: number;
  message?: string;
}) => void;

export type RetryOptions = {
  maxRetries?: number;
  context?: string; // free-form label for logs
  onEvent?: RetryObserver;
};

export async function withAnthropicRetry<T>(
  op: () => Promise<T>,
  opts: RetryOptions = {},
): Promise<T> {
  const maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
  const observe = opts.onEvent ?? (() => {});
  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    observe({ phase: "attempt", attempt });
    try {
      return await op();
    } catch (err) {
      lastErr = err;
      const status = extractStatus(err);
      const msg = extractMessage(err);
      const retryable = status !== null && RETRYABLE_STATUSES.has(status);

      // Last attempt or non-retryable — give up.
      if (attempt > maxRetries || !retryable) {
        observe({ phase: "giveup", attempt, status: status ?? undefined, message: msg });
        throw err;
      }

      const retryAfterSec = extractRetryAfterSec(err);
      const expWaitMs = Math.min(
        MAX_DELAY_MS,
        BASE_DELAY_MS * 2 ** (attempt - 1),
      );
      // Full jitter: random in [0, expWaitMs].
      const jittered = Math.floor(Math.random() * expWaitMs);
      // Honor server Retry-After if provided.
      const waitMs = retryAfterSec !== null
        ? Math.max(jittered, retryAfterSec * 1000)
        : jittered;

      observe({
        phase: "retry",
        attempt,
        waitMs,
        status: status ?? undefined,
        message: msg,
      });
      await sleep(waitMs);
    }
  }
  // Unreachable — the loop either returns or throws — but TS wants it.
  throw lastErr ?? new Error("withAnthropicRetry: exhausted");
}

function extractStatus(err: unknown): number | null {
  if (err && typeof err === "object") {
    const anyErr = err as { status?: unknown; statusCode?: unknown };
    if (typeof anyErr.status === "number") return anyErr.status;
    if (typeof anyErr.statusCode === "number") return anyErr.statusCode;
  }
  return null;
}

function extractMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

/** Parse Retry-After from Anthropic error headers (seconds). */
function extractRetryAfterSec(err: unknown): number | null {
  if (err && typeof err === "object") {
    const anyErr = err as { headers?: Record<string, string | undefined> };
    const h = anyErr.headers;
    if (h && typeof h["retry-after"] === "string") {
      const n = Number(h["retry-after"]);
      if (Number.isFinite(n) && n >= 0) return n;
    }
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
