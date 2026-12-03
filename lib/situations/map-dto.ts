/**
 * iter-052 (arch 8.1, rozhodnutí Toma 2. 12.): DTO mapy situací, jediná věc,
 * která jde ze serveru do prohlížeče. Whitelist pole po poli, výčty klíčů
 * hlídá test 7. Bez importů hodnot, smí ho číst i klientský kód.
 *
 * Mapa nemá žádný údaj o tom, kdo se čeho účastnil (rozhodnutí Toma 2. 12.):
 * DTO takové pole nemá a člen bez situací je v `clenove` prostě člen.
 */
import type { ExportKind } from "./export";
import type { PredavkaStav, PredavkaZdroj, SituationAnalysisState, VazbaTyp, Doklad } from "./analysis";

export type { SituationAnalysisState };

export interface MapItem {
  kind: ExportKind;
  text: string;
}

export interface MapSituation {
  id: string;
  memberId: string;
  slot: number;
  client: string;
  title: string;
  description: string;
  items: MapItem[];
  /** Bez analýzy (`MapData.analyza === null`) je `new` a UI štítek neukazuje. */
  stav: SituationAnalysisState;
}

export interface MapMember {
  memberId: string;
  name: string;
  company: string;
  obor: string;
  kompetence: string[];
}

export interface MapVazba {
  id: string;
  od: string;
  do: string;
  typ: VazbaTyp;
  sila: 1 | 2 | 3;
  doklad: Doklad;
  vysvetleni: string;
  /** Prázdné, když je některý konec změněný od analýzy. */
  citace_od: string;
  citace_do: string;
}

export interface MapPredavka {
  id: string;
  situace: string;
  potreba: string;
  stav: PredavkaStav;
  jistota: 1 | 2 | 3 | null;
  zdroj: PredavkaZdroj | null;
  kompetence: string | null;
  zduvodneni: string;
  /** `memberId` aktivního člena, nebo `null` (nikdo). */
  pokryje: string | null;
}

export interface MapShluk {
  id: string;
  nazev: string;
  popis: string;
  situace: string[];
  hlavni_potreby: string[];
}

export interface MapPozice {
  popis: string;
  oblasti: { id: string; nazev: string }[];
  pozice: {
    id: string;
    nazev: string;
    oblast: string;
    potreby: { situace: string; potreba: string }[];
  }[];
}

export interface MapAnalyza {
  /** Hotový text dne, například „2. 12. 2026“. */
  datum: string;
  pokryto: number;
  zmeneno: number;
  nove: number;
  celkem: number;
}

export interface MapVedeni {
  zahozeno: number;
  bezPozice: { situace: string; potreba: string; duvod: string }[];
}

export interface MapData {
  situace: MapSituation[];
  clenove: MapMember[];
  vazby: MapVazba[];
  predavky: MapPredavka[];
  shluky: MapShluk[];
  pozice: MapPozice | null;
  synonyma: string[][];
  analyza: MapAnalyza | null;
  /** Klíč je v objektu jen při `canManage`. */
  vedeni?: MapVedeni;
}

/** Výčty klíčů z arch 8.1, proti nim test 7 porovnává skutečný výstup. */
export const MAP_DTO_KEYS = {
  root: ["situace", "clenove", "vazby", "predavky", "shluky", "pozice", "synonyma", "analyza"],
  rootManage: ["situace", "clenove", "vazby", "predavky", "shluky", "pozice", "synonyma", "analyza", "vedeni"],
  situace: ["id", "memberId", "slot", "client", "title", "description", "items", "stav"],
  item: ["kind", "text"],
  clen: ["memberId", "name", "company", "obor", "kompetence"],
  vazba: ["id", "od", "do", "typ", "sila", "doklad", "vysvetleni", "citace_od", "citace_do"],
  predavka: ["id", "situace", "potreba", "stav", "jistota", "zdroj", "kompetence", "zduvodneni", "pokryje"],
  shluk: ["id", "nazev", "popis", "situace", "hlavni_potreby"],
  pozice: ["popis", "oblasti", "pozice"],
  poziceItem: ["id", "nazev", "oblast", "potreby"],
  analyza: ["datum", "pokryto", "zmeneno", "nove", "celkem"],
  vedeni: ["zahozeno", "bezPozice"],
} as const;
