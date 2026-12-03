"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import {
  DOKLAD_TXT,
  ITEM_KIND_TXT,
  JIST_TXT,
  MAP_TEXTS,
  SILA_TXT,
  TYPE_HELP,
  TYPE_LABEL,
  VIEW_TEXTS,
} from "@/lib/situations/map-texts";
import {
  clusterDetail,
  memberDetail,
  needLabel,
  needStateOf,
  situationDetail,
  situationLabel,
  type HandoverLine,
  type Selection,
} from "@/lib/situations/map-views";
import type { MapData, MapMember, MapSituation } from "@/lib/situations/map-dto";

/**
 * iter-052 (arch 7.3, 9, 8.1): panel detailu situace, člena a shluku. Na
 * mobilu spodní list přes celou šířku, od `md` sloupec vedle seznamu.
 * Všechny texty z DTO jdou jen přes JSX. Odkaz „Otevřít situaci“ skládá
 * `situationHref` (jen uuid a slot 1 až 3), původní znění se tu neukazuje.
 * Esc a tlačítko Zavřít panel zavřou.
 */
export function DetailPanel({
  data,
  selection,
  showState,
  onSelect,
  onClose,
}: {
  data: MapData;
  selection: Selection;
  showState: boolean;
  onSelect: (s: Selection) => void;
  onClose: () => void;
}) {
  const panel = useRef<HTMLElement>(null);

  // Otevření přesune fokus do panelu, zavření ho vrátí tam, kde byl (NIT 3).
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus();
    return () => {
      if (previous && previous.isConnected) previous.focus();
    };
  }, []);

  // Další výběr uvnitř otevřeného panelu (autor, člen, shluk) vrátí fokus na začátek.
  useEffect(() => {
    panel.current?.focus();
  }, [selection.kind, selection.id]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-label={VIEW_TEXTS.panelLabel}
      className="fixed inset-x-0 bottom-0 z-40 max-h-[75vh] overflow-y-auto focus:outline-none rounded-t-xl border-t border-border bg-surface p-4 shadow-lg md:static md:z-auto md:max-h-none md:rounded-lg md:border md:shadow-none"
    >
      <div className="flex justify-end">
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] rounded-btn border border-border px-4 text-sm font-medium text-text-main hover:bg-background focus:outline-none focus:shadow-focus"
        >
          {VIEW_TEXTS.close}
        </button>
      </div>
      {selection.kind === "situace" && <SituationBody data={data} id={selection.id} showState={showState} onSelect={onSelect} />}
      {selection.kind === "clen" && <MemberBody data={data} id={selection.id} onSelect={onSelect} />}
      {selection.kind === "shluk" && <ClusterBody data={data} id={selection.id} onSelect={onSelect} />}
    </aside>
  );
}

const H = "mt-4 text-sm font-semibold text-text-main";
const LINK =
  "min-h-[44px] text-left text-sm text-navy underline focus:outline-none focus:shadow-focus";

function LinkButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={LINK}>
      {children}
    </button>
  );
}

function Empty() {
  return <p className="text-sm text-text-muted">{MAP_TEXTS.emptyField}</p>;
}

function SituationBody({
  data,
  id,
  showState,
  onSelect,
}: {
  data: MapData;
  id: string;
  showState: boolean;
  onSelect: (s: Selection) => void;
}) {
  const d = situationDetail(data, id);
  if (!d) return <Empty />;
  const s = d.situation;
  const kinds = (Object.keys(ITEM_KIND_TXT) as (keyof typeof ITEM_KIND_TXT)[]).filter((k) =>
    s.items.some((i) => i.kind === k)
  );
  return (
    <div className="space-y-1">
      <h2 className="break-words text-lg font-semibold text-text-main">{situationLabel(s)}</h2>
      {d.author && (
        <p className="text-sm text-text-muted">
          {VIEW_TEXTS.author}:{" "}
          <LinkButton onClick={() => onSelect({ kind: "clen", id: d.author!.memberId })}>{d.author.name}</LinkButton>
        </p>
      )}
      {showState && s.stav === "changed" && <p className="text-xs text-text-muted">{MAP_TEXTS.labelChanged}</p>}
      {showState && s.stav === "new" && <p className="text-xs text-text-muted">{MAP_TEXTS.labelNew}</p>}
      {s.client.trim() !== "" && <p className="break-words text-sm text-text-main">{s.client}</p>}
      {s.description.trim() !== "" && <p className="break-words text-sm text-text-main">{s.description}</p>}
      {kinds.map((k) => (
        <div key={k}>
          <h3 className={H}>{ITEM_KIND_TXT[k]}</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm text-text-main">
            {s.items
              .filter((i) => i.kind === k)
              .map((i, idx) => (
                <li key={idx} className="break-words">
                  {i.text}
                </li>
              ))}
          </ul>
        </div>
      ))}

      <h3 className={H}>{VIEW_TEXTS.links}</h3>
      {d.vazby.length === 0 ? (
        <Empty />
      ) : (
        <ul className="space-y-3">
          {d.vazby.map(({ vazba, other, otherAuthor, ownQuote, otherQuote }) => (
            <li key={vazba.id} className="space-y-1 text-sm">
              <p className="text-text-main">
                {TYPE_LABEL[vazba.typ]}, {SILA_TXT[vazba.sila]}, {DOKLAD_TXT[vazba.doklad]}
              </p>
              <p className="text-xs text-text-muted">{TYPE_HELP[vazba.typ]}</p>
              <LinkButton onClick={() => onSelect({ kind: "situace", id: other.id })}>
                {otherAuthor ? `${otherAuthor.name}: ` : ""}
                {situationLabel(other)}
              </LinkButton>
              {vazba.vysvetleni !== "" && <p className="break-words text-text-main">{vazba.vysvetleni}</p>}
              {ownQuote !== "" && <Quote label={VIEW_TEXTS.quoteOwn} text={ownQuote} />}
              {otherQuote !== "" && <Quote label={VIEW_TEXTS.quoteOther} text={otherQuote} />}
            </li>
          ))}
        </ul>
      )}

      <h3 className={H}>{VIEW_TEXTS.needs}</h3>
      {d.needs.length === 0 ? (
        <Empty />
      ) : (
        <ul className="space-y-2 text-sm">
          {d.needs.map((n) => (
            <li key={n.id}>
              <p className="break-words text-text-main">{n.potreba}</p>
              <p className="text-xs text-text-muted">
                {needLabel(n.state)}
                {n.covers.length > 0 && `: ${n.covers.map((m) => m.name).join(", ")}`}
              </p>
            </li>
          ))}
        </ul>
      )}

      <h3 className={H}>{VIEW_TEXTS.clusters}</h3>
      {d.shluky.length === 0 ? (
        <Empty />
      ) : (
        <ul>
          {d.shluky.map((sh) => (
            <li key={sh.id}>
              <LinkButton onClick={() => onSelect({ kind: "shluk", id: sh.id })}>{sh.nazev}</LinkButton>
            </li>
          ))}
        </ul>
      )}

      {d.href && (
        <p className="pt-3">
          <Link
            href={d.href}
            className="inline-flex min-h-[44px] items-center rounded-btn bg-primary px-6 text-sm font-semibold text-white hover:bg-primary-hover focus:outline-none focus:shadow-focus"
          >
            {MAP_TEXTS.openSituation}
          </Link>
        </p>
      )}
    </div>
  );
}

function Quote({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <p className="text-xs text-text-muted">{label}</p>
      <blockquote className="break-words border-l-2 border-border pl-3 text-text-main">{`„${text}“`}</blockquote>
    </div>
  );
}

function MemberBody({
  data,
  id,
  onSelect,
}: {
  data: MapData;
  id: string;
  onSelect: (s: Selection) => void;
}) {
  const d = memberDetail(data, id);
  if (!d) return <Empty />;
  const m: MapMember = d.member;
  return (
    <div className="space-y-1">
      <h2 className="break-words text-lg font-semibold text-text-main">{m.name}</h2>
      <p className="text-sm text-text-main">
        {VIEW_TEXTS.company}: {m.company !== "" ? m.company : MAP_TEXTS.emptyField}
      </p>
      <p className="text-sm text-text-main">
        {VIEW_TEXTS.field}: {m.obor !== "" ? m.obor : MAP_TEXTS.emptyField}
      </p>

      <h3 className={H}>{VIEW_TEXTS.competences}</h3>
      {m.kompetence.length === 0 ? (
        <Empty />
      ) : (
        <ul className="list-disc space-y-1 pl-5 text-sm text-text-main">
          {m.kompetence.map((k, i) => (
            <li key={i} className="break-words">
              {k}
            </li>
          ))}
        </ul>
      )}

      <h3 className={H}>{VIEW_TEXTS.situationsOf}</h3>
      {d.situations.length === 0 ? (
        <Empty />
      ) : (
        <ul>
          {d.situations.map((s: MapSituation) => (
            <li key={s.id}>
              <LinkButton onClick={() => onSelect({ kind: "situace", id: s.id })}>
                {s.slot}. {situationLabel(s)}
              </LinkButton>
            </li>
          ))}
        </ul>
      )}

      <h3 className={H}>{VIEW_TEXTS.sends}</h3>
      <Handovers lines={d.sends} onSelect={onSelect} />
      <h3 className={H}>{VIEW_TEXTS.receives}</h3>
      <Handovers lines={d.receives} onSelect={onSelect} />
    </div>
  );
}

function Handovers({ lines, onSelect }: { lines: HandoverLine[]; onSelect: (s: Selection) => void }) {
  if (lines.length === 0) return <Empty />;
  return (
    <ul className="space-y-3 text-sm">
      {lines.map(({ predavka: p, situation, other }) => (
        <li key={p.id} className="space-y-1">
          <p className="break-words text-text-main">{p.potreba}</p>
          <p className="text-xs text-text-muted">
            {needLabel(needStateOf([p]))}, {other ? other.name : MAP_TEXTS.needNobody}
            {p.jistota !== null && `, ${JIST_TXT[p.jistota]}`}
          </p>
          {situation && (
            <LinkButton onClick={() => onSelect({ kind: "situace", id: situation.id })}>{situationLabel(situation)}</LinkButton>
          )}
          {p.zduvodneni !== "" && <p className="break-words text-text-main">{p.zduvodneni}</p>}
        </li>
      ))}
    </ul>
  );
}

function ClusterBody({
  data,
  id,
  onSelect,
}: {
  data: MapData;
  id: string;
  onSelect: (s: Selection) => void;
}) {
  const d = clusterDetail(data, id);
  if (!d) return <Empty />;
  return (
    <div className="space-y-1">
      <h2 className="break-words text-lg font-semibold text-text-main">{d.cluster.nazev}</h2>
      {d.cluster.popis !== "" && <p className="break-words text-sm text-text-main">{d.cluster.popis}</p>}
      <h3 className={H}>{VIEW_TEXTS.mainNeeds}</h3>
      {d.cluster.hlavni_potreby.length === 0 ? (
        <Empty />
      ) : (
        <ul className="list-disc space-y-1 pl-5 text-sm text-text-main">
          {d.cluster.hlavni_potreby.map((n, i) => (
            <li key={i} className="break-words">
              {n}
            </li>
          ))}
        </ul>
      )}
      <h3 className={H}>{VIEW_TEXTS.situationsOf}</h3>
      <ul>
        {d.situations.map(({ situation, author }) => (
          <li key={situation.id}>
            <LinkButton onClick={() => onSelect({ kind: "situace", id: situation.id })}>
              {author ? `${author.name}: ` : ""}
              {situationLabel(situation)}
            </LinkButton>
          </li>
        ))}
      </ul>
    </div>
  );
}
