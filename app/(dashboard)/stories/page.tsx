import Link from "next/link";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AgentTrace } from "@/components/AgentTrace";

export const dynamic = "force-dynamic";

export default async function StoriesPage() {
  const session = await auth();
  const userId = session!.user!.id!;

  const stories = await prisma.story.findMany({
    where: { userId },
    include: { contribution: { include: { repository: true } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  if (stories.length === 0) {
    return (
      <section className="space-y-6">
        <h1 className="text-3xl font-semibold tracking-tight">Your stories</h1>
        <div className="rounded-lg border border-dashed border-neutral-300 p-8 text-center dark:border-neutral-700">
          <p className="text-neutral-500">No stories yet.</p>
          <Link
            href="/sync"
            className="mt-4 inline-block rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900"
          >
            Sync your GitHub →
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-8">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-semibold tracking-tight">Your stories</h1>
        <p className="text-sm text-neutral-500">{stories.length} stories</p>
      </div>

      <div className="space-y-6">
        {stories.map((s) => (
          <article
            key={s.id}
            className="space-y-3 rounded-lg border border-neutral-200 p-6 dark:border-neutral-800"
          >
            <div className="flex items-start justify-between gap-4">
              <h2 className="text-lg font-medium leading-snug">{s.oneLiner}</h2>
              <a
                href={s.contribution.url}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 font-mono text-xs text-neutral-500 hover:underline"
              >
                {s.contribution.repository.fullName}#{s.contribution.githubId.toString()}
              </a>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {s.tags.map((t) => (
                <span
                  key={t}
                  className="rounded bg-neutral-100 px-2 py-0.5 font-mono text-xs text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
                >
                  {t}
                </span>
              ))}
              {s.contribution.languages.map((l) => (
                <span
                  key={l}
                  className="rounded bg-blue-50 px-2 py-0.5 font-mono text-xs text-blue-700 dark:bg-blue-950 dark:text-blue-300"
                >
                  {l}
                </span>
              ))}
            </div>

            <details className="group">
              <summary className="cursor-pointer text-sm text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100">
                STAR breakdown
              </summary>
              <dl className="mt-3 space-y-3 text-sm">
                <StarRow label="Situation" value={s.situation} />
                <StarRow label="Task" value={s.task} />
                <StarRow label="Action" value={s.action} />
                <StarRow label="Result" value={s.result} />
              </dl>
            </details>

            <AgentTrace
              trace={s.agentTrace as unknown as Parameters<typeof AgentTrace>[0]["trace"]}
              iterations={s.agentIterations}
              tokenUsage={s.tokenUsage as unknown as Parameters<typeof AgentTrace>[0]["tokenUsage"]}
            />
          </article>
        ))}
      </div>
    </section>
  );
}

function StarRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="font-mono text-[10px] uppercase tracking-widest text-neutral-500">
        {label}
      </dt>
      <dd className="mt-0.5 text-neutral-800 dark:text-neutral-200">{value}</dd>
    </div>
  );
}
