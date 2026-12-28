/**
 * Public portfolio page: /u/{slug}
 *
 * Design: dark terminal aesthetic, agent-forward. The page itself is proof
 * that an AI agent wrote it — hero includes a live heartbeat, the featured
 * project card doubles as a product pitch for mergestory, and every section
 * is prefixed with a shell-prompt-style numbering.
 *
 * Draft-first: nothing shows up here until the owner publishes/features it.
 */

import { notFound } from "next/navigation";
import Link from "next/link";
import type { Metadata } from "next";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { parseResumeOrEmpty, type Resume } from "@/lib/resume";
import { Mermaid } from "@/components/Mermaid";
import { AgentHeartbeat } from "@/components/AgentHeartbeat";
import { ChatWithRishi } from "@/components/ChatWithRishi";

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

  const [stories, projects, lastSync, sampleTraceStory] = await Promise.all([
    prisma.story.findMany({
      where: { userId: user.id, published: true },
      include: { contribution: { include: { repository: true } } },
      orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
    }),
    prisma.project.findMany({
      where: { userId: user.id, featured: true },
      orderBy: [{ sortOrder: "asc" }, { stars: "desc" }, { pushedAt: "desc" }],
    }),
    prisma.syncRun.findFirst({
      where: { userId: user.id },
      orderBy: { startedAt: "desc" },
      select: { startedAt: true },
    }),
    // Pick a real agent trace to show on the featured card as proof-of-agency.
    prisma.story.findFirst({
      where: {
        userId: user.id,
        published: true,
        agentTrace: { not: Prisma.AnyNull },
      },
      orderBy: { createdAt: "desc" },
      select: {
        agentTrace: true,
        contribution: {
          select: { title: true, repository: { select: { fullName: true } } },
        },
      },
    }),
  ]);

  const resume: Resume = parseResumeOrEmpty(user.resume);
  return { user, stories, projects, resume, lastSync, sampleTraceStory };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const data = await loadPortfolio(slug);
  if (!data) return { title: "mergestory" };
  const name = data.user.name ?? data.user.githubLogin ?? slug;
  const headline = data.user.headline ?? "Software engineer";
  return {
    title: `${name} — ${headline}`,
    description: `${name}'s engineering portfolio. Every section was written by an AI agent from real GitHub pull requests.`,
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

  const { user, stories, projects, resume, lastSync, sampleTraceStory } = data;
  const name = user.name ?? user.githubLogin ?? slug;
  const headline =
    user.headline ??
    resume.experience[0]?.role ??
    "Software Engineer";

  const hero = projects[0] ?? null;
  const otherProjects = projects.slice(1);

  // Story classification: owned repos vs upstream OSS.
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
    <div className="min-h-screen bg-neutral-50 text-neutral-900 selection:bg-emerald-200/60">
      {/* Agent banner — the USP visitors notice first */}
      <div className="border-b border-emerald-200 bg-gradient-to-r from-emerald-50 via-white to-emerald-50">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-6 py-3 text-xs">
          <div className="flex items-center gap-3">
            <span className="font-mono text-[10px] uppercase tracking-widest text-emerald-700">
              ▲ auto-generated
            </span>
            <span className="text-neutral-700">
              This portfolio was written by{" "}
              <a
                href="https://github.com/RishiRewadkar/mergestory"
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-emerald-700 underline-offset-2 hover:underline"
              >
                mergestory
              </a>
              , an AI agent I built that reads{" "}
              <strong className="text-neutral-900">
                {stories.length + ossStories.length} of my merged GitHub PRs
              </strong>{" "}
              and drafts the stories below.
            </span>
          </div>
          <div className="flex items-center gap-4">
            <AgentHeartbeat
              lastRunIso={lastSync?.startedAt?.toISOString() ?? null}
              model="claude-sonnet-5-6"
            />
            <a
              href="https://brag-three.vercel.app"
              target="_blank"
              rel="noreferrer"
              className="font-mono text-[11px] font-semibold text-emerald-700 underline-offset-2 hover:underline"
            >
              launch app ↗
            </a>
            <a
              href="https://github.com/RishiRewadkar/mergestory/blob/main/DOCS.md"
              target="_blank"
              rel="noreferrer"
              className="font-mono text-[11px] text-emerald-700 underline-offset-2 hover:underline"
            >
              how it works ↗
            </a>
            <a
              href="https://github.com/RishiRewadkar/mergestory/blob/main/BUILD.md"
              target="_blank"
              rel="noreferrer"
              className="font-mono text-[11px] text-emerald-700 underline-offset-2 hover:underline"
            >
              design decisions ↗
            </a>
            <a
              href="/api/mcp"
              target="_blank"
              rel="noreferrer"
              className="font-mono text-[11px] text-emerald-700 underline-offset-2 hover:underline"
            >
              hosted mcp ↗
            </a>
            <a
              href="https://github.com/RishiRewadkar/mergestory"
              target="_blank"
              rel="noreferrer"
              className="font-mono text-[11px] text-neutral-500 underline-offset-2 hover:text-emerald-700 hover:underline"
            >
              source ↗
            </a>
          </div>
        </div>
      </div>

      {/* Sticky anchor nav */}
      <nav className="sticky top-0 z-20 border-b border-neutral-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-3">
          <span className="font-mono text-xs text-neutral-500">
            <span className="text-emerald-700">~</span> / {user.githubLogin}
          </span>
          <div className="flex items-center gap-5 font-mono text-xs text-neutral-500">
            {hero && (
              <a href="#featured" className="hover:text-emerald-700">
                featured
              </a>
            )}
            {otherProjects.length > 0 && (
              <a href="#projects" className="hover:text-emerald-700">
                projects
              </a>
            )}
            {ossByRepo.size > 0 && (
              <a href="#oss" className="hover:text-emerald-700">
                open&nbsp;source
              </a>
            )}
            {(resume.experience.length > 0 || resume.education.length > 0) && (
              <a href="#resume" className="hover:text-emerald-700">
                resume
              </a>
            )}
          </div>
        </div>
      </nav>

      <div className="mx-auto max-w-5xl space-y-24 px-6 py-16">
        {/* ============== HERO ============== */}
        <header className="space-y-6">
          <div className="flex flex-col items-start gap-8 md:flex-row md:items-center">
            {(user.githubLogin || user.image) && (
              // Prefer github.com/{login}.png — it always redirects to the
              // current GitHub avatar, so profile-pic updates are reflected
              // without a re-sync. Fallback to the cached user.image.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={
                  user.githubLogin
                    ? `https://github.com/${user.githubLogin}.png?size=240`
                    : user.image ?? ""
                }
                alt={name}
                className="h-28 w-28 shrink-0 rounded-full border-2 border-emerald-200 object-cover shadow-[0_0_30px_-5px_rgba(16,185,129,0.2)]"
              />
            )}
            <div className="flex-1 space-y-4">
              <div className="space-y-1">
                <p className="font-mono text-xs text-emerald-700">
                  <span className="opacity-60">$</span> whoami
                </p>
                <h1 className="text-5xl font-bold tracking-tight text-neutral-900 md:text-6xl">
                  {name}
                  <span className="animate-pulse text-emerald-600">_</span>
                </h1>
                <p className="text-lg text-neutral-600">{headline}</p>
              </div>

              {resume.summary && (
                <p className="max-w-2xl whitespace-pre-wrap text-base leading-relaxed text-neutral-700">
                  {resume.summary}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-4 pt-2 font-mono text-xs">
                {user.githubLogin && (
                  <a
                    href={`https://github.com/${user.githubLogin}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-neutral-600 hover:text-emerald-700"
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
                    className="text-neutral-600 hover:text-emerald-700"
                  >
                    {l.label.toLowerCase()}
                  </a>
                ))}
                {resume.location && (
                  <span className="text-neutral-500">· {resume.location}</span>
                )}
              </div>

              <div className="flex gap-6 pt-2 font-mono text-xs text-neutral-500">
                <span>
                  <strong className="text-neutral-900">{projects.length}</strong>{" "}
                  project{projects.length === 1 ? "" : "s"}
                </span>
                <span>
                  <strong className="text-neutral-900">{stories.length}</strong>{" "}
                  stor{stories.length === 1 ? "y" : "ies"}
                </span>
                <span>
                  <strong className="text-neutral-900">{ossByRepo.size}</strong>{" "}
                  OSS repo{ossByRepo.size === 1 ? "" : "s"}
                </span>
              </div>
            </div>
          </div>
        </header>

        {/* ============== FEATURED HERO PROJECT ============== */}
        {hero && (
          <FeaturedProjectCard
            project={hero}
            stories={ownStories.filter(
              (s) =>
                s.contribution.repository.fullName.toLowerCase() ===
                hero.fullName.toLowerCase(),
            )}
            sampleTraceStory={sampleTraceStory}
            slug={slug}
          />
        )}

        {/* ============== OTHER PROJECTS ============== */}
        {otherProjects.length > 0 && (
          <section id="projects" className="space-y-6 scroll-mt-20">
            <SectionHeader
              eyebrow="02"
              title="Other projects"
              subtitle="Open-source projects I contribute to at Cisco."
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
              subtitle={`Pull requests merged into ${ossByRepo.size} upstream project${ossByRepo.size === 1 ? "" : "s"}. Stories below written by the agent.`}
            />
            <div className="space-y-8">
              {Array.from(ossByRepo.values()).map(
                ({ repo, stories: repoStories }) => (
                  <div key={repo.id} className="space-y-3">
                    <div className="flex items-baseline justify-between gap-4 border-b border-neutral-200 pb-2">
                      <h3 className="text-lg font-semibold text-neutral-900">
                        <a
                          href={`https://github.com/${repo.fullName}`}
                          target="_blank"
                          rel="noreferrer"
                          className="hover:text-emerald-700"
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
                ),
              )}
            </div>
          </section>
        )}

        {/* ============== RESUME ============== */}
        {(resume.experience.length > 0 ||
          resume.education.length > 0 ||
          resume.skills.length > 0) && (
          <section id="resume" className="space-y-6 scroll-mt-20">
            <SectionHeader eyebrow="04" title="Experience & education" />
            <ResumeBlock resume={resume} />
          </section>
        )}

        {/* Empty state */}
        {stories.length === 0 && projects.length === 0 && (
          <section className="rounded-lg border border-dashed border-neutral-300 p-16 text-center">
            <p className="text-neutral-500">
              Nothing published yet. Check back soon.
            </p>
          </section>
        )}

        {/* Footer */}
        <footer className="space-y-2 border-t border-neutral-200 pt-8 pb-4 text-center">
          <p className="font-mono text-xs text-neutral-600">
            Every section on this page was written by an AI agent from real
            GitHub pull requests.
          </p>
          <p className="font-mono text-xs text-neutral-500">
            Built with{" "}
            <Link
              href="/"
              className="text-emerald-700 underline-offset-2 hover:underline"
            >
              mergestory
            </Link>
            {" · "}
            <a
              href="https://github.com/RishiRewadkar/mergestory"
              target="_blank"
              rel="noreferrer"
              className="hover:text-emerald-700"
            >
              source on GitHub
            </a>
          </p>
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
      <p className="font-mono text-xs tracking-widest text-emerald-700">
        <span className="opacity-60">$</span> {eyebrow}
      </p>
      <h2 className="text-3xl font-bold tracking-tight text-neutral-900">
        {title}
      </h2>
      {subtitle && (
        <p className="text-sm text-neutral-600">{subtitle}</p>
      )}
    </div>
  );
}

function FeaturedProjectCard({
  project,
  stories,
  sampleTraceStory,
  slug,
}: {
  project: ProjectRow;
  stories: StoryWithContext[];
  sampleTraceStory: Portfolio["sampleTraceStory"];
  slug: string;
}) {
  const displayName =
    project.fullName === "RishiRewadkar/brag" ||
    project.fullName === "RishiRewadkar/mergestory"
      ? "mergestory"
      : project.fullName.split("/")[1] ?? project.fullName;
  const isSelf =
    project.fullName === "RishiRewadkar/brag" ||
    project.fullName === "RishiRewadkar/mergestory";

  return (
    <section id="featured" className="scroll-mt-20">
      <SectionHeader
        eyebrow="01"
        title="Featured project"
        subtitle={
          isSelf
            ? "I built this app. Everything below on this page is its output."
            : "What I'm most excited about right now."
        }
      />

      <div className="mt-6 overflow-hidden rounded-2xl border border-emerald-200 bg-gradient-to-br from-white via-emerald-50/40 to-white shadow-lg shadow-emerald-500/5">
        <div className="space-y-6 p-8">
          {/* Self-aware badge */}
          {isSelf && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 font-mono text-[10px] uppercase tracking-widest text-emerald-700">
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-600" />
                </span>
                you are reading its output
              </div>
              <div className="inline-flex items-center gap-2 rounded-full border border-neutral-300 bg-white px-3 py-1 font-mono text-[10px] uppercase tracking-widest text-neutral-700">
                built by me · {project.fullName.split("/")[0]}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <a
                href={`https://github.com/${project.fullName}`}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-xs uppercase tracking-widest text-emerald-700 hover:underline"
              >
                {project.fullName} ↗
              </a>
              <h3 className="mt-1 text-5xl font-bold tracking-tight text-neutral-900">
                {displayName}
              </h3>
              {project.pitch ? (
                <p className="mt-3 max-w-2xl text-lg leading-relaxed text-neutral-700">
                  {project.pitch}
                </p>
              ) : project.description ? (
                <p className="mt-3 max-w-2xl text-lg leading-relaxed text-neutral-700">
                  {project.description}
                </p>
              ) : null}
            </div>
            <div className="flex items-center gap-3 text-xs text-neutral-500">
              {project.primaryLanguage && (
                <span className="rounded-full border border-neutral-200 bg-white px-3 py-1 font-mono">
                  {project.primaryLanguage}
                </span>
              )}
              {project.stars > 0 && (
                <span className="font-mono">★ {project.stars}</span>
              )}
            </div>
          </div>

          {/* The itch — personal motivation. Shown only for self-project. */}
          {isSelf && (
            <div className="rounded-lg border-l-4 border-emerald-500 bg-emerald-50/40 py-4 pl-5 pr-4">
              <p className="font-mono text-[11px] uppercase tracking-widest text-emerald-700">
                <span className="opacity-60">$</span> why I built this
              </p>
              <div className="mt-2 space-y-3 text-base leading-relaxed text-neutral-800">
                <p>
                  I&apos;m a SWE at Cisco working on networking — most of my
                  shipped code lands as{" "}
                  <strong>upstream contributions</strong> to the{" "}
                  <a
                    href="https://github.com/sonic-net"
                    target="_blank"
                    rel="noreferrer"
                    className="text-emerald-700 underline-offset-2 hover:underline"
                  >
                    SONiC
                  </a>{" "}
                  open-source network OS (<code className="rounded bg-emerald-100 px-1 font-mono text-[12px] text-emerald-800">sonic-mgmt</code>,{" "}
                  <code className="rounded bg-emerald-100 px-1 font-mono text-[12px] text-emerald-800">sonic-buildimage</code>,{" "}
                  <code className="rounded bg-emerald-100 px-1 font-mono text-[12px] text-emerald-800">sonic-sairedis</code>). By
                  the end of each quarter I&apos;ve merged 20–30 PRs across
                  those repos.
                </p>
                <p>
                  Then interview season comes around and I freeze: which PR
                  was the ACL counter race? Which one was the VRF neighbor
                  restore? I&apos;ve already solved the hard problem — I just
                  can&apos;t <em>recall</em> it on demand.
                </p>
                <p>
                  <strong>mergestory is my fix.</strong> It watches my GitHub
                  activity across every linked identity, turns every merged
                  PR into a STAR-format story I can pull from in 10 seconds,
                  and republishes itself daily without babysitting. The
                  bottom of this page is proof: {stories.length} PRs,
                  structured, searchable, queryable from Claude Desktop via
                  the MCP server.
                </p>
              </div>
            </div>
          )}

          {/* The "it's an agent" explainer — only for the self-project */}
          {isSelf && (
            <div className="space-y-4 rounded-lg border-2 border-emerald-400 bg-white p-5 shadow-inner">
              <div className="flex flex-wrap items-center gap-3">
                <span className="rounded bg-emerald-600 px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-widest text-white">
                  AI Agent
                </span>
                <span className="font-mono text-[11px] uppercase tracking-widest text-neutral-500">
                  tool-use loop · not a one-shot LLM call
                </span>
              </div>
              <p className="text-base leading-relaxed text-neutral-800">
                Every story on this page was written by an{" "}
                <strong>autonomous agent I built</strong>, not by a single
                prompt. For each merged PR, Claude decides which of 4 GitHub
                tools to call next, inspects the response, and keeps iterating
                until it has enough context — typically 3 tool calls, up to 8.
                The agent{" "}
                <strong>speaks JSON-RPC 2.0 to an in-process MCP server</strong>
                {" "}(<code className="font-mono text-xs">lib/mcp-github-dispatch.ts</code>)
                — the same wire protocol external MCP clients use. The full
                reasoning trace is persisted so every story is auditable.
              </p>
              <div className="grid gap-3 text-sm md:grid-cols-4">
                <AgentPillar
                  n="1"
                  title="Decides"
                  body="Claude picks the next tool based on what it's learned so far. The loop is driven by the model, not a fixed script."
                />
                <AgentPillar
                  n="2"
                  title="Observes"
                  body="Tool results come back as typed JSON. The agent reads them and reasons about what to do next."
                />
                <AgentPillar
                  n="3"
                  title="Iterates"
                  body="Loops until confident — max 8 iterations with a hard safety stop. Average is ~3 calls per PR."
                />
                <AgentPillar
                  n="4"
                  title="Audits"
                  body="Every tool call is stored in Story.agentTrace JSON. Open any story to replay the full chain of thought."
                />
              </div>
            </div>
          )}

          {/* Live hosted agent + MCP server */}
          {isSelf && (
            <div className="space-y-4 rounded-lg border-2 border-emerald-400 bg-gradient-to-br from-white to-emerald-50/50 p-5">
              <div className="flex flex-wrap items-center gap-3">
                <span className="rounded bg-emerald-600 px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-widest text-white">
                  Live Agent + Hosted MCP
                </span>
                <span className="font-mono text-[11px] uppercase tracking-widest text-neutral-500">
                  ask Rishi&apos;s work directly · tool calls shown live
                </span>
              </div>
              <p className="text-base leading-relaxed text-neutral-800">
                Ask a question below. A{" "}
                <strong>live Claude Sonnet agent</strong> runs server-side
                and — just like the write agent above — is an MCP client. It
                speaks JSON-RPC 2.0 to my{" "}
                <a
                  href="/api/mcp"
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold text-emerald-700 underline underline-offset-2 hover:text-emerald-900"
                >
                  public MCP server
                </a>{" "}
                (8 tools · 3 resources · 3 prompts) — the same endpoint
                external Claude Desktop / Cursor clients hit over HTTPS.
                <strong> Both agents in this system are MCP clients.</strong>{" "}
                Tool calls stream back to this page in real time. Rate limited
                and daily-budget-capped so it&apos;s free for you to try.
              </p>

              <ChatWithRishi slug={slug.toLowerCase()} />

              <div className="grid gap-2 pt-1 text-xs md:grid-cols-5">
                <ToolChip name="list_stories" />
                <ToolChip name="search_stories" />
                <ToolChip name="get_story" />
                <ToolChip name="match_for_jd" />
                <ToolChip name="match_behavioral" />
              </div>

              <div className="flex flex-wrap items-center gap-3 border-t border-emerald-200 pt-3">
                <a
                  href="/api/mcp"
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-md bg-emerald-600 px-3 py-1.5 font-mono text-xs text-white hover:bg-emerald-500"
                >
                  Open the hosted MCP ↗
                </a>
                <span className="font-mono text-[11px] text-neutral-500">
                  Point Claude Desktop / Cursor at <code className="font-mono">/api/mcp</code>. No install.
                </span>
              </div>
            </div>
          )}

          {/* Secondary "why cool" strip */}
          {isSelf && (
            <div className="grid gap-3 rounded-lg border border-neutral-200 bg-white/70 p-4 md:grid-cols-3">
              <Differentiator
                label="Self-updating"
                body="Daily cron re-syncs merged PRs + new repos + rewrites drafts automatically."
              />
              <Differentiator
                label="Multi-identity"
                body="Links personal + work GitHub accounts into one portfolio with a canonical merge."
              />
              <Differentiator
                label="Resume-aware"
                body="Upload a PDF. Claude reads it natively (no pdf-parse), merges into the portfolio layout."
              />
            </div>
          )}

          {/* Real agent trace from the DB — proof it's an agent */}
          {isSelf && sampleTraceStory && (
            <AgentTraceBlock story={sampleTraceStory} />
          )}

          {/* Tech stack chips */}
          {project.techStack.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {project.techStack.map((t) => (
                <span
                  key={t}
                  className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] text-emerald-800"
                >
                  {t}
                </span>
              ))}
            </div>
          )}

          {/* Highlights */}
          {project.highlights.length > 0 && (
            <div className="space-y-2">
              <p className="font-mono text-[11px] uppercase tracking-widest text-emerald-700">
                <span className="opacity-60">$</span> what I built
              </p>
              <ul className="space-y-1.5 text-sm leading-relaxed text-neutral-700">
                {project.highlights.map((h, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-0.5 text-emerald-600">▸</span>
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Mermaid diagram */}
          {project.diagramMermaid && (
            <div className="space-y-3">
              <div className="flex items-baseline justify-between gap-4">
                <p className="font-mono text-[11px] uppercase tracking-widest text-emerald-700">
                  <span className="opacity-60">$</span>{" "}
                  {isSelf ? "how the agent works" : "architecture"}
                </p>
                {isSelf && (
                  <span className="font-mono text-[10px] text-neutral-500">
                    tool-use loop · max 8 iterations · ~3 avg
                  </span>
                )}
              </div>
              {isSelf && (
                <p className="max-w-3xl text-sm leading-relaxed text-neutral-600">
                  One <strong className="text-emerald-700">write path</strong>{" "}
                  on the left: daily cron triggers the green agent loop,
                  which picks a tool, calls GitHub, observes, and repeats
                  until it writes a STAR story to Postgres.
                  <br />
                  Three <strong className="text-blue-700">read surfaces</strong>{" "}
                  on the right — the HTML page you&apos;re reading, the
                  in-browser playground above, and the mergestory-mcp server
                  for Claude Desktop / Cursor. All three hit the same{" "}
                  <code className="rounded bg-emerald-50 px-1 text-emerald-700">/api/public/users/…/stories</code>{" "}
                  endpoint and share the same{" "}
                  <code className="rounded bg-emerald-50 px-1 text-emerald-700">rankStories()</code>{" "}
                  function. Zero duplicated logic across consumers.
                </p>
              )}
              <Mermaid chart={project.diagramMermaid} />
              {isSelf && (
                <div className="grid gap-2 pt-2 text-xs md:grid-cols-2">
                  <AgentTool
                    name="search_prs"
                    body="Finds recent work by the same author in the same repo — used to spot patterns or dependent PRs."
                  />
                  <AgentTool
                    name="get_pr_diff"
                    body="Pulls the actual file changes. The agent reads the patch to understand what the code does, not just the PR title."
                  />
                  <AgentTool
                    name="get_pr_reviews"
                    body="Fetches reviewer comments. Signal for impact: a PR with 3 senior reviewers > a PR with 0."
                  />
                  <AgentTool
                    name="get_pr_commits"
                    body="Shows the commit history inside the PR — revealing how the author iterated, debugged, or refactored."
                  />
                </div>
              )}
            </div>
          )}

          {/* Link row */}
          <div className="flex flex-wrap items-center gap-3 border-t border-neutral-200 pt-5 text-xs">
            {isSelf && (
              <a
                href="https://brag-three.vercel.app"
                target="_blank"
                rel="noreferrer"
                className="rounded-md bg-emerald-600 px-3 py-1.5 font-mono font-semibold text-white hover:bg-emerald-500"
              >
                ▶ Launch the live app ↗
              </a>
            )}
            <a
              href={`https://github.com/${project.fullName}`}
              target="_blank"
              rel="noreferrer"
              className={
                isSelf
                  ? "rounded-md border border-neutral-300 px-3 py-1.5 font-mono text-neutral-700 hover:border-emerald-400 hover:text-emerald-700"
                  : "rounded-md bg-emerald-600 px-3 py-1.5 font-mono text-white hover:bg-emerald-500"
              }
            >
              View on GitHub ↗
            </a>
            {project.homepageUrl && !isSelf && (
              <a
                href={project.homepageUrl}
                target="_blank"
                rel="noreferrer"
                className="rounded-md border border-neutral-300 px-3 py-1.5 font-mono text-neutral-700 hover:border-emerald-400 hover:text-emerald-700"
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

          {stories.length > 0 && (
            <details className="group">
              <summary className="cursor-pointer font-mono text-xs text-neutral-500 hover:text-emerald-700">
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

function Differentiator({ label, body }: { label: string; body: string }) {
  return (
    <div className="space-y-1">
      <p className="font-mono text-[10px] uppercase tracking-widest text-emerald-700">
        {label}
      </p>
      <p className="text-xs leading-relaxed text-neutral-600">{body}</p>
    </div>
  );
}

function AgentTool({ name, body }: { name: string; body: string }) {
  return (
    <div className="rounded-md border border-emerald-200 bg-white p-3">
      <p className="font-mono text-[11px] text-emerald-700">{name}()</p>
      <p className="mt-1 text-[11px] leading-relaxed text-neutral-600">
        {body}
      </p>
    </div>
  );
}

function ToolChip({ name }: { name: string }) {
  return (
    <div className="rounded-md border border-emerald-200 bg-white px-2 py-1 text-center font-mono text-[10px] text-emerald-700">
      {name}()
    </div>
  );
}

function AgentPillar({
  n,
  title,
  body,
}: {
  n: string;
  title: string;
  body: string;
}) {
  return (
    <div className="rounded-md border border-emerald-200 bg-emerald-50/60 p-3">
      <p className="font-mono text-[10px] uppercase tracking-widest text-emerald-700">
        {n}. {title}
      </p>
      <p className="mt-1 text-[11px] leading-relaxed text-neutral-700">
        {body}
      </p>
    </div>
  );
}

function AgentTraceBlock({
  story,
}: {
  story: NonNullable<Portfolio["sampleTraceStory"]>;
}) {
  const trace = story.agentTrace;
  if (!trace || typeof trace !== "object") return null;
  // trace is a map-like object with numeric string keys OR possibly { steps: [] }.
  const steps: Array<{
    type?: string;
    name?: string;
    step?: number;
    oneLiner?: string;
    durationMs?: number;
  }> = Array.isArray((trace as { steps?: unknown[] }).steps)
    ? ((trace as { steps: unknown[] }).steps as Array<Record<string, unknown>>)
    : Object.keys(trace)
        .filter((k) => /^\d+$/.test(k))
        .sort((a, b) => Number(a) - Number(b))
        .map((k) => (trace as Record<string, unknown>)[k] as Record<string, unknown>);

  if (steps.length === 0) return null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-mono text-[11px] uppercase tracking-widest text-emerald-700">
          <span className="opacity-60">$</span> real agent trace · live from the
          database
        </p>
        <span className="font-mono text-[10px] text-neutral-500">
          Story.agentTrace · {steps.length} steps
        </span>
      </div>
      <div className="overflow-hidden rounded-lg border border-neutral-800 bg-neutral-950 font-mono text-[12px] text-neutral-200">
        <div className="flex items-center justify-between border-b border-neutral-800 bg-neutral-900 px-3 py-2 text-[10px] uppercase tracking-widest text-emerald-400">
          <span>
            agent run · {story.contribution.repository.fullName}
          </span>
          <span className="text-neutral-500">
            PR: {story.contribution.title.slice(0, 48)}
            {story.contribution.title.length > 48 ? "…" : ""}
          </span>
        </div>
        <pre className="overflow-x-auto px-3 py-3 leading-relaxed">
{steps.map((s, i) => {
  const prefix = `[${String(i).padStart(2, "0")}]`;
  if (s.type === "tool_use") {
    const dur = s.durationMs ? ` (${s.durationMs}ms)` : "";
    return `${prefix} ${pad("agent →", 10)} tool_use    ${s.name}()${dur}\n`;
  }
  if (s.type === "tool_result") {
    return `${prefix} ${pad("← tool  ", 10)} tool_result ${s.name}\n`;
  }
  if (s.type === "answer") {
    return `${prefix} ${pad("agent ✓", 10)} answer       "${(
      s.oneLiner ?? "wrote STAR story"
    ).slice(0, 80)}"\n`;
  }
  return `${prefix} ${pad(s.type ?? "?", 10)} ${s.name ?? ""}\n`;
}).join("")}
        </pre>
      </div>
      <p className="max-w-3xl text-xs leading-relaxed text-neutral-600">
        The agent decided to call <code className="rounded bg-emerald-50 px-1 text-emerald-700">get_pr_diff</code>{" "}
        first, then based on what it saw it reached for{" "}
        <code className="rounded bg-emerald-50 px-1 text-emerald-700">get_pr_reviews</code>, then{" "}
        <code className="rounded bg-emerald-50 px-1 text-emerald-700">list_pr_commits</code>, and
        only then wrote the final story. That ordering was Claude&apos;s
        choice, not a hardcoded script.
      </p>
    </div>
  );
}

function pad(s: string, n: number) {
  return s.length >= n ? s : s + " ".repeat(n - s.length);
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
    <li className="group flex flex-col gap-3 rounded-xl border border-neutral-200 bg-white p-5 transition hover:border-emerald-300 hover:shadow-md">
      <div className="flex items-start justify-between gap-2">
        <a
          href={`https://github.com/${project.fullName}`}
          target="_blank"
          rel="noreferrer"
          className="font-mono text-sm font-semibold text-neutral-900 hover:text-emerald-700"
        >
          {name}
        </a>
        <div className="flex items-center gap-2 text-[11px] text-neutral-500">
          {project.primaryLanguage && (
            <span className="font-mono">{project.primaryLanguage}</span>
          )}
          {project.stars > 0 && <span>★ {project.stars}</span>}
          {project.isFork && (
            <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[9px] uppercase text-neutral-600">
              fork
            </span>
          )}
        </div>
      </div>

      {(project.pitch || project.description) && (
        <p className="text-sm text-neutral-600">
          {project.pitch ?? project.description}
        </p>
      )}

      {project.techStack.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {project.techStack.slice(0, 6).map((t) => (
            <span
              key={t}
              className="rounded border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 font-mono text-[10px] text-neutral-700"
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
              className="rounded border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 font-mono text-[10px] text-neutral-700"
            >
              {t}
            </span>
          ))}
        </div>
      ) : null}

      {project.diagramMermaid && (
        <details className="mt-auto">
          <summary className="cursor-pointer font-mono text-[11px] text-neutral-500 hover:text-emerald-700">
            ▸ show architecture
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
      className={`space-y-2 rounded-lg border border-neutral-200 bg-white ${
        compact ? "p-3" : "p-4"
      }`}
    >
      <div className="flex items-start justify-between gap-4">
        <h4 className="text-sm font-medium leading-snug text-neutral-900">
          {s.oneLiner}
        </h4>
        <a
          href={s.contribution.url}
          target="_blank"
          rel="noreferrer"
          className="shrink-0 font-mono text-xs text-neutral-500 hover:text-emerald-700"
        >
          #{s.contribution.githubId.toString()}
        </a>
      </div>
      {!compact && s.tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {s.tags.map((t) => (
            <span
              key={t}
              className="rounded bg-neutral-100 px-2 py-0.5 font-mono text-[10px] text-neutral-600"
            >
              {t}
            </span>
          ))}
        </div>
      )}
      <details className="group pt-1">
        <summary className="cursor-pointer font-mono text-xs text-neutral-500 hover:text-emerald-700">
          ▸ STAR breakdown
        </summary>
        <dl className="mt-2 space-y-2 text-sm">
          <StarRow label="S / Situation" value={s.situation} />
          <StarRow label="T / Task" value={s.task} />
          <StarRow label="A / Action" value={s.action} />
          <StarRow label="R / Result" value={s.result} />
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
          <p className="font-mono text-[11px] uppercase tracking-widest text-emerald-700">
            <span className="opacity-60">$</span> skills
          </p>
          <div className="flex flex-wrap gap-1.5">
            {resume.skills.map((s) => (
              <span
                key={s}
                className="rounded-md border border-neutral-200 bg-white px-2.5 py-0.5 font-mono text-xs text-neutral-700"
              >
                {s}
              </span>
            ))}
          </div>
        </div>
      )}

      {resume.experience.length > 0 && (
        <div className="space-y-4">
          <p className="font-mono text-[11px] uppercase tracking-widest text-emerald-700">
            <span className="opacity-60">$</span> experience
          </p>
          <ol className="relative space-y-6 border-l border-emerald-200 pl-6">
            {resume.experience.map((x, i) => (
              <li key={i} className="relative space-y-1">
                <span className="absolute -left-[31px] top-1.5 h-3 w-3 rounded-full border-2 border-emerald-400 bg-white" />
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="text-base font-semibold text-neutral-900">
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
                  <p className="text-sm text-neutral-600">{x.summary}</p>
                )}
                {x.highlights.length > 0 && (
                  <ul className="space-y-0.5 pt-1 text-sm text-neutral-600">
                    {x.highlights.map((h, j) => (
                      <li key={j} className="flex gap-2">
                        <span className="text-emerald-600">▸</span>
                        <span>{h}</span>
                      </li>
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
          <p className="font-mono text-[11px] uppercase tracking-widest text-emerald-700">
            <span className="opacity-60">$</span> education
          </p>
          <ul className="space-y-3">
            {resume.education.map((e, i) => (
              <li key={i} className="space-y-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-sm text-neutral-800">
                    <strong>{e.degree}</strong>
                    {e.area ? `, ${e.area}` : ""} ·{" "}
                    <span className="text-neutral-500">{e.institution}</span>
                  </span>
                  <span className="font-mono text-[11px] text-neutral-500">
                    {e.startYear ?? ""}
                    {e.startYear || e.endYear ? " – " : ""}
                    {e.endYear ?? ""}
                  </span>
                </div>
                {(e.gpa || e.summary) && (
                  <p className="text-xs leading-relaxed text-neutral-600">
                    {e.gpa && (
                      <span className="mr-2 inline-block rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] text-emerald-800">
                        GPA {e.gpa}
                      </span>
                    )}
                    {e.summary}
                  </p>
                )}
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
      <dt className="font-mono text-[10px] uppercase tracking-widest text-emerald-700">
        {label}
      </dt>
      <dd className="mt-0.5 text-neutral-800">{value}</dd>
    </div>
  );
}
