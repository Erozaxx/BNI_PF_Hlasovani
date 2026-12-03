"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import {
  ALL_VAZBA_TYPES,
  DEFAULT_GRAPH_FILTERS,
  EDGE_TYPE_COLORS,
  NO_CLUSTER_COLOR,
  buildGraphData,
  clusterColor,
  type GraphFilters,
  type GraphView as GraphKind,
} from "@/lib/situations/map-graph";
import { GRAPH_TEXTS, TYPE_LABEL, VIEW_TEXTS } from "@/lib/situations/map-texts";
import type { VazbaTyp } from "@/lib/situations/analysis";
import type { MapData } from "@/lib/situations/map-dto";
import type { Selection } from "@/lib/situations/map-views";

/**
 * iter-052 (arch 7.2 až 7.4, C3): záložky Situace a Předávky. Filtry, legenda
 * a tlačítko pro otevření a zavření grafu (na mobilu je graf zavřený, ať se
 * stránka dá posouvat). `vis-network` se stahuje až při prvním otevření grafu
 * (`dynamic`, `ssr: false`). Barvy v legendě jsou z pevných tabulek, texty
 * shluků jdou jen přes JSX.
 */
const NetworkCanvas = dynamic(() => import("@/components/situation-map/NetworkCanvas").then((m) => m.NetworkCanvas), {
  ssr: false,
  loading: () => <p className="text-sm text-text-muted">{GRAPH_TEXTS.loading}</p>,
});

const SELECT =
  "min-h-[44px] rounded-btn border border-border bg-surface px-3 text-sm text-text-main focus:outline-none focus:shadow-focus";

export function GraphView({
  data,
  view,
  onSelect,
}: {
  data: MapData;
  view: GraphKind;
  onSelect: (s: Selection) => void;
}) {
  const [filters, setFilters] = useState<GraphFilters>(DEFAULT_GRAPH_FILTERS);
  const [open, setOpen] = useState(false);
  // Pod 700 px je graf zavřený, dokud ho člen neotevře.
  useEffect(() => {
    setOpen(window.matchMedia("(min-width: 700px)").matches);
  }, []);

  const graph = useMemo(() => buildGraphData(data, view, filters), [data, view, filters]);
  const isSituations = view === "situations";

  const memberIds = new Set(data.situace.map((s) => s.memberId));
  const members = data.clenove.filter((m) => memberIds.has(m.memberId));

  function toggleType(t: VazbaTyp) {
    setFilters((f) => ({
      ...f,
      types: f.types.includes(t) ? f.types.filter((x) => x !== t) : ALL_VAZBA_TYPES.filter((x) => x === t || f.types.includes(x)),
    }));
  }

  function onSelectNode(id: string) {
    if (isSituations) {
      if (data.situace.some((s) => s.id === id)) onSelect({ kind: "situace", id });
    } else if (data.clenove.some((m) => m.memberId === id)) {
      onSelect({ kind: "clen", id });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs text-text-muted">
          {GRAPH_TEXTS.filterMember}
          <select
            value={filters.memberId ?? ""}
            onChange={(e) => setFilters((f) => ({ ...f, memberId: e.target.value === "" ? null : e.target.value }))}
            className={SELECT}
          >
            <option value="">{GRAPH_TEXTS.allMembers}</option>
            {members.map((m) => (
              <option key={m.memberId} value={m.memberId}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        {data.shluky.length > 0 && (
          <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs text-text-muted">
            {VIEW_TEXTS.filterCluster}
            <select
              value={filters.clusterId ?? ""}
              onChange={(e) => setFilters((f) => ({ ...f, clusterId: e.target.value === "" ? null : e.target.value }))}
              className={SELECT}
            >
              <option value="">{VIEW_TEXTS.allClusters}</option>
              {data.shluky.map((sh) => (
                <option key={sh.id} value={sh.id}>
                  {sh.nazev}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {isSituations && (
        <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <legend className="mb-1 text-xs text-text-muted">{GRAPH_TEXTS.filterTypes}</legend>
          {ALL_VAZBA_TYPES.map((t) => (
            <label key={t} className="flex min-h-[44px] items-center gap-2 text-sm text-text-main">
              <input type="checkbox" checked={filters.types.includes(t)} onChange={() => toggleType(t)} className="h-5 w-5" />
              <span
                aria-hidden="true"
                className="inline-block h-1 w-5 rounded"
                style={{ backgroundColor: EDGE_TYPE_COLORS[t] }}
              />
              {TYPE_LABEL[t]}
            </label>
          ))}
          <label className="flex min-h-[44px] items-center gap-2 text-sm text-text-main">
            <input
              type="checkbox"
              checked={filters.onlyDocumented}
              onChange={(e) => setFilters((f) => ({ ...f, onlyDocumented: e.target.checked }))}
              className="h-5 w-5"
            />
            {GRAPH_TEXTS.onlyDocumented}
          </label>
        </fieldset>
      )}

      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="min-h-[44px] rounded-btn border border-border bg-surface px-4 text-sm font-medium text-text-main hover:bg-background focus:outline-none focus:shadow-focus"
      >
        {open ? GRAPH_TEXTS.hide : GRAPH_TEXTS.show}
      </button>

      {open &&
        (graph.nodes.length === 0 ? (
          <p className="text-sm text-text-muted">{GRAPH_TEXTS.empty}</p>
        ) : (
          <>
            <NetworkCanvas
              nodes={graph.nodes}
              edges={graph.edges}
              directed={!isSituations}
              ariaLabel={isSituations ? GRAPH_TEXTS.graphLabelSituations : GRAPH_TEXTS.graphLabelHandovers}
              onSelectNode={onSelectNode}
            />
            <p className="text-xs text-text-muted">{GRAPH_TEXTS.clickHint}</p>
          </>
        ))}

      <section aria-label={GRAPH_TEXTS.legend} className="space-y-2 rounded-lg border border-border bg-surface p-4 text-sm text-text-main">
        <h2 className="text-sm font-semibold">{GRAPH_TEXTS.legend}</h2>
        {isSituations ? (
          <>
            <p className="text-xs text-text-muted">{GRAPH_TEXTS.legendNodeColor}</p>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {data.shluky.map((sh, i) => (
                <li key={sh.id} className="flex items-center gap-2">
                  <span aria-hidden="true" className="inline-block h-3 w-3 rounded-full border border-border" style={{ backgroundColor: clusterColor(i) }} />
                  {sh.nazev}
                </li>
              ))}
              <li className="flex items-center gap-2">
                <span aria-hidden="true" className="inline-block h-3 w-3 rounded-full border border-border" style={{ backgroundColor: NO_CLUSTER_COLOR }} />
                {GRAPH_TEXTS.legendNoCluster}
              </li>
            </ul>
            <p className="text-xs text-text-muted">{GRAPH_TEXTS.legendEdgeColor}</p>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {ALL_VAZBA_TYPES.map((t) => (
                <li key={t} className="flex items-center gap-2">
                  <span aria-hidden="true" className="inline-block h-1 w-6 rounded" style={{ backgroundColor: EDGE_TYPE_COLORS[t] }} />
                  {TYPE_LABEL[t]}
                </li>
              ))}
            </ul>
            <p className="text-xs text-text-muted">{GRAPH_TEXTS.legendWidth}</p>
            <p className="text-xs text-text-muted">{GRAPH_TEXTS.legendDashes}</p>
          </>
        ) : (
          <ul className="space-y-1 text-xs text-text-muted">
            <li>{GRAPH_TEXTS.legendHandoverArrow}</li>
            <li>{GRAPH_TEXTS.legendHandoverCount}</li>
            <li>{GRAPH_TEXTS.legendHandoverDashes}</li>
            <li>{GRAPH_TEXTS.legendNobody}</li>
          </ul>
        )}
      </section>
    </div>
  );
}

