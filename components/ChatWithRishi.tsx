"use client";

/**
 * Chat with Rishi's work — the live hosted agent on the portfolio.
 *
 * Posts to /api/chat and reads back an SSE stream. Renders each event:
 *   - "status"      → small italic subtle line
 *   - "tool_use"    → highlighted card (name + JSON input)
 *   - "tool_result" → small preview box under the tool_use
 *   - "text_delta"  → appends to the answer bubble
 *   - "done"        → footer with token + $ cost (zero if cached)
 *   - "error"       → red banner, surfaces retry-after
 *
 * The point of showing tool_use/tool_result live is the demo. Visitors watch
 * the agent reason in real time. That's the single most interview-impressive
 * thing on the page.
 */

import { useCallback, useRef, useState } from "react";

type ToolTurn = {
  id: string;
  name: string;
  input: Record<string, unknown>;
  preview?: string;
};

type AssistantTurn = {
  status: string[]; // "thinking (iteration 2)", etc.
  tools: ToolTurn[];
  text: string;
  done?: {
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
    cached?: boolean;
    iterations: number;
  };
  error?: { message: string; retryAfterSec?: number };
};

const EXAMPLES = [
  "Tell me about a time Rishi debugged a distributed systems bug",
  "What has Rishi shipped in Python?",
  "Walk me through a SONiC PR that touched multiple teams",
  "Show me projects where Rishi led a design decision",
];

export function ChatWithRishi({ slug }: { slug: string }) {
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [turn, setTurn] = useState<AssistantTurn | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const ask = useCallback(
    async (question: string) => {
      if (!question.trim()) return;
      setLoading(true);
      const initial: AssistantTurn = { status: [], tools: [], text: "" };
      setTurn(initial);
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;

      try {
        const resp = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question, slug }),
          signal: ac.signal,
        });

        if (!resp.ok) {
          // SSE-shaped error body: parse the single data: line.
          const text = await resp.text();
          const err = parseSingleEvent(text);
          setTurn({
            ...initial,
            error: {
              message: err?.message ?? `Request failed (${resp.status})`,
              retryAfterSec: err?.retryAfterSec,
            },
          });
          setLoading(false);
          return;
        }

        if (!resp.body) {
          setTurn({ ...initial, error: { message: "No stream body" } });
          setLoading(false);
          return;
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        let state: AssistantTurn = initial;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          // SSE events are terminated by blank lines.
          let idx;
          while ((idx = buf.indexOf("\n\n")) !== -1) {
            const raw = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const line = raw.split("\n").find((l) => l.startsWith("data: "));
            if (!line) continue;
            const event = safeJson(line.slice(6));
            if (!event) continue;
            state = applyEvent(state, event);
            setTurn({ ...state });
          }
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setTurn({
            status: [],
            tools: [],
            text: "",
            error: { message: (err as Error).message },
          });
        }
      } finally {
        setLoading(false);
      }
    },
    [slug],
  );

  return (
    <div className="space-y-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
        className="flex flex-col gap-2 sm:flex-row"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about Rishi's work — e.g. 'tell me about a time he debugged a distributed systems bug'"
          disabled={loading}
          className="flex-1 rounded border border-neutral-300 bg-white px-3 py-2 text-sm font-mono text-neutral-800 shadow-sm placeholder:text-neutral-400 focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="rounded bg-emerald-600 px-4 py-2 font-mono text-xs font-semibold uppercase tracking-wider text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? "thinking…" : "ask the agent"}
        </button>
      </form>

      {!turn && (
        <div className="flex flex-wrap gap-2">
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => {
                setInput(ex);
                ask(ex);
              }}
              className="rounded-full border border-neutral-300 bg-white px-3 py-1 font-mono text-[11px] text-neutral-600 transition hover:border-emerald-400 hover:text-emerald-800"
            >
              {ex}
            </button>
          ))}
        </div>
      )}

      {turn && <AgentTranscript turn={turn} />}

      <p className="font-mono text-[10px] text-neutral-500">
        Live Claude Sonnet agent ·{" "}
        <a
          href="/api/mcp"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-emerald-700"
        >
          /api/mcp
        </a>{" "}
        · rate limited · daily $ cap · 24h response cache
      </p>
    </div>
  );
}

function AgentTranscript({ turn }: { turn: AssistantTurn }) {
  return (
    <div className="space-y-3 rounded border border-neutral-200 bg-neutral-50 p-4">
      {turn.status.length > 0 && !turn.done && (
        <p className="font-mono text-[11px] italic text-neutral-500">
          {turn.status[turn.status.length - 1]}
        </p>
      )}

      {turn.tools.map((t) => (
        <div
          key={t.id}
          className="rounded border border-emerald-200 bg-white p-3"
        >
          <div className="font-mono text-[11px] text-emerald-800">
            <span className="mr-1">🔧</span>
            tool_use <span className="font-semibold">{t.name}</span>
            <span className="text-neutral-400"> (</span>
            <code className="text-neutral-700">
              {prettyArgs(t.input)}
            </code>
            <span className="text-neutral-400">)</span>
          </div>
          {t.preview && (
            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded bg-neutral-100 p-2 font-mono text-[10px] text-neutral-700">
              {t.preview}
              {t.preview.length >= 400 ? "…" : ""}
            </pre>
          )}
        </div>
      ))}

      {turn.text && (
        <div className="rounded border border-neutral-300 bg-white p-3 text-sm leading-relaxed text-neutral-800">
          {turn.text.split("\n").map((line, i) => (
            <p key={i} className={i > 0 ? "mt-2" : ""}>
              {line}
            </p>
          ))}
        </div>
      )}

      {turn.done && (
        <p className="font-mono text-[10px] text-neutral-500">
          agent finished · {turn.done.iterations} iteration
          {turn.done.iterations === 1 ? "" : "s"} ·{" "}
          {turn.done.tokensIn.toLocaleString()} in /{" "}
          {turn.done.tokensOut.toLocaleString()} out ·{" "}
          {turn.done.cached ? (
            <span className="text-emerald-700">
              cached (no new tokens, $0.00 to this query)
            </span>
          ) : (
            <>cost ≈ ${turn.done.costUsd.toFixed(4)}</>
          )}
        </p>
      )}

      {turn.error && (
        <div className="rounded border border-red-300 bg-red-50 p-3 font-mono text-[11px] text-red-800">
          {turn.error.message}
          {turn.error.retryAfterSec && (
            <span className="ml-1 text-red-600">
              (retry in ~
              {Math.ceil(turn.error.retryAfterSec / 60)}m)
            </span>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================
// Event reducer — immutable update per incoming SSE event.
// ============================================================

type SseEvent =
  | { type: "status"; msg: string }
  | {
      type: "tool_use";
      id: string;
      name: string;
      input: Record<string, unknown>;
    }
  | { type: "tool_result"; id: string; name: string; preview: string }
  | { type: "text_delta"; text: string }
  | {
      type: "done";
      tokensIn: number;
      tokensOut: number;
      costUsd: number;
      cached?: boolean;
      iterations: number;
    }
  | { type: "error"; message: string; retryAfterSec?: number };

function applyEvent(state: AssistantTurn, event: SseEvent): AssistantTurn {
  switch (event.type) {
    case "status":
      return { ...state, status: [...state.status, event.msg] };
    case "tool_use":
      return {
        ...state,
        tools: [
          ...state.tools,
          { id: event.id, name: event.name, input: event.input },
        ],
      };
    case "tool_result":
      return {
        ...state,
        tools: state.tools.map((t) =>
          t.id === event.id ? { ...t, preview: event.preview } : t,
        ),
      };
    case "text_delta":
      return { ...state, text: state.text + event.text };
    case "done":
      return {
        ...state,
        done: {
          tokensIn: event.tokensIn,
          tokensOut: event.tokensOut,
          costUsd: event.costUsd,
          cached: event.cached,
          iterations: event.iterations,
        },
      };
    case "error":
      return {
        ...state,
        error: { message: event.message, retryAfterSec: event.retryAfterSec },
      };
    default:
      return state;
  }
}

function safeJson(s: string): SseEvent | null {
  try {
    return JSON.parse(s) as SseEvent;
  } catch {
    return null;
  }
}

function parseSingleEvent(text: string): { message?: string; retryAfterSec?: number } | null {
  const line = text.split("\n").find((l) => l.startsWith("data: "));
  if (!line) return null;
  const e = safeJson(line.slice(6));
  if (e && e.type === "error") {
    return { message: e.message, retryAfterSec: e.retryAfterSec };
  }
  return null;
}

function prettyArgs(input: Record<string, unknown>): string {
  const entries = Object.entries(input);
  if (entries.length === 0) return "";
  return entries
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
    .join(", ");
}
