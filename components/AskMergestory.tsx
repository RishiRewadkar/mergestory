"use client";

/**
 * Interactive MCP-style playground, embedded on the portfolio page.
 *
 * Why: the real MCP server only works for visitors who install it in
 * Claude Desktop. That's a huge friction barrier. This component runs the
 * *same* keyword-ranking algorithm the MCP server uses, in the browser,
 * against the same public API. So a visitor can type a behavioral-interview
 * question right on the portfolio and see the top matching stories
 * instantly — no install, no auth, no Claude Desktop.
 */

import { useEffect, useMemo, useState } from "react";

type PR = {
  repo: string;
  title: string;
  url: string;
  mergedAt: string | null;
  languages: string[];
  kind: string;
};

type Story = {
  id: string;
  oneLiner: string;
  situation: string;
  task: string;
  action: string;
  result: string;
  tags: string[];
  pr: PR;
};

type StoriesResponse = {
  count: number;
  stories: Story[];
};

const EXAMPLES = [
  "Tell me about a time I debugged a test flake in a distributed system",
  "When have I worked on networking data-plane or ECMP?",
  "Describe a PR where I resolved a race condition",
  "A time I made a one-line fix that saved the team",
];

export function AskMergestory({ slug }: { slug: string }) {
  const [all, setAll] = useState<Story[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const resp = await fetch(
          `/api/public/users/${slug}/stories?limit=100`,
          { cache: "no-store" },
        );
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data: StoriesResponse = await resp.json();
        if (!cancelled) setAll(data.stories);
      } catch (err) {
        if (!cancelled)
          setLoadErr(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  const ranked = useMemo(() => {
    if (!submitted || !all) return [];
    return rankStories(all, submitted, 3);
  }, [submitted, all]);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = q.trim();
    if (trimmed.length < 3) return;
    setSubmitted(trimmed);
  }

  return (
    <div className="space-y-3">
      <form onSubmit={onSubmit} className="flex flex-col gap-2 sm:flex-row">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={
            all === null
              ? "Loading stories…"
              : "Ask: tell me about a time I…"
          }
          disabled={all === null}
          maxLength={400}
          className="flex-1 rounded-md border border-neutral-300 bg-white px-3 py-2 text-base text-neutral-900 placeholder-neutral-400 outline-none focus:border-emerald-500"
        />
        <button
          type="submit"
          disabled={all === null || q.trim().length < 3}
          className="rounded-md bg-emerald-600 px-4 py-2 font-mono text-sm text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          match →
        </button>
      </form>

      {loadErr && (
        <p className="text-xs text-red-600">Couldn&apos;t load stories: {loadErr}</p>
      )}

      {!submitted && all !== null && (
        <div className="flex flex-wrap gap-1.5">
          <span className="font-mono text-[11px] text-neutral-500">
            try:
          </span>
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => {
                setQ(ex);
                setSubmitted(ex);
              }}
              className="rounded-full border border-emerald-200 bg-white px-2 py-0.5 font-mono text-[11px] text-emerald-700 hover:bg-emerald-50"
            >
              &ldquo;{ex.slice(0, 50)}{ex.length > 50 ? "…" : ""}&rdquo;
            </button>
          ))}
        </div>
      )}

      {submitted && (
        <div className="space-y-3 pt-1">
          <div className="rounded-md border border-neutral-200 bg-white p-3 text-xs">
            <p className="font-mono text-[10px] uppercase tracking-widest text-neutral-500">
              same algorithm as <code className="text-emerald-700">match_for_behavioral_question</code> in mergestory-mcp
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-neutral-600">
              Ranks all {all?.length ?? 0} published stories by keyword
              overlap — tag match 3×, PR-title match 2×, STAR-body match 1×.
              Runs 100% in your browser against the public{" "}
              <code className="text-emerald-700">/api/public/users/{slug}/stories</code>{" "}
              endpoint.
            </p>
          </div>

          {ranked.length === 0 ? (
            <p className="rounded-md border border-neutral-200 bg-neutral-50 p-3 text-xs text-neutral-600">
              No matches. Try a different phrasing or broader terms.
            </p>
          ) : (
            <ol className="space-y-3">
              {ranked.map((s, i) => (
                <li key={s.id} className="rounded-md border border-neutral-200 bg-white p-3">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="font-mono text-[11px] text-emerald-700">
                      #{i + 1}
                    </span>
                    <a
                      href={s.pr.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm font-medium text-neutral-900 hover:text-emerald-700"
                    >
                      {s.oneLiner}
                    </a>
                  </div>
                  <p className="mt-0.5 font-mono text-[10px] text-neutral-500">
                    {s.pr.repo} ·{" "}
                    <a
                      href={s.pr.url}
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-emerald-700 hover:underline"
                    >
                      {s.pr.title}
                    </a>
                  </p>
                  <details className="mt-2">
                    <summary className="cursor-pointer font-mono text-[11px] text-neutral-500 hover:text-emerald-700">
                      expand STAR
                    </summary>
                    <div className="mt-2 space-y-1.5 text-xs leading-relaxed text-neutral-700">
                      <p><strong>Situation.</strong> {s.situation}</p>
                      <p><strong>Task.</strong> {s.task}</p>
                      <p><strong>Action.</strong> {s.action}</p>
                      <p><strong>Result.</strong> {s.result}</p>
                    </div>
                  </details>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}

// ---- Same ranker as mergestory-mcp/src/index.ts ----
function rankStories(stories: Story[], query: string, topN: number): Story[] {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);
  if (terms.length === 0) return stories.slice(0, topN);
  const scored = stories.map((s) => {
    const text = [
      s.oneLiner,
      s.situation,
      s.task,
      s.action,
      s.result,
      s.pr.title,
      ...s.tags,
    ]
      .join(" ")
      .toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (s.tags.some((t) => t.toLowerCase().includes(term))) score += 3;
      if (s.pr.title.toLowerCase().includes(term)) score += 2;
      if (text.includes(term)) score += 1;
    }
    return { story: s, score };
  });
  return scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topN)
    .map((x) => x.story);
}
