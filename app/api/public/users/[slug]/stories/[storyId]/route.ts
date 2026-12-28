/**
 * GET /api/public/users/{slug}/stories/{storyId}
 *
 * Returns a single published story plus the full agent trace. Used by the
 * MCP server to let Claude Desktop surface the exact tool calls the agent
 * made when it wrote the story.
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
  _req: NextRequest,
  context: { params: Promise<{ slug: string; storyId: string }> },
) {
  const { slug, storyId } = await context.params;

  const story = await prisma.story.findFirst({
    where: {
      id: storyId,
      published: true,
      user: {
        publicSlug: slug.toLowerCase(),
        portfolioHidden: false,
      },
    },
    include: {
      user: { select: { name: true, githubLogin: true, publicSlug: true } },
      contribution: { include: { repository: true } },
    },
  });

  if (!story) {
    return NextResponse.json(
      { error: "story_not_found" },
      { status: 404, headers: CORS_HEADERS },
    );
  }

  const body = {
    user: {
      name: story.user.name,
      githubLogin: story.user.githubLogin,
      slug: story.user.publicSlug,
    },
    story: {
      id: story.id,
      oneLiner: story.oneLiner,
      situation: story.situation,
      task: story.task,
      action: story.action,
      result: story.result,
      tags: story.tags,
      agentIterations: story.agentIterations,
      agentTrace: story.agentTrace,
      tokenUsage: story.tokenUsage,
      publishedAt: story.publishedAt,
      pr: {
        repo: story.contribution.repository.fullName,
        title: story.contribution.title,
        url: story.contribution.url,
        mergedAt: story.contribution.mergedAt,
        languages: story.contribution.languages,
        kind: story.contribution.kind,
      },
    },
  };

  return NextResponse.json(body, { headers: CORS_HEADERS });
}
