/**
 * Eval harness for the stories MCP server.
 *
 * Covers 8 tools (list_stories, search_stories, get_story, 2 matchers,
 * list_tags, get_portfolio_stats, compare_stories), plus raw JSON-RPC
 * methods (resources/list, resources/read, prompts/list, prompts/get).
 *
 * What this does:
 *   For each entry in scripts/eval/golden-set.json, call the specified tool
 *   via the hosted MCP endpoint (/api/mcp) with the question, parse the tag
 *   list from each returned story, and score tag-recall@3:
 *
 *     recall = |returned_tags ∩ expected_tags| / |expected_tags|
 *
 *   For the "gibberish" case (expected_any_tags: []), recall is undefined;
 *   instead we measure whether the tool correctly returned no stories
 *   ("no-match precision": 1 if empty, 0 if it hallucinated matches).
 *
 * Why this exists:
 *   Before: I had no way to know if a prompt / ranker change improved or
 *   regressed answer quality. I eyeballed it.
 *   After:  a one-command regression test I can rerun after any change.
 *
 * What this is NOT:
 *   - Not a benchmark. The golden set is hand-curated against the ~5
 *     stories currently in the portfolio. As more PRs land, update it.
 *   - Not an LLM eval. We score tool outputs (deterministic) rather than
 *     LLM responses (non-deterministic). LLM evals would need an LLM judge.
 *
 * Run:
 *   pnpm dlx tsx scripts/eval-tools.ts
 *     # against the live production endpoint
 *   MERGESTORY_URL=http://localhost:3000 pnpm dlx tsx scripts/eval-tools.ts
 *     # against your local `pnpm dev` server
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Two eval shapes:
 *
 *  A. Tool-call eval (`tool` set)
 *       Posts a tools/call JSON-RPC envelope for the given tool, parses the
 *       returned text, extracts Tags lines, and scores recall against
 *       expected_any_tags. For tools that don't return Tags lines (list_tags,
 *       get_portfolio_stats, compare_stories), set `expected_substring`
 *       instead of expected_any_tags.
 *
 *  B. Raw-method eval (`method` set)
 *       Posts the given JSON-RPC method with optional params and scores a
 *       substring match on the response text. Used for resources/list,
 *       resources/read, prompts/list, prompts/get.
 */
type Entry = {
  id: string;
  question: string;
  tool?: string;
  method?: string;
  params?: Record<string, unknown>;
  expected_any_tags?: string[];
  expected_substring?: string;
  notes?: string;
};

const BASE = process.env.MERGESTORY_URL ?? "https://brag-three.vercel.app";
const MCP_URL = `${BASE}/api/mcp`;
const SLUG = process.env.MERGESTORY_SLUG ?? "rishirewadkarcisco";

const GOLDEN_PATH = resolve(__dirname, "eval/golden-set.json");

// The input shape each tool wants.
function buildArgs(e: Entry): Record<string, unknown> {
  const base = { slug: SLUG };
  switch (e.tool) {
    case "search_stories":
      return { ...base, query: e.question, limit: 5 };
    case "list_stories":
      return { ...base, limit: 20 };
    case "match_for_job_description":
      return { ...base, jobDescription: e.question };
    case "match_for_behavioral_question":
      return { ...base, question: e.question };
    case "list_tags":
      return { ...base };
    case "get_portfolio_stats":
      return { ...base };
    case "compare_stories":
      return {
        ...base,
        storyIdA: (e.params?.storyIdA as string) ?? "",
        storyIdB: (e.params?.storyIdB as string) ?? "",
      };
    case "get_story":
      throw new Error("get_story is not used in eval (needs an ID)");
    default:
      throw new Error(`unknown tool: ${e.tool}`);
  }
}

async function callTool(e: Entry): Promise<{ text: string; isError: boolean }> {
  const body = {
    jsonrpc: "2.0",
    id: e.id,
    method: "tools/call",
    params: { name: e.tool, arguments: buildArgs(e) },
  };
  const resp = await fetch(MCP_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    return { text: `HTTP ${resp.status}`, isError: true };
  }
  const json = (await resp.json()) as {
    result?: { content?: Array<{ text: string }>; isError?: boolean };
    error?: { message: string };
  };
  if (json.error) return { text: json.error.message, isError: true };
  const text = json.result?.content?.[0]?.text ?? "";
  return { text, isError: Boolean(json.result?.isError) };
}

async function callMethod(
  e: Entry,
): Promise<{ text: string; isError: boolean }> {
  // Raw JSON-RPC call for resources/list, resources/read, prompts/list, prompts/get.
  // Response bodies vary by method; we stringify the entire result for substring matching.
  const body = {
    jsonrpc: "2.0",
    id: e.id,
    method: e.method,
    params: e.params ?? {},
  };
  const resp = await fetch(MCP_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!resp.ok) return { text: `HTTP ${resp.status}`, isError: true };
  const json = (await resp.json()) as {
    result?: unknown;
    error?: { message: string };
  };
  if (json.error) return { text: json.error.message, isError: true };
  return { text: JSON.stringify(json.result), isError: false };
}

/**
 * Extract tags from the "Tags: a, b, c" lines that formatStorySummary() emits.
 * One line per returned story.
 */
function extractTags(toolOutput: string): string[] {
  const tags: string[] = [];
  const re = /^Tags:\s*(.+)$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(toolOutput)) !== null) {
    for (const t of m[1].split(",")) {
      const tag = t.trim().toLowerCase();
      if (tag) tags.push(tag);
    }
  }
  return tags;
}

/** Did the tool return "no match"? */
function isNoMatch(toolOutput: string): boolean {
  return /^No stories match\./m.test(toolOutput);
}

type ScoreRow = {
  id: string;
  tool: string;
  pass: boolean;
  recall: number | null;
  expected: string[];
  returned: string[];
  reason: string;
  durationMs: number;
};

async function runOne(e: Entry): Promise<ScoreRow> {
  const t0 = Date.now();

  // --- Shape B: raw JSON-RPC method call, substring match on response ---
  if (e.method) {
    const result = await callMethod(e);
    const durationMs = Date.now() - t0;
    if (result.isError) {
      return {
        id: e.id,
        tool: e.method,
        pass: false,
        recall: null,
        expected: e.expected_substring ? [e.expected_substring] : [],
        returned: [],
        reason: `method_error: ${result.text}`,
        durationMs,
      };
    }
    const needle = e.expected_substring ?? "";
    const hit = needle === "" ? true : result.text.includes(needle);
    return {
      id: e.id,
      tool: e.method,
      pass: hit,
      recall: null,
      expected: needle ? [needle] : [],
      returned: [result.text.slice(0, 80) + (result.text.length > 80 ? "…" : "")],
      reason: hit ? "substring_match" : "substring_miss",
      durationMs,
    };
  }

  // --- Shape A: tools/call, tag-recall or substring scoring ---
  const result = await callTool(e);
  const durationMs = Date.now() - t0;

  if (result.isError) {
    return {
      id: e.id,
      tool: e.tool ?? "?",
      pass: false,
      recall: null,
      expected: e.expected_any_tags ?? (e.expected_substring ? [e.expected_substring] : []),
      returned: [],
      reason: `tool_error: ${result.text}`,
      durationMs,
    };
  }

  // Substring mode (list_tags, get_portfolio_stats, compare_stories).
  if (e.expected_substring !== undefined) {
    const hit = result.text.includes(e.expected_substring);
    return {
      id: e.id,
      tool: e.tool ?? "?",
      pass: hit,
      recall: null,
      expected: [e.expected_substring],
      returned: [result.text.slice(0, 80) + (result.text.length > 80 ? "…" : "")],
      reason: hit ? "substring_match" : "substring_miss",
      durationMs,
    };
  }

  const returnedTags = extractTags(result.text);
  const expected = e.expected_any_tags ?? [];

  // Special case: empty expected = question should return no matches.
  if (expected.length === 0) {
    const empty = isNoMatch(result.text);
    return {
      id: e.id,
      tool: e.tool ?? "?",
      pass: empty,
      recall: null,
      expected: [],
      returned: returnedTags,
      reason: empty ? "correctly_no_match" : "false_positive",
      durationMs,
    };
  }

  // Normal case: tag recall ≥ 1 (any expected tag appears).
  const expectedSet = new Set(expected.map((t) => t.toLowerCase()));
  const hits = returnedTags.filter((t) => expectedSet.has(t));
  const uniqueHitCount = new Set(hits).size;
  const recall = uniqueHitCount / expectedSet.size;
  return {
    id: e.id,
    tool: e.tool ?? "?",
    pass: uniqueHitCount > 0,
    recall,
    expected,
    returned: returnedTags,
    reason: uniqueHitCount > 0 ? "tag_hit" : "no_expected_tag_in_output",
    durationMs,
  };
}

async function main() {
  const entries: Entry[] = JSON.parse(readFileSync(GOLDEN_PATH, "utf8"));
  console.log(`\n▶ running ${entries.length} evals against ${MCP_URL}\n`);

  const rows: ScoreRow[] = [];
  for (const e of entries) {
    const row = await runOne(e);
    rows.push(row);
    const mark = row.pass ? "✅" : "❌";
    const recallStr = row.recall === null ? "—" : `${(row.recall * 100).toFixed(0)}%`;
    console.log(
      `${mark} ${row.id.padEnd(28)} ${row.tool.padEnd(30)} recall=${recallStr.padStart(5)} (${row.durationMs}ms) ${row.reason}`,
    );
  }

  const total = rows.length;
  const passed = rows.filter((r) => r.pass).length;
  const scored = rows.filter((r) => r.recall !== null);
  const avgRecall =
    scored.length === 0
      ? 0
      : scored.reduce((s, r) => s + (r.recall ?? 0), 0) / scored.length;
  const avgDuration = rows.reduce((s, r) => s + r.durationMs, 0) / total;

  console.log("");
  console.log("─".repeat(80));
  console.log(
    `  pass:      ${passed}/${total}    (${((passed / total) * 100).toFixed(0)}%)`,
  );
  console.log(
    `  recall:    ${(avgRecall * 100).toFixed(0)}%          (avg over ${scored.length} scored evals)`,
  );
  console.log(
    `  avg time:  ${avgDuration.toFixed(0)}ms`,
  );
  console.log("─".repeat(80));

  if (passed < total) {
    console.log("\nFailures:");
    for (const r of rows.filter((r) => !r.pass)) {
      console.log(`  ${r.id}:  expected one of ${JSON.stringify(r.expected)}`);
      console.log(`             got tags       ${JSON.stringify(r.returned)}`);
      console.log(`             reason         ${r.reason}`);
    }
  }
  process.exit(passed === total ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
