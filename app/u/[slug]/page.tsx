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
import { parseResumeOrEmpty, type Resume } from "@/lib/resume";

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
      resume: true,
    },
  });
  if (!user || user.portfolioHidden) return null;

  const [stories, projects] = await Promise.all([
    prisma.story.findMany({
      where: { userId: user.id, published: true },
      include: { contribution: { include: { repository: true } } },
      orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
    }),
    prisma.project.findMany({
      where: { userId: user.id, featured: true },
      orderBy: [{ sortOrder: "asc" }, { stars: "desc" }, { pushedAt: "desc" }],
    }),
  ]);

  const resume: Resume = parseResumeOrEmpty(user.resume);

  return { user, stories, projects, resume };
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

  const { user, stories, projects, resume } = data;
  const name = user.name ?? user.githubLogin ?? slug;

  // Repos the user OWNS — matched against their featured Projects by fullName.
  // This lets us classify each published Story as either "my project" or
  // "open source contribution".
  const ownedRepoNames = new Set(
    projects.map((p) => p.fullName.toLowerCase()),
  );

  // Split stories into "stories about repos I own" vs "OSS contributions".
  const ownStories: StoryWithContext[] = [];
  const ossStories: StoryWithContext[] = [];
  for (const s of stories) {
    if (ownedRepoNames.has(s.contribution.repository.fullName.toLowerCase())) {
      ownStories.push(s);
    } else {
      ossStories.push(s);
    }
  }

  // Group OSS contributions by repo so each upstream project gets a header.
  const ossByRepo = new Map<
    string,
    { repo: StoryWithContext["contribution"]["repository"]; stories: StoryWithContext[] }
  >();
  for (const s of ossStories) {
    const key = s.contribution.repository.fullName;
    if (!ossByRepo.has(key)) {
      ossByRepo.set(key, { repo: s.contribution.repository, stories: [] });
    }
    ossByRepo.get(key)!.stories.push(s);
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
            <span>
              {stories.length} stor{stories.length === 1 ? "y" : "ies"} ·{" "}
              {projects.length} project{projects.length === 1 ? "" : "s"} ·{" "}
              {ossByRepo.size} OSS repo{ossByRepo.size === 1 ? "" : "s"}
            </span>
          </div>
        </div>
      </header>

      {/* === Resume (summary + links + skills + experience + education) === */}
      {(resume.summary ||
        resume.links.length > 0 ||
        resume.skills.length > 0 ||
        resume.experience.length > 0 ||
        resume.education.length > 0) && <ResumeBlock resume={resume} />}

      {/* === Tech chips from stories === */}
      {topLangs.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-mono text-xs uppercase tracking-widest text-neutral-500">
            Tech seen in contributions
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

      {/* === My projects — repos the user owns + featured === */}
      {projects.length > 0 && (
        <section className="space-y-4">
          <h2 className="font-mono text-xs uppercase tracking-widest text-neutral-500">
            My projects
          </h2>
          <ul className="grid gap-4 md:grid-cols-2">
            {projects.map((p) => {
              const projStories = ownStories.filter(
                (s) =>
                  s.contribution.repository.fullName.toLowerCase() ===
                  p.fullName.toLowerCase(),
              );
              return (
                <li
                  key={p.id}
                  className="space-y-2 rounded-lg border border-neutral-200 p-5 dark:border-neutral-800"
                >
                  <div className="flex items-start justify-between gap-2">
                    <a
                      href={`https://github.com/${p.fullName}`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-sm font-medium hover:underline"
                    >
                      {p.fullName.split("/")[1] ?? p.fullName}
                    </a>
                    <div className="flex items-center gap-2 text-xs text-neutral-500">
                      {p.primaryLanguage && (
                        <span className="font-mono">{p.primaryLanguage}</span>
                      )}
                      {p.stars > 0 && <span>★ {p.stars}</span>}
                    </div>
                  </div>
                  {p.description && (
                    <p className="text-sm text-neutral-600 dark:text-neutral-400">
                      {p.description}
                    </p>
                  )}
                  {p.topics.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {p.topics.slice(0, 6).map((t) => (
                        <span
                          key={t}
                          className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                  {projStories.length > 0 && (
                    <details className="pt-1">
                      <summary className="cursor-pointer font-mono text-[11px] text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
                        {projStories.length} story{projStories.length === 1 ? "" : "s"}
                      </summary>
                      <ul className="mt-2 space-y-1 text-xs text-neutral-600 dark:text-neutral-400">
                        {projStories.map((s) => (
                          <li key={s.id}>• {s.oneLiner}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {p.homepageUrl && (
                    <a
                      href={p.homepageUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-block font-mono text-[11px] text-blue-600 hover:underline dark:text-blue-400"
                    >
                      {new URL(p.homepageUrl).hostname} ↗
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* === Open source contributions — PRs to repos I don't own === */}
      {ossByRepo.size > 0 && (
        <section className="space-y-6">
          <div>
            <h2 className="font-mono text-xs uppercase tracking-widest text-neutral-500">
              Open source contributions
            </h2>
            <p className="mt-1 text-xs text-neutral-500">
              Pull requests merged into projects I don&apos;t own, across{" "}
              {ossByRepo.size} upstream repos.
            </p>
          </div>

          {Array.from(ossByRepo.values()).map(({ repo, stories: repoStories }) => (
            <div key={repo.id} className="space-y-3">
              <div className="flex items-baseline justify-between gap-4 border-b border-neutral-100 pb-2 dark:border-neutral-900">
                <h3 className="text-base font-medium">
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
                  {repo.primaryLanguage ?? "—"} · {repoStories.length} PR
                  {repoStories.length === 1 ? "" : "s"}
                </span>
              </div>

              <ul className="space-y-3">
                {repoStories.map((s) => (
                  <li
                    key={s.id}
                    id={`story-${s.id}`}
                    className="space-y-2 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <h4 className="text-sm font-medium leading-snug">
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
                            className="rounded bg-neutral-100 px-2 py-0.5 font-mono text-[10px] text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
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
                      <dl className="mt-2 space-y-2 text-sm">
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

      {/* Empty state — only shown if there's nothing anywhere */}
      {stories.length === 0 && projects.length === 0 && (
        <section className="rounded-lg border border-dashed border-neutral-300 p-12 text-center dark:border-neutral-700">
          <p className="text-neutral-500">Nothing published yet. Check back soon.</p>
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

function ResumeBlock({ resume }: { resume: Resume }) {
  return (
    <section className="space-y-6">
      {resume.summary && (
        <div>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
            {resume.summary}
          </p>
        </div>
      )}

      {resume.links.length > 0 && (
        <div className="flex flex-wrap gap-3 font-mono text-xs">
          {resume.links.map((l, i) => (
            <a
              key={i}
              href={l.url}
              target="_blank"
              rel="noreferrer"
              className="text-blue-600 hover:underline dark:text-blue-400"
            >
              {l.label} ↗
            </a>
          ))}
        </div>
      )}

      {resume.skills.length > 0 && (
        <div className="space-y-2">
          <h2 className="font-mono text-xs uppercase tracking-widest text-neutral-500">
            Skills
          </h2>
          <div className="flex flex-wrap gap-2">
            {resume.skills.map((s) => (
              <span
                key={s}
                className="rounded bg-blue-50 px-2 py-0.5 font-mono text-xs text-blue-800 dark:bg-blue-950/50 dark:text-blue-300"
              >
                {s}
              </span>
            ))}
          </div>
        </div>
      )}

      {resume.experience.length > 0 && (
        <div className="space-y-4">
          <h2 className="font-mono text-xs uppercase tracking-widest text-neutral-500">
            Experience
          </h2>
          <ul className="space-y-4">
            {resume.experience.map((x, i) => (
              <li key={i} className="space-y-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-base font-medium">
                    {x.role} <span className="text-neutral-500">· {x.company}</span>
                  </h3>
                  <span className="font-mono text-xs text-neutral-500">
                    {x.startDate ?? ""}
                    {x.startDate || x.endDate ? " – " : ""}
                    {x.endDate ?? (x.startDate ? "present" : "")}
                    {x.location ? ` · ${x.location}` : ""}
                  </span>
                </div>
                {x.summary && (
                  <p className="text-sm text-neutral-600 dark:text-neutral-400">
                    {x.summary}
                  </p>
                )}
                {x.highlights.length > 0 && (
                  <ul className="list-inside list-disc space-y-0.5 pl-1 text-sm text-neutral-600 dark:text-neutral-400">
                    {x.highlights.map((h, j) => (
                      <li key={j}>{h}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {resume.education.length > 0 && (
        <div className="space-y-3">
          <h2 className="font-mono text-xs uppercase tracking-widest text-neutral-500">
            Education
          </h2>
          <ul className="space-y-2">
            {resume.education.map((e, i) => (
              <li key={i} className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-sm">
                  <strong>{e.degree}</strong>
                  {e.area ? `, ${e.area}` : ""} ·{" "}
                  <span className="text-neutral-500">{e.institution}</span>
                </span>
                <span className="font-mono text-xs text-neutral-500">
                  {e.startYear ?? ""}
                  {e.startYear || e.endYear ? " – " : ""}
                  {e.endYear ?? ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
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
