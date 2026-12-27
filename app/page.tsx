import Link from "next/link";
import { auth, signIn } from "@/lib/auth";

export default async function LandingPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await auth();
  const { error } = await searchParams;

  return (
    <main className="min-h-screen bg-neutral-950 text-neutral-200 selection:bg-emerald-500/30">
      <div className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-10 px-6 py-24">
        {error === "not_allowed" && (
          <div className="rounded-lg border border-red-500/30 bg-red-950/30 p-4 text-sm text-red-200">
            <strong>Sign-in blocked.</strong> This instance of mergestory is a
            private portfolio — only the owner&apos;s GitHub identities can sign
            in. If you&apos;re here to look around, visit a public portfolio URL
            like{" "}
            <Link
              href="/u/rishirewadkarcisco"
              className="text-emerald-400 underline underline-offset-2"
            >
              /u/rishirewadkarcisco
            </Link>
            .
          </div>
        )}

        <header className="space-y-4">
          <p className="font-mono text-xs text-emerald-400">
            <span className="opacity-60">$</span> mergestory
          </p>
          <h1 className="text-5xl font-bold tracking-tight text-neutral-50 md:text-6xl">
            A dev portfolio that
            <br />
            writes itself.
            <span className="animate-pulse text-emerald-400">_</span>
          </h1>
          <p className="max-w-xl text-lg leading-relaxed text-neutral-400">
            An AI agent turns your merged GitHub pull requests into STAR-format
            interview stories, then publishes them on a public portfolio page
            that updates itself every day.
          </p>
        </header>

        <section className="flex flex-wrap items-center gap-4">
          {session?.user ? (
            <>
              <Link
                href="/stories"
                className="rounded-md bg-emerald-500 px-5 py-3 text-sm font-semibold text-neutral-950 hover:bg-emerald-400"
              >
                View your stories →
              </Link>
              <span className="text-sm text-neutral-500">
                Signed in as{" "}
                <strong className="text-neutral-200">
                  {session.user.email ?? session.user.name}
                </strong>
              </span>
            </>
          ) : (
            <form
              action={async () => {
                "use server";
                await signIn("github", { redirectTo: "/stories" });
              }}
            >
              <button
                type="submit"
                className="inline-flex items-center gap-2 rounded-md bg-emerald-500 px-5 py-3 text-sm font-semibold text-neutral-950 hover:bg-emerald-400"
              >
                Sign in with GitHub
              </button>
            </form>
          )}
        </section>

        <section className="grid gap-6 border-t border-neutral-800 pt-10 text-sm md:grid-cols-3">
          <Step n="1" title="Connect">
            One GitHub OAuth click. Read-only access to your public and private
            PRs across multiple accounts.
          </Step>
          <Step n="2" title="The agent writes">
            For every merged PR, Claude uses GitHub tools to investigate the
            diff, reviews, and commits — then drafts a STAR entry.
          </Step>
          <Step n="3" title="You review &amp; publish">
            One click on each draft pushes it to your public page at{" "}
            <code className="font-mono text-emerald-400">/u/you</code>. Daily
            cron keeps it fresh.
          </Step>
        </section>

        <footer className="flex items-center gap-3 pt-8 text-xs text-neutral-500">
          <Link
            href="https://github.com/RishiRewadkar/mergestory"
            className="hover:text-emerald-400"
          >
            source on GitHub
          </Link>
          <span>·</span>
          <span>open-source. your data stays in your database.</span>
        </footer>
      </div>
    </main>
  );
}

function Step({
  n,
  title,
  children,
}: {
  n: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <p className="font-mono text-xs text-emerald-400">
        <span className="opacity-60">$</span> {n}
      </p>
      <h3 className="font-semibold text-neutral-100">{title}</h3>
      <p className="mt-1 text-neutral-400">{children}</p>
    </div>
  );
}
