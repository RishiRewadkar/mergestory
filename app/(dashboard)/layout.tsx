import { redirect } from "next/navigation";
import Link from "next/link";
import { auth, signOut } from "@/lib/auth";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user) redirect("/");

  const name = session.user.name ?? session.user.email ?? "you";

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 selection:bg-emerald-200/60">
      <header className="sticky top-0 z-20 border-b border-neutral-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-6 px-6 py-4">
          <Link
            href="/"
            className="font-mono text-sm text-emerald-700 hover:text-emerald-600"
          >
            <span className="opacity-60">$</span> mergestory
          </Link>
          <nav className="flex items-center gap-6 font-mono text-sm">
            <DashLink href="/stories">stories</DashLink>
            <DashLink href="/sync">sync</DashLink>
            <DashLink href="/settings">settings</DashLink>
          </nav>
          <form
            action={async () => {
              "use server";
              await signOut({ redirectTo: "/" });
            }}
          >
            <button
              type="submit"
              className="font-mono text-xs text-neutral-500 hover:text-emerald-700"
              title={`Sign out ${name}`}
            >
              sign out ↗
            </button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-10">{children}</main>
    </div>
  );
}

function DashLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="text-neutral-700 transition-colors hover:text-emerald-700"
    >
      {children}
    </Link>
  );
}
