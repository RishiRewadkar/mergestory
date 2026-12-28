/**
 * Minimal structured JSON logger.
 *
 * Why not console.log?
 *   Vercel captures stdout per invocation. If every line is a JSON object with
 *   the same shape — level, time, request_id, event, fields — we can filter in
 *   the Vercel log UI (`event:anthropic_retry`, `level:error`, etc.) without
 *   paying for an external drain.
 *
 * Why not Pino/Winston?
 *   This project runs on serverless with cold-start sensitivity. A ~40-line
 *   logger beats a 400kB dependency we don't need.
 *
 * Usage:
 *   const log = createLogger("chat", { request_id, ip, slug });
 *   log.info("chat_start", { question_len: question.length });
 *   log.warn("anthropic_retry", { attempt, waitMs });
 *   log.error("agent_error", { err: msg });
 *
 * All logs go to stdout as a single JSON line. Captured by Vercel; grep-able.
 * Never log secrets (ANTHROPIC_API_KEY, etc.) — the logger does NOT scrub,
 * so just don't pass them in `fields`.
 */

export type Level = "info" | "warn" | "error" | "debug";

export type LogFields = Record<string, unknown>;

export type Logger = {
  info: (event: string, fields?: LogFields) => void;
  warn: (event: string, fields?: LogFields) => void;
  error: (event: string, fields?: LogFields) => void;
  debug: (event: string, fields?: LogFields) => void;
  /** Return a child logger with extra pinned fields. */
  child: (extra: LogFields) => Logger;
};

export function createLogger(surface: string, base: LogFields = {}): Logger {
  return build(surface, base);
}

function build(surface: string, base: LogFields): Logger {
  const emit = (level: Level, event: string, fields?: LogFields) => {
    const row = {
      t: new Date().toISOString(),
      level,
      surface,
      event,
      ...base,
      ...(fields ?? {}),
    };
    const line = safeStringify(row);
    // Vercel merges stderr + stdout per invocation; use the matching stream.
    if (level === "error" || level === "warn") {
      process.stderr.write(line + "\n");
    } else {
      process.stdout.write(line + "\n");
    }
  };

  return {
    info: (event, fields) => emit("info", event, fields),
    warn: (event, fields) => emit("warn", event, fields),
    error: (event, fields) => emit("error", event, fields),
    debug: (event, fields) => emit("debug", event, fields),
    child: (extra) => build(surface, { ...base, ...extra }),
  };
}

/** Avoid crashing on circular refs or BigInts. */
function safeStringify(obj: unknown): string {
  try {
    return JSON.stringify(obj, replacer);
  } catch {
    return JSON.stringify({ level: "error", event: "log_stringify_failed" });
  }
}

function replacer(_k: string, v: unknown): unknown {
  if (typeof v === "bigint") return v.toString();
  if (v instanceof Error) {
    return { name: v.name, message: v.message, stack: v.stack };
  }
  return v;
}

/** Fast ~ULID-ish request id. Not cryptographic; collision-safe for logs. */
export function newRequestId(prefix = "req"): string {
  const t = Date.now().toString(36);
  const r = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${t}_${r}`;
}
