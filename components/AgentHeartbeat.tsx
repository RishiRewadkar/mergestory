"use client";

/**
 * "Live" indicator for the portfolio hero — displays how recently the
 * agent ran, with a pulsing dot. Purely cosmetic but makes it obvious
 * the page isn't a static site.
 */

import { useEffect, useState } from "react";

export function AgentHeartbeat({
  lastRunIso,
  model,
}: {
  lastRunIso: string | null;
  model: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  if (!lastRunIso) return null;
  const then = new Date(lastRunIso).getTime();
  const diffMs = Math.max(0, now - then);
  return (
    <span className="inline-flex items-center gap-2 font-mono text-[11px] text-emerald-700">
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-600" />
      </span>
      last agent run {formatAgo(diffMs)} · {model}
    </span>
  );
}

function formatAgo(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 90) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d}d ago`;
}
