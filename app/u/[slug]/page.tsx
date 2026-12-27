/**
 * Public, unauthenticated portfolio page: /u/{slug}
 *
 * Shows published stories only, grouped by repository. This is the URL
 * you put on your resume. Draft stories and portfolio-hidden users 404.
 */

import { notFound } from "next/navigation";
import Link from "next/link";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
// Keep the page server-rendered on each request so freshly published stories
// show up immediately. If we see load problems we'll add ISR with a tag.

type Portfolio = NonNullable<Awaited<ReturnType<typeof loadPortfolio>>>;
type StoryWithContext = Portfolio["stories"][number];

async function loadPortfolio(slug: string) {
  const user = await prisma.user.findUnique({
    where: { publicSlug: slug.toLowerCase() },
    select: {
      id: true,
      name: true,
      image: true,
      githubLogin: true,
      publicSlug: true,
      headline: true,
      bioMd: true,
      portfolioHidden: true,
    },
  });
  if (!user || user.portfolioHidden) return null;

  const stories = await prisma.story.findMany({
    where: { userId: user.id, published: true },
    include: { contribution: { include: { repository: true } } },
    orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
  });

  return { user, stories };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const data = await loadPortfolio(slug);
  if (!data) return { title: "brag" };
  const name = data.user.name ?? data.user.githubLogin ?? slug;
  const headline = data.user.headline ?? "Software engineer";
  return {
    title: `${name} — ${headline}`,
    description: `${name}'s engineering portfolio, auto-generated from GitHub pull requests.`,
  };
}

export default async function PortfolioPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const data = await loadPortfolio(slug);
  if (!data) notFound();

  const { user, stories } = data;
  const name = user.name ?? user.githubLogin ?? slug;

  // Group by repo, preserving per-repo ordering.
  const byRepo = new Map<
    string,
    { repo: StoryWithContext["contribution"]["repository"]; stories: StoryWithContext[] }
  >();
  for (const s of stories) {
    const key = s.contribution.repository.fullName;
    if (!byRepo.has(key)) {
      byRepo.set(key, { repo: s.contribution.repository, stories: [] });
    }
    byRepo.get(key)!.stories.push(s);
  }

  // All languages across all published stories, with frequency, for the sidebar.
  const langFreq = new Map<string, number>();
  for (const s of stories) {
    for (const l of s.contribution.languages) {
      langFreq.set(l, (langFreq.get(l) ?? 0) + 1);
    }
  }
  const topLangs = Array.from(langFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);

  return (
    <div className="mx-auto max-w-4xl space-y-12 px-6 py-16">
      {/* Header */}
      <header className="flex items-start gap-6 border-b border-neutral-200 pb-10 dark:border-neutral-800">
        {user.image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={user.image}
            alt={name}
            className="h-20 w-20 rounded-full border border-neutral-200 dark:border-neutral-800"
          />
        )}
        <div className="flex-1 space-y-2">
          <h1 className="text-4xl font-semibold tracking-tight">{name}</h1>
          {user.headline && (
            <p className="text-lg text-neutral-600 dark:text-neutral-400">
              {user.headline}
            </p>
          )}
          {user.bioMd && (
            <p className="whitespace-pre-wrap text-sm text-neutral-600 dark:text-neutral-400">
              {user.bioMd}
            </p>
          )}
          <div className="flex items-center gap-4 pt-2 font-mono text-xs text-neutral-500">
            {user.githubLogin && (
              <a
                href={`https://github.com/${user.githubLogin}`}
                target="_blank"
                rel="noreferrer"
                className="hover:text-neutral-900 dark:hover:text-neutral-100"
              >
                github.com/{user.githubLogin}
              </a>
            )}
            <span>·</span>
            <span>{stories.length} stories across {byRepo.size} projects</span>
          </div>
        </div>
      </header>

      {/* Tech summary */}
      {topLangs.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-mono text-xs uppercase tracking-widest text-neutral-500">
            Tech
          </h2>
          <div className="flex flex-wrap gap-2">
            {topLangs.map(([lang, count]) => (
              <span
                key={lang}
                className="rounded bg-neutral-100 px-2.5 py-1 font-mono text-xs text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
              >
                {lang} <span className="text-neutral-400">×{count}</span>
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Projects */}
      {stories.length === 0 ? (
        <section className="rounded-lg border border-dashed border-neutral-300 p-12 text-center dark:border-neutral-700">
          <p className="text-neutral-500">
            No published stories yet. Check back soon.
          </p>
        </section>
      ) : (
        <section className="space-y-10">
          <h2 className="font-mono text-xs uppercase tracking-widest text-neutral-500">
            Projects
          </h2>

          {Array.from(byRepo.values()).map(({ repo, stories: repoStories }) => (
            <div key={repo.id} className="space-y-4">
              <div className="flex items-baseline justify-between gap-4 border-b border-neutral-100 pb-2 dark:border-neutral-900">
                <h3 className="text-xl font-medium">
                  <a
                    href={`https://github.com/${repo.fullName}`}
                    target="_blank"
                    rel="noreferrer"
                    className="hover:underline"
                  >
                    {repo.fullName}
                  </a>
                </h3>
                <span className="font-mono text-xs text-neutral-500">
                  {repo.primaryLanguage ?? "—"} · {repoStories.length} contribution
                  {repoStories.length === 1 ? "" : "s"}
                </span>
              </div>

              <ul className="space-y-5">
                {repoStories.map((s) => (
                  <li
                    key={s.id}
                    id={`story-${s.id}`}
                    className="space-y-2 rounded-lg border border-neutral-200 p-5 dark:border-neutral-800"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <h4 className="text-base font-medium leading-snug">
                        {s.oneLiner}
                      </h4>
                      <a
                        href={s.contribution.url}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 font-mono text-xs text-neutral-500 hover:underline"
                      >
                        #{s.contribution.githubId.toString()}
                      </a>
                    </div>

                    {s.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {s.tags.map((t) => (
                          <span
                            key={t}
                            className="rounded bg-neutral-100 px-2 py-0.5 font-mono text-[11px] text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    )}

                    <details className="group pt-1">
                      <summary className="cursor-pointer text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
                        STAR breakdown
                      </summary>
                      <dl className="mt-3 space-y-3 text-sm">
                        <StarRow label="Situation" value={s.situation} />
                        <StarRow label="Task" value={s.task} />
                        <StarRow label="Action" value={s.action} />
                        <StarRow label="Result" value={s.result} />
                      </dl>
                    </details>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      <footer className="border-t border-neutral-200 pt-6 text-xs text-neutral-500 dark:border-neutral-800">
        Written by an AI agent from real GitHub pull requests.{" "}
        <Link href="/" className="hover:underline">
          Built with brag
        </Link>
        .
      </footer>
    </div>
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
