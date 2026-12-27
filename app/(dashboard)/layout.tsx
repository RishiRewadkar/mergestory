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

  return (
    <div className="mx-auto flex min-h-screen max-w-5xl flex-col gap-6 px-6 py-8">
      <header className="flex items-center justify-between border-b border-neutral-200 pb-4 dark:border-neutral-800">
        <nav className="flex items-center gap-6 text-sm">
          <Link href="/" className="font-mono text-xs uppercase tracking-widest text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
            mergestory
          </Link>
          <Link href="/stories" className="hover:underline">Stories</Link>
          <Link href="/sync" className="hover:underline">Sync</Link>
          <Link href="/settings" className="hover:underline">Settings</Link>
          <Link href="/prep" className="hover:underline text-neutral-400">Prep (Day 2)</Link>
        </nav>
        <form
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/" });
          }}
        >
          <button type="submit" className="text-sm text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
            Sign out
          </button>
        </form>
      </header>
      <main>{children}</main>
    </div>
  );
}
