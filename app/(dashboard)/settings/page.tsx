import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { SettingsForm } from "./SettingsForm";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const session = await auth();
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: session!.user!.id! },
    select: {
      publicSlug: true,
      headline: true,
      bioMd: true,
      portfolioHidden: true,
      githubLogin: true,
    },
  });

  return (
    <section className="space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">Portfolio settings</h1>
      <p className="max-w-2xl text-sm text-neutral-600 dark:text-neutral-400">
        These control your public portfolio page at{" "}
        <code className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-xs dark:bg-neutral-800">
          /u/&#123;slug&#125;
        </code>
        . Only stories you&apos;ve explicitly published appear there.
      </p>

      <SettingsForm
        initial={{
          publicSlug: user.publicSlug ?? user.githubLogin?.toLowerCase() ?? "",
          headline: user.headline ?? "",
          bioMd: user.bioMd ?? "",
          portfolioHidden: user.portfolioHidden,
        }}
      />
    </section>
  );
}
