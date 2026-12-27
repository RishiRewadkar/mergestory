"use client";

/**
 * A small toggle used on each story card: Draft ⇄ Published.
 *
 * Nothing on brag auto-publishes. The entire portfolio flow is gated
 * behind this one click, which is a deliberate human-in-the-loop checkpoint
 * for a product that lets an LLM write about *your* work.
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

export function PublishToggle({
  storyId,
  initialPublished,
  publicSlug,
}: {
  storyId: string;
  initialPublished: boolean;
  publicSlug: string | null;
}) {
  const [published, setPublished] = useState(initialPublished);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  async function toggle() {
    setError(null);
    const next = !published;
    const method = next ? "POST" : "DELETE";
    startTransition(async () => {
      const resp = await fetch(`/api/stories/${storyId}/publish`, { method });
      if (!resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? "failed");
        return;
      }
      setPublished(next);
      router.refresh();
    });
  }

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={toggle}
        disabled={pending}
        className={`rounded px-3 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${
          published
            ? "bg-green-100 text-green-800 hover:bg-green-200 dark:bg-green-950 dark:text-green-200"
            : "bg-neutral-200 text-neutral-700 hover:bg-neutral-300 dark:bg-neutral-800 dark:text-neutral-300"
        }`}
      >
        {pending ? "…" : published ? "✓ Published" : "Publish"}
      </button>

      {published && publicSlug && (
        <a
          href={`/u/${publicSlug}#story-${storyId}`}
          target="_blank"
          rel="noreferrer"
          className="text-xs text-neutral-500 hover:underline"
        >
          View on portfolio →
        </a>
      )}

      {error && <span className="text-xs text-red-600">{error}</span>}
    </div>
  );
}
