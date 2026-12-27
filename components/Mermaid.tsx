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
          theme: "base",
          securityLevel: "strict",
          flowchart: { curve: "basis" },
          themeVariables: {
            fontFamily:
              'ui-monospace, SFMono-Regular, Menlo, Monaco, "Cascadia Code", "Liberation Mono", monospace',
            fontSize: "13px",
            // Light theme with emerald accents.
            primaryColor: "#ecfdf5",
            primaryTextColor: "#064e3b",
            primaryBorderColor: "#10b981",
            lineColor: "#047857",
            secondaryColor: "#f9fafb",
            tertiaryColor: "#f3f4f6",
            background: "#ffffff",
            mainBkg: "#ecfdf5",
            nodeBorder: "#10b981",
            clusterBkg: "#f9fafb",
            clusterBorder: "#e5e7eb",
            titleColor: "#064e3b",
            edgeLabelBackground: "#ffffff",
            textColor: "#111827",
            // Sequence diagram specifics
            actorBkg: "#ecfdf5",
            actorBorder: "#10b981",
            actorTextColor: "#064e3b",
            actorLineColor: "#10b981",
            signalColor: "#374151",
            signalTextColor: "#111827",
            labelBoxBkgColor: "#ecfdf5",
            labelBoxBorderColor: "#10b981",
            labelTextColor: "#064e3b",
            loopTextColor: "#374151",
            noteBkgColor: "#fef3c7",
            noteBorderColor: "#f59e0b",
            noteTextColor: "#78350f",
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
      className="overflow-x-auto rounded-md border border-neutral-200 bg-white p-4 [&_svg]:mx-auto [&_svg]:max-w-full"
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
