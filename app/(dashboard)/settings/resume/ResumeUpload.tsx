"use client";

/**
 * Upload a resume file. Server parses it with Claude and replaces
 * User.resume + User.resumeLastParsedAt. On success we refresh the page so
 * the ResumeEditor below re-mounts with the newly parsed data.
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

type UploadResponse = {
  uploadId?: string;
  model?: string;
  tokensUsed?: { input: number; output: number };
  blobUrl?: string | null;
  error?: string;
  message?: string;
};

export function ResumeUpload({
  lastParsedAt,
}: {
  lastParsedAt: Date | null;
}) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<UploadResponse | null>(null);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    setResult(null);
    const fd = new FormData();
    fd.append("file", file);
    startTransition(async () => {
      const r = await fetch("/api/resume/upload", { method: "POST", body: fd });
      const data = (await r.json()) as UploadResponse;
      setResult(data);
      if (r.ok) {
        setFile(null);
        // Reset the native input visually.
        (document.getElementById("resume-file") as HTMLInputElement | null)?.value &&
          ((document.getElementById("resume-file") as HTMLInputElement).value = "");
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-3 rounded-lg border border-dashed border-neutral-300 p-6 dark:border-neutral-700">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-600 dark:text-neutral-400">
            Upload a resume
          </h2>
          <p className="mt-1 text-xs text-neutral-500">
            PDF or plain text, ≤5MB. Claude extracts the structure and fills in
            the form below — <strong>this overwrites your current resume</strong>.
          </p>
        </div>
        {lastParsedAt && (
          <span className="shrink-0 font-mono text-[11px] text-neutral-500">
            last auto-filled {relTime(lastParsedAt)}
          </span>
        )}
      </div>

      <form onSubmit={submit} className="flex flex-wrap items-center gap-3">
        <input
          id="resume-file"
          type="file"
          accept="application/pdf,text/plain,text/markdown,.pdf,.txt,.md"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          disabled={pending}
          className="text-xs file:mr-3 file:rounded-md file:border file:border-neutral-300 file:bg-neutral-50 file:px-3 file:py-1.5 file:text-xs file:hover:bg-neutral-100 dark:file:border-neutral-700 dark:file:bg-neutral-900"
        />
        <button
          type="submit"
          disabled={!file || pending}
          className="rounded-md bg-neutral-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-neutral-700 disabled:opacity-50 dark:bg-white dark:text-neutral-900"
        >
          {pending ? "Parsing…" : "Upload & auto-fill"}
        </button>
      </form>

      {result && (
        <div
          className={`rounded-md p-3 text-xs ${
            result.error
              ? "bg-red-50 text-red-900 dark:bg-red-950/30 dark:text-red-200"
              : "bg-green-50 text-green-900 dark:bg-green-950/30 dark:text-green-200"
          }`}
        >
          {result.error ? (
            <>
              <strong>Failed:</strong> {result.error}
              {result.message && (
                <pre className="mt-1 overflow-x-auto font-mono text-[10px]">
                  {result.message}
                </pre>
              )}
            </>
          ) : (
            <>
              <strong>Saved.</strong> Your resume is now live on your public
              portfolio (parsed by{" "}
              <code className="font-mono">{result.model}</code>). Edit the form
              below and click <strong>Save resume</strong> only if you want to
              tweak what Claude extracted.
              {result.tokensUsed && (
                <span className="ml-2 font-mono text-[10px] text-neutral-500">
                  ({result.tokensUsed.input + result.tokensUsed.output} tokens)
                </span>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function relTime(d: Date | string): string {
  const then = typeof d === "string" ? new Date(d) : d;
  const secs = Math.max(1, Math.round((Date.now() - then.getTime()) / 1000));
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}
