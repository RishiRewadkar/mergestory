/**
 * Public portfolio page: /u/{slug}
 *
 * Design philosophy (influenced by brittanychiang.com, leerob.io, fasterthanli.me):
 *   - Strong hero: name, title, one-line pitch, social anchors.
 *   - One featured project (sortOrder=0) gets a BIG spotlight with pitch,
 *     highlights, tech stack, and architecture diagram (Mermaid).
 *   - Remaining projects as a 2-col grid; each clickable to its own section.
 *   - Resume is a tight below-the-fold block.
 *   - OSS contributions grouped by upstream repo.
 *
 * Draft-first: nothing shows up here until the owner publishes/features it.
 */

import { notFound } from "next/navigation";
import Link from "next/link";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { parseResumeOrEmpty, type Resume } from "@/lib/resume";
import { Mermaid } from "@/components/Mermaid";

export const dynamic = "force-dynamic";

type Portfolio = NonNullable<Awaited<ReturnType<typeof loadPortfolio>>>;
type StoryWithContext = Portfolio["stories"][number];
type ProjectRow = Portfolio["projects"][number];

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
    description: `${name}'s engineering portfolio, auto-generated from GitHub pull requests by an AI agent.`,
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
  const headline =
    user.headline ??
    resume.experience[0]?.role ??
    "Software Engineer";

  // "Hero project" = the one with the lowest sortOrder (default: brag).
  const hero = projects[0] ?? null;
  const otherProjects = projects.slice(1);

  // Classify stories as about-my-projects vs upstream OSS.
  const ownedNames = new Set(projects.map((p) => p.fullName.toLowerCase()));
  const ownStories: StoryWithContext[] = [];
  const ossStories: StoryWithContext[] = [];
  for (const s of stories) {
    if (ownedNames.has(s.contribution.repository.fullName.toLowerCase())) {
      ownStories.push(s);
    } else {
      ossStories.push(s);
    }
  }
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

  return (
    <div className="min-h-screen bg-gradient-to-b from-white to-neutral-50 text-neutral-900 dark:from-neutral-950 dark:to-black dark:text-neutral-100">
      {/* Sticky top bar — subtle anchor nav */}
      <nav className="sticky top-0 z-20 border-b border-neutral-200/60 bg-white/80 backdrop-blur dark:border-neutral-800/60 dark:bg-neutral-950/80">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-3">
          <span className="font-mono text-xs text-neutral-500">
            {user.githubLogin}
          </span>
          <div className="flex items-center gap-5 font-mono text-xs text-neutral-500">
            {hero && (
              <a href="#featured" className="hover:text-neutral-900 dark:hover:text-neutral-100">
                featured
              </a>
            )}
            {otherProjects.length > 0 && (
              <a href="#projects" className="hover:text-neutral-900 dark:hover:text-neutral-100">
                projects
              </a>
            )}
            {ossByRepo.size > 0 && (
              <a href="#oss" className="hover:text-neutral-900 dark:hover:text-neutral-100">
                open&nbsp;source
              </a>
            )}
            {(resume.experience.length > 0 || resume.education.length > 0) && (
              <a href="#resume" className="hover:text-neutral-900 dark:hover:text-neutral-100">
                resume
              </a>
            )}
          </div>
        </div>
      </nav>

      <div className="mx-auto max-w-5xl space-y-24 px-6 py-16">
        {/* ============== HERO ============== */}
        <header className="flex flex-col items-start gap-8 md:flex-row md:items-center">
          {user.image && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={user.image}
              alt={name}
              className="h-28 w-28 shrink-0 rounded-full border-2 border-neutral-200 object-cover shadow-sm dark:border-neutral-800"
            />
          )}
          <div className="flex-1 space-y-4">
            <div className="space-y-1">
              <p className="font-mono text-xs uppercase tracking-widest text-blue-600 dark:text-blue-400">
                Hi, I&apos;m
              </p>
              <h1 className="text-5xl font-semibold tracking-tight md:text-6xl">
                {name}.
              </h1>
              <p className="text-xl text-neutral-600 dark:text-neutral-400">
                {headline}
              </p>
            </div>

            {resume.summary && (
              <p className="max-w-2xl whitespace-pre-wrap text-base leading-relaxed text-neutral-700 dark:text-neutral-300">
                {resume.summary}
              </p>
            )}

            {/* Quick links row */}
            <div className="flex flex-wrap items-center gap-4 pt-2 font-mono text-xs">
              {user.githubLogin && (
                <a
                  href={`https://github.com/${user.githubLogin}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
                >
                  github
                </a>
              )}
              {resume.links.map((l, i) => (
                <a
                  key={i}
                  href={l.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
                >
                  {l.label.toLowerCase()}
                </a>
              ))}
              {resume.location && (
                <span className="text-neutral-500">· {resume.location}</span>
              )}
            </div>

            {/* Stats */}
            <div className="flex gap-6 pt-2 font-mono text-xs text-neutral-500">
              <span>
                <strong className="text-neutral-900 dark:text-neutral-100">
                  {projects.length}
                </strong>{" "}
                project{projects.length === 1 ? "" : "s"}
              </span>
              <span>
                <strong className="text-neutral-900 dark:text-neutral-100">
                  {stories.length}
                </strong>{" "}
                stor{stories.length === 1 ? "y" : "ies"}
              </span>
              <span>
                <strong className="text-neutral-900 dark:text-neutral-100">
                  {ossByRepo.size}
                </strong>{" "}
                OSS repo{ossByRepo.size === 1 ? "" : "s"}
              </span>
            </div>
          </div>
        </header>

        {/* ============== FEATURED HERO PROJECT ============== */}
        {hero && <FeaturedProjectCard project={hero} stories={ownStories.filter(s => s.contribution.repository.fullName.toLowerCase() === hero.fullName.toLowerCase())} />}

        {/* ============== OTHER PROJECTS ============== */}
        {otherProjects.length > 0 && (
          <section id="projects" className="space-y-6 scroll-mt-20">
            <SectionHeader
              eyebrow="02"
              title="Other projects"
              subtitle="Side work and older repos still worth a look."
            />
            <ul className="grid gap-5 md:grid-cols-2">
              {otherProjects.map((p) => (
                <ProjectCard
                  key={p.id}
                  project={p}
                  stories={ownStories.filter(
                    (s) =>
                      s.contribution.repository.fullName.toLowerCase() ===
                      p.fullName.toLowerCase(),
                  )}
                />
              ))}
            </ul>
          </section>
        )}

        {/* ============== OPEN SOURCE CONTRIBUTIONS ============== */}
        {ossByRepo.size > 0 && (
          <section id="oss" className="space-y-6 scroll-mt-20">
            <SectionHeader
              eyebrow="03"
              title="Open source contributions"
              subtitle={`Pull requests merged into ${ossByRepo.size} upstream project${ossByRepo.size === 1 ? "" : "s"} I don't own.`}
            />
            <div className="space-y-8">
              {Array.from(ossByRepo.values()).map(({ repo, stories: repoStories }) => (
                <div key={repo.id} className="space-y-3">
                  <div className="flex items-baseline justify-between gap-4 border-b border-neutral-200 pb-2 dark:border-neutral-800">
                    <h3 className="text-lg font-semibold">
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
                      <StoryCard key={s.id} story={s} />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* ============== RESUME ============== */}
        {(resume.experience.length > 0 ||
          resume.education.length > 0 ||
          resume.skills.length > 0) && (
          <section id="resume" className="space-y-6 scroll-mt-20">
            <SectionHeader
              eyebrow="04"
              title="Experience & education"
            />
            <ResumeBlock resume={resume} />
          </section>
        )}

        {/* Empty state */}
        {stories.length === 0 && projects.length === 0 && (
          <section className="rounded-lg border border-dashed border-neutral-300 p-16 text-center dark:border-neutral-700">
            <p className="text-neutral-500">Nothing published yet. Check back soon.</p>
          </section>
        )}

        {/* Footer */}
        <footer className="border-t border-neutral-200 pt-8 pb-4 text-center text-xs text-neutral-500 dark:border-neutral-800">
          Written by an AI agent from real GitHub pull requests.{" "}
          <Link href="/" className="underline hover:text-neutral-900 dark:hover:text-neutral-100">
            Built with brag
          </Link>
          .
        </footer>
      </div>
    </div>
  );
}

/* ============================================================
   Components
   ============================================================ */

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
      <p className="font-mono text-xs tracking-widest text-neutral-400">
        {eyebrow} /
      </p>
      <h2 className="text-3xl font-semibold tracking-tight">{title}</h2>
      {subtitle && (
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          {subtitle}
        </p>
      )}
    </div>
  );
}

function FeaturedProjectCard({
  project,
  stories,
}: {
  project: ProjectRow;
  stories: StoryWithContext[];
}) {
  const name = project.fullName.split("/")[1] ?? project.fullName;
  return (
    <section id="featured" className="scroll-mt-20">
      <SectionHeader
        eyebrow="01"
        title="Featured project"
        subtitle="What I'm most excited about right now."
      />

      <div className="mt-6 overflow-hidden rounded-2xl border border-neutral-200 bg-gradient-to-br from-white via-blue-50/30 to-white shadow-sm dark:border-neutral-800 dark:from-neutral-950 dark:via-blue-950/20 dark:to-neutral-950">
        <div className="space-y-6 p-8">
          {/* Title row */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <a
                href={`https://github.com/${project.fullName}`}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-xs uppercase tracking-widest text-blue-600 hover:underline dark:text-blue-400"
              >
                {project.fullName} ↗
              </a>
              <h3 className="mt-1 text-4xl font-semibold tracking-tight">
                {name}
              </h3>
              {project.pitch ? (
                <p className="mt-2 max-w-2xl text-lg text-neutral-700 dark:text-neutral-300">
                  {project.pitch}
                </p>
              ) : project.description ? (
                <p className="mt-2 max-w-2xl text-lg text-neutral-700 dark:text-neutral-300">
                  {project.description}
                </p>
              ) : null}
            </div>
            <div className="flex items-center gap-3 text-xs text-neutral-500">
              {project.primaryLanguage && (
                <span className="rounded-full border border-neutral-200 px-3 py-1 font-mono dark:border-neutral-800">
                  {project.primaryLanguage}
                </span>
              )}
              {project.stars > 0 && (
                <span className="font-mono">★ {project.stars}</span>
              )}
            </div>
          </div>

          {/* Tech stack chips */}
          {project.techStack.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {project.techStack.map((t) => (
                <span
                  key={t}
                  className="rounded bg-blue-100 px-2 py-0.5 font-mono text-[11px] text-blue-800 dark:bg-blue-950/50 dark:text-blue-300"
                >
                  {t}
                </span>
              ))}
            </div>
          )}

          {/* Highlights */}
          {project.highlights.length > 0 && (
            <div className="space-y-2">
              <p className="font-mono text-[11px] uppercase tracking-widest text-neutral-500">
                What I built
              </p>
              <ul className="space-y-1.5 text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
                {project.highlights.map((h, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-0.5 text-blue-500">▸</span>
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Mermaid diagram */}
          {project.diagramMermaid && (
            <div className="space-y-2">
              <p className="font-mono text-[11px] uppercase tracking-widest text-neutral-500">
                {project.diagramType === "erd"
                  ? "Data model"
                  : project.diagramType === "flow"
                    ? "Request flow"
                    : "Architecture"}
              </p>
              <Mermaid chart={project.diagramMermaid} />
            </div>
          )}

          {/* Link row */}
          <div className="flex flex-wrap items-center gap-3 border-t border-neutral-200 pt-5 text-xs dark:border-neutral-800">
            <a
              href={`https://github.com/${project.fullName}`}
              target="_blank"
              rel="noreferrer"
              className="rounded-md bg-neutral-900 px-3 py-1.5 font-mono text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
            >
              View on GitHub ↗
            </a>
            {project.homepageUrl && (
              <a
                href={project.homepageUrl}
                target="_blank"
                rel="noreferrer"
                className="rounded-md border border-neutral-300 px-3 py-1.5 font-mono text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-900"
              >
                {new URL(project.homepageUrl).hostname} ↗
              </a>
            )}
            {stories.length > 0 && (
              <span className="font-mono text-neutral-500">
                {stories.length} merged PR{stories.length === 1 ? "" : "s"} shipped
              </span>
            )}
          </div>

          {/* Related stories */}
          {stories.length > 0 && (
            <details className="group">
              <summary className="cursor-pointer font-mono text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
                Show all stories from this project
              </summary>
              <ul className="mt-3 space-y-3">
                {stories.map((s) => (
                  <StoryCard key={s.id} story={s} compact />
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>
    </section>
  );
}

function ProjectCard({
  project,
  stories,
}: {
  project: ProjectRow;
  stories: StoryWithContext[];
}) {
  const name = project.fullName.split("/")[1] ?? project.fullName;
  return (
    <li className="group flex flex-col gap-3 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm transition hover:border-neutral-300 hover:shadow-md dark:border-neutral-800 dark:bg-neutral-950 dark:hover:border-neutral-700">
      <div className="flex items-start justify-between gap-2">
        <a
          href={`https://github.com/${project.fullName}`}
          target="_blank"
          rel="noreferrer"
          className="font-mono text-sm font-semibold hover:underline"
        >
          {name}
        </a>
        <div className="flex items-center gap-2 text-[11px] text-neutral-500">
          {project.primaryLanguage && (
            <span className="font-mono">{project.primaryLanguage}</span>
          )}
          {project.stars > 0 && <span>★ {project.stars}</span>}
          {project.isArchived && (
            <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[9px] uppercase text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400">
              archived
            </span>
          )}
        </div>
      </div>

      {(project.pitch || project.description) && (
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          {project.pitch ?? project.description}
        </p>
      )}

      {project.techStack.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {project.techStack.slice(0, 6).map((t) => (
            <span
              key={t}
              className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
            >
              {t}
            </span>
          ))}
        </div>
      ) : project.topics.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {project.topics.slice(0, 6).map((t) => (
            <span
              key={t}
              className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
            >
              {t}
            </span>
          ))}
        </div>
      ) : null}

      {project.diagramMermaid && (
        <details className="mt-auto">
          <summary className="cursor-pointer font-mono text-[11px] text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
            Show architecture
          </summary>
          <div className="mt-2">
            <Mermaid chart={project.diagramMermaid} />
          </div>
        </details>
      )}

      {stories.length > 0 && (
        <p className="mt-auto font-mono text-[11px] text-neutral-500">
          {stories.length} story{stories.length === 1 ? "" : "s"} shipped
        </p>
      )}
    </li>
  );
}

function StoryCard({
  story: s,
  compact = false,
}: {
  story: StoryWithContext;
  compact?: boolean;
}) {
  return (
    <li
      id={`story-${s.id}`}
      className={`space-y-2 rounded-lg border border-neutral-200 ${
        compact ? "p-3" : "p-4"
      } dark:border-neutral-800`}
    >
      <div className="flex items-start justify-between gap-4">
        <h4 className="text-sm font-medium leading-snug">{s.oneLiner}</h4>
        <a
          href={s.contribution.url}
          target="_blank"
          rel="noreferrer"
          className="shrink-0 font-mono text-xs text-neutral-500 hover:underline"
        >
          #{s.contribution.githubId.toString()}
        </a>
      </div>
      {!compact && s.tags.length > 0 && (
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
  );
}

function ResumeBlock({ resume }: { resume: Resume }) {
  return (
    <div className="space-y-8">
      {resume.skills.length > 0 && (
        <div className="space-y-2">
          <p className="font-mono text-[11px] uppercase tracking-widest text-neutral-500">
            Skills
          </p>
          <div className="flex flex-wrap gap-1.5">
            {resume.skills.map((s) => (
              <span
                key={s}
                className="rounded bg-neutral-100 px-2.5 py-0.5 font-mono text-xs text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
              >
                {s}
              </span>
            ))}
          </div>
        </div>
      )}

      {resume.experience.length > 0 && (
        <div className="space-y-4">
          <p className="font-mono text-[11px] uppercase tracking-widest text-neutral-500">
            Experience
          </p>
          <ol className="relative space-y-6 border-l border-neutral-200 pl-6 dark:border-neutral-800">
            {resume.experience.map((x, i) => (
              <li key={i} className="relative space-y-1">
                <span className="absolute -left-[31px] top-1.5 h-3 w-3 rounded-full border-2 border-neutral-200 bg-white dark:border-neutral-700 dark:bg-neutral-950" />
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="text-base font-semibold">
                    {x.role}{" "}
                    <span className="font-normal text-neutral-500">
                      · {x.company}
                    </span>
                  </h4>
                  <span className="font-mono text-[11px] text-neutral-500">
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
          </ol>
        </div>
      )}

      {resume.education.length > 0 && (
        <div className="space-y-3">
          <p className="font-mono text-[11px] uppercase tracking-widest text-neutral-500">
            Education
          </p>
          <ul className="space-y-2">
            {resume.education.map((e, i) => (
              <li
                key={i}
                className="flex flex-wrap items-baseline justify-between gap-2"
              >
                <span className="text-sm">
                  <strong>{e.degree}</strong>
                  {e.area ? `, ${e.area}` : ""} ·{" "}
                  <span className="text-neutral-500">{e.institution}</span>
                </span>
                <span className="font-mono text-[11px] text-neutral-500">
                  {e.startYear ?? ""}
                  {e.startYear || e.endYear ? " – " : ""}
                  {e.endYear ?? ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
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
