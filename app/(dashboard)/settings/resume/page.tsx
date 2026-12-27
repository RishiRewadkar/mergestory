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
    select: { resume: true, resumeLastParsedAt: true },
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
        <Link
          href="/settings"
          className="text-xs text-neutral-500 hover:underline"
        >
          ← Back to settings
        </Link>
      </div>

      <ResumeUpload lastParsedAt={user.resumeLastParsedAt ?? null} />

      <ResumeEditor initial={resume} />
    </section>
  );
}
