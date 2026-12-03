/**
 * iter-052 (arch 7.3, 9.4, C3): data grafů Situace a Předávky. Čistý modul
 * (jen typy a čisté moduly, žádné Node API, žádný React), smí ho importovat
 * klientský kód. `NetworkCanvas` bere uzly a hrany jen odsud.
 *
 * Bezpečnost (arch 9.4): uzel i hrana mají jen klíče z `GRAPH_KEYS`. Žádný
 * `title` (DOM tooltip), `font`, `image`. `label` je vždy prostý řetězec, kreslí
 * ho canvas. Barvy, tvary a šířky jdou jen z pevných tabulek, nikdy z dat.
 *
 * Rozhodnutí Toma 2. 12.: žádné odlišení členů podle účasti. V grafu Předávky
 * jsou jen členové, kteří mají aspoň jednu hranu, a všichni vypadají stejně
 * (osamělý uzel by o členovi něco prozrazoval).
 */
import type { MapData, MapMember, MapPredavka, MapSituation, MapVazba } from "./map-dto";
import type { VazbaTyp } from "./analysis";
import { MAP_TEXTS } from "./map-texts";
import { situationLabel } from "./map-views";

export type GraphView = "situations" | "handovers";

export const ALL_VAZBA_TYPES: readonly VazbaTyp[] = ["A", "B", "C", "D", "E"];

/** Barva hrany podle typu vazby (barvy vhodné i pro barvoslepé). */
export const EDGE_TYPE_COLORS: Record<VazbaTyp, string> = {
  A: "#0072B2",
  B: "#D55E00",
  C: "#009E73",
  D: "#CC79A7",
  E: "#B8860B",
};

/** Šířka hrany podle síly vazby. */
export const EDGE_SILA_WIDTH: Record<1 | 2 | 3, number> = { 1: 1, 2: 2.5, 3: 5 };

/** Barvy shluků podle pořadí v `data.shluky`, po vyčerpání se opakují. */
export const CLUSTER_COLORS: readonly string[] = [
  "#4E79A7",
  "#F28E2B",
  "#59A14F",
  "#B07AA1",
  "#76B7B2",
  "#EDC948",
  "#FF9DA7",
  "#9C755F",
  "#E15759",
  "#86BCB6",
];
export const NO_CLUSTER_COLOR = "#CBD5E1";

const NODE_BORDER = "#334155";
const MEMBER_FILL = "#DBEAFE";
const MEMBER_BORDER = "#1E40AF";
const NOBODY_FILL = "#E5E7EB";
const NOBODY_BORDER = "#6B7280";
const HANDOVER_COLOR = "#475569";
const HANDOVER_NOBODY_COLOR = "#9CA3AF";

export const NOBODY_NODE_ID = "__nobody__";
const LABEL_MAX = 32;

/** Jediné povolené klíče uzlu a hrany (hlídá je test). */
export const GRAPH_KEYS = ["id", "label", "group", "shape", "color", "width", "dashes", "value", "from", "to"] as const;

export interface GraphNode {
  id: string;
  label: string;
  group: string;
  shape: "dot" | "box";
  color: { background: string; border: string };
  value?: number;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  color: string;
  width: number;
  dashes: boolean;
  value?: number;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface GraphFilters {
  /** Zobrazené typy vazeb (jen graf Situace). */
  types: readonly VazbaTyp[];
  /** Jen vazby s dokladem „doloženo“ (jen graf Situace). */
  onlyDocumented: boolean;
  /** Jen situace člena a jejich sousedé (Situace), nebo jen předávky člena (Předávky). */
  memberId: string | null;
  clusterId: string | null;
}

export const DEFAULT_GRAPH_FILTERS: GraphFilters = {
  types: ALL_VAZBA_TYPES,
  onlyDocumented: false,
  memberId: null,
  clusterId: null,
};

export function clusterColor(index: number): string {
  return CLUSTER_COLORS[((index % CLUSTER_COLORS.length) + CLUSTER_COLORS.length) % CLUSTER_COLORS.length];
}

function shorten(text: string): string {
  const chars = [...text.replace(/\s+/g, " ").trim()];
  return chars.length > LABEL_MAX ? `${chars.slice(0, LABEL_MAX - 1).join("")}…` : chars.join("");
}

/** Shluk situace: první ve pořadí `data.shluky` (barva uzlu). */
function clusterIndexOf(data: MapData, situationId: string): number {
  return data.shluky.findIndex((sh) => sh.situace.includes(situationId));
}

function situationGraph(data: MapData, f: GraphFilters): GraphData {
  const cluster = f.clusterId !== null ? data.shluky.find((sh) => sh.id === f.clusterId) : undefined;
  const inCluster = cluster ? new Set(cluster.situace) : null;
  const candidates = new Map<string, MapSituation>();
  for (const s of data.situace) if (!inCluster || inCluster.has(s.id)) candidates.set(s.id, s);

  const types = new Set<string>(f.types);
  const vazby: MapVazba[] = data.vazby.filter(
    (v) =>
      candidates.has(v.od) &&
      candidates.has(v.do) &&
      types.has(v.typ) &&
      (!f.onlyDocumented || v.doklad === "dolozeno")
  );

  let shown: MapSituation[];
  let edges: MapVazba[];
  if (f.memberId !== null) {
    const seeds = new Set<string>();
    for (const s of candidates.values()) if (s.memberId === f.memberId) seeds.add(s.id);
    edges = vazby.filter((v) => seeds.has(v.od) || seeds.has(v.do));
    const ids = new Set<string>(seeds);
    for (const v of edges) {
      ids.add(v.od);
      ids.add(v.do);
    }
    shown = [...candidates.values()].filter((s) => ids.has(s.id));
  } else {
    shown = [...candidates.values()];
    edges = vazby;
  }

  const nodes: GraphNode[] = shown.map((s) => {
    const idx = clusterIndexOf(data, s.id);
    return {
      id: s.id,
      label: shorten(situationLabel(s)),
      group: idx >= 0 ? `c${idx}` : "none",
      shape: "dot",
      color: { background: idx >= 0 ? clusterColor(idx) : NO_CLUSTER_COLOR, border: NODE_BORDER },
    };
  });
  const out: GraphEdge[] = edges.map((v, i) => ({
    id: `e${i}`,
    from: v.od,
    to: v.do,
    color: EDGE_TYPE_COLORS[v.typ],
    width: EDGE_SILA_WIDTH[v.sila],
    dashes: v.doklad !== "dolozeno",
  }));
  return { nodes, edges: out };
}

function isStrong(p: MapPredavka): boolean {
  return p.stav === "pokryto" && p.jistota !== null && p.jistota >= 2;
}

function handoverGraph(data: MapData, f: GraphFilters): GraphData {
  const cluster = f.clusterId !== null ? data.shluky.find((sh) => sh.id === f.clusterId) : undefined;
  const inCluster = cluster ? new Set(cluster.situace) : null;
  const sits = new Map(data.situace.map((s) => [s.id, s]));
  const members = new Map<string, MapMember>(data.clenove.map((m) => [m.memberId, m]));

  // Dvojice (od, komu) v pořadí prvního výskytu; vlastní předávka (člen sám sobě) se vynechá.
  const pairs = new Map<string, { from: string; to: string; count: number; strong: number }>();
  for (const p of data.predavky) {
    const s = sits.get(p.situace);
    if (!s || !members.has(s.memberId)) continue;
    if (inCluster && !inCluster.has(s.id)) continue;
    const to = p.pokryje !== null && members.has(p.pokryje) ? p.pokryje : NOBODY_NODE_ID;
    if (to === s.memberId) continue;
    if (f.memberId !== null && s.memberId !== f.memberId && to !== f.memberId) continue;
    const key = `${s.memberId}\u0000${to}`;
    const pair = pairs.get(key) ?? { from: s.memberId, to, count: 0, strong: 0 };
    pair.count++;
    if (to !== NOBODY_NODE_ID && isStrong(p)) pair.strong++;
    pairs.set(key, pair);
  }

  const degree = new Map<string, number>();
  for (const pair of pairs.values()) {
    degree.set(pair.from, (degree.get(pair.from) ?? 0) + pair.count);
    degree.set(pair.to, (degree.get(pair.to) ?? 0) + pair.count);
  }
  const nodes: GraphNode[] = [];
  for (const m of data.clenove) {
    const d = degree.get(m.memberId);
    if (d === undefined) continue;
    nodes.push({
      id: m.memberId,
      label: shorten(m.name),
      group: "member",
      shape: "dot",
      color: { background: MEMBER_FILL, border: MEMBER_BORDER },
      value: d,
    });
  }
  const nobody = degree.get(NOBODY_NODE_ID);
  if (nobody !== undefined) {
    nodes.push({
      id: NOBODY_NODE_ID,
      label: MAP_TEXTS.needNobody,
      group: "nobody",
      shape: "box",
      color: { background: NOBODY_FILL, border: NOBODY_BORDER },
      value: nobody,
    });
  }
  const edges: GraphEdge[] = [...pairs.values()].map((pair, i) => ({
    id: `h${i}`,
    from: pair.from,
    to: pair.to,
    label: pair.count > 1 ? String(pair.count) : undefined,
    color: pair.to === NOBODY_NODE_ID ? HANDOVER_NOBODY_COLOR : HANDOVER_COLOR,
    width: 1,
    dashes: pair.to === NOBODY_NODE_ID || pair.strong === 0,
    value: pair.count,
  }));
  for (const e of edges) if (e.label === undefined) delete e.label;
  return { nodes, edges };
}

/** Uzly a hrany pro `vis-network`. Jediný vstup `NetworkCanvas`. */
export function buildGraphData(data: MapData, view: GraphView, filters: GraphFilters): GraphData {
  return view === "situations" ? situationGraph(data, filters) : handoverGraph(data, filters);
}
