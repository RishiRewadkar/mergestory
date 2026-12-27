"use client";

import { useState } from "react";
import Link from "next/link";

type SyncResult = {
  syncRunId?: string;
  prsScanned?: number;
  reposScanned?: number;
  contributionsPersisted?: number;
  identities?: string[];
  error?: string;
  message?: string;
};

type ProjectSyncResult = {
  identities?: string[];
  totalOwned?: number;
  created?: number;
  updated?: number;
  error?: string;
};

type GenResult = {
  processed: number;
  succeeded: number;
  failed: number;
};

export default function SyncPage() {
  const [syncing, setSyncing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [syncingProjects, setSyncingProjects] = useState(false);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [projectSyncResult, setProjectSyncResult] =
    useState<ProjectSyncResult | null>(null);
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

  async function doSyncProjects() {
    setSyncingProjects(true);
    setProjectSyncResult(null);
    try {
      const r = await fetch("/api/projects/sync", { method: "POST" });
      setProjectSyncResult(await r.json());
    } finally {
      setSyncingProjects(false);
    }
  }

  async function doGenerate() {
    setGenerating(true);
    setGenResult(null);
    try {
      const r = await fetch("/api/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ limit: 5 }),
      });
      setGenResult(await r.json());
    } finally {
      setGenerating(false);
    }
  }

  return (
    <section className="space-y-10">
      <div className="space-y-1">
        <p className="font-mono text-xs tracking-widest text-emerald-700">
          <span className="opacity-60">$</span> sync
        </p>
        <h1 className="text-3xl font-bold tracking-tight text-neutral-900">
          Sync your GitHub
        </h1>
        <p className="max-w-2xl text-base text-neutral-600">
          Two-step pipeline. Pull merged PRs from GitHub, then the agent writes
          a STAR story for each one (5 PRs at a time — each one triggers
          multiple GitHub tool calls + a Claude message).
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Step
          number="1"
          title="Pull PRs"
          body="Scans the last 3 years, up to 300 PRs. Takes 15–60s depending on your history."
          buttonLabel={syncing ? "Syncing…" : "Sync PRs now"}
          busy={syncing}
          onClick={doSync}
          result={syncResult}
        />
        <Step
          number="2"
          title="Agent writes stories"
          body="Claude investigates each PR (diff, reviews, commits) via its tool-use loop before writing. ~20–45s per PR · 5 PRs per click."
          buttonLabel={
            generating ? "Agent working… (up to 4 min)" : "Run agent on 5 PRs"
          }
          busy={generating}
          onClick={doGenerate}
          result={genResult}
        />
      </div>

      <p className="text-sm text-neutral-600">
        Run step 2 repeatedly until &ldquo;processed: 0&rdquo; to cover every
        PR. Stories appear on{" "}
        <Link
          href="/stories"
          className="font-mono text-emerald-700 underline underline-offset-2 hover:text-emerald-600"
        >
          /stories
        </Link>{" "}
        as drafts — publish from there.
      </p>

      <div className="rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-xs tracking-widest text-emerald-700">
              <span className="opacity-60">$</span> bonus
            </p>
            <h2 className="mt-1 text-xl font-semibold text-neutral-900">
              Sync owned projects
            </h2>
            <p className="mt-2 max-w-xl text-base text-neutral-600">
              Pulls repos you own (not forks) from every linked GitHub account.
              Different from PR contributions — these feed the &ldquo;My
              projects&rdquo; grid on your portfolio. Mark favorites as
              featured from{" "}
              <Link
                href="/settings/projects"
                className="font-mono text-emerald-700 underline underline-offset-2 hover:text-emerald-600"
              >
                /settings/projects
              </Link>
              .
            </p>
          </div>
          <button
            onClick={doSyncProjects}
            disabled={syncingProjects}
            className="shrink-0 rounded-md bg-emerald-600 px-4 py-2 font-mono text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {syncingProjects ? "Syncing…" : "Sync projects"}
          </button>
        </div>
        {projectSyncResult && (
          <ResultBlock result={projectSyncResult} />
        )}
      </div>
    </section>
  );
}

function Step({
  number,
  title,
  body,
  buttonLabel,
  busy,
  onClick,
  result,
}: {
  number: string;
  title: string;
  body: string;
  buttonLabel: string;
  busy: boolean;
  onClick: () => void;
  result: unknown;
}) {
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
      <div>
        <p className="font-mono text-xs tracking-widest text-emerald-700">
          <span className="opacity-60">$</span> step {number}
        </p>
        <h2 className="mt-1 text-xl font-semibold text-neutral-900">{title}</h2>
      </div>
      <p className="text-base text-neutral-600">{body}</p>
      <button
        onClick={onClick}
        disabled={busy}
        className="mt-auto w-fit rounded-md bg-emerald-600 px-4 py-2 font-mono text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
      >
        {buttonLabel}
      </button>
      {result ? <ResultBlock result={result} /> : null}
    </div>
  );
}

function ResultBlock({ result }: { result: unknown }) {
  return (
    <pre className="mt-2 overflow-x-auto rounded-md border border-neutral-200 bg-neutral-50 p-3 font-mono text-xs leading-relaxed text-neutral-800">
      {JSON.stringify(result, null, 2)}
    </pre>
  );
}
