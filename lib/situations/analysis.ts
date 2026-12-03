/**
 * iter-052 (arch 5, 6.2, gate T-004 změny 1 a 6): čistý modul pro nahrání
 * analýzy mapy situací. Zod schémata tří souborů (`situace.json`,
 * `vztahy.json`, `pozice.json`), blokující kontroly (5.3), převod jmen členů
 * na id a porovnání s živými daty (`matchAnalysisToLive`), otisk souborů
 * (`analysisSha256`) a stav situace vůči analýze (`situationAnalysisState`).
 *
 * Žádný import DB ani Next, jde spustit v holém Node (tsx). Používá
 * `createHash`, proto z něj klientské komponenty smějí jen `import type`.
 *
 * Chybové hlášky nikdy neobsahují obsah souboru, jen název souboru, pole a
 * pořadí záznamu. Id z dat se nepoužívají jako klíče prostého objektu, jen
 * `Map` a `Set` (`__proto__` v nahraném souboru nic neudělá).
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { isUuid } from "../mastermind/rules";
import { prepareExport, type ExportData } from "./export";
import { UPLOAD_MAX_TOTAL_BYTES } from "./map-texts";

// ── Limity (5.2) ──

export const ANALYSIS_LIMITS = {
  bytesSituace: 400_000,
  bytesVztahy: 400_000,
  bytesPozice: 100_000,
  /** Součet tří souborů, pod výchozím 1 MB server action. */
  bytesTotal: UPLOAD_MAX_TOTAL_BYTES,
  situace: 500,
  clenove: 200,
  vazby: 2000,
  predavky: 3000,
  shluky: 60,
  pozice: 300,
  oblasti: 100,
  bezPozice: 300,
  potrebyPozice: 100,
  synonyma: 200,
  synonymaSkupina: 50,
  shlukSituace: 500,
  shlukPotreby: 50,
  short: 300,
  long: 1500,
  /** Nejvýš tolik minut po `now` smí být `export.vytvoreno`. */
  futureMinutes: 5,
  maxErrors: 30,
} as const;

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

// ── Typy ──

export type VazbaTyp = "A" | "B" | "C" | "D" | "E";
export type Doklad = "dolozeno" | "hypoteza";
export type PredavkaStav = "pokryto" | "nepokryto" | "nejasne" | "pokryto_mimo_chapter";
export type PredavkaZdroj = "navrh_podle_kompetenci" | "jmenovan_autorem";
export type SituationAnalysisState = "analyzed" | "changed" | "new";

export interface PayloadVazba {
  id: string;
  od: string;
  do: string;
  typ: VazbaTyp;
  sila: 1 | 2 | 3;
  doklad: Doklad;
  vysvetleni: string;
  citace_od: string;
  citace_do: string;
}

export interface PayloadPredavka {
  id: string;
  situace: string;
  potreba: string;
  stav: PredavkaStav;
  jistota: 1 | 2 | 3 | null;
  zdroj: PredavkaZdroj | null;
  kompetence: string | null;
  zduvodneni: string;
  /** `member.id` člena, který potřebu pokryje, nebo `null` (nikdo, nepřevedeno). */
  pokryje: string | null;
}

export interface PayloadShluk {
  id: string;
  nazev: string;
  popis: string;
  situace: string[];
  hlavni_potreby: string[];
}

export interface PayloadPozice {
  popis: string;
  oblasti: { id: string; nazev: string }[];
  pozice: {
    id: string;
    nazev: string;
    oblast: string;
    potreby: { situace: string; potreba: string }[];
  }[];
  bez_pozice: { situace: string; potreba: string; duvod: string }[];
}

export interface AnalysisPayload {
  v: 1;
  zdroj: { verze: 2 | 3; situace: string[] };
  vazby: PayloadVazba[];
  predavky: PayloadPredavka[];
  shluky: PayloadShluk[];
  pozice: PayloadPozice | null;
  synonyma?: string[][];
}

// ── Zod schémata nahrávaných souborů (neznámé klíče se zahodí) ──

const idSchema = z.string().regex(ID_RE);
const shortText = z.string().max(ANALYSIS_LIMITS.short);
const longText = z.string().max(ANALYSIS_LIMITS.long);
const optLong = longText.nullish().transform((v) => v ?? "");
const level = z.union([z.literal(1), z.literal(2), z.literal(3)]);

/** Prázdný řetězec a chybějící hodnota znamenají „žádný člen“. */
const nullableName = z
  .string()
  .max(ANALYSIS_LIMITS.short)
  .nullish()
  .transform((v) => (v && v.trim() !== "" ? v : null));

/** Kompetence u předávky: text, pole textů (spojí se čárkou) nebo `null`. */
const competenceText = z.preprocess(
  (v) => (Array.isArray(v) && v.every((x) => typeof x === "string") ? v.join(", ") : v),
  longText.nullish().transform((v) => (v && v.trim() !== "" ? v : null))
);

const situaceFileSchema = z.object({
  export: z.object({
    vytvoreno: z.string().max(64),
    verze: z.union([z.literal(2), z.literal(3)]),
  }),
  situace: z.array(z.object({ id: idSchema })).max(ANALYSIS_LIMITS.situace),
  clenove: z
    .array(
      z.object({
        jmeno: z.string().min(1).max(ANALYSIS_LIMITS.short),
        id: z.string().max(64).nullish(),
      })
    )
    .max(ANALYSIS_LIMITS.clenove),
});

const vazbaSchema = z.object({
  id: idSchema,
  od: idSchema,
  do: idSchema,
  typ: z.enum(["A", "B", "C", "D", "E"]),
  sila: level,
  doklad: z.enum(["dolozeno", "hypoteza"]),
  vysvetleni: optLong,
  citace_od: optLong,
  citace_do: optLong,
});

const predavkaSchema = z.object({
  id: idSchema,
  situace: idSchema,
  potreba: shortText.min(1),
  clen_ktery_pokryje: nullableName,
  stav: z.enum(["pokryto", "nepokryto", "nejasne", "pokryto_mimo_chapter"]),
  jistota: level.nullish().transform((v) => v ?? null),
  zdroj: z
    .enum(["navrh_podle_kompetenci", "jmenovan_autorem"])
    .nullish()
    .transform((v) => v ?? null),
  kompetence: competenceText,
  zduvodneni: optLong,
});

const shlukSchema = z.object({
  id: idSchema,
  nazev: shortText.min(1),
  popis: optLong,
  situace: z.array(idSchema).max(ANALYSIS_LIMITS.shlukSituace),
  hlavni_potreby: z.array(shortText).max(ANALYSIS_LIMITS.shlukPotreby).default([]),
});

const vztahyFileSchema = z.object({
  vazby: z.array(vazbaSchema).max(ANALYSIS_LIMITS.vazby),
  predavky: z.array(predavkaSchema).max(ANALYSIS_LIMITS.predavky),
  shluky: z.array(shlukSchema).max(ANALYSIS_LIMITS.shluky),
  synonyma: z
    .array(z.array(shortText).max(ANALYSIS_LIMITS.synonymaSkupina))
    .max(ANALYSIS_LIMITS.synonyma)
    .optional(),
});

const refText = z.string().min(1).max(80);

const poziceFileSchema = z.object({
  popis: optLong,
  oblasti: z
    .array(z.object({ id: refText, nazev: shortText }))
    .max(ANALYSIS_LIMITS.oblasti)
    .default([]),
  pozice: z
    .array(
      z.object({
        id: idSchema,
        nazev: shortText.min(1),
        oblast: refText.nullish().transform((v) => v ?? ""),
        potreby: z
          .array(z.object({ situace: idSchema, potreba: shortText.min(1) }))
          .max(ANALYSIS_LIMITS.potrebyPozice)
          .default([]),
      })
    )
    .max(ANALYSIS_LIMITS.pozice),
  bez_pozice: z
    .array(z.object({ situace: idSchema, potreba: shortText.min(1), duvod: optLong }))
    .max(ANALYSIS_LIMITS.bezPozice)
    .default([]),
});

// ── Chybové hlášky bez obsahu souboru ──

type FileName = "situace.json" | "vztahy.json" | "pozice.json";

function pathText(path: (string | number)[]): string {
  return path.map((p) => (typeof p === "number" ? `č. ${p + 1}` : p)).join(" / ");
}

function reasonOf(issue: z.ZodIssue): string {
  switch (issue.code) {
    case "invalid_type":
      return issue.received === "undefined" ? "chybí" : "špatný typ";
    case "invalid_enum_value":
    case "invalid_literal":
      return "hodnota mimo povolený výčet";
    case "too_big":
      return "překročený limit";
    case "too_small":
      return "příliš krátké nebo prázdné";
    case "invalid_string":
      return "neplatný formát";
    default:
      return "neplatná hodnota";
  }
}

function zodErrors(file: FileName, error: z.ZodError): string[] {
  return error.issues.map((i) => {
    const where = pathText(i.path);
    return `${file}: ${where === "" ? "celý soubor" : where}: ${reasonOf(i)}.`;
  });
}

// ── Vstup a otisk ──

export type FileInput = string | Uint8Array;

const encoder = new TextEncoder();

function toBytes(input: FileInput): Uint8Array {
  return typeof input === "string" ? encoder.encode(input) : input;
}

export interface UploadFiles {
  situace: FileInput;
  vztahy: FileInput;
  /** Volitelný, bez něj se záložka Hledané pozice skryje. */
  pozice?: FileInput | null;
}

/**
 * SHA-256 nad surovými bajty souborů v pořadí `situace`, `vztahy`, `pozice`,
 * před každým jeho délka v bajtech jako desítkový text a dvojtečka (chybějící
 * `pozice` = délka 0). Nepočítá se z `payload`, ten závisí na živých datech.
 */
export function analysisSha256(files: UploadFiles): string {
  const h = createHash("sha256");
  for (const f of [files.situace, files.vztahy, files.pozice ?? null]) {
    const bytes = f === null ? new Uint8Array(0) : toBytes(f);
    h.update(`${bytes.length}:`);
    h.update(bytes);
  }
  return h.digest("hex");
}

function parseJson(bytes: Uint8Array, file: FileName): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    const text = new TextDecoder("utf-8").decode(bytes);
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    // Hluboké vnoření vyhodí RangeError, neplatný JSON SyntaxError (LL-011).
    return { ok: false, error: `${file}: není platný JSON.` };
  }
}

/** `export.vytvoreno`: platné ISO s pásmem, nejvýš pár minut po `now`. Vrací normalizované ISO (UTC). */
export function parseExportedAt(raw: string, now: Date): string | null {
  if (!ISO_RE.test(raw)) return null;
  const t = new Date(raw).getTime();
  if (Number.isNaN(t)) return null;
  if (t > now.getTime() + ANALYSIS_LIMITS.futureMinutes * 60_000) return null;
  return new Date(t).toISOString();
}

// ── parseAnalysisUpload ──

export interface UploadCounts {
  situace: number;
  clenove: number;
  vazby: number;
  predavky: number;
  shluky: number;
  pozice: number;
  bezPozice: number;
}

export interface ParsedAnalysis {
  ok: true;
  /** `pokryje` je zatím `null`, doplní ho `matchAnalysisToLive`. */
  payload: AnalysisPayload;
  /** Jméno člena u předávky, stejné pořadí jako `payload.predavky`. */
  names: (string | null)[];
  /** Členové ze `situace.json`: jméno a id z exportu verze 3 (verze 2 id nemá). */
  clenove: { jmeno: string; id: string | null }[];
  exportedAt: string;
  sha256: string;
  counts: UploadCounts;
}

export type ParseResult = ParsedAnalysis | { ok: false; errors: string[] };

function dupIndexes(ids: readonly string[]): number[] {
  const seen = new Set<string>();
  const out: number[] = [];
  ids.forEach((id, i) => {
    if (seen.has(id)) out.push(i);
    seen.add(id);
  });
  return out;
}

/**
 * Zpracuje tři soubory. Bez DB: blokují jen chyby, které znamenají, že soubory
 * k sobě nepatří nebo jsou rozbité (5.3). Hlášky jsou česky a bez obsahu.
 */
export function parseAnalysisUpload(files: UploadFiles, now: Date): ParseResult {
  const errors: string[] = [];
  const bytes = {
    situace: toBytes(files.situace),
    vztahy: toBytes(files.vztahy),
    pozice: files.pozice === undefined || files.pozice === null ? null : toBytes(files.pozice),
  };

  const sizes: [FileName, Uint8Array | null, number][] = [
    ["situace.json", bytes.situace, ANALYSIS_LIMITS.bytesSituace],
    ["vztahy.json", bytes.vztahy, ANALYSIS_LIMITS.bytesVztahy],
    ["pozice.json", bytes.pozice, ANALYSIS_LIMITS.bytesPozice],
  ];
  for (const [name, b, max] of sizes) {
    if (b && b.length > max) errors.push(`${name}: soubor je větší než ${Math.round(max / 1000)} kB.`);
  }
  if (errors.length > 0) return { ok: false, errors };

  const jsonSituace = parseJson(bytes.situace, "situace.json");
  const jsonVztahy = parseJson(bytes.vztahy, "vztahy.json");
  const jsonPozice = bytes.pozice ? parseJson(bytes.pozice, "pozice.json") : null;
  for (const j of [jsonSituace, jsonVztahy, jsonPozice]) if (j && !j.ok) errors.push(j.error);
  if (errors.length > 0) return { ok: false, errors };

  const sit = situaceFileSchema.safeParse((jsonSituace as { value: unknown }).value);
  const vzt = vztahyFileSchema.safeParse((jsonVztahy as { value: unknown }).value);
  const poz = jsonPozice ? poziceFileSchema.safeParse((jsonPozice as { value: unknown }).value) : null;
  if (!sit.success) errors.push(...zodErrors("situace.json", sit.error));
  if (!vzt.success) errors.push(...zodErrors("vztahy.json", vzt.error));
  if (poz && !poz.success) errors.push(...zodErrors("pozice.json", poz.error));
  if (!sit.success || !vzt.success || (poz && !poz.success)) return cap(errors);

  const S = sit.data;
  const V = vzt.data;
  const P = poz && poz.success ? poz.data : null;

  const exportedAt = parseExportedAt(S.export.vytvoreno, now);
  if (exportedAt === null) {
    errors.push("situace.json: export / vytvoreno není platné datum nebo je v budoucnosti.");
  }

  // 2. duplicity
  for (const i of dupIndexes(S.situace.map((s) => s.id))) errors.push(`situace.json: duplicitní id situace (záznam č. ${i + 1}).`);
  for (const i of dupIndexes(S.clenove.map((c) => c.jmeno))) errors.push(`situace.json: duplicitní jméno člena (záznam č. ${i + 1}).`);
  for (const i of dupIndexes(V.vazby.map((x) => x.id))) errors.push(`vztahy.json: duplicitní id vazby (záznam č. ${i + 1}).`);
  for (const i of dupIndexes(V.predavky.map((x) => x.id))) errors.push(`vztahy.json: duplicitní id předávky (záznam č. ${i + 1}).`);
  for (const i of dupIndexes(V.shluky.map((x) => x.id))) errors.push(`vztahy.json: duplicitní id shluku (záznam č. ${i + 1}).`);
  if (P) for (const i of dupIndexes(P.pozice.map((x) => x.id))) errors.push(`pozice.json: duplicitní id pozice (záznam č. ${i + 1}).`);

  // 3. odkazy
  const sitIds = new Set(S.situace.map((s) => s.id));
  const names = new Set(S.clenove.map((c) => c.jmeno));
  const noSit = "odkazuje na situaci, která není v situace.json";
  V.vazby.forEach((x, i) => {
    if (!sitIds.has(x.od) || !sitIds.has(x.do)) errors.push(`vztahy.json: vazba č. ${i + 1} ${noSit}.`);
    if (x.od === x.do) errors.push(`vztahy.json: vazba č. ${i + 1} spojuje situaci samu se sebou.`);
  });
  V.predavky.forEach((x, i) => {
    if (!sitIds.has(x.situace)) errors.push(`vztahy.json: předávka č. ${i + 1} ${noSit}.`);
    if (x.clen_ktery_pokryje !== null && !names.has(x.clen_ktery_pokryje)) {
      errors.push(`vztahy.json: předávka č. ${i + 1} jmenuje člena, který není v situace.json.`);
    }
  });
  V.shluky.forEach((x, i) => {
    if (x.situace.some((id) => !sitIds.has(id))) errors.push(`vztahy.json: shluk č. ${i + 1} ${noSit}.`);
  });
  if (P) {
    P.pozice.forEach((x, i) => {
      if (x.potreby.some((p) => !sitIds.has(p.situace))) errors.push(`pozice.json: pozice č. ${i + 1} ${noSit}.`);
    });
    P.bez_pozice.forEach((x, i) => {
      if (!sitIds.has(x.situace)) errors.push(`pozice.json: záznam bez pozice č. ${i + 1} ${noSit}.`);
    });
  }

  if (errors.length > 0 || exportedAt === null) return cap(errors);

  const payload: AnalysisPayload = {
    v: 1,
    zdroj: { verze: S.export.verze, situace: S.situace.map((s) => s.id) },
    vazby: V.vazby.map((x) => ({
      id: x.id,
      od: x.od,
      do: x.do,
      typ: x.typ,
      sila: x.sila,
      doklad: x.doklad,
      vysvetleni: x.vysvetleni,
      citace_od: x.citace_od,
      citace_do: x.citace_do,
    })),
    predavky: V.predavky.map((x) => ({
      id: x.id,
      situace: x.situace,
      potreba: x.potreba,
      stav: x.stav,
      jistota: x.jistota,
      zdroj: x.zdroj,
      kompetence: x.kompetence,
      zduvodneni: x.zduvodneni,
      pokryje: null,
    })),
    shluky: V.shluky.map((x) => ({
      id: x.id,
      nazev: x.nazev,
      popis: x.popis,
      situace: x.situace,
      hlavni_potreby: x.hlavni_potreby,
    })),
    pozice: P
      ? {
          popis: P.popis,
          oblasti: P.oblasti.map((o) => ({ id: o.id, nazev: o.nazev })),
          pozice: P.pozice.map((p) => ({
            id: p.id,
            nazev: p.nazev,
            oblast: p.oblast,
            potreby: p.potreby.map((n) => ({ situace: n.situace, potreba: n.potreba })),
          })),
          bez_pozice: P.bez_pozice.map((b) => ({ situace: b.situace, potreba: b.potreba, duvod: b.duvod })),
        }
      : null,
  };
  if (V.synonyma) payload.synonyma = V.synonyma;

  return {
    ok: true,
    payload,
    names: V.predavky.map((x) => x.clen_ktery_pokryje),
    clenove: S.clenove.map((c) => ({ jmeno: c.jmeno, id: c.id ?? null })),
    exportedAt,
    sha256: analysisSha256(files),
    counts: {
      situace: S.situace.length,
      clenove: S.clenove.length,
      vazby: V.vazby.length,
      predavky: V.predavky.length,
      shluky: V.shluky.length,
      pozice: P ? P.pozice.length : 0,
      bezPozice: P ? P.bez_pozice.length : 0,
    },
  };
}

function cap(errors: string[]): { ok: false; errors: string[] } {
  const max = ANALYSIS_LIMITS.maxErrors;
  if (errors.length <= max) return { ok: false, errors };
  return { ok: false, errors: [...errors.slice(0, max), `A dalších chyb: ${errors.length - max}.`] };
}

// ── Stav situace vůči analýze (6.2) ──

/**
 * `analyzed`: id je v analýze a `updatedAt <= exportedAt`. `changed`: je v
 * analýze a `updatedAt` je později. `new`: id v analýze není. Porovnává se přes
 * `getTime()`, ne řetězcem (soubor z jiného nástroje může mít offset). Neplatné
 * datum situace se bere jako změněná.
 */
export function situationAnalysisState(a: {
  inAnalysis: boolean;
  updatedAt: string;
  exportedAt: string;
}): SituationAnalysisState {
  if (!a.inAnalysis) return "new";
  const updated = new Date(a.updatedAt).getTime();
  const exported = new Date(a.exportedAt).getTime();
  if (Number.isNaN(updated) || Number.isNaN(exported)) return "changed";
  return updated > exported ? "changed" : "analyzed";
}

// ── Porovnání s živými daty (5.3, 5.4) ──

export interface MatchReport {
  /** Živé situace aktivních členů (to, co je na mapě). */
  total: number;
  /** Z toho v analýze (`analyzed` + `changed`). */
  covered: number;
  changed: number;
  added: number;
  /** Id situací z analýzy, které v aplikaci nejsou nebo patří neaktivnímu členovi (nejvýš 20). */
  missingIds: string[];
  missingCount: number;
  /** Předávky se jménem, které nejde převést na člena, zahodí se při uložení. */
  droppedHandovers: number;
  /** Jména z těchto předávek (různá, nejvýš 20). */
  unmatchedNames: string[];
  /** Potřeby z `pozice.json`, které nemají předávku. */
  needsWithoutHandover: number;
  /** Shoda `sha256` s nejnovější uloženou verzí. */
  sameAsLatest: boolean;
  /** Volná textová pole, která vypadají jako e-mail nebo telefon (jen počet, nikdy obsah). */
  contactLikeFields: number;
  /** Id záznamů s takovým polem (různá, nejvýš 20). */
  contactLikeIds: string[];
}

export interface LiveMatch {
  /** `pokryje` doplněné, předávky s nepřevedeným jménem odstraněné. */
  payload: AnalysisPayload;
  report: MatchReport;
}

const REPORT_LIST_MAX = 20;
const KEY_SEP = "\u0000";

/** Jméno člena na `member.id`: nejdřív `clenove[].id` z verze 3, jinak shoda s `sourceName ?? name`. */
export function resolveMemberIds(
  clenove: readonly { jmeno: string; id: string | null }[],
  data: ExportData
): Map<string, string | null> {
  const byId = new Set(data.members.map((m) => m.memberId));
  const byName = new Map<string, string[]>();
  for (const m of data.members) {
    const key = m.sourceName ?? m.name;
    byName.set(key, [...(byName.get(key) ?? []), m.memberId]);
  }
  const out = new Map<string, string | null>();
  for (const c of clenove) {
    if (c.id !== null && isUuid(c.id) && byId.has(c.id)) {
      out.set(c.jmeno, c.id);
      continue;
    }
    const hits = byName.get(c.jmeno) ?? [];
    out.set(c.jmeno, hits.length === 1 ? hits[0] : null);
  }
  return out;
}

const CONTACT_EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const CONTACT_PHONE_RE = /(?<![\d.])(?:\+?420 ?)?\d{3} ?\d{3} ?\d{3}(?![\d.])/;

function looksLikeContact(text: string | null): boolean {
  return text !== null && (CONTACT_EMAIL_RE.test(text) || CONTACT_PHONE_RE.test(text));
}

/**
 * L-1 (security T-007): spočítá volná textová pole analýzy, která vypadají jako
 * e-mail nebo telefon. Vrací jen počet a id záznamů, nikdy text. Jen varování
 * v náhledu, nahrání se neblokuje.
 */
export function findContactLikeFields(payload: AnalysisPayload): { count: number; ids: string[] } {
  let count = 0;
  const ids = new Set<string>();
  const hit = (id: string, ...fields: (string | null)[]) => {
    for (const f of fields) {
      if (looksLikeContact(f)) {
        count++;
        ids.add(id);
      }
    }
  };
  for (const v of payload.vazby) hit(v.id, v.vysvetleni, v.citace_od, v.citace_do);
  for (const p of payload.predavky) hit(p.id, p.potreba, p.kompetence, p.zduvodneni);
  for (const sh of payload.shluky) hit(sh.id, sh.nazev, sh.popis, ...sh.hlavni_potreby);
  if (payload.pozice) {
    hit("pozice", payload.pozice.popis);
    for (const o of payload.pozice.oblasti) hit(o.id, o.nazev);
    for (const pos of payload.pozice.pozice) {
      hit(pos.id, pos.nazev, ...pos.potreby.map((n) => n.potreba));
    }
    for (const b of payload.pozice.bez_pozice) hit(b.situace, b.potreba, b.duvod);
  }
  return { count, ids: [...ids].slice(0, REPORT_LIST_MAX) };
}

export function matchAnalysisToLive(
  parsed: ParsedAnalysis,
  data: ExportData,
  opts: { latestSha?: string | null } = {}
): LiveMatch {
  const ids = resolveMemberIds(parsed.clenove, data);

  const predavky: PayloadPredavka[] = [];
  const unmatched = new Set<string>();
  let dropped = 0;
  parsed.payload.predavky.forEach((p, i) => {
    const name = parsed.names[i];
    if (name === null) {
      predavky.push({ ...p, pokryje: null });
      return;
    }
    const id = ids.get(name) ?? null;
    if (id === null) {
      dropped++;
      unmatched.add(name);
      return;
    }
    predavky.push({ ...p, pokryje: id });
  });

  const live = new Map<string, string>();
  for (const prepared of prepareExport(data)) {
    if (!prepared.member.active) continue;
    for (const { s, id } of prepared.situations) live.set(id, s.updatedAt);
  }
  const inAnalysis = new Set(parsed.payload.zdroj.situace);
  let covered = 0;
  let changed = 0;
  let added = 0;
  for (const [id, updatedAt] of live) {
    const state = situationAnalysisState({ inAnalysis: inAnalysis.has(id), updatedAt, exportedAt: parsed.exportedAt });
    if (state === "new") added++;
    else {
      covered++;
      if (state === "changed") changed++;
    }
  }
  const missing = parsed.payload.zdroj.situace.filter((id) => !live.has(id));

  const handed = new Set(predavky.map((p) => `${p.situace}${KEY_SEP}${p.potreba}`));
  let needsWithout = 0;
  for (const pos of parsed.payload.pozice?.pozice ?? []) {
    for (const n of pos.potreby) if (!handed.has(`${n.situace}${KEY_SEP}${n.potreba}`)) needsWithout++;
  }

  const contact = findContactLikeFields(parsed.payload);

  return {
    payload: { ...parsed.payload, predavky },
    report: {
      total: live.size,
      covered,
      changed,
      added,
      missingIds: missing.slice(0, REPORT_LIST_MAX),
      missingCount: missing.length,
      droppedHandovers: dropped,
      unmatchedNames: [...unmatched].slice(0, REPORT_LIST_MAX),
      needsWithoutHandover: needsWithout,
      sameAsLatest: opts.latestSha != null && opts.latestSha === parsed.sha256,
      contactLikeFields: contact.count,
      contactLikeIds: contact.ids,
    },
  };
}

// ── Čtení uloženého payloadu (z DB) ──

const storedPredavka = z.object({
  id: z.string(),
  situace: z.string(),
  potreba: z.string(),
  stav: z.enum(["pokryto", "nepokryto", "nejasne", "pokryto_mimo_chapter"]),
  jistota: level.nullable(),
  zdroj: z.enum(["navrh_podle_kompetenci", "jmenovan_autorem"]).nullable(),
  kompetence: z.string().nullable(),
  zduvodneni: z.string(),
  pokryje: z.string().nullable(),
});

const storedSchema = z.object({
  v: z.literal(1),
  zdroj: z.object({ verze: z.union([z.literal(2), z.literal(3)]), situace: z.array(z.string()) }),
  vazby: z.array(
    z.object({
      id: z.string(),
      od: z.string(),
      do: z.string(),
      typ: z.enum(["A", "B", "C", "D", "E"]),
      sila: level,
      doklad: z.enum(["dolozeno", "hypoteza"]),
      vysvetleni: z.string(),
      citace_od: z.string(),
      citace_do: z.string(),
    })
  ),
  predavky: z.array(storedPredavka),
  shluky: z.array(
    z.object({
      id: z.string(),
      nazev: z.string(),
      popis: z.string(),
      situace: z.array(z.string()),
      hlavni_potreby: z.array(z.string()),
    })
  ),
  pozice: z
    .object({
      popis: z.string(),
      oblasti: z.array(z.object({ id: z.string(), nazev: z.string() })),
      pozice: z.array(
        z.object({
          id: z.string(),
          nazev: z.string(),
          oblast: z.string(),
          potreby: z.array(z.object({ situace: z.string(), potreba: z.string() })),
        })
      ),
      bez_pozice: z.array(z.object({ situace: z.string(), potreba: z.string(), duvod: z.string() })),
    })
    .nullable(),
  synonyma: z.array(z.array(z.string())).optional(),
});

/** Payload z DB (objekt, nebo JSON text) ověřený proti tvaru verze 1, jinak `null`. */
export function parseStoredPayload(raw: unknown): AnalysisPayload | null {
  let value: unknown = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const r = storedSchema.safeParse(value);
  return r.success ? (r.data as AnalysisPayload) : null;
}
