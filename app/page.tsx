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
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-10 px-6 py-24">
      {error === "not_allowed" && (
        <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
          <strong>Sign-in blocked.</strong> This instance of brag is a private
          portfolio — only the owner&apos;s GitHub identities can sign in. If
          you&apos;re here to look around, visit a public portfolio URL like{" "}
          <Link href="/u/rishirewadkarcisco" className="underline">
            /u/rishirewadkarcisco
          </Link>
          .
        </div>
      )}

      <header className="space-y-4">
        <p className="font-mono text-xs uppercase tracking-widest text-neutral-500">
          brag
        </p>
        <h1 className="text-5xl font-semibold tracking-tight">
          A dev portfolio that writes itself.
        </h1>
        <p className="max-w-xl text-lg text-neutral-600 dark:text-neutral-400">
          Sign in with GitHub. Every time you merge a PR, an AI agent investigates
          the diff, reviews, and commits — and drafts a STAR-formatted portfolio
          entry. You review, you click publish. One URL you never have to update.
        </p>
      </header>

      <section className="flex flex-wrap items-center gap-4">
        {session?.user ? (
          <>
            <Link
              href="/stories"
              className="rounded-md bg-neutral-900 px-5 py-3 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
            >
              View your stories →
            </Link>
            <span className="text-sm text-neutral-500">
              Signed in as <strong>{session.user.email ?? session.user.name}</strong>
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
              className="inline-flex items-center gap-2 rounded-md bg-neutral-900 px-5 py-3 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
            >
              Sign in with GitHub
            </button>
          </form>
        )}
      </section>

      <section className="grid gap-6 border-t border-neutral-200 pt-10 text-sm dark:border-neutral-800 md:grid-cols-3">
        <div>
          <h3 className="font-semibold">1. Connect</h3>
          <p className="mt-1 text-neutral-500">
            One GitHub OAuth click. Read-only access to your public and private PRs.
          </p>
        </div>
        <div>
          <h3 className="font-semibold">2. The agent writes</h3>
          <p className="mt-1 text-neutral-500">
            For every merged PR, an Anthropic agent investigates the diff, reviews,
            and commits — then drafts a STAR entry. Nothing is published yet.
          </p>
        </div>
        <div>
          <h3 className="font-semibold">3. You review &amp; publish</h3>
          <p className="mt-1 text-neutral-500">
            One click on each draft pushes it to your public page at{" "}
            <code className="font-mono text-xs">/u/you</code>. Daily cron keeps
            it fresh.
          </p>
        </div>
      </section>

      <footer className="pt-8 text-xs text-neutral-500">
        <Link href="https://github.com/RishiRewadkar/brag" className="hover:underline">
          Source on GitHub
        </Link>
        <span className="mx-2">·</span>
        Open-source. Your data stays in your database.
      </footer>
    </main>
  );
}
