/**
 * PATCH /api/projects/[id] — toggle `featured` or update `sortOrder` on a Project.
 *
 * Only the owner can mutate. All fields are optional in the body.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  featured: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const { id } = await params;

  const proj = await prisma.project.findUnique({
    where: { id },
    select: { userId: true },
  });
  if (!proj) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (proj.userId !== session.user.id) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const raw = await req.json().catch(() => ({}));
  const parsed = BodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const updated = await prisma.project.update({
    where: { id },
    data: parsed.data,
    select: {
      id: true,
      featured: true,
      sortOrder: true,
    },
  });
  return NextResponse.json({ project: updated });
}
