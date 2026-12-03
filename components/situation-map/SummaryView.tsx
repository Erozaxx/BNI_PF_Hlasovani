import { MAP_TEXTS, VIEW_TEXTS } from "@/lib/situations/map-texts";
import { NEED_STATES, needLabel, type SummaryData, type Selection } from "@/lib/situations/map-views";

/**
 * iter-052 (arch 7.3): Souhrn. Počty, shluky podle počtu situací (klik otevře
 * panel shluku) a nepokryté potřeby sloučené podle normalizovaného textu a
 * synonym z analýzy. Bez analýzy věta, že vazby nejsou nahrané.
 */
export function SummaryView({
  summary,
  hasAnalysis,
  onSelect,
}: {
  summary: SummaryData;
  hasAnalysis: boolean;
  onSelect: (s: Selection) => void;
}) {
  if (!hasAnalysis) return <p className="text-sm text-text-muted">{MAP_TEXTS.noAnalysis}</p>;
  const c = summary.counts;
  const counts: [string, number][] = [
    [VIEW_TEXTS.countSituations, c.situace],
    [VIEW_TEXTS.countLinks, c.vazby],
    [VIEW_TEXTS.countHandovers, c.predavky],
    [VIEW_TEXTS.countClusters, c.shluky],
    [VIEW_TEXTS.countNeeds, c.potreby],
  ];
  return (
    <div className="space-y-6">
      <section aria-labelledby="summary-counts" className="space-y-2">
        <h2 id="summary-counts" className="text-lg font-semibold text-text-main">
          {VIEW_TEXTS.summaryCounts}
        </h2>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {counts.map(([label, value]) => (
            <div key={label} className="rounded-lg border border-border bg-surface p-3">
              <dt className="text-xs text-text-muted">{label}</dt>
              <dd className="text-xl font-semibold text-text-main">{value}</dd>
            </div>
          ))}
        </dl>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-text-muted">
          {NEED_STATES.map((st) => (
            <li key={st}>
              {needLabel(st)}: {c.byState[st]}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="summary-clusters" className="space-y-2">
        <h2 id="summary-clusters" className="text-lg font-semibold text-text-main">
          {VIEW_TEXTS.summaryClusters}
        </h2>
        {summary.clusters.length === 0 ? (
          <p className="text-sm text-text-muted">{MAP_TEXTS.emptyField}</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
            {summary.clusters.map((sh) => (
              <li key={sh.id}>
                <button
                  type="button"
                  onClick={() => onSelect({ kind: "shluk", id: sh.id })}
                  className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm hover:bg-background focus:outline-none focus:shadow-focus"
                >
                  <span className="break-words font-medium text-text-main">{sh.nazev}</span>
                  <span className="shrink-0 text-xs text-text-muted">
                    {VIEW_TEXTS.countSituations}: {sh.situace.length}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="summary-uncovered" className="space-y-2">
        <h2 id="summary-uncovered" className="text-lg font-semibold text-text-main">
          {VIEW_TEXTS.summaryUncovered}
        </h2>
        {summary.uncovered.length === 0 ? (
          <p className="text-sm text-text-muted">{MAP_TEXTS.emptyField}</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
            {summary.uncovered.map((g) => (
              <li key={g.key} className="flex items-start justify-between gap-3 px-4 py-2 text-sm">
                <span className="break-words text-text-main">{g.text}</span>
                <span className="shrink-0 text-xs text-text-muted">
                  {VIEW_TEXTS.countSituations}: {g.situace.length}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
