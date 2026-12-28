/**
 * Public, unauthenticated API for the MCP server + external consumers.
 *
 *   GET /api/public/users/{slug}/stories
 *     ?q=search          — free-text across STAR fields + PR title
 *     ?tag=perf          — filter by tag
 *     ?lang=Python       — filter by PR language
 *     ?repo=owner/name   — filter by repo
 *     ?limit=50          — max 100
 *
 * Only returns stories where:
 *   - The story is published (Story.published=true)
 *   - The owning user has publicSlug set and portfolioHidden=false
 *
 * No auth needed. CORS wide open so a Claude Desktop MCP server (or any
 * other integration) can call directly without a proxy.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const user = await prisma.user.findUnique({
    where: { publicSlug: slug.toLowerCase() },
    select: {
      id: true,
      name: true,
      githubLogin: true,
      publicSlug: true,
      headline: true,
      portfolioHidden: true,
    },
  });
  if (!user || user.portfolioHidden) {
    return NextResponse.json(
      { error: "portfolio_not_found" },
      { status: 404, headers: CORS_HEADERS },
    );
  }

  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q")?.trim();
  const tag = searchParams.get("tag")?.trim();
  const lang = searchParams.get("lang")?.trim();
  const repo = searchParams.get("repo")?.trim();
  const limit = Math.min(Math.max(Number(searchParams.get("limit") ?? 50), 1), 100);

  const stories = await prisma.story.findMany({
    where: {
      userId: user.id,
      published: true,
      ...(tag ? { tags: { has: tag } } : {}),
      ...(repo
        ? {
            contribution: {
              repository: {
                fullName: { equals: repo, mode: "insensitive" },
              },
            },
          }
        : {}),
      ...(lang
        ? { contribution: { languages: { has: lang } } }
        : {}),
      ...(q
        ? {
            OR: [
              { oneLiner: { contains: q, mode: "insensitive" } },
              { situation: { contains: q, mode: "insensitive" } },
              { task: { contains: q, mode: "insensitive" } },
              { action: { contains: q, mode: "insensitive" } },
              { result: { contains: q, mode: "insensitive" } },
              {
                contribution: {
                  title: { contains: q, mode: "insensitive" },
                },
              },
            ],
          }
        : {}),
    },
    include: {
      contribution: { include: { repository: true } },
    },
    orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
    take: limit,
  });

  const body = {
    user: {
      name: user.name,
      githubLogin: user.githubLogin,
      slug: user.publicSlug,
      headline: user.headline,
      portfolioUrl: `https://brag-three.vercel.app/u/${user.publicSlug}`,
    },
    count: stories.length,
    stories: stories.map((s) => ({
      id: s.id,
      oneLiner: s.oneLiner,
      situation: s.situation,
      task: s.task,
      action: s.action,
      result: s.result,
      tags: s.tags,
      agentIterations: s.agentIterations,
      publishedAt: s.publishedAt,
      pr: {
        repo: s.contribution.repository.fullName,
        title: s.contribution.title,
        url: s.contribution.url,
        mergedAt: s.contribution.mergedAt,
        languages: s.contribution.languages,
        kind: s.contribution.kind,
      },
    })),
  };

  return NextResponse.json(body, { headers: CORS_HEADERS });
}
