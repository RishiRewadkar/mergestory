/**
 * GET /api/resume   — read the signed-in user's resume JSON.
 * PUT /api/resume   — replace the signed-in user's resume JSON.
 *
 * Writes are validated against ResumeSchema from lib/resume.ts.
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { parseResumeOrEmpty, ResumeSchema } from "@/lib/resume";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: session.user.id },
    select: { resume: true },
  });
  return NextResponse.json({ resume: parseResumeOrEmpty(user.resume) });
}

export async function PUT(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const raw = await req.json().catch(() => null);
  const parsed = ResumeSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const updated = await prisma.user.update({
    where: { id: session.user.id },
    data: { resume: parsed.data as unknown as object },
    select: { resume: true },
  });
  return NextResponse.json({ resume: parseResumeOrEmpty(updated.resume) });
}
