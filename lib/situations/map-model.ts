/**
 * iter-052 (arch 6.3, 8.1, C2): `buildMapData` skládá DTO mapy z živých dat
 * (`ExportData`) a nahrané analýzy. Čistý modul (jen `import` čistých modulů,
 * žádná DB ani Next), jde spustit v holém Node. Volá ho jen server, protože
 * `analysis.ts` používá `node:crypto`: klientský kód bere typy z `map-dto.ts`
 * a výpočty z `map-views.ts`.
 *
 * Pravidla:
 * - DTO se skládá pole po poli, nikde spread vstupního objektu (whitelist).
 * - Neaktivní člen (i se zdrojem z workshopu) se vyřadí tady, na serveru,
 *   dřív než vzniknou props: jméno, firma, obor, kompetence, situace i jako
 *   cíl předávky.
 * - Zahazuje se (a počítá): vazba s koncem mimo živé situace, předávka na
 *   takovou situaci, předávka s `pokryje` mimo aktivní členy, id situace ve
 *   shluku, potřeba u pozice. Shluk bez situací a pozice bez potřeb zmizí.
 * - Klíč `vedeni` je v DTO jen při `canManage`.
 * - Žádný údaj o účasti členů: člen bez situací je prostě člen.
 */
import { prepareExport, type ExportData } from "./export";
import { situationAnalysisState, type AnalysisPayload } from "./analysis";
import { czechDate } from "./map-texts";
import type {
  MapAnalyza,
  MapData,
  MapMember,
  MapPozice,
  MapPredavka,
  MapShluk,
  MapSituation,
  MapVazba,
  MapVedeni,
} from "./map-dto";

/** Vstup analýzy: jen to, co `buildMapData` potřebuje (nezávislé na DB vrstvě). */
export interface MapAnalysisInput {
  payload: AnalysisPayload;
  /** ISO čas z `export.vytvoreno`. */
  sourceExportedAt: string;
}

const COMPETENCE_MAX_LENGTH = 300;
const COMPETENCE_MAX_COUNT = 30;

/**
 * Kompetence člena z JSONB (`unknown`): nechá jen řetězce a z objektu jen
 * textové pole `kompetence`, ořízne je, prázdné zahodí, délku omezí a vrátí
 * nejvýš 30 položek. Objekt ani číslo se do JSX nedostane.
 */
export function toCompetenceList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const entry of raw) {
    let text: unknown = entry;
    if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
      text = (entry as Record<string, unknown>).kompetence;
    }
    if (typeof text !== "string") continue;
    const t = text.trim();
    if (t === "") continue;
    out.push([...t].slice(0, COMPETENCE_MAX_LENGTH).join(""));
    if (out.length >= COMPETENCE_MAX_COUNT) break;
  }
  return out;
}

/** Původní id živých situací aktivních členů (jen pro server a vedení). */
export function liveSituationIds(data: ExportData): Set<string> {
  const out = new Set<string>();
  for (const p of prepareExport(data)) {
    if (!p.member.active) continue;
    for (const { id } of p.situations) out.add(id);
  }
  return out;
}

const SITUATION_ID_IN_TEXT = /S-(?:N[0-9a-f]{8}|\d+)-[123]/g;

/**
 * Volný text z analýzy může zmiňovat původní id situace. Známé se přepíšou na
 * neprůhledná, ostatní se vypustí (tvar id sám prozrazuje zdroj situace).
 */
export function scrubSituationIds(text: string, opaque: ReadonlyMap<string, string>): string {
  return text.replace(SITUATION_ID_IN_TEXT, (m) => opaque.get(m) ?? "situace");
}

export function buildMapData(
  data: ExportData,
  analysis: MapAnalysisInput | null,
  opts: { canManage: boolean }
): MapData {
  // Id situací se přidělují před filtrem aktivity (shodně s exportem), mapa pak
  // ukazuje jen aktivní členy.
  const prepared = prepareExport(data).filter((p) => p.member.active);

  const situace: MapSituation[] = [];
  const activeIds = new Set<string>();
  const inAnalysis = new Set(analysis ? analysis.payload.zdroj.situace : []);

  for (const p of prepared) {
    activeIds.add(p.member.memberId);
    for (const { s, id } of p.situations) {
      situace.push({
        id,
        memberId: s.memberId,
        slot: s.slot,
        client: s.client,
        title: s.title,
        description: s.description,
        items: s.items.map((i) => ({ kind: i.kind, text: i.text })),
        stav: analysis
          ? situationAnalysisState({
              inAnalysis: inAnalysis.has(id),
              updatedAt: s.updatedAt,
              exportedAt: analysis.sourceExportedAt,
            })
          : "new",
      });
    }
  }
  const live = new Map(situace.map((s) => [s.id, s]));

  // Neprůhledná id pro klienta (M-1): pořadí v `situace[]` je dané exportem
  // (člen, slot), původní id (`S-n-n`, `S-N…`) prozrazují zdroj situace.
  const opaque = new Map(situace.map((s, i) => [s.id, `s${i + 1}`]));
  const oid = (id: string): string => opaque.get(id) ?? "";
  const scrub = (text: string): string => scrubSituationIds(text, opaque);
  const situaceOut: MapSituation[] = situace.map((s) => ({
    id: oid(s.id),
    memberId: s.memberId,
    slot: s.slot,
    client: s.client,
    title: s.title,
    description: s.description,
    items: s.items,
    stav: s.stav,
  }));

  // Členové (M-2a): jen ti, kdo mají situaci nebo jsou cílem předávky.
  const wanted = new Set(situace.map((s) => s.memberId));
  const buildMembers = (): MapMember[] => {
    const out: MapMember[] = [];
    for (const p of prepared) {
      if (!wanted.has(p.member.memberId)) continue;
      out.push({
        memberId: p.member.memberId,
        name: p.member.name,
        company: p.member.company ?? "",
        obor: p.member.obor ?? "",
        kompetence: toCompetenceList(p.member.competences),
      });
    }
    return out;
  };

  if (!analysis) {
    const empty: MapData = {
      situace: situaceOut,
      clenove: buildMembers(),
      vazby: [],
      predavky: [],
      shluky: [],
      pozice: null,
      synonyma: [],
      analyza: null,
    };
    if (opts.canManage) empty.vedeni = { zahozeno: 0, bezPozice: [] };
    return empty;
  }

  const payload = analysis.payload;
  let dropped = 0;

  const vazby: MapVazba[] = [];
  for (const v of payload.vazby) {
    const a = live.get(v.od);
    const b = live.get(v.do);
    if (!a || !b) {
      dropped++;
      continue;
    }
    const hideQuotes = a.stav === "changed" || b.stav === "changed";
    vazby.push({
      id: v.id,
      od: oid(v.od),
      do: oid(v.do),
      typ: v.typ,
      sila: v.sila,
      doklad: v.doklad,
      vysvetleni: scrub(v.vysvetleni),
      citace_od: hideQuotes ? "" : scrub(v.citace_od),
      citace_do: hideQuotes ? "" : scrub(v.citace_do),
    });
  }

  const predavky: MapPredavka[] = [];
  for (const p of payload.predavky) {
    if (!live.has(p.situace) || (p.pokryje !== null && !activeIds.has(p.pokryje))) {
      dropped++;
      continue;
    }
    predavky.push({
      id: p.id,
      situace: oid(p.situace),
      potreba: scrub(p.potreba),
      stav: p.stav,
      jistota: p.jistota,
      zdroj: p.zdroj,
      kompetence: p.kompetence === null ? null : scrub(p.kompetence),
      zduvodneni: scrub(p.zduvodneni),
      pokryje: p.pokryje,
    });
    if (p.pokryje !== null) wanted.add(p.pokryje);
  }

  const shluky: MapShluk[] = [];
  for (const sh of payload.shluky) {
    const kept = sh.situace.filter((id) => live.has(id));
    dropped += sh.situace.length - kept.length;
    if (kept.length === 0) continue;
    shluky.push({
      id: sh.id,
      nazev: scrub(sh.nazev),
      popis: scrub(sh.popis),
      situace: kept.map(oid),
      hlavni_potreby: sh.hlavni_potreby.map(scrub),
    });
  }

  let pozice: MapPozice | null = null;
  const bezPozice: { situace: string; potreba: string; duvod: string }[] = [];
  if (payload.pozice) {
    const items: MapPozice["pozice"] = [];
    for (const pos of payload.pozice.pozice) {
      const kept = pos.potreby.filter((n) => live.has(n.situace));
      dropped += pos.potreby.length - kept.length;
      if (kept.length === 0) continue;
      items.push({
        id: pos.id,
        nazev: scrub(pos.nazev),
        oblast: pos.oblast,
        potreby: kept.map((n) => ({ situace: oid(n.situace), potreba: scrub(n.potreba) })),
      });
    }
    pozice = {
      popis: scrub(payload.pozice.popis),
      oblasti: payload.pozice.oblasti.map((o) => ({ id: o.id, nazev: o.nazev })),
      pozice: items,
    };
    for (const b of payload.pozice.bez_pozice) {
      if (!live.has(b.situace)) {
        dropped++;
        continue;
      }
      bezPozice.push({ situace: oid(b.situace), potreba: scrub(b.potreba), duvod: scrub(b.duvod) });
    }
  }

  let changed = 0;
  let added = 0;
  for (const s of situace) {
    if (s.stav === "changed") changed++;
    else if (s.stav === "new") added++;
  }
  const analyza: MapAnalyza = {
    datum: czechDate(analysis.sourceExportedAt),
    pokryto: situace.length - added,
    zmeneno: changed,
    nove: added,
    celkem: situace.length,
  };

  const out: MapData = {
    situace: situaceOut,
    clenove: buildMembers(),
    vazby,
    predavky,
    shluky,
    pozice,
    synonyma: (payload.synonyma ?? []).map((g) => g.slice()),
    analyza,
  };
  if (opts.canManage) {
    const vedeni: MapVedeni = { zahozeno: dropped, bezPozice };
    out.vedeni = vedeni;
  }
  return out;
}
