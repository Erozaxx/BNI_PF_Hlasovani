import { Badge } from "@/components/ui/Badge";
import { MAP_TEXTS, VIEW_TEXTS } from "@/lib/situations/map-texts";
import { situationLabel, type ListGroup, type Selection } from "@/lib/situations/map-views";
import type { MapSituation } from "@/lib/situations/map-dto";

/**
 * iter-052 (arch 7.3): Seznam, situace po členech. Řádek je tlačítko, které
 * otevře panel detailu. Štítek stavu se ukazuje jen při nahrané analýze
 * (`showState`). Všechny texty jdou přes JSX, nic se neskládá do HTML.
 */
export function ListView({
  groups,
  selection,
  showState,
  onSelect,
}: {
  groups: ListGroup[];
  selection: Selection | null;
  showState: boolean;
  onSelect: (s: Selection) => void;
}) {
  if (groups.length === 0) return <p className="text-sm text-text-muted">{VIEW_TEXTS.nothingFound}</p>;
  return (
    <ul className="space-y-4">
      {groups.map(({ member, situations }) => (
        <li key={member.memberId}>
          <button
            type="button"
            onClick={() => onSelect({ kind: "clen", id: member.memberId })}
            className="min-h-[44px] text-left text-base font-semibold text-navy hover:underline focus:outline-none focus:shadow-focus"
          >
            {member.name}
          </button>
          <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
            {situations.map((s) => (
              <li key={s.id}>
                <SituationRow
                  s={s}
                  selected={selection?.kind === "situace" && selection.id === s.id}
                  showState={showState}
                  onSelect={onSelect}
                />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

function SituationRow({
  s,
  selected,
  showState,
  onSelect,
}: {
  s: MapSituation;
  selected: boolean;
  showState: boolean;
  onSelect: (s: Selection) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect({ kind: "situace", id: s.id })}
      className={`flex min-h-[44px] w-full flex-wrap items-center justify-between gap-2 px-4 py-2 text-left text-sm hover:bg-background focus:outline-none focus:shadow-focus ${
        selected ? "bg-background" : ""
      }`}
    >
      <span className="break-words font-medium text-text-main">
        {s.slot}. {situationLabel(s)}
      </span>
      {showState && s.stav === "changed" && <Badge variant="warning">{MAP_TEXTS.labelChanged}</Badge>}
      {showState && s.stav === "new" && <Badge variant="neutral">{MAP_TEXTS.labelNew}</Badge>}
    </button>
  );
}
