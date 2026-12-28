/**
 * The story agent: an Anthropic tool-use loop that investigates a GitHub PR
 * (by calling our GitHub-backed tools) before writing a STAR-format story.
 *
 * Why an agent (vs. a single Claude call):
 *   - A good STAR story often needs the diff, review comments, and commit
 *     history — details that aren't in the PR title+body alone.
 *   - Letting Claude decide which tools to use (and when it has enough) is
 *     better than hard-coding "always fetch diff AND reviews AND commits"
 *     which runs up token cost on small PRs.
 *   - We cap iterations and token budget so a confused loop can't run away.
 *
 * Why we persist the trace:
 *   - Interview talking point: "Here's exactly what the agent investigated."
 *   - Debugging: if a story is weak, we can see what the agent looked at.
 *   - Honest UX: the user sees "Claude read the diff, the review from @alice,
 *     and 3 related issues before writing this."
 */

import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { type AgentTraceEntry } from "./tools";
import {
  GITHUB_TOOL_SCHEMAS,
  callMcpGithubToolInProcess,
  type PrContext,
  type GithubToolName,
} from "@/lib/mcp-github-dispatch";
import { withAnthropicRetry } from "@/lib/anthropic-retry";
import { createLogger } from "@/lib/log";

// The "finish" tool is part of the agent contract, not the MCP server
// (the MCP server exposes only read tools — finish is how the agent
// signals completion to its loop, not a tool a 3rd-party MCP client
// would call). We keep its schema here, append to GITHUB_TOOL_SCHEMAS
// before handing to Anthropic, and never route it through MCP.
const FINISH_TOOL = {
  name: "finish",
  description:
    "Return the final STAR story. Call this when you have enough evidence from the other tools. The arguments are the story fields.",
  input_schema: {
    type: "object" as const,
    properties: {
      oneLiner: {
        type: "string",
        description:
          "One-sentence resume bullet, starts with a verb, ≤120 chars, no fabricated numbers.",
      },
      situation: {
        type: "string",
        description:
          "Context (team/project state, what triggered this work).",
      },
      task: {
        type: "string",
        description: "What the author was asked / chose to do.",
      },
      action: {
        type: "string",
        description:
          "Specific engineering steps. Name actual technologies and trade-offs. Cite reviewer feedback if relevant.",
      },
      result: {
        type: "string",
        description:
          "What shipped. Only quantify if the numbers are IN the PR body or diff; otherwise use qualitative language.",
      },
      tags: {
        type: "array",
        items: { type: "string" },
        description:
          "3–6 short lowercase slugs (e.g. 'perf', 'grpc', 'debugging', 'refactor', 'distributed').",
      },
    },
    required: ["oneLiner", "situation", "task", "action", "result", "tags"],
  },
} as const;

const ALL_TOOLS = [...GITHUB_TOOL_SCHEMAS, FINISH_TOOL] as const;

// Model name uses the alias (no date suffix) so we automatically track point releases
// on the current Sonnet generation. Override via LLM_MODEL env if a specific pin is needed
// (e.g. for reproducibility in a benchmarking run).
const MODEL = process.env.LLM_MODEL ?? "claude-sonnet-5-6";
const MAX_ITERATIONS = Number(process.env.AGENT_MAX_ITERATIONS ?? 8);
const MAX_TOKENS_PER_CALL = 1500;

// Approximate pricing for budget estimates. Update when upstream prices change.
// Current Sonnet-generation list prices: $3/MTok input, $15/MTok output.
const COST_PER_INPUT_TOKEN = 3 / 1_000_000;
const COST_PER_OUTPUT_TOKEN = 15 / 1_000_000;

const FinishArgsSchema = z.object({
  oneLiner: z.string().min(5).max(200),
  situation: z.string().min(10).max(1000),
  task: z.string().min(10).max(1000),
  action: z.string().min(10).max(2000),
  result: z.string().min(10).max(1000),
  tags: z.array(z.string()).min(1).max(10),
});
export type FinalStory = z.infer<typeof FinishArgsSchema>;

export type AgentRunResult = {
  story: FinalStory;
  model: string;
  trace: AgentTraceEntry[];
  iterations: number;
  tokenUsage: {
    inputTokens: number;
    outputTokens: number;
    estCostUsd: number;
  };
};

export type PrSeed = {
  title: string;
  bodyMd: string | null;
  repoFullName: string;
  primaryLanguage: string | null;
  additions?: number | null;
  deletions?: number | null;
  url: string;
};

const SYSTEM_PROMPT = `You are an interview coach investigating one of the user's GitHub pull requests.

Your job: produce a crisp, truthful STAR-format interview story about the PR, grounded in evidence you gather with tools.

HOW TO WORK:
1. You are given the PR title, repo, body, and diff stats as seed context.
2. If the seed context is thin or ambiguous, CALL TOOLS to investigate:
   - get_pr_diff        — see what code actually changed
   - get_pr_reviews     — see what reviewers flagged
   - list_pr_commits    — see the author's path (fixes, refactors, false starts)
   - search_related_issues — find the original bug / RFC
3. Prefer FEWER tools over more — if the title and body are rich, you may not need any.
4. When you have enough evidence, call "finish" with the final story.
5. You have at most ${MAX_ITERATIONS} iterations total. Use them wisely.

RULES FOR THE STORY:
- NEVER invent numbers, percentages, user counts, or dates. If they aren't in the evidence, don't put them in the story.
- "oneLiner" is a single sentence resume bullet, starts with a verb, ≤120 chars.
- "action" should name specific technologies (gRPC, Redis, Postgres, Kafka…) and the engineering decisions made.
- "tags" are 3–6 lowercase slugs like "perf", "grpc", "distributed", "debugging", "refactor".
- If the PR is small (typo, dependency bump, tiny refactor), say so plainly — a modest Result is better than a fabricated one.`;

function userSeed(seed: PrSeed): string {
  return [
    `Repo:        ${seed.repoFullName}`,
    `Primary lang: ${seed.primaryLanguage ?? "unknown"}`,
    `Diff stats:   +${seed.additions ?? "?"} / -${seed.deletions ?? "?"}`,
    `URL:          ${seed.url}`,
    "",
    `PR title: ${seed.title}`,
    "",
    "PR body:",
    seed.bodyMd?.trim() || "(empty)",
  ].join("\n");
}

/**
 * Run the agent loop for one PR. Returns the final story + full trace.
 * Throws on unrecoverable errors (budget blown, model refused, etc.).
 */
export async function runStoryAgent(
  seed: PrSeed,
  ctx: PrContext,
): Promise<AgentRunResult> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const messages: Anthropic.MessageParam[] = [
    { role: "user", content: userSeed(seed) },
  ];
  const trace: AgentTraceEntry[] = [];
  let step = 0;
  let totalIn = 0;
  let totalOut = 0;
  let final: FinalStory | null = null;

  const log = createLogger("write-agent", {
    repo: seed.repoFullName,
    url: seed.url,
  });

  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    const resp = await withAnthropicRetry(
      () =>
        client.messages.create({
          model: MODEL,
          max_tokens: MAX_TOKENS_PER_CALL,
          system: SYSTEM_PROMPT,
          tools: ALL_TOOLS as unknown as Anthropic.Tool[],
          tool_choice: iter === 0 ? { type: "auto" } : { type: "auto" },
          messages,
        }),
      {
        context: `write-agent:iter${iter}`,
        onEvent: (ev) => {
          if (ev.phase === "retry") {
            log.warn("anthropic_retry", {
              attempt: ev.attempt,
              waitMs: ev.waitMs,
              status: ev.status,
              message: ev.message,
            });
          }
        },
      },
    );

    totalIn += resp.usage.input_tokens;
    totalOut += resp.usage.output_tokens;

    // Record any plain-text "thinking" the model emitted.
    for (const block of resp.content) {
      if (block.type === "text" && block.text.trim()) {
        step += 1;
        trace.push({ step, type: "thought", text: block.text.trim().slice(0, 1000) });
      }
    }

    // Collect tool calls, including a possible "finish".
    const toolUses = resp.content.filter(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
    );

    if (toolUses.length === 0) {
      // Model stopped without calling finish — try one more nudge.
      messages.push({ role: "assistant", content: resp.content });
      messages.push({
        role: "user",
        content:
          "Please call the `finish` tool with the final STAR story now. If evidence is insufficient, still finish with a modest story and use qualitative language.",
      });
      continue;
    }

    // Record the tool_use blocks first, then run each one.
    messages.push({ role: "assistant", content: resp.content });

    const toolResults: Anthropic.ToolResultBlockParam[] = [];

    for (const use of toolUses) {
      if (use.name === "finish") {
        const parsed = FinishArgsSchema.safeParse(use.input);
        if (parsed.success) {
          final = parsed.data;
          step += 1;
          trace.push({ step, type: "answer", oneLiner: parsed.data.oneLiner });
          // Still send a tool_result so the message chain stays well-formed.
          toolResults.push({
            type: "tool_result",
            tool_use_id: use.id,
            content: "ok",
          });
          break;
        } else {
          step += 1;
          trace.push({
            step,
            type: "tool_result",
            name: "finish",
            output: "",
            error: `invalid finish args: ${parsed.error.message}`,
          });
          toolResults.push({
            type: "tool_result",
            tool_use_id: use.id,
            content: `Your finish arguments were invalid: ${parsed.error.message}. Please call finish again with corrected fields.`,
            is_error: true,
          });
          continue;
        }
      }

      step += 1;
      const started = Date.now();
      trace.push({
        step,
        type: "tool_use",
        name: use.name,
        input: use.input as Record<string, unknown>,
      });

      // The write agent is now itself an MCP client. Every tool call
      // becomes a tools/call JSON-RPC request dispatched in-process to
      // the GitHub MCP server — same code path an external MCP client
      // would take, no network hop.
      try {
        const { text: output, isError } = await callMcpGithubToolInProcess(
          use.name as GithubToolName,
          use.input as Record<string, unknown>,
          use.id,
          ctx,
        );
        step += 1;
        trace.push({
          step,
          type: "tool_result",
          name: use.name,
          output: output.length > 4000 ? `${output.slice(0, 4000)}…` : output,
          ...(isError ? { error: output } : {}),
        });
        toolResults.push({
          type: "tool_result",
          tool_use_id: use.id,
          content:
            output.length > 8000
              ? `${output.slice(0, 8000)}\n--- [truncated] ---`
              : output,
          is_error: isError,
        });
      } catch (err) {
        // The MCP dispatcher catches internal errors and returns them as
        // isError=true, so this catch is for truly unexpected throws
        // (e.g. network / Prisma panics outside the handlers).
        const msg = err instanceof Error ? err.message : String(err);
        step += 1;
        trace.push({
          step,
          type: "tool_result",
          name: use.name,
          output: "",
          error: msg,
        });
        toolResults.push({
          type: "tool_result",
          tool_use_id: use.id,
          content: `Tool error: ${msg}`,
          is_error: true,
        });
      }

      // Instrument duration on the matching tool_use entry.
      const last = trace[trace.length - 2];
      if (last && last.type === "tool_use") {
        last.durationMs = Date.now() - started;
      }
    }

    if (final !== null) break;

    messages.push({ role: "user", content: toolResults });
  }

  if (!final) {
    throw new Error(
      `agent did not finish after ${MAX_ITERATIONS} iterations (last trace step ${step})`,
    );
  }

  return {
    story: final,
    model: MODEL,
    trace,
    iterations: step,
    tokenUsage: {
      inputTokens: totalIn,
      outputTokens: totalOut,
      estCostUsd:
        totalIn * COST_PER_INPUT_TOKEN + totalOut * COST_PER_OUTPUT_TOKEN,
    },
  };
}
