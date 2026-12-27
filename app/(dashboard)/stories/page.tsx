import Link from "next/link";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AgentTrace } from "@/components/AgentTrace";
import { PublishToggle } from "@/components/PublishToggle";

export const dynamic = "force-dynamic";

export default async function StoriesPage() {
  const session = await auth();
  const userId = session!.user!.id!;

  const [me, stories] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { publicSlug: true, portfolioHidden: true },
    }),
    prisma.story.findMany({
      where: { userId },
      include: { contribution: { include: { repository: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  ]);
  const publishedCount = stories.filter((s) => s.published).length;

  if (stories.length === 0) {
    return (
      <section className="space-y-6">
        <SectionHeader
          eyebrow="stories"
          title="Your stories"
          subtitle="Nothing generated yet — pull your PRs and run the agent."
        />
        <div className="rounded-lg border border-dashed border-neutral-300 bg-white p-10 text-center">
          <p className="text-neutral-600">No stories yet.</p>
          <Link
            href="/sync"
            className="mt-4 inline-block rounded-md bg-emerald-600 px-4 py-2 font-mono text-sm font-medium text-white hover:bg-emerald-500"
          >
            Sync your GitHub →
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeader
          eyebrow="stories"
          title="Your stories"
          subtitle={`${stories.length} total · ${publishedCount} published on your public portfolio`}
        />
        {me.publicSlug && !me.portfolioHidden && (
          <Link
            href={`/u/${me.publicSlug}`}
            target="_blank"
            className="rounded-md border border-neutral-300 bg-white px-3 py-2 font-mono text-sm text-neutral-700 hover:border-emerald-400 hover:text-emerald-700"
          >
            View portfolio /u/{me.publicSlug} ↗
          </Link>
        )}
      </div>

      <div className="space-y-5">
        {stories.map((s) => (
          <article
            key={s.id}
            id={`story-${s.id}`}
            className="space-y-4 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm"
          >
            <div className="flex items-start justify-between gap-4">
              <h2 className="text-lg font-semibold leading-snug text-neutral-900">
                {s.oneLiner}
              </h2>
              <a
                href={s.contribution.url}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 rounded-md border border-neutral-200 bg-neutral-50 px-2 py-1 font-mono text-xs text-neutral-600 hover:border-emerald-300 hover:text-emerald-700"
              >
                {s.contribution.repository.fullName}#{s.contribution.githubId.toString()}
              </a>
            </div>

            <PublishToggle
              storyId={s.id}
              initialPublished={s.published}
              publicSlug={me.publicSlug}
            />

            <div className="flex flex-wrap gap-1.5">
              {s.tags.map((t) => (
                <span
                  key={t}
                  className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-xs text-emerald-800"
                >
                  {t}
                </span>
              ))}
              {s.contribution.languages.map((l) => (
                <span
                  key={l}
                  className="rounded border border-neutral-200 bg-neutral-50 px-2 py-0.5 font-mono text-xs text-neutral-700"
                >
                  {l}
                </span>
              ))}
            </div>

            <details className="group">
              <summary className="cursor-pointer font-mono text-sm text-neutral-600 hover:text-emerald-700">
                ▸ STAR breakdown
              </summary>
              <dl className="mt-3 space-y-3 text-base">
                <StarRow label="S / Situation" value={s.situation} />
                <StarRow label="T / Task" value={s.task} />
                <StarRow label="A / Action" value={s.action} />
                <StarRow label="R / Result" value={s.result} />
              </dl>
            </details>

            <AgentTrace
              trace={
                s.agentTrace as unknown as Parameters<
                  typeof AgentTrace
                >[0]["trace"]
              }
              iterations={s.agentIterations}
              tokenUsage={
                s.tokenUsage as unknown as Parameters<
                  typeof AgentTrace
                >[0]["tokenUsage"]
              }
            />
          </article>
        ))}
      </div>
    </section>
  );
}

function SectionHeader({
  eyebrow,
  title,
  subtitle,
}: {
  eyebrow: string;
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="space-y-1">
      <p className="font-mono text-xs tracking-widest text-emerald-700">
        <span className="opacity-60">$</span> {eyebrow}
      </p>
      <h1 className="text-3xl font-bold tracking-tight text-neutral-900">
        {title}
      </h1>
      {subtitle && <p className="text-base text-neutral-600">{subtitle}</p>}
    </div>
  );
}

function StarRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="font-mono text-[11px] uppercase tracking-widest text-emerald-700">
        {label}
      </dt>
      <dd className="mt-0.5 text-neutral-800">{value}</dd>
    </div>
  );
}
