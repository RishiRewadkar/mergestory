/**
 * POST /api/resume/upload — accept a PDF or text resume, parse with Claude,
 * save into User.resume, keep file in Vercel Blob for history.
 *
 * Body: multipart/form-data with field name "file".
 * Returns: { uploadId, resume, parsedAt, model }
 *
 * Flow:
 *   1. Auth check (session + implicit allowlist from sign-in time).
 *   2. Validate file: size <= 5MB, mime in [pdf, text].
 *   3. Upload to Vercel Blob (public, scoped to user).
 *   4. Insert ResumeUpload row (status=parsing).
 *   5. Call Claude to produce a ResumeSchema JSON.
 *   6. Validate + write to User.resume, bump User.resumeLastParsedAt.
 *   7. Flip ResumeUpload to status=parsed; return the parsed data.
 */

import { NextRequest, NextResponse } from "next/server";
import { put } from "@vercel/blob";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { parseResumeFromPdf, parseResumeFromText } from "@/lib/resume-parser";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB — plenty for a resume PDF
const ACCEPTED_MIMES = new Set([
  "application/pdf",
  "text/plain",
  "text/markdown",
]);

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || !(file instanceof File)) {
    return NextResponse.json({ error: "no_file" }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: "too_large", limitBytes: MAX_BYTES },
      { status: 413 },
    );
  }
  if (!ACCEPTED_MIMES.has(file.type)) {
    return NextResponse.json(
      {
        error: "unsupported_type",
        accepted: Array.from(ACCEPTED_MIMES),
        got: file.type,
      },
      { status: 415 },
    );
  }

  const bytes = Buffer.from(await file.arrayBuffer());

  // 1. Insert the ResumeUpload row up front so failures are observable.
  const upload = await prisma.resumeUpload.create({
    data: {
      userId,
      filename: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      parseStatus: "parsing",
    },
  });

  // 2. Push to Vercel Blob. If BLOB_READ_WRITE_TOKEN isn't set (local dev
  //    without blob configured), skip storage — we'll still parse the file.
  let blobUrl: string | null = null;
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    try {
      const blob = await put(
        `resumes/${userId}/${upload.id}-${sanitizeFilename(file.name)}`,
        bytes,
        { access: "public", contentType: file.type },
      );
      blobUrl = blob.url;
    } catch (err) {
      // Non-fatal — fall through and parse anyway.
      console.error("[brag] resume blob upload failed:", err);
    }
  }

  try {
    const parsed =
      file.type === "application/pdf"
        ? await parseResumeFromPdf(bytes)
        : await parseResumeFromText(bytes.toString("utf8"));

    // Write the parsed data to both:
    //   - this ResumeUpload row (history)
    //   - User.resume (what the portfolio actually renders)
    await prisma.$transaction([
      prisma.resumeUpload.update({
        where: { id: upload.id },
        data: {
          blobUrl,
          rawText: file.type === "application/pdf" ? null : bytes.toString("utf8"),
          extractedResume: parsed.resume as unknown as object,
          parseStatus: "parsed",
          parsedAt: new Date(),
          model: parsed.model,
        },
      }),
      prisma.user.update({
        where: { id: userId },
        data: {
          resume: parsed.resume as unknown as object,
          resumeLastParsedAt: new Date(),
        },
      }),
    ]);

    return NextResponse.json({
      uploadId: upload.id,
      resume: parsed.resume,
      model: parsed.model,
      tokensUsed: parsed.tokensUsed,
      blobUrl,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.resumeUpload.update({
      where: { id: upload.id },
      data: {
        blobUrl,
        parseStatus: "failed",
        errorMessage: message,
      },
    });
    return NextResponse.json({ error: "parse_failed", message }, { status: 500 });
  }
}

/**
 * Keep the filename in the blob path human-readable but safe for a URL.
 * We do NOT rely on this for security; the random cuid upload.id is what
 * makes the path hard to guess.
 */
function sanitizeFilename(name: string): string {
  return name
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 80);
}
