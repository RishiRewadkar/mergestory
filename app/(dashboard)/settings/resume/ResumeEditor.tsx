"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Resume, Experience, Education, Link as ResumeLink } from "@/lib/resume";

export function ResumeEditor({ initial }: { initial: Resume }) {
  const router = useRouter();
  const [resume, setResume] = useState<Resume>(initial);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    startTransition(async () => {
      const r = await fetch("/api/resume", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(resume),
      });
      if (!r.ok) {
        const d = (await r.json().catch(() => ({}))) as { error?: string };
        setMessage({ kind: "err", text: d.error ?? "Save failed." });
        return;
      }
      setMessage({ kind: "ok", text: "Saved." });
      router.refresh();
    });
  }

  function update<K extends keyof Resume>(key: K, value: Resume[K]) {
    setResume((r) => ({ ...r, [key]: value }));
  }

  return (
    <form onSubmit={save} className="space-y-10">
      {/* === Summary === */}
      <Section title="Summary" hint="One short paragraph. Think of it as the top of a résumé.">
        <textarea
          value={resume.summary ?? ""}
          onChange={(e) => update("summary", e.target.value || null)}
          rows={3}
          maxLength={2000}
          placeholder="Networking SWE at Cisco on SONiC. Previously built DevOps for Amazon Pay. MS Computer Science, USC."
          className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-transparent"
        />
      </Section>

      {/* === Location + Links === */}
      <Section title="Basics">
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className="text-xs text-neutral-500">Location</label>
            <input
              type="text"
              value={resume.location ?? ""}
              onChange={(e) => update("location", e.target.value || null)}
              maxLength={120}
              placeholder="San Jose, CA"
              className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-transparent"
            />
          </div>
        </div>

        <RepeaterList
          label="Links"
          items={resume.links}
          empty={{ label: "", url: "" } as ResumeLink}
          onChange={(v) => update("links", v)}
          renderItem={(l, upd) => (
            <div className="grid flex-1 grid-cols-[120px,1fr] gap-2">
              <input
                type="text"
                value={l.label}
                onChange={(e) => upd({ ...l, label: e.target.value })}
                maxLength={50}
                placeholder="LinkedIn"
                className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700 dark:bg-transparent"
              />
              <input
                type="url"
                value={l.url}
                onChange={(e) => upd({ ...l, url: e.target.value })}
                maxLength={300}
                placeholder="https://…"
                className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700 dark:bg-transparent"
              />
            </div>
          )}
        />
      </Section>

      {/* === Skills === */}
      <Section title="Skills" hint="Comma-separated. Shown as chips.">
        <input
          type="text"
          value={resume.skills.join(", ")}
          onChange={(e) =>
            update(
              "skills",
              e.target.value
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean)
                .slice(0, 50),
            )
          }
          placeholder="Python, gRPC, SONiC, Kubernetes, PostgreSQL, Next.js"
          className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-transparent"
        />
      </Section>

      {/* === Experience === */}
      <Section title="Experience">
        <RepeaterList
          label=""
          items={resume.experience}
          empty={
            {
              company: "",
              role: "",
              location: null,
              startDate: null,
              endDate: null,
              summary: null,
              highlights: [],
            } as Experience
          }
          onChange={(v) => update("experience", v)}
          renderItem={(x, upd) => (
            <div className="flex-1 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={x.role}
                  onChange={(e) => upd({ ...x, role: e.target.value })}
                  placeholder="Role"
                  className="rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-transparent"
                />
                <input
                  type="text"
                  value={x.company}
                  onChange={(e) => upd({ ...x, company: e.target.value })}
                  placeholder="Company"
                  className="rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-transparent"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  value={x.startDate ?? ""}
                  onChange={(e) => upd({ ...x, startDate: e.target.value || null })}
                  placeholder="Start (e.g. 2024-07)"
                  className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700 dark:bg-transparent"
                />
                <input
                  type="text"
                  value={x.endDate ?? ""}
                  onChange={(e) => upd({ ...x, endDate: e.target.value || null })}
                  placeholder="End (blank = now)"
                  className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700 dark:bg-transparent"
                />
                <input
                  type="text"
                  value={x.location ?? ""}
                  onChange={(e) => upd({ ...x, location: e.target.value || null })}
                  placeholder="Location"
                  className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700 dark:bg-transparent"
                />
              </div>
              <textarea
                value={x.summary ?? ""}
                onChange={(e) => upd({ ...x, summary: e.target.value || null })}
                rows={2}
                placeholder="One line about what you did there."
                className="w-full rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-transparent"
              />
              <input
                type="text"
                value={x.highlights.join(" · ")}
                onChange={(e) =>
                  upd({
                    ...x,
                    highlights: e.target.value
                      .split("·")
                      .map((s) => s.trim())
                      .filter(Boolean)
                      .slice(0, 10),
                  })
                }
                placeholder="Highlights separated by · (e.g. Shipped X · Led Y · Owned Z)"
                className="w-full rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700 dark:bg-transparent"
              />
            </div>
          )}
        />
      </Section>

      {/* === Education === */}
      <Section title="Education">
        <RepeaterList
          label=""
          items={resume.education}
          empty={
            {
              institution: "",
              degree: "",
              area: null,
              startYear: null,
              endYear: null,
              gpa: null,
              summary: null,
            } as Education
          }
          onChange={(v) => update("education", v)}
          renderItem={(x, upd) => (
            <div className="flex-1 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={x.institution}
                  onChange={(e) => upd({ ...x, institution: e.target.value })}
                  placeholder="University of Southern California"
                  className="rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-transparent"
                />
                <input
                  type="text"
                  value={x.degree}
                  onChange={(e) => upd({ ...x, degree: e.target.value })}
                  placeholder="MS Computer Science"
                  className="rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-transparent"
                />
              </div>
              <div className="grid grid-cols-4 gap-2">
                <input
                  type="text"
                  value={x.startYear ?? ""}
                  onChange={(e) => upd({ ...x, startYear: e.target.value || null })}
                  placeholder="Start year"
                  className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700 dark:bg-transparent"
                />
                <input
                  type="text"
                  value={x.endYear ?? ""}
                  onChange={(e) => upd({ ...x, endYear: e.target.value || null })}
                  placeholder="End year"
                  className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700 dark:bg-transparent"
                />
                <input
                  type="text"
                  value={x.area ?? ""}
                  onChange={(e) => upd({ ...x, area: e.target.value || null })}
                  placeholder="Area"
                  className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700 dark:bg-transparent"
                />
                <input
                  type="text"
                  value={x.gpa ?? ""}
                  onChange={(e) => upd({ ...x, gpa: e.target.value || null })}
                  placeholder="GPA e.g. 3.83/4"
                  maxLength={40}
                  className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700 dark:bg-transparent"
                />
              </div>
              <textarea
                value={x.summary ?? ""}
                onChange={(e) => upd({ ...x, summary: e.target.value || null })}
                rows={2}
                placeholder="Coursework, honors, etc. (optional)"
                maxLength={500}
                className="w-full rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700 dark:bg-transparent"
              />
            </div>
          )}
        />
      </Section>

      <div className="sticky bottom-4 z-10 flex items-center gap-4 rounded-lg border border-neutral-200 bg-white px-4 py-3 shadow-sm dark:border-neutral-800 dark:bg-neutral-950">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-neutral-900 px-5 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50 dark:bg-white dark:text-neutral-900"
        >
          {pending ? "Saving…" : "Save resume"}
        </button>
        {message && (
          <span
            className={`text-sm ${
              message.kind === "ok" ? "text-green-700 dark:text-green-400" : "text-red-600"
            }`}
          >
            {message.text}
          </span>
        )}
      </div>
    </form>
  );
}

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-600 dark:text-neutral-400">
          {title}
        </h2>
        {hint && <p className="mt-0.5 text-xs text-neutral-500">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function RepeaterList<T>({
  label,
  items,
  empty,
  onChange,
  renderItem,
}: {
  label: string;
  items: T[];
  empty: T;
  onChange: (next: T[]) => void;
  renderItem: (item: T, update: (next: T) => void) => React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      {label && <label className="text-xs text-neutral-500">{label}</label>}
      {items.map((item, i) => (
        <div
          key={i}
          className="flex items-start gap-2 rounded-md border border-neutral-200 p-2 dark:border-neutral-800"
        >
          {renderItem(item, (next) => {
            const copy = [...items];
            copy[i] = next;
            onChange(copy);
          })}
          <button
            type="button"
            onClick={() => onChange(items.filter((_, j) => j !== i))}
            className="shrink-0 rounded px-2 py-0.5 text-xs text-neutral-500 hover:text-red-600"
            aria-label="Remove"
          >
            ×
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...items, empty])}
        className="rounded-md border border-dashed border-neutral-300 px-3 py-1 text-xs text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
      >
        + Add
      </button>
    </div>
  );
}
