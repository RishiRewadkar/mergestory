/**
 * The structured resume stored on User.resume (Prisma Json).
 *
 * This shape is closely inspired by the open JSON Resume standard
 * (jsonresume.org) so a future export/import feature is cheap. We keep it
 * intentionally narrow — just the fields we render on the portfolio.
 */

import { z } from "zod";

export const ExperienceSchema = z.object({
  company: z.string().min(1).max(100),
  role: z.string().min(1).max(120),
  location: z.string().max(100).optional().nullable(),
  startDate: z.string().max(20).optional().nullable(), // "2024-07" or free text
  endDate: z.string().max(20).optional().nullable(),   // null = current
  summary: z.string().max(1500).optional().nullable(),
  highlights: z.array(z.string().max(400)).max(10).default([]),
});
export type Experience = z.infer<typeof ExperienceSchema>;

export const EducationSchema = z.object({
  institution: z.string().min(1).max(120),
  degree: z.string().min(1).max(120),
  area: z.string().max(120).optional().nullable(),
  startYear: z.string().max(10).optional().nullable(),
  endYear: z.string().max(10).optional().nullable(),
  // Free-text GPA — "3.83/4.0", "3.83", "First Class", etc. Preserved
  // verbatim from the resume. Rendered inline on the portfolio.
  gpa: z.string().max(40).optional().nullable(),
  summary: z.string().max(500).optional().nullable(),
});
export type Education = z.infer<typeof EducationSchema>;

export const LinkSchema = z.object({
  label: z.string().min(1).max(50),
  url: z.string().url().max(300),
});
export type Link = z.infer<typeof LinkSchema>;

export const ResumeSchema = z.object({
  summary: z.string().max(2000).optional().nullable(),
  location: z.string().max(120).optional().nullable(),
  links: z.array(LinkSchema).max(10).default([]),
  skills: z.array(z.string().max(40)).max(50).default([]),
  experience: z.array(ExperienceSchema).max(20).default([]),
  education: z.array(EducationSchema).max(10).default([]),
});
export type Resume = z.infer<typeof ResumeSchema>;

export const EMPTY_RESUME: Resume = {
  summary: null,
  location: null,
  links: [],
  skills: [],
  experience: [],
  education: [],
};

/** Safely parse a Resume from Prisma's unknown Json. Returns empty on failure. */
export function parseResumeOrEmpty(raw: unknown): Resume {
  const parsed = ResumeSchema.safeParse(raw);
  return parsed.success ? parsed.data : EMPTY_RESUME;
}
