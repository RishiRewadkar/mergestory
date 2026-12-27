"use client";

/**
 * Mermaid diagram renderer. Client-only because Mermaid uses DOM APIs.
 * Guards against render errors so a bad diagram doesn't crash the page.
 */

import { useEffect, useRef, useState, useId } from "react";

export function Mermaid({ chart }: { chart: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [svg, setSvg] = useState<string | null>(null);
  const reactId = useId();
  // Mermaid requires IDs to start with a letter and contain no colons.
  const id = `mermaid-${reactId.replace(/[^a-zA-Z0-9]/g, "")}`;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        mermaid.initialize({
          startOnLoad: false,
          theme: "dark",
          securityLevel: "strict",
          flowchart: { curve: "basis" },
          themeVariables: {
            fontFamily:
              'ui-monospace, SFMono-Regular, Menlo, Monaco, "Cascadia Code", "Liberation Mono", monospace',
            fontSize: "13px",
            // emerald-themed to match the terminal aesthetic
            primaryColor: "#064e3b",
            primaryTextColor: "#d1fae5",
            primaryBorderColor: "#10b981",
            lineColor: "#34d399",
            secondaryColor: "#1f2937",
            tertiaryColor: "#111827",
            background: "#0a0a0a",
            mainBkg: "#0f172a",
            nodeBorder: "#10b981",
            clusterBkg: "#111827",
            clusterBorder: "#1f2937",
            titleColor: "#ecfdf5",
            edgeLabelBackground: "#111827",
            textColor: "#e5e7eb",
          },
        });
        const { svg } = await mermaid.render(id, chart);
        if (!cancelled) setSvg(svg);
      } catch (err) {
        if (!cancelled)
          setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [chart, id]);

  if (error) {
    return (
      <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
        Diagram failed to render: {error}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="overflow-x-auto rounded-md border border-neutral-800 bg-neutral-950 p-4 [&_svg]:mx-auto [&_svg]:max-w-full"
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
    >
      {svg ? null : (
        <div className="py-6 text-center text-xs text-neutral-500">
          Rendering diagram…
        </div>
      )}
    </div>
  );
}
