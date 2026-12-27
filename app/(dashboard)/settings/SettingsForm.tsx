"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

type Initial = {
  publicSlug: string;
  name: string;
  headline: string;
  bioMd: string;
  portfolioHidden: boolean;
};

export function SettingsForm({ initial }: { initial: Initial }) {
  const router = useRouter();
  const [publicSlug, setPublicSlug] = useState(initial.publicSlug);
  const [name, setName] = useState(initial.name);
  const [headline, setHeadline] = useState(initial.headline);
  const [bioMd, setBioMd] = useState(initial.bioMd);
  const [portfolioHidden, setPortfolioHidden] = useState(initial.portfolioHidden);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(
    null,
  );

  function save(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    startTransition(async () => {
      const resp = await fetch("/api/me", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          publicSlug,
          name: name.trim() || null,
          headline: headline.trim() || null,
          bioMd: bioMd.trim() || null,
          portfolioHidden,
        }),
      });
      if (!resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as { error?: string };
        setMessage({
          kind: "err",
          text:
            data.error === "slug_taken"
              ? "That slug is already taken."
              : data.error === "invalid_body"
                ? "Slug must be 2-32 lowercase letters/numbers/dashes and not reserved."
                : data.error ?? "Failed.",
        });
        return;
      }
      setMessage({ kind: "ok", text: "Saved." });
      router.refresh();
    });
  }

  return (
    <form onSubmit={save} className="max-w-2xl space-y-6">
      <Field label="Display name" hint="Shown as the big heading on your public portfolio. Defaults to your GitHub profile name, which is often the login — override it here.">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Rishi Rewadkar"
          maxLength={120}
          className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-base outline-none focus:border-emerald-400"
          required
        />
      </Field>

      <Field label="Public URL slug" hint="Your portfolio lives at /u/{slug}. Lowercase a-z, 0-9, and dashes.">
        <div className="flex items-center rounded-md border border-neutral-300 bg-white">
          <span className="px-3 py-2 font-mono text-sm text-neutral-500">
            /u/
          </span>
          <input
            type="text"
            value={publicSlug}
            onChange={(e) => setPublicSlug(e.target.value)}
            className="flex-1 bg-transparent py-2 pr-3 font-mono text-sm text-emerald-700 outline-none"
            required
            minLength={2}
            maxLength={32}
            pattern="[a-z0-9][a-z0-9-]*[a-z0-9]"
          />
        </div>
      </Field>

      <Field label="Headline" hint="One line under your name on the portfolio.">
        <input
          type="text"
          value={headline}
          onChange={(e) => setHeadline(e.target.value)}
          placeholder="e.g. Networking SWE at Cisco · ex-Amazon"
          maxLength={200}
          className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-base outline-none focus:border-emerald-400"
        />
      </Field>

      <Field label="Bio" hint="Free-form intro. Appears under the headline. Plain text for now; markdown later.">
        <textarea
          value={bioMd}
          onChange={(e) => setBioMd(e.target.value)}
          rows={4}
          maxLength={4000}
          placeholder="One or two sentences about what you work on."
          className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-base outline-none focus:border-emerald-400"
        />
      </Field>

      <Field label="Visibility" hint="Kill switch: hide the whole portfolio from the internet while leaving your data intact.">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={portfolioHidden}
            onChange={(e) => setPortfolioHidden(e.target.checked)}
            className="h-4 w-4 accent-emerald-600"
          />
          Hide my portfolio page (returns 404 to visitors)
        </label>
      </Field>

      <div className="flex items-center gap-4 border-t border-neutral-200 pt-5">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-emerald-600 px-5 py-2 font-mono text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          {pending ? "Saving…" : "Save settings"}
        </button>
        {message && (
          <span
            className={`font-mono text-sm ${
              message.kind === "ok" ? "text-emerald-700" : "text-red-600"
            }`}
          >
            {message.text}
          </span>
        )}
      </div>
    </form>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label className="block text-base font-semibold text-neutral-900">
        {label}
      </label>
      {hint && <p className="text-sm text-neutral-600">{hint}</p>}
      {children}
    </div>
  );
}
