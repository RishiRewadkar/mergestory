import { auth, signIn } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getAllowedLogins } from "@/lib/allowlist";

export const dynamic = "force-dynamic";

export default async function AccountsPage() {
  const session = await auth();
  const userId = session!.user!.id!;

  const [user, accounts] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { githubLogin: true },
    }),
    prisma.account.findMany({
      where: { userId },
      select: {
        id: true,
        provider: true,
        providerAccountId: true,
        scope: true,
      },
      orderBy: { id: "asc" },
    }),
  ]);

  const linkedLogins = await resolveLoginsForAccounts(accounts, user.githubLogin);
  const allowed = getAllowedLogins();
  const unlinked = allowed.filter((l) => !linkedLogins.some((lx) => lx.toLowerCase() === l));

  return (
    <section className="space-y-8">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Linked accounts</h1>
        <p className="mt-2 max-w-2xl text-sm text-neutral-600 dark:text-neutral-400">
          mergestory runs on a strict allowlist — only the GitHub identities listed in
          the <code className="rounded bg-neutral-100 px-1 py-0.5 text-xs dark:bg-neutral-800">BRAG_ALLOWED_LOGINS</code>{" "}
          env var can sign in. Sync pulls PRs from every linked identity and
          merges them under one portfolio.
        </p>
      </div>

      <div className="rounded-lg border border-neutral-200 p-6 dark:border-neutral-800">
        <h2 className="text-lg font-medium">Currently linked</h2>
        {accounts.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-500">None.</p>
        ) : (
          <ul className="mt-4 space-y-2 text-sm">
            {accounts.map((a, i) => (
              <li
                key={a.id}
                className="flex items-center justify-between gap-4 rounded border border-neutral-200 p-3 dark:border-neutral-800"
              >
                <div className="flex items-center gap-3">
                  <span className="rounded bg-neutral-900 px-2 py-0.5 font-mono text-[10px] uppercase text-white dark:bg-white dark:text-neutral-900">
                    {a.provider}
                  </span>
                  <span className="font-mono text-xs text-neutral-700 dark:text-neutral-300">
                    {linkedLogins[i] ?? `(id ${a.providerAccountId})`}
                  </span>
                </div>
                <span className="font-mono text-[10px] text-neutral-500">
                  {a.scope?.split(",").slice(0, 3).join(" · ") ?? "(no scope)"}
                </span>
              </li>
            ))}
          </ul>
        )}

        {unlinked.length > 0 && (
          <div className="mt-6 space-y-3 border-t border-neutral-200 pt-6 dark:border-neutral-800">
            <h3 className="text-sm font-medium">Still to link</h3>
            <p className="text-xs text-neutral-500">
              These GitHub logins are on your allowlist but haven&apos;t been linked
              yet. Sign out of GitHub in a different tab first, then click Link to
              add that identity.
            </p>
            <div className="flex flex-wrap gap-2">
              {unlinked.map((login) => (
                <form
                  key={login}
                  action={async () => {
                    "use server";
                    // We trigger the normal GitHub signIn flow. When the OAuth
                    // dance returns, events.signIn runs mergeLinkedAccounts(),
                    // which folds the just-created User into the primary one.
                    await signIn("github", { redirectTo: "/settings/accounts" });
                  }}
                >
                  <button
                    type="submit"
                    className="rounded-md border border-neutral-300 bg-neutral-50 px-3 py-1.5 font-mono text-xs hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-900 dark:hover:bg-neutral-800"
                  >
                    + Link <strong>{login}</strong>
                  </button>
                </form>
              ))}
            </div>
            <p className="text-[11px] text-neutral-500">
              <strong>Tip:</strong> open{" "}
              <a
                href="https://github.com/logout"
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                github.com/logout
              </a>{" "}
              in another tab first so GitHub lets you pick a different identity
              when the OAuth prompt appears.
            </p>
          </div>
        )}
      </div>

      {allowed.length === 0 && (
        <div className="rounded-lg border border-yellow-300 bg-yellow-50 p-4 text-sm text-yellow-900 dark:border-yellow-900 dark:bg-yellow-950/30 dark:text-yellow-200">
          ⚠️ <strong>Allowlist is disabled.</strong> The{" "}
          <code>BRAG_ALLOWED_LOGINS</code> env var is empty, so anyone with a
          GitHub account can sign in. Fine locally, dangerous in prod.
        </div>
      )}
    </section>
  );
}

/**
 * Account rows store providerAccountId (numeric GitHub id) but we want to
 * display the human login. For the signed-in user we know it (User.githubLogin);
 * for the other Account row we need to hit GitHub once. Cached implicitly by
 * Next.js on the per-request render.
 */
async function resolveLoginsForAccounts(
  accounts: { providerAccountId: string; id: string }[],
  knownLogin: string | null,
): Promise<string[]> {
  const out: string[] = [];
  for (const a of accounts) {
    try {
      const resp = await fetch(`https://api.github.com/user/${a.providerAccountId}`, {
        headers: {
          "User-Agent": "mergestory",
          Accept: "application/vnd.github+json",
          ...(process.env.AUTH_GITHUB_ID && process.env.AUTH_GITHUB_SECRET
            ? {
                Authorization: `Basic ${Buffer.from(
                  `${process.env.AUTH_GITHUB_ID}:${process.env.AUTH_GITHUB_SECRET}`,
                ).toString("base64")}`,
              }
            : {}),
        },
        cache: "no-store",
      });
      if (resp.ok) {
        const d = (await resp.json()) as { login?: string };
        out.push(d.login ?? `#${a.providerAccountId}`);
      } else {
        out.push(knownLogin ?? `#${a.providerAccountId}`);
      }
    } catch {
      out.push(knownLogin ?? `#${a.providerAccountId}`);
    }
  }
  return out;
}
