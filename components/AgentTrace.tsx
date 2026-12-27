/**
 * Renders the agent's investigation trace: the sequence of thoughts,
 * tool calls, and tool results that led to a story.
 *
 * This is both debugging-useful and the big "look what my agent did"
 * interview-demo moment.
 */

type ToolUse = {
  step: number;
  type: "tool_use";
  name: string;
  input: Record<string, unknown>;
  durationMs?: number;
};
type ToolResult = {
  step: number;
  type: "tool_result";
  name: string;
  output: string;
  error?: string;
};
type Thought = { step: number; type: "thought"; text: string };
type Answer = { step: number; type: "answer"; oneLiner: string };
type TraceEntry = ToolUse | ToolResult | Thought | Answer;

export function AgentTrace({
  trace,
  iterations,
  tokenUsage,
}: {
  trace: TraceEntry[] | null;
  iterations: number;
  tokenUsage?: {
    inputTokens?: number;
    outputTokens?: number;
    estCostUsd?: number;
  } | null;
}) {
  if (!trace || trace.length === 0) return null;

  const toolCalls = trace.filter((t) => t.type === "tool_use").length;
  const tools = [
    ...new Set(trace.filter((t): t is ToolUse => t.type === "tool_use").map((t) => t.name)),
  ];

  return (
    <details className="group">
      <summary className="cursor-pointer text-sm text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100">
        Investigation trace &middot;{" "}
        <span className="font-mono text-xs">
          {toolCalls} tool call{toolCalls === 1 ? "" : "s"}
          {tools.length > 0 && ` (${tools.join(", ")})`}
          {tokenUsage?.estCostUsd ? ` · $${tokenUsage.estCostUsd.toFixed(4)}` : ""}
        </span>
      </summary>
      <ol className="mt-3 space-y-2 border-l-2 border-neutral-200 pl-4 text-xs dark:border-neutral-800">
        {trace.map((entry, i) => (
          <li key={i} className="font-mono">
            {entry.type === "thought" && <ThoughtRow entry={entry} />}
            {entry.type === "tool_use" && <ToolUseRow entry={entry} />}
            {entry.type === "tool_result" && <ToolResultRow entry={entry} />}
            {entry.type === "answer" && <AnswerRow entry={entry} />}
          </li>
        ))}
      </ol>
    </details>
  );
}

function ThoughtRow({ entry }: { entry: Thought }) {
  return (
    <div className="text-neutral-500">
      <span className="text-neutral-400">thought·</span> {entry.text}
    </div>
  );
}

function ToolUseRow({ entry }: { entry: ToolUse }) {
  return (
    <div>
      <span className="text-blue-600 dark:text-blue-400">
        → {entry.name}
      </span>
      <span className="text-neutral-500">
        ({shortInput(entry.input)})
      </span>
      {entry.durationMs !== undefined && (
        <span className="ml-2 text-neutral-400">{entry.durationMs}ms</span>
      )}
    </div>
  );
}

function ToolResultRow({ entry }: { entry: ToolResult }) {
  return (
    <div>
      {entry.error ? (
        <span className="text-red-600 dark:text-red-400">
          ← error: {entry.error}
        </span>
      ) : (
        <span className="text-green-700 dark:text-green-400">
          ← {entry.name}:{" "}
          <span className="text-neutral-500">{shortOutput(entry.output)}</span>
        </span>
      )}
    </div>
  );
}

function AnswerRow({ entry }: { entry: Answer }) {
  return (
    <div className="text-purple-700 dark:text-purple-400">
      ✓ finished: &ldquo;{entry.oneLiner}&rdquo;
    </div>
  );
}

function shortInput(input: Record<string, unknown>): string {
  const entries = Object.entries(input);
  if (entries.length === 0) return "";
  return entries
    .map(([k, v]) => `${k}=${typeof v === "string" ? `"${v.slice(0, 40)}"` : v}`)
    .join(", ");
}

function shortOutput(output: string): string {
  const firstLine = output.split("\n")[0] ?? output;
  return firstLine.length > 120 ? `${firstLine.slice(0, 120)}…` : firstLine;
}
