"use client";

import { useEffect, useRef } from "react";
import { Network, type Options } from "vis-network/standalone";
import type { GraphEdge, GraphNode } from "@/lib/situations/map-graph";

/**
 * iter-052 (arch 7.2, 7.4, 9.4, C3): jediné místo, kde se používá `vis-network`.
 * Načítá se jen přes `next/dynamic` s `ssr: false` (viz `GraphView`). Uzly a
 * hrany jsou výstup `buildGraphData` (whitelist klíčů, popisky jen řetězce,
 * kreslí je canvas). Tooltip se nenastavuje a `font.multi` je vypnuté, takže se
 * z dat nikdy nevytvoří HTML. Síť se ustálí 500 iteracemi se stejným seedem,
 * pak se fyzika vypne. Při změně dat, přepnutí záložky i odchodu ze stránky se
 * síť zničí (`destroy`).
 */
const OPTIONS: Options = {
  autoResize: true,
  layout: { randomSeed: 7, improvedLayout: false },
  nodes: {
    borderWidth: 1,
    font: { size: 13, color: "#0f172a" },
    scaling: { min: 12, max: 34, label: { enabled: false } },
  },
  edges: {
    arrows: { to: { enabled: false } },
    smooth: false,
    font: { size: 12, align: "middle", color: "#0f172a", strokeWidth: 3, strokeColor: "#ffffff" },
    scaling: { min: 1, max: 8, label: { enabled: false } },
  },
  physics: {
    enabled: true,
    solver: "barnesHut",
    barnesHut: { gravitationalConstant: -4000, springLength: 120, springConstant: 0.04, avoidOverlap: 0.3 },
    stabilization: { enabled: true, iterations: 500, updateInterval: 50 },
  },
  interaction: {
    hover: false,
    tooltipDelay: 3_600_000,
    navigationButtons: false,
    keyboard: false,
    multiselect: false,
    zoomView: true,
    dragView: true,
  },
};

export function NetworkCanvas({
  nodes,
  edges,
  directed,
  ariaLabel,
  onSelectNode,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  directed: boolean;
  ariaLabel: string;
  onSelectNode: (id: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const onSelectRef = useRef(onSelectNode);
  useEffect(() => {
    onSelectRef.current = onSelectNode;
  }, [onSelectNode]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const options: Options = {
      ...OPTIONS,
      edges: { ...OPTIONS.edges, arrows: { to: { enabled: directed, scaleFactor: 0.7 } } },
    };
    // Na dotykovém zařízení graf do prvního klepnutí nezachytává posun a
    // přiblížení, aby šla stránka posouvat přes plátno (NIT 2).
    const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    if (coarse) options.interaction = { ...options.interaction, dragView: false, zoomView: false };
    const network = new Network(el, { nodes, edges }, options);
    let activated = !coarse;
    network.once("stabilizationIterationsDone", () => {
      network.setOptions({ physics: { enabled: false } });
      network.fit();
    });
    network.on("click", (params: { nodes?: unknown[] }) => {
      if (!activated) {
        activated = true;
        network.setOptions({ interaction: { dragView: true, zoomView: true } });
      }
      const id = params.nodes?.[0];
      if (typeof id === "string") onSelectRef.current(id);
    });
    return () => {
      network.destroy();
    };
  }, [nodes, edges, directed]);

  return (
    <div
      ref={host}
      role="img"
      aria-label={ariaLabel}
      className="h-[60vh] min-h-[320px] w-full overflow-hidden rounded-lg border border-border bg-surface"
    />
  );
}
