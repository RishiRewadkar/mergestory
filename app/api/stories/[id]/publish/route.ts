/**
 * POST   /api/stories/[id]/publish   — flip Story.published to true, stamp publishedAt
 * DELETE /api/stories/[id]/publish   — flip back to draft
 *
 * Only the owner of the story can toggle this.
 */

import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

async function assertOwnership(storyId: string): Promise<
  | { ok: true; userId: string }
  | { ok: false; status: number; error: string }
> {
  const session = await auth();
  if (!session?.user?.id) {
    return { ok: false, status: 401, error: "unauthorized" };
  }
  const story = await prisma.story.findUnique({
    where: { id: storyId },
    select: { userId: true },
  });
  if (!story) return { ok: false, status: 404, error: "not_found" };
  if (story.userId !== session.user.id) {
    return { ok: false, status: 403, error: "forbidden" };
  }
  return { ok: true, userId: session.user.id };
}

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const check = await assertOwnership(id);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  const story = await prisma.story.update({
    where: { id },
    data: { published: true, publishedAt: new Date() },
    select: { id: true, published: true, publishedAt: true },
  });
  return NextResponse.json({ story });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const check = await assertOwnership(id);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  const story = await prisma.story.update({
    where: { id },
    data: { published: false, publishedAt: null },
    select: { id: true, published: true, publishedAt: true },
  });
  return NextResponse.json({ story });
}
