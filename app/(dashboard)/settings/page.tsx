import Link from "next/link";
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
      name: true,
      headline: true,
      bioMd: true,
      portfolioHidden: true,
      githubLogin: true,
    },
  });

  const subpages = [
    {
      href: "/settings/accounts",
      label: "Linked accounts",
      desc: "Merge multiple GitHub identities into one portfolio.",
    },
    {
      href: "/settings/resume",
      label: "Resume",
      desc: "Upload a PDF and let Claude populate the structured fields.",
    },
    {
      href: "/settings/projects",
      label: "My projects",
      desc: "Pick which of your owned repos appear on the portfolio.",
    },
  ];

  return (
    <section className="space-y-10">
      <div className="space-y-1">
        <p className="font-mono text-xs tracking-widest text-emerald-700">
          <span className="opacity-60">$</span> settings
        </p>
        <h1 className="text-3xl font-bold tracking-tight text-neutral-900">
          Portfolio settings
        </h1>
        <p className="max-w-2xl text-base text-neutral-600">
          These control your public portfolio page at{" "}
          <code className="rounded border border-neutral-200 bg-white px-1.5 py-0.5 font-mono text-sm text-emerald-700">
            /u/{user.publicSlug ?? "{slug}"}
          </code>
          . Only stories you&apos;ve explicitly published appear there.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {subpages.map((p) => (
          <Link
            key={p.href}
            href={p.href}
            className="group flex flex-col gap-2 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm transition hover:border-emerald-300 hover:shadow-md"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-base font-semibold text-neutral-900 group-hover:text-emerald-700">
                {p.label}
              </span>
              <span className="font-mono text-sm text-neutral-400 group-hover:text-emerald-600">
                →
              </span>
            </div>
            <p className="text-sm text-neutral-600">{p.desc}</p>
          </Link>
        ))}
      </div>

      <div className="rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
        <SettingsForm
          initial={{
            publicSlug:
              user.publicSlug ?? user.githubLogin?.toLowerCase() ?? "",
            name: user.name ?? "",
            headline: user.headline ?? "",
            bioMd: user.bioMd ?? "",
            portfolioHidden: user.portfolioHidden,
          }}
        />
      </div>
    </section>
  );
}
