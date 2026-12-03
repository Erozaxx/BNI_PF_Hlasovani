"use client";

import { useCallback, useMemo, useState } from "react";
import { AnalysisBanner } from "@/components/situation-map/AnalysisBanner";
import { GraphView } from "@/components/situation-map/GraphView";
import { DetailPanel } from "@/components/situation-map/DetailPanel";
import { ListView } from "@/components/situation-map/ListView";
import { PositionsView } from "@/components/situation-map/PositionsView";
import { SummaryView } from "@/components/situation-map/SummaryView";
import { MAP_TEXTS, VIEW_TEXTS } from "@/lib/situations/map-texts";
import { buildList, buildPositions, buildSummary, type Selection } from "@/lib/situations/map-views";
import type { MapData } from "@/lib/situations/map-dto";

/**
 * iter-052 (arch 7.3, C2 a C3): mapa situací. Záložky Seznam, Situace a
 * Předávky (grafy, jen s nahranou analýzou), Souhrn a (jen s nahranými
 * pozicemi) Hledané pozice, panel detailu. Stav záložky, výběru a filtrů je
 * jen v paměti komponenty. Data jsou DTO z `buildMapData`, nic jiného sem
 * nechodí.
 */
type Tab = "list" | "situations" | "handovers" | "summary" | "positions";

export function SituationMap({ data }: { data: MapData }) {
  const [tab, setTab] = useState<Tab>("list");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [query, setQuery] = useState("");
  const [clusterId, setClusterId] = useState<string>("");

  const hasAnalysis = data.analyza !== null;
  const groups = useMemo(
    () => buildList(data, { query, clusterId: clusterId === "" ? null : clusterId }),
    [data, query, clusterId]
  );
  const summary = useMemo(() => buildSummary(data), [data]);
  const areas = useMemo(() => buildPositions(data), [data]);
  const close = useCallback(() => setSelection(null), []);

  const tabs: { id: Tab; label: string }[] = [
    { id: "list", label: MAP_TEXTS.tabList },
    ...(hasAnalysis
      ? ([
          { id: "situations", label: MAP_TEXTS.tabSituations },
          { id: "handovers", label: MAP_TEXTS.tabHandovers },
        ] as { id: Tab; label: string }[])
      : []),
    { id: "summary", label: MAP_TEXTS.tabSummary },
  ];
  if (data.pozice !== null) tabs.push({ id: "positions", label: MAP_TEXTS.tabPositions });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-text-main">{MAP_TEXTS.mapTitle}</h1>
        <AnalysisBanner analyza={data.analyza} vedeni={data.vedeni} />
      </div>

      <div role="tablist" aria-label={VIEW_TEXTS.tabsLabel} className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`min-h-[44px] rounded-btn border px-4 text-sm font-medium focus:outline-none focus:shadow-focus ${
              tab === t.id ? "border-primary bg-primary text-white" : "border-border bg-surface text-text-main hover:bg-background"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className={`grid gap-4 ${selection ? "md:grid-cols-[minmax(0,1fr)_22rem]" : ""}`}>
        <div role="tabpanel" className="min-w-0 space-y-4">
          {tab === "list" && (
            <>
              <div className="flex flex-wrap gap-3">
                <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs text-text-muted">
                  {VIEW_TEXTS.searchMember}
                  <input
                    type="search"
                    value={query}
                    maxLength={100}
                    onChange={(e) => setQuery(e.target.value)}
                    className="min-h-[44px] rounded-btn border border-border bg-surface px-3 text-sm text-text-main focus:outline-none focus:shadow-focus"
                  />
                </label>
                {data.shluky.length > 0 && (
                  <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs text-text-muted">
                    {VIEW_TEXTS.filterCluster}
                    <select
                      value={clusterId}
                      onChange={(e) => setClusterId(e.target.value)}
                      className="min-h-[44px] rounded-btn border border-border bg-surface px-3 text-sm text-text-main focus:outline-none focus:shadow-focus"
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
              <ListView groups={groups} selection={selection} showState={hasAnalysis} onSelect={setSelection} />
            </>
          )}
          {tab === "situations" && hasAnalysis && <GraphView data={data} view="situations" onSelect={setSelection} />}
          {tab === "handovers" && hasAnalysis && <GraphView data={data} view="handovers" onSelect={setSelection} />}
          {tab === "summary" && <SummaryView summary={summary} hasAnalysis={hasAnalysis} onSelect={setSelection} />}
          {tab === "positions" && <PositionsView areas={areas} onSelect={setSelection} />}
        </div>
        {selection && (
          <DetailPanel data={data} selection={selection} showState={hasAnalysis} onSelect={setSelection} onClose={close} />
        )}
      </div>
    </div>
  );
}
