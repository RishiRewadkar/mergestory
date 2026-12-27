/**
 * Backfill: extract "GPA: X.XX/X" (or similar) out of each education.summary
 * and move it into a dedicated education.gpa field. Idempotent — if gpa is
 * already set, we skip that entry.
 */

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// Capture: "GPA: 3.83/4", "GPA 3.83", "CGPA: 3.72/4.0", "Cumulative GPA: 3.83"
// The entire matched expression (including the leading label) is stripped
// from the summary so there's no decimal-point ambiguity.
const GPA_RE =
  /(?:Cumulative\s+GPA|GPA|CGPA)\s*[:\-]?\s*([0-9]+(?:\.[0-9]+)?(?:\s*\/\s*[0-9]+(?:\.[0-9]+)?)?)\s*\.?/i;

function extractGpa(summary: string | null | undefined): {
  gpa: string | null;
  summaryWithoutGpa: string | null;
} {
  if (!summary) return { gpa: null, summaryWithoutGpa: summary ?? null };
  const match = summary.match(GPA_RE);
  if (!match) return { gpa: null, summaryWithoutGpa: summary };
  const gpa = match[1].replace(/\s+/g, "");
  // Strip the entire matched expression (label + value + optional period).
  const stripped = summary.replace(GPA_RE, "").replace(/\s{2,}/g, " ").trim();
  return {
    gpa,
    summaryWithoutGpa: stripped.length > 0 ? stripped : null,
  };
}

async function main() {
  const users = await prisma.user.findMany({
    where: { resume: { not: Prisma.JsonNull } as unknown as never },
    select: { id: true, githubLogin: true, resume: true },
  });

  for (const u of users) {
    const resume = u.resume as {
      education?: Array<{ gpa?: string | null; summary?: string | null }>;
    } | null;
    if (!resume || !Array.isArray(resume.education)) continue;

    let changed = false;
    const edu = resume.education.map((e) => {
      if (e.gpa && e.gpa.trim().length > 0) return e; // already migrated
      const { gpa, summaryWithoutGpa } = extractGpa(e.summary);
      if (!gpa) return e;
      changed = true;
      return { ...e, gpa, summary: summaryWithoutGpa };
    });

    if (!changed) {
      console.log(`[skip] ${u.githubLogin}: no GPA found in summary`);
      continue;
    }

    const updated = { ...resume, education: edu };
    await prisma.user.update({
      where: { id: u.id },
      data: { resume: updated },
    });

    console.log(`[ok]   ${u.githubLogin}: migrated`);
    edu.forEach((e, i) => {
      console.log(
        `         [${i}] gpa=${e.gpa ?? "-"} | summary=${
          (e.summary ?? "").slice(0, 60) || "(empty)"
        }`,
      );
    });
  }
}

// Import Prisma namespace for JsonNull sentinel.
import { Prisma } from "@prisma/client";

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
