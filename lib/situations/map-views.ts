/**
 * iter-052 (arch 7.3, C2): výpočty nad DTO mapy pro pohledy Seznam, Souhrn,
 * Hledané pozice a panel detailu. Čistý modul: jen `import type` a čisté
 * moduly bez Node API, takže ho smí importovat i klientský kód. Komponenty
 * jen kreslí, počítá se tady (a testuje v scripts/test-iter-052-mapa.ts).
 *
 * Stav potřeby je odvozený z předávek (pořadí priorit): pokryto (aspoň jedna
 * předávka se stavem `pokryto` na aktivního člena a jistotou 2 nebo 3),
 * okrajově (jen jistota 1 nebo nezadaná, „hodí se částečně“), mimo chapter, nejasné,
 * nepokryto (žádná předávka). Id z dat jdou jen do `Map`, ne do prostého objektu.
 */
import type {
  MapData,
  MapMember,
  MapPredavka,
  MapShluk,
  MapSituation,
  MapVazba,
} from "./map-dto";
import { MAP_TEXTS } from "./map-texts";
import { isUuid } from "./rules";

export type NeedState = "covered" | "marginal" | "outside" | "unclear" | "uncovered";

export const NEED_STATES: readonly NeedState[] = ["covered", "marginal", "outside", "unclear", "uncovered"];

const NEED_LABELS: Record<NeedState, string> = {
  covered: MAP_TEXTS.needCovered,
  marginal: MAP_TEXTS.needMarginal,
  outside: MAP_TEXTS.needOutside,
  unclear: MAP_TEXTS.needUnclear,
  uncovered: MAP_TEXTS.needUncovered,
};

export function needLabel(state: NeedState): string {
  return NEED_LABELS[state];
}

export function needStateOf(predavky: readonly MapPredavka[]): NeedState {
  let strong = false;
  let weak = false;
  let outside = false;
  let unclear = false;
  for (const p of predavky) {
    if (p.stav === "pokryto" && p.pokryje !== null) {
      // Jen jistota 2 nebo 3 je silná; 1 i `null` (nezadáno) je okrajová.
      if (p.jistota !== null && p.jistota >= 2) strong = true;
      else weak = true;
    } else if (p.stav === "pokryto_mimo_chapter") outside = true;
    else if (p.stav === "nejasne") unclear = true;
  }
  if (strong) return "covered";
  if (weak) return "marginal";
  if (outside) return "outside";
  if (unclear) return "unclear";
  return "uncovered";
}

// ── Text a klíče ──

/** Malá písmena bez diakritiky, jedna mezera, bez koncové interpunkce. */
export function normalizeNeedText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.,;:!?\s]+$/, "");
}

/** Klíč pro slučování potřeb: normalizovaný text, skupina synonym se sloučí na první člen. */
export function needTextKey(text: string, synonyms: readonly (readonly string[])[]): string {
  const norm = normalizeNeedText(text);
  const canon = new Map<string, string>();
  for (const group of synonyms) {
    const first = group.length > 0 ? normalizeNeedText(group[0]) : "";
    for (const g of group) {
      const n = normalizeNeedText(g);
      if (!canon.has(n)) canon.set(n, first);
    }
  }
  return canon.get(norm) ?? norm;
}

const KEY_SEP = "\u0000";

export function needId(situace: string, potreba: string): string {
  return `${situace}${KEY_SEP}${potreba}`;
}

/** Název situace do seznamů a panelu: název, jinak klient, jinak „–“. */
export function situationLabel(s: { title: string; client: string }): string {
  return s.title.trim() || s.client.trim() || MAP_TEXTS.emptyField;
}

/** Jediné místo, kde se skládá odkaz na situaci: jen z `isUuid` a slotu 1 až 3. */
export function situationHref(memberId: string, slot: number): string | null {
  if (!isUuid(memberId) || !(slot === 1 || slot === 2 || slot === 3)) return null;
  return `/situace/${memberId}?s=${slot}`;
}

// ── Potřeby ──

export interface MapNeed {
  id: string;
  situace: string;
  potreba: string;
  state: NeedState;
  predavky: MapPredavka[];
  /** Členové, kteří potřebu pokryjí (aktivní, bez duplicit, v pořadí předávek). */
  covers: MapMember[];
}

/** Všechny potřeby: z předávek a z pozic, bez duplicit podle (situace, potřeba). */
export function buildNeeds(data: MapData): MapNeed[] {
  const members = new Map(data.clenove.map((m) => [m.memberId, m]));
  const order: { situace: string; potreba: string }[] = [];
  const byId = new Map<string, MapPredavka[]>();
  const add = (situace: string, potreba: string) => {
    const id = needId(situace, potreba);
    if (!byId.has(id)) {
      byId.set(id, []);
      order.push({ situace, potreba });
    }
    return id;
  };
  for (const p of data.predavky) byId.get(add(p.situace, p.potreba))?.push(p);
  for (const pos of data.pozice?.pozice ?? []) for (const n of pos.potreby) add(n.situace, n.potreba);

  return order.map(({ situace, potreba }) => {
    const id = needId(situace, potreba);
    const predavky = byId.get(id) ?? [];
    const covers: MapMember[] = [];
    for (const p of predavky) {
      const m = p.pokryje !== null ? members.get(p.pokryje) : undefined;
      if (m && !covers.includes(m)) covers.push(m);
    }
    return { id, situace, potreba, state: needStateOf(predavky), predavky, covers };
  });
}

// ── Souhrn ──

export interface SummaryCounts {
  situace: number;
  vazby: number;
  predavky: number;
  shluky: number;
  potreby: number;
  byState: Record<NeedState, number>;
}

export interface UncoveredGroup {
  key: string;
  text: string;
  count: number;
  situace: string[];
}

export interface SummaryData {
  counts: SummaryCounts;
  clusters: MapShluk[];
  uncovered: UncoveredGroup[];
}

export function buildSummary(data: MapData): SummaryData {
  const needs = buildNeeds(data);
  const byState: Record<NeedState, number> = { covered: 0, marginal: 0, outside: 0, unclear: 0, uncovered: 0 };
  for (const n of needs) byState[n.state]++;

  const groups = new Map<string, UncoveredGroup>();
  for (const n of needs) {
    if (n.state !== "uncovered") continue;
    const key = needTextKey(n.potreba, data.synonyma);
    const g = groups.get(key) ?? { key, text: n.potreba, count: 0, situace: [] };
    g.count++;
    if (!g.situace.includes(n.situace)) g.situace.push(n.situace);
    groups.set(key, g);
  }
  const uncovered = [...groups.values()].sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, "cs"));

  const clusters = data.shluky
    .slice()
    .sort((a, b) => b.situace.length - a.situace.length || a.nazev.localeCompare(b.nazev, "cs"));

  return {
    counts: {
      situace: data.situace.length,
      vazby: data.vazby.length,
      predavky: data.predavky.length,
      shluky: data.shluky.length,
      potreby: needs.length,
      byState,
    },
    clusters,
    uncovered,
  };
}

// ── Hledané pozice ──

export interface PositionNeedView {
  need: MapNeed;
  situation: MapSituation | null;
  author: MapMember | null;
}

export interface PositionView {
  id: string;
  nazev: string;
  needs: PositionNeedView[];
  copyText: string;
}

export interface AreaView {
  id: string;
  /** `null` pro pozice s neznámou oblastí. */
  nazev: string | null;
  pozice: PositionView[];
}

/** Prostý text do schránky: název pozice a potřeby bez duplicit. Žádná jména členů. */
export function positionCopyText(nazev: string, potreby: readonly string[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const p of potreby) {
    const key = normalizeNeedText(p);
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`- ${p}`);
  }
  return [nazev, ...lines].join("\n");
}

export function buildPositions(data: MapData): AreaView[] {
  if (!data.pozice) return [];
  const needs = new Map(buildNeeds(data).map((n) => [n.id, n]));
  const sits = new Map(data.situace.map((s) => [s.id, s]));
  const members = new Map(data.clenove.map((m) => [m.memberId, m]));

  const areas = new Map<string, AreaView>();
  const list: AreaView[] = [];
  for (const o of data.pozice.oblasti) {
    const a: AreaView = { id: o.id, nazev: o.nazev, pozice: [] };
    areas.set(o.id, a);
    list.push(a);
  }
  let other: AreaView | null = null;
  for (const pos of data.pozice.pozice) {
    let area = areas.get(pos.oblast);
    if (!area) {
      if (!other) {
        other = { id: "", nazev: null, pozice: [] };
        list.push(other);
      }
      area = other;
    }
    const views: PositionNeedView[] = [];
    for (const n of pos.potreby) {
      const need = needs.get(needId(n.situace, n.potreba));
      if (!need) continue;
      const situation = sits.get(n.situace) ?? null;
      views.push({ need, situation, author: situation ? (members.get(situation.memberId) ?? null) : null });
    }
    area.pozice.push({
      id: pos.id,
      nazev: pos.nazev,
      needs: views,
      copyText: positionCopyText(pos.nazev, pos.potreby.map((n) => n.potreba)),
    });
  }
  return list.filter((a) => a.pozice.length > 0);
}

// ── Seznam ──

export interface ListGroup {
  member: MapMember;
  situations: MapSituation[];
}

/**
 * Situace po členech. Ukazuje členy, kteří nějakou situaci mají (seznam je
 * seznam situací). Filtr podle jména člena (bez diakritiky a velikosti písmen)
 * a podle shluku.
 */
export function buildList(data: MapData, filter: { query: string; clusterId: string | null }): ListGroup[] {
  const q = normalizeNeedText(filter.query);
  const cluster = filter.clusterId !== null ? data.shluky.find((s) => s.id === filter.clusterId) : undefined;
  const inCluster = cluster ? new Set(cluster.situace) : null;
  const byMember = new Map<string, MapSituation[]>();
  for (const s of data.situace) {
    if (inCluster && !inCluster.has(s.id)) continue;
    byMember.set(s.memberId, [...(byMember.get(s.memberId) ?? []), s]);
  }
  const out: ListGroup[] = [];
  for (const m of data.clenove) {
    const situations = byMember.get(m.memberId);
    if (!situations) continue;
    if (q !== "" && !normalizeNeedText(m.name).includes(q)) continue;
    out.push({ member: m, situations: situations.slice().sort((a, b) => a.slot - b.slot) });
  }
  return out;
}

// ── Panel detailu ──

export type Selection = { kind: "situace" | "clen" | "shluk"; id: string };

export interface SituationDetail {
  situation: MapSituation;
  author: MapMember | null;
  href: string | null;
  vazby: { vazba: MapVazba; other: MapSituation; otherAuthor: MapMember | null; ownQuote: string; otherQuote: string }[];
  needs: MapNeed[];
  shluky: MapShluk[];
}

export function situationDetail(data: MapData, id: string): SituationDetail | null {
  const situation = data.situace.find((s) => s.id === id);
  if (!situation) return null;
  const sits = new Map(data.situace.map((s) => [s.id, s]));
  const members = new Map(data.clenove.map((m) => [m.memberId, m]));

  const vazby: SituationDetail["vazby"] = [];
  for (const v of data.vazby) {
    if (v.od !== id && v.do !== id) continue;
    const other = sits.get(v.od === id ? v.do : v.od);
    if (!other) continue;
    vazby.push({
      vazba: v,
      other,
      otherAuthor: members.get(other.memberId) ?? null,
      ownQuote: v.od === id ? v.citace_od : v.citace_do,
      otherQuote: v.od === id ? v.citace_do : v.citace_od,
    });
  }
  return {
    situation,
    author: members.get(situation.memberId) ?? null,
    href: situationHref(situation.memberId, situation.slot),
    vazby,
    needs: buildNeeds(data).filter((n) => n.situace === id),
    shluky: data.shluky.filter((sh) => sh.situace.includes(id)),
  };
}

export interface HandoverLine {
  predavka: MapPredavka;
  situation: MapSituation | null;
  /** Druhá strana: komu posílá (u odchozích), od koho dostává (u příchozích). */
  other: MapMember | null;
}

export interface MemberDetail {
  member: MapMember;
  situations: MapSituation[];
  sends: HandoverLine[];
  receives: HandoverLine[];
}

export function memberDetail(data: MapData, memberId: string): MemberDetail | null {
  const member = data.clenove.find((m) => m.memberId === memberId);
  if (!member) return null;
  const sits = new Map(data.situace.map((s) => [s.id, s]));
  const members = new Map(data.clenove.map((m) => [m.memberId, m]));
  const situations = data.situace.filter((s) => s.memberId === memberId).sort((a, b) => a.slot - b.slot);
  const mine = new Set(situations.map((s) => s.id));

  const sends: HandoverLine[] = [];
  const receives: HandoverLine[] = [];
  for (const p of data.predavky) {
    const situation = sits.get(p.situace) ?? null;
    if (mine.has(p.situace)) {
      sends.push({ predavka: p, situation, other: p.pokryje !== null ? (members.get(p.pokryje) ?? null) : null });
    }
    if (p.pokryje === memberId && situation) {
      receives.push({ predavka: p, situation, other: members.get(situation.memberId) ?? null });
    }
  }
  return { member, situations, sends, receives };
}

export interface ClusterDetail {
  cluster: MapShluk;
  situations: { situation: MapSituation; author: MapMember | null }[];
}

export function clusterDetail(data: MapData, id: string): ClusterDetail | null {
  const cluster = data.shluky.find((s) => s.id === id);
  if (!cluster) return null;
  const sits = new Map(data.situace.map((s) => [s.id, s]));
  const members = new Map(data.clenove.map((m) => [m.memberId, m]));
  const situations: ClusterDetail["situations"] = [];
  for (const sid of cluster.situace) {
    const situation = sits.get(sid);
    if (situation) situations.push({ situation, author: members.get(situation.memberId) ?? null });
  }
  return { cluster, situations };
}
