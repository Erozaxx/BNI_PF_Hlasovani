"use client";

import { useState } from "react";
import { MAP_TEXTS, VIEW_TEXTS } from "@/lib/situations/map-texts";
import { needLabel, situationLabel, type AreaView, type Selection } from "@/lib/situations/map-views";

/**
 * iter-052 (arch 7.3, 9.6): Hledané pozice po oblastech. U každé potřeby
 * situace, člen a kdo ji pokryje (jen jména aktivních členů z DTO). Tlačítko
 * „Zkopírovat text“ zapíše do schránky prostý text bez jmen členů přes
 * `navigator.clipboard.writeText`, po kliknutí na chvíli „Zkopírováno“.
 */
export function PositionsView({
  areas,
  onSelect,
}: {
  areas: AreaView[];
  onSelect: (s: Selection) => void;
}) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function copy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 2000);
    } catch {
      setCopiedId(null);
    }
  }

  if (areas.length === 0) return <p className="text-sm text-text-muted">{MAP_TEXTS.emptyField}</p>;
  return (
    <div className="space-y-6">
      {areas.map((area) => (
        <section key={area.id === "" ? "other" : area.id} className="space-y-3">
          <h2 className="text-lg font-semibold text-text-main">{area.nazev ?? VIEW_TEXTS.otherArea}</h2>
          <ul className="space-y-3">
            {area.pozice.map((pos) => (
              <li key={pos.id} className="rounded-lg border border-border bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="break-words text-base font-semibold text-text-main">{pos.nazev}</h3>
                  <button
                    type="button"
                    onClick={() => copy(pos.id, pos.copyText)}
                    className="min-h-[44px] rounded-btn border border-border px-4 text-sm font-medium text-navy hover:bg-background focus:outline-none focus:shadow-focus"
                  >
                    {copiedId === pos.id ? MAP_TEXTS.copied : MAP_TEXTS.copyText}
                  </button>
                </div>
                <ul className="mt-2 divide-y divide-border">
                  {pos.needs.map((n) => (
                    <li key={n.need.id} className="space-y-1 py-2 text-sm">
                      <p className="break-words text-text-main">{n.need.potreba}</p>
                      <p className="text-xs text-text-muted">
                        {needLabel(n.need.state)}
                        {n.need.covers.length > 0 && `: ${n.need.covers.map((m) => m.name).join(", ")}`}
                      </p>
                      {n.situation && (
                        <button
                          type="button"
                          onClick={() => onSelect({ kind: "situace", id: n.situation!.id })}
                          className="min-h-[44px] text-left text-xs text-navy underline focus:outline-none focus:shadow-focus"
                        >
                          {n.author ? `${n.author.name}: ` : ""}
                          {situationLabel(n.situation)}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
