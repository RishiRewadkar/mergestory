/**
 * PATCH /api/me — update the signed-in user's public portfolio fields.
 *
 * Fields: publicSlug, headline, bioMd, portfolioHidden.
 * Validation enforces slug shape (lowercase a-z0-9 + dashes, 2-32 chars) because
 * it ends up in a URL and must not collide with existing app routes.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

// Reserved slugs that would conflict with app routes.
const RESERVED_SLUGS = new Set([
  "api",
  "auth",
  "stories",
  "sync",
  "prep",
  "settings",
  "u",
  "admin",
  "about",
  "pricing",
  "login",
  "logout",
  "signin",
  "signout",
  "me",
  "_next",
  "static",
  "assets",
]);

const PatchSchema = z.object({
  publicSlug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(32)
    .regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/, "slug must be lowercase alphanumeric with dashes")
    .refine((s) => !RESERVED_SLUGS.has(s), { message: "slug is reserved" })
    .optional(),
  name: z.string().trim().min(1).max(120).nullable().optional(),
  headline: z.string().trim().max(200).nullable().optional(),
  bioMd: z.string().trim().max(4000).nullable().optional(),
  portfolioHidden: z.boolean().optional(),
});

export async function PATCH(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const raw = await req.json().catch(() => null);
  const parsed = PatchSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  try {
    const user = await prisma.user.update({
      where: { id: session.user.id },
      data: parsed.data,
      select: {
        publicSlug: true,
        headline: true,
        bioMd: true,
        portfolioHidden: true,
      },
    });
    return NextResponse.json({ user });
  } catch (err) {
    // Likely a unique-constraint violation on publicSlug.
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("Unique constraint")) {
      return NextResponse.json({ error: "slug_taken" }, { status: 409 });
    }
    return NextResponse.json({ error: "update_failed", message }, { status: 500 });
  }
}
