import Link from "next/link";
import { auth, signIn } from "@/lib/auth";

export default async function LandingPage() {
  const session = await auth();

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-10 px-6 py-24">
      <header className="space-y-4">
        <p className="font-mono text-xs uppercase tracking-widest text-neutral-500">
          brag
        </p>
        <h1 className="text-5xl font-semibold tracking-tight">
          Your GitHub, as interview stories.
        </h1>
        <p className="max-w-xl text-lg text-neutral-600 dark:text-neutral-400">
          Sign in with GitHub. We&apos;ll read your merged pull requests and turn them into
          STAR-format answers you can paste into any interview — automatically updated as you ship.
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
          <h3 className="font-semibold">1. Sign in</h3>
          <p className="mt-1 text-neutral-500">
            One GitHub OAuth click — read-only access to your public + private PRs.
          </p>
        </div>
        <div>
          <h3 className="font-semibold">2. Sync</h3>
          <p className="mt-1 text-neutral-500">
            We pull every PR you merged in the last 3 years, across all repos and orgs.
          </p>
        </div>
        <div>
          <h3 className="font-semibold">3. Prep</h3>
          <p className="mt-1 text-neutral-500">
            Each PR becomes a STAR-format story. Copy to your resume or into Claude.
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
