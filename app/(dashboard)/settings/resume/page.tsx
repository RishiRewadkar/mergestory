import Link from "next/link";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { parseResumeOrEmpty } from "@/lib/resume";
import { ResumeEditor } from "./ResumeEditor";
import { ResumeUpload } from "./ResumeUpload";

export const dynamic = "force-dynamic";

export default async function ResumeSettingsPage() {
  const session = await auth();
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: session!.user!.id! },
    select: { resume: true, resumeLastParsedAt: true, publicSlug: true },
  });
  const resume = parseResumeOrEmpty(user.resume);

  return (
    <section className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Resume</h1>
          <p className="mt-2 max-w-2xl text-sm text-neutral-600 dark:text-neutral-400">
            Appears on your public portfolio above projects. Upload a PDF to
            auto-fill, or edit directly below. Keep it tight — the stories
            underneath do the deep work.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Link
            href={`/u/${user.publicSlug}`}
            target="_blank"
            rel="noopener"
            className="text-xs font-medium text-neutral-900 underline underline-offset-2 hover:text-neutral-700 dark:text-neutral-100"
          >
            View on portfolio ↗
          </Link>
          <Link
            href="/settings"
            className="text-xs text-neutral-500 hover:underline"
          >
            ← Back to settings
          </Link>
        </div>
      </div>

      <ResumeUpload lastParsedAt={user.resumeLastParsedAt ?? null} />

      {/*
        The `key` forces React to remount the editor whenever a new resume is
        parsed. Without it, `useState<Resume>(initial)` locks onto the first
        prop and ignores subsequent updates after router.refresh() — which
        caused a Save to overwrite freshly-parsed data with empty state.
      */}
      <ResumeEditor
        key={user.resumeLastParsedAt?.toISOString() ?? "initial"}
        initial={resume}
      />
    </section>
  );
}
