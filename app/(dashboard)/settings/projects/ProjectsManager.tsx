"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

type ProjectVM = {
  id: string;
  fullName: string;
  description: string | null;
  homepageUrl: string | null;
  primaryLanguage: string | null;
  stars: number;
  forks: number;
  topics: string[];
  isArchived: boolean;
  isPrivate: boolean;
  pushedAt: string | null;
  featured: boolean;
};

type SyncResult = {
  identities?: string[];
  totalOwned?: number;
  created?: number;
  updated?: number;
  error?: string;
};

export function ProjectsManager({ initial }: { initial: ProjectVM[] }) {
  const router = useRouter();
  const [projects, setProjects] = useState<ProjectVM[]>(initial);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [pending, startTransition] = useTransition();

  async function doSync() {
    setSyncing(true);
    setSyncResult(null);
    try {
      const r = await fetch("/api/projects/sync", { method: "POST" });
      setSyncResult(await r.json());
      router.refresh();
    } finally {
      setSyncing(false);
    }
  }

  function toggleFeatured(p: ProjectVM) {
    const next = !p.featured;
    setProjects((prev) =>
      prev.map((x) => (x.id === p.id ? { ...x, featured: next } : x)),
    );
    startTransition(async () => {
      const r = await fetch(`/api/projects/${p.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ featured: next }),
      });
      if (!r.ok) {
        // Rollback on failure.
        setProjects((prev) =>
          prev.map((x) => (x.id === p.id ? { ...x, featured: !next } : x)),
        );
      }
    });
  }

  const featuredCount = projects.filter((p) => p.featured).length;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        <div>
          <p className="text-sm font-medium">
            {projects.length} projects synced · {featuredCount} featured on
            portfolio
          </p>
          <p className="mt-1 text-xs text-neutral-500">
            Click to pull the latest from every linked GitHub account.
          </p>
        </div>
        <button
          onClick={doSync}
          disabled={syncing}
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50 dark:bg-white dark:text-neutral-900"
        >
          {syncing ? "Syncing…" : "Sync from GitHub"}
        </button>
      </div>

      {syncResult && (
        <pre className="overflow-x-auto rounded bg-neutral-100 p-3 text-xs dark:bg-neutral-900">
          {JSON.stringify(syncResult, null, 2)}
        </pre>
      )}

      {projects.length === 0 ? (
        <div className="rounded-lg border border-dashed border-neutral-300 p-10 text-center text-sm text-neutral-500 dark:border-neutral-700">
          No projects synced yet. Click <strong>Sync from GitHub</strong> above.
        </div>
      ) : (
        <ul className="space-y-3">
          {projects.map((p) => (
            <li
              key={p.id}
              className="flex items-start justify-between gap-4 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800"
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center gap-2">
                  <a
                    href={`https://github.com/${p.fullName}`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-sm font-medium hover:underline"
                  >
                    {p.fullName}
                  </a>
                  {p.isPrivate && (
                    <span className="rounded bg-yellow-100 px-1.5 py-0.5 font-mono text-[10px] text-yellow-900 dark:bg-yellow-950/30 dark:text-yellow-200">
                      private
                    </span>
                  )}
                  {p.isArchived && (
                    <span className="rounded bg-neutral-200 px-1.5 py-0.5 font-mono text-[10px] text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">
                      archived
                    </span>
                  )}
                </div>
                {p.description && (
                  <p className="text-sm text-neutral-600 dark:text-neutral-400">
                    {p.description}
                  </p>
                )}
                <div className="flex flex-wrap gap-2 text-xs text-neutral-500">
                  {p.primaryLanguage && (
                    <span className="font-mono">{p.primaryLanguage}</span>
                  )}
                  {p.stars > 0 && <span>★ {p.stars}</span>}
                  {p.forks > 0 && <span>⑂ {p.forks}</span>}
                  {p.topics.slice(0, 5).map((t) => (
                    <span
                      key={t}
                      className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono dark:bg-neutral-800"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              </div>
              <button
                onClick={() => toggleFeatured(p)}
                disabled={pending}
                className={`shrink-0 rounded px-3 py-1 text-xs font-medium transition-colors ${
                  p.featured
                    ? "bg-green-100 text-green-800 hover:bg-green-200 dark:bg-green-950 dark:text-green-200"
                    : "bg-neutral-200 text-neutral-700 hover:bg-neutral-300 dark:bg-neutral-800 dark:text-neutral-300"
                }`}
              >
                {p.featured ? "✓ Featured" : "Feature"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
