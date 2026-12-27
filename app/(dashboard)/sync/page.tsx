"use client";

import { useState } from "react";

type SyncResult = {
  syncRunId?: string;
  prsScanned?: number;
  reposScanned?: number;
  contributionsPersisted?: number;
  error?: string;
  message?: string;
};

type GenResult = {
  processed: number;
  succeeded: number;
  failed: number;
};

export default function SyncPage() {
  const [syncing, setSyncing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [genResult, setGenResult] = useState<GenResult | null>(null);

  async function doSync() {
    setSyncing(true);
    setSyncResult(null);
    try {
      const r = await fetch("/api/sync", { method: "POST" });
      setSyncResult(await r.json());
    } finally {
      setSyncing(false);
    }
  }

  async function doGenerate() {
    setGenerating(true);
    setGenResult(null);
    try {
      const r = await fetch("/api/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ limit: 10 }),
      });
      setGenResult(await r.json());
    } finally {
      setGenerating(false);
    }
  }

  return (
    <section className="space-y-10">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Sync your GitHub</h1>
        <p className="mt-2 text-neutral-500">
          Step 1: pull your merged PRs. Step 2: generate STAR stories (10 at a time to stay under API limits).
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <div className="rounded-lg border border-neutral-200 p-6 dark:border-neutral-800">
          <h2 className="text-lg font-medium">Step 1 — Pull PRs</h2>
          <p className="mt-1 text-sm text-neutral-500">
            Scans the last 3 years, up to 300 PRs. ~15–60s depending on your history.
          </p>
          <button
            onClick={doSync}
            disabled={syncing}
            className="mt-4 rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50 dark:bg-white dark:text-neutral-900"
          >
            {syncing ? "Syncing…" : "Sync now"}
          </button>
          {syncResult && (
            <pre className="mt-4 overflow-x-auto rounded bg-neutral-100 p-3 text-xs dark:bg-neutral-900">
              {JSON.stringify(syncResult, null, 2)}
            </pre>
          )}
        </div>

        <div className="rounded-lg border border-neutral-200 p-6 dark:border-neutral-800">
          <h2 className="text-lg font-medium">Step 2 — Generate stories</h2>
          <p className="mt-1 text-sm text-neutral-500">
            Claude produces one STAR story per PR without one yet. ~2–5s per PR.
          </p>
          <button
            onClick={doGenerate}
            disabled={generating}
            className="mt-4 rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50 dark:bg-white dark:text-neutral-900"
          >
            {generating ? "Generating…" : "Generate 10 stories"}
          </button>
          {genResult && (
            <pre className="mt-4 overflow-x-auto rounded bg-neutral-100 p-3 text-xs dark:bg-neutral-900">
              {JSON.stringify(genResult, null, 2)}
            </pre>
          )}
        </div>
      </div>

      <p className="text-xs text-neutral-500">
        Run Step 2 repeatedly until &ldquo;processed = 0&rdquo; to generate stories for every PR.
      </p>
    </section>
  );
}
