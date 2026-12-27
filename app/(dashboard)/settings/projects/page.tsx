import Link from "next/link";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ProjectsManager } from "./ProjectsManager";

export const dynamic = "force-dynamic";

export default async function ProjectsSettingsPage() {
  const session = await auth();
  const userId = session!.user!.id!;

  const projects = await prisma.project.findMany({
    where: { userId },
    orderBy: [{ featured: "desc" }, { sortOrder: "asc" }, { pushedAt: "desc" }],
  });

  return (
    <section className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">My projects</h1>
          <p className="mt-2 max-w-2xl text-sm text-neutral-600 dark:text-neutral-400">
            Repos you own (not forks). Toggle <strong>Featured</strong> on the
            ones you want to appear on your public portfolio. Non-featured
            projects stay private.
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <Link
            href="/settings"
            className="text-xs text-neutral-500 hover:underline"
          >
            ← Back to settings
          </Link>
        </div>
      </div>

      <ProjectsManager
        initial={projects.map((p) => ({
          id: p.id,
          fullName: p.fullName,
          description: p.description,
          homepageUrl: p.homepageUrl,
          primaryLanguage: p.primaryLanguage,
          stars: p.stars,
          forks: p.forks,
          topics: p.topics,
          isArchived: p.isArchived,
          isPrivate: p.isPrivate,
          pushedAt: p.pushedAt?.toISOString() ?? null,
          featured: p.featured,
        }))}
      />
    </section>
  );
}
