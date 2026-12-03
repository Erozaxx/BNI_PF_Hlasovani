/**
 * Testy iter-052 (mapa klientských situací), krok C1, část bez DB. Číslování
 * podle arch_iter-052_T-001 kap. 12.1: 1 (parseAnalysisUpload, sha256), 2 (jméno
 * na id), 3 (matchAnalysisToLive), 4 (situationAnalysisState), 5 (buildMapData),
 * 6 (map-views: stav potřeby, souhrn, pozice, detail; map-graph: buildGraphData),
 * 7 (únik), 8 (statika), 9 (texty a konstanty štítků) a test bez údajů o
 * chybějících. 10 až 14 jsou v test-iter-052-sql.ts.
 * Data jsou smyšlená: nic z původních souborů mapy, žádná jména ze členů.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import {
  ANALYSIS_LIMITS,
  analysisSha256,
  matchAnalysisToLive,
  parseAnalysisUpload,
  parseExportedAt,
  parseStoredPayload,
  findContactLikeFields,
  resolveMemberIds,
  situationAnalysisState,
  type AnalysisPayload,
  type ParsedAnalysis,
} from "../lib/situations/analysis";
import {
  buildSituaceJson,
  type ExportData,
  type ExportMember,
  type ExportSituation,
} from "../lib/situations/export";
import { CLIENT_SITUATION_ANALYSIS_DDL, doBlock } from "../lib/situations/ddl";
import { MAP_DTO_KEYS, type MapData } from "../lib/situations/map-dto";
import { buildMapData, liveSituationIds, scrubSituationIds, toCompetenceList, type MapAnalysisInput } from "../lib/situations/map-model";
import {
  GRAPH_KEYS,
  NOBODY_NODE_ID,
  buildGraphData,
  clusterColor,
  CLUSTER_COLORS,
  DEFAULT_GRAPH_FILTERS,
  type GraphData,
} from "../lib/situations/map-graph";
import {
  buildList,
  buildNeeds,
  buildPositions,
  buildSummary,
  clusterDetail,
  memberDetail,
  needStateOf,
  needTextKey,
  normalizeNeedText,
  positionCopyText,
  situationDetail,
  situationHref,
} from "../lib/situations/map-views";
import {
  DOKLAD_TXT,
  GRAPH_TEXTS,
  ITEM_KIND_TXT,
  JIST_TXT,
  MAP_TEXTS,
  SILA_TXT,
  TYPE_HELP,
  TYPE_LABEL,
  UPLOAD_MAX_TOTAL_BYTES,
  VIEW_TEXTS,
  analysisBannerText,
  czechDate,
  droppedLinksText,
  previewLines,
} from "../lib/situations/map-texts";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf-8");
const code = (rel: string) =>
  read(rel)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

let n = 0;
const ok = (m: string) => console.log(`ok ${++n}. ${m}`);

const NOW = new Date("2026-12-02T12:00:00.000Z");
const EXPORTED = "2026-12-02T10:00:00.000Z";

const UM1 = "aaaaaaaa-1111-4111-8111-111111111111";
const UM2 = "bbbbbbbb-2222-4222-8222-222222222222";
const UM3 = "cccccccc-3333-4333-8333-333333333333";

// ── Smyšlená sada tří souborů ──

interface Fixture {
  situace: Record<string, unknown>;
  vztahy: Record<string, unknown>;
  pozice: Record<string, unknown>;
}

function fixture(): Fixture {
  return {
    situace: {
      export: { vytvoreno: EXPORTED, verze: 2 },
      situace: [
        { id: "S-1-1", clen: "Eva Test", nazev: "Smyšlená A", puvodni_q1: "text" },
        { id: "S-1-2", clen: "Eva Test", nazev: "Smyšlená B" },
        { id: "S-2-1", clen: "Karel Zkouška", nazev: "Smyšlená C" },
        { id: "S-Naaaaaaaa-3", clen: "Eva Test", nazev: "Smyšlená D" },
      ],
      clenove: [{ jmeno: "Eva Test", firma: "Firma" }, { jmeno: "Karel Zkouška" }],
    },
    vztahy: {
      vazby: [
        {
          id: "V1",
          od: "S-1-1",
          do: "S-2-1",
          typ: "A",
          sila: 2,
          doklad: "dolozeno",
          vysvetleni: "Smyšlené vysvětlení",
          citace_od: "citace jedna",
          citace_do: "",
        },
      ],
      predavky: [
        {
          id: "P1",
          situace: "S-1-1",
          od_clena: "Eva Test",
          potreba: "web",
          clen_ktery_pokryje: "Karel Zkouška",
          stav: "pokryto",
          jistota: 2,
          zdroj: "navrh_podle_kompetenci",
          kompetence: "weby",
          zduvodneni: "Smyšlené zdůvodnění",
        },
        {
          id: "P2",
          situace: "S-2-1",
          od_clena: "Karel Zkouška",
          potreba: "mzdy",
          clen_ktery_pokryje: null,
          stav: "nepokryto",
          jistota: null,
          zdroj: null,
          kompetence: null,
          zduvodneni: "",
        },
      ],
      shluky: [{ id: "K1", nazev: "Smyšlený shluk", popis: "popis", situace: ["S-1-1", "S-2-1"], hlavni_potreby: ["web"] }],
    },
    pozice: {
      popis: "Smyšlený popis pozic",
      oblasti: [{ id: "o1", nazev: "Oblast" }],
      pozice: [
        {
          id: "p1",
          nazev: "Účetní",
          oblast: "o1",
          potreby: [
            { situace: "S-1-1", potreba: "web" },
            { situace: "S-2-1", potreba: "mzdy" },
          ],
        },
      ],
      bez_pozice: [{ situace: "S-1-2", potreba: "něco", duvod: "smyšlený důvod" }],
    },
  };
}

const json = (v: unknown) => JSON.stringify(v);
function parse(f: Fixture, now = NOW) {
  return parseAnalysisUpload({ situace: json(f.situace), vztahy: json(f.vztahy), pozice: json(f.pozice) }, now);
}
function errorsOf(f: Fixture, now = NOW): string[] {
  const r = parse(f, now);
  assert.equal(r.ok, false, "čekala se chyba");
  return r.ok ? [] : r.errors;
}
function good(f: Fixture = fixture()): ParsedAnalysis {
  const r = parse(f);
  assert.equal(r.ok, true, r.ok ? "" : r.errors.join(" | "));
  if (!r.ok) throw new Error("nepřijato");
  return r;
}

// ── 1. parseAnalysisUpload, analysisSha256 ──
{
  const r = good();
  assert.equal(r.exportedAt, EXPORTED);
  assert.deepEqual(r.counts, { situace: 4, clenove: 2, vazby: 1, predavky: 2, shluky: 1, pozice: 1, bezPozice: 1 });
  assert.equal(r.payload.v, 1);
  assert.deepEqual(r.payload.zdroj, { verze: 2, situace: ["S-1-1", "S-1-2", "S-2-1", "S-Naaaaaaaa-3"] });
  assert.deepEqual(r.names, ["Karel Zkouška", null]);
  assert.equal(r.payload.predavky[0].pokryje, null, "pokryje doplní až matchAnalysisToLive");
  // gate změna 1: null ve všech čtyřech polích předávky
  const p2 = r.payload.predavky[1];
  assert.equal(p2.jistota, null);
  assert.equal(p2.zdroj, null);
  assert.equal(p2.kompetence, null);
  assert.equal(r.names[1], null);
  // citace_od a citace_do smí být prázdný řetězec
  assert.equal(r.payload.vazby[0].citace_do, "");
  // `od_clena` se zahazuje, nic ze situace.json (texty členů) se neukládá
  const stored = json(r.payload);
  assert.ok(!stored.includes("od_clena") && !stored.includes("Smyšlená A") && !stored.includes("puvodni_q1"));
  assert.equal(r.payload.pozice?.bez_pozice[0].duvod, "smyšlený důvod");
  assert.equal(r.payload.synonyma, undefined);

  // verze 3 s id člena a volitelné synonyma
  const f3 = fixture();
  (f3.situace.export as Record<string, unknown>).verze = 3;
  (f3.situace.clenove as Record<string, unknown>[])[0].id = UM1;
  f3.vztahy.synonyma = [["web", "internetové stránky"]];
  const r3 = good(f3);
  assert.equal(r3.payload.zdroj.verze, 3);
  assert.equal(r3.clenove[0].id, UM1);
  assert.equal(r3.clenove[1].id, null);
  assert.deepEqual(r3.payload.synonyma, [["web", "internetové stránky"]]);

  // pozice chybí
  const noPoz = parseAnalysisUpload({ situace: json(fixture().situace), vztahy: json(fixture().vztahy) }, NOW);
  assert.equal(noPoz.ok, true);
  if (noPoz.ok) {
    assert.equal(noPoz.payload.pozice, null);
    assert.equal(noPoz.counts.pozice, 0);
  }
  // nepovinná pole předávky chybí úplně, kompetence jako pole textů
  const f4 = fixture();
  const pred = (f4.vztahy.predavky as Record<string, unknown>[])[1];
  delete pred.jistota;
  delete pred.zdroj;
  delete pred.kompetence;
  delete pred.clen_ktery_pokryje;
  (f4.vztahy.predavky as Record<string, unknown>[])[0].kompetence = ["a", "b"];
  const r4 = good(f4);
  assert.equal(r4.payload.predavky[1].kompetence, null);
  assert.equal(r4.payload.predavky[0].kompetence, "a, b");
  // prázdný řetězec jako člen = nikdo
  const f5 = fixture();
  (f5.vztahy.predavky as Record<string, unknown>[])[0].clen_ktery_pokryje = "";
  assert.equal(good(f5).names[0], null);

  // neznámé klíče se zahodí
  const fx = fixture();
  (fx.vztahy.vazby as Record<string, unknown>[])[0].tajny = "NEZNAMYKLIC";
  (fx.vztahy as Record<string, unknown>).cizi = { a: 1 };
  assert.ok(!json(good(fx).payload).includes("NEZNAMYKLIC"));
  ok("1a. parseAnalysisUpload: platná sada verze 2 i 3, null ve všech čtyřech polích předávky, prázdné citace, neznámé klíče zahozené, pozice a synonyma volitelná");
}
{
  const bad = (mutate: (f: Fixture) => void, needle: string): void => {
    const f = fixture();
    mutate(f);
    const e = errorsOf(f);
    assert.ok(e.some((x) => x.includes(needle)), `${needle}: ${e.join(" | ")}`);
  };
  const sit = (f: Fixture) => f.situace as { export: Record<string, unknown>; situace: Record<string, unknown>[]; clenove: Record<string, unknown>[] };
  const vz = (f: Fixture) => f.vztahy as { vazby: Record<string, unknown>[]; predavky: Record<string, unknown>[]; shluky: Record<string, unknown>[] };
  const po = (f: Fixture) => f.pozice as { pozice: Record<string, unknown>[]; bez_pozice: Record<string, unknown>[] };

  bad((f) => delete (f.situace as Record<string, unknown>).export, "export");
  bad((f) => delete sit(f).export.vytvoreno, "vytvoreno");
  bad((f) => (sit(f).export.vytvoreno = "včera"), "není platné datum");
  bad((f) => (sit(f).export.vytvoreno = "2026-13-45T10:00:00Z"), "není platné datum");
  bad((f) => (sit(f).export.vytvoreno = "2026-12-02"), "není platné datum");
  bad((f) => (sit(f).export.vytvoreno = "2026-12-02T12:06:00.000Z"), "v budoucnosti");
  bad((f) => (sit(f).export.verze = 4), "verze");
  bad((f) => sit(f).situace.push({ id: "S-1-1" }), "duplicitní id situace");
  bad((f) => sit(f).clenove.push({ jmeno: "Eva Test" }), "duplicitní jméno člena");
  bad((f) => vz(f).vazby.push({ ...vz(f).vazby[0] }), "duplicitní id vazby");
  bad((f) => vz(f).predavky.push({ ...vz(f).predavky[0] }), "duplicitní id předávky");
  bad((f) => vz(f).shluky.push({ ...vz(f).shluky[0] }), "duplicitní id shluku");
  bad((f) => po(f).pozice.push({ ...po(f).pozice[0] }), "duplicitní id pozice");
  bad((f) => (vz(f).vazby[0].do = "S-9-9"), "vazba č. 1 odkazuje na situaci");
  bad((f) => (vz(f).vazby[0].od = "S-9-9"), "vazba č. 1 odkazuje na situaci");
  bad((f) => (vz(f).vazby[0].do = "S-1-1"), "samu se sebou");
  bad((f) => (vz(f).predavky[1].situace = "S-9-9"), "předávka č. 2 odkazuje na situaci");
  bad((f) => (vz(f).predavky[0].clen_ktery_pokryje = "Nikdo Takový"), "předávka č. 1 jmenuje člena");
  bad((f) => (vz(f).shluky[0].situace as string[]).push("S-9-9"), "shluk č. 1 odkazuje na situaci");
  bad((f) => ((po(f).pozice[0].potreby as Record<string, unknown>[])[0].situace = "S-9-9"), "pozice č. 1 odkazuje na situaci");
  bad((f) => (po(f).bez_pozice[0].situace = "S-9-9"), "záznam bez pozice č. 1 odkazuje na situaci");
  // výčty
  bad((f) => (vz(f).vazby[0].typ = "Z"), "vazby / č. 1 / typ: hodnota mimo povolený výčet");
  bad((f) => (vz(f).vazby[0].sila = 4), "sila");
  bad((f) => (vz(f).vazby[0].doklad = "jiny"), "doklad");
  bad((f) => (vz(f).predavky[0].stav = "hotovo"), "stav");
  bad((f) => (vz(f).predavky[0].jistota = 0), "jistota");
  bad((f) => (vz(f).predavky[0].zdroj = "vymysleno"), "zdroj");
  // limity délky a id
  bad((f) => (vz(f).predavky[0].potreba = "x".repeat(ANALYSIS_LIMITS.short + 1)), "překročený limit");
  bad((f) => (vz(f).vazby[0].vysvetleni = "x".repeat(ANALYSIS_LIMITS.long + 1)), "překročený limit");
  bad((f) => (vz(f).vazby[0].id = "má mezeru"), "neplatný formát");
  bad((f) => (vz(f).vazby[0].id = "__proto__"), "neplatný formát");
  // limity počtů
  bad((f) => (sit(f).situace = Array.from({ length: ANALYSIS_LIMITS.situace + 1 }, (_, i) => ({ id: `S-${i}` }))), "překročený limit");
  bad((f) => (vz(f).shluky = Array.from({ length: ANALYSIS_LIMITS.shluky + 1 }, (_, i) => ({ id: `K${i}`, nazev: "n", situace: [] }))), "překročený limit");
  // zaměněné soubory (každý má povinné klíče, prázdný výsledek by prošel tiše)
  {
    const f = fixture();
    const r = parseAnalysisUpload({ situace: json(f.vztahy), vztahy: json(f.situace), pozice: json(f.pozice) }, NOW);
    assert.equal(r.ok, false);
    const r2 = parseAnalysisUpload({ situace: json(f.situace), vztahy: json(f.vztahy), pozice: json(f.situace) }, NOW);
    assert.equal(r2.ok, false, "situace.json místo pozice.json");
  }
  // chybějící klíč vztahů
  bad((f) => delete (f.vztahy as Record<string, unknown>).predavky, "predavky");

  // neplatný JSON a hluboké vnoření: chyba, ne výjimka
  const broken = parseAnalysisUpload({ situace: "{nejde", vztahy: json(fixture().vztahy) }, NOW);
  assert.equal(broken.ok, false);
  if (!broken.ok) assert.ok(broken.errors[0].startsWith("situace.json"));
  const deep = parseAnalysisUpload({ situace: "[".repeat(200_000), vztahy: json(fixture().vztahy) }, NOW);
  assert.equal(deep.ok, false);
  // bajtové limity souborů
  const big = parseAnalysisUpload(
    { situace: "x".repeat(ANALYSIS_LIMITS.bytesSituace + 1), vztahy: json(fixture().vztahy) },
    NOW
  );
  assert.equal(big.ok, false);
  const bigPoz = parseAnalysisUpload(
    { situace: json(fixture().situace), vztahy: json(fixture().vztahy), pozice: "x".repeat(ANALYSIS_LIMITS.bytesPozice + 1) },
    NOW
  );
  assert.equal(bigPoz.ok, false);

  // hranice času exportu: přesně 5 minut po now prochází, o ms víc ne
  assert.equal(parseExportedAt("2026-12-02T12:05:00.000Z", NOW), "2026-12-02T12:05:00.000Z");
  assert.equal(parseExportedAt("2026-12-02T12:05:00.001Z", NOW), null);
  assert.equal(parseExportedAt("2026-12-02T11:00:00+01:00", NOW), "2026-12-02T10:00:00.000Z", "offset se převede na UTC");
  assert.equal(parseExportedAt("2026-12-02T10:00:00", NOW), null, "bez pásma ne");
  ok("1b. parseAnalysisUpload: každá blokující chyba zvlášť (export, datum, duplicity, odkazy, výčty, limity, zaměněné soubory, neplatný a hluboký JSON, bajtové limity)");
}
{
  // hlášky nesmí obsahovat obsah souboru
  const SECRET = "TAJNYTEXTKTERYNESMIUNIKNOUT";
  const f = fixture();
  const vz = f.vztahy as { vazby: Record<string, unknown>[]; predavky: Record<string, unknown>[] };
  vz.vazby[0].typ = SECRET;
  vz.vazby[0].id = SECRET + " mezera";
  vz.vazby[0].od = SECRET;
  vz.predavky[0].clen_ktery_pokryje = SECRET;
  vz.predavky[0].situace = SECRET + "/";
  (f.situace as { clenove: Record<string, unknown>[] }).clenove.push({ jmeno: "Eva Test" });
  const e = errorsOf(f);
  assert.ok(e.length > 0);
  for (const line of e) assert.ok(!line.includes(SECRET), `hláška obsahuje obsah souboru: ${line}`);
  const broken = parseAnalysisUpload({ situace: `{"${SECRET}": `, vztahy: "[]" }, NOW);
  assert.equal(broken.ok, false);
  if (!broken.ok) for (const line of broken.errors) assert.ok(!line.includes(SECRET));
  // strop počtu hlášek
  const many = fixture();
  (many.vztahy as { vazby: Record<string, unknown>[] }).vazby = Array.from({ length: 100 }, (_, i) => ({
    id: `X${i}`,
    od: "S-1-1",
    do: "S-9-9",
    typ: "A",
    sila: 1,
    doklad: "dolozeno",
  }));
  const em = errorsOf(many);
  assert.equal(em.length, ANALYSIS_LIMITS.maxErrors + 1);
  assert.ok(em[em.length - 1].startsWith("A dalších chyb"));
  ok("1c. hlášky bez obsahu souboru (jen soubor, pole, pořadí), strop počtu hlášek");
}
{
  const f = fixture();
  const a = analysisSha256({ situace: json(f.situace), vztahy: json(f.vztahy), pozice: json(f.pozice) });
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, analysisSha256({ situace: json(f.situace), vztahy: json(f.vztahy), pozice: json(f.pozice) }));
  // bajty a řetězec dávají totéž
  const enc = new TextEncoder();
  assert.equal(a, analysisSha256({ situace: enc.encode(json(f.situace)), vztahy: enc.encode(json(f.vztahy)), pozice: enc.encode(json(f.pozice)) }));
  // záměna pořadí
  assert.notEqual(a, analysisSha256({ situace: json(f.vztahy), vztahy: json(f.situace), pozice: json(f.pozice) }));
  // přesun bajtu mezi soubory (stejný zřetězený obsah, jiné délky)
  assert.notEqual(analysisSha256({ situace: "ab", vztahy: "c" }), analysisSha256({ situace: "a", vztahy: "bc" }));
  // chybějící pozice: undefined, null i prázdný soubor dávají totéž (délka 0)
  const base = { situace: json(f.situace), vztahy: json(f.vztahy) };
  assert.equal(analysisSha256(base), analysisSha256({ ...base, pozice: null }));
  assert.equal(analysisSha256(base), analysisSha256({ ...base, pozice: "" }));
  assert.notEqual(analysisSha256(base), a);
  // otisk nezávisí na živých datech (stejný parse dá stejný otisk)
  assert.equal(good().sha256, good().sha256);
  ok("1d. analysisSha256: stabilní, bajty = řetězec, záměna pořadí a přesun bajtu mění otisk, chybějící pozice = délka 0");
}

// ── Živá data (smyšlená) ──

function member(over: Partial<ExportMember> & { memberId: string; name: string }): ExportMember {
  return { company: null, obor: null, active: true, sourceName: null, competences: null, ...over };
}
function sit(over: Partial<ExportSituation> & { memberId: string; slot: number }): ExportSituation {
  return {
    sourceId: null,
    client: "",
    title: "",
    description: "",
    original: null,
    touched: false,
    updatedAt: "2026-11-20T08:00:00.000Z",
    items: [],
    ...over,
  };
}

/** Eva (UM1) a Karel (UM2) aktivní. Fixture zná S-1-1, S-1-2, S-2-1 a S-Naaaaaaaa-3, nová je S-Nbbbbbbbb-2 Karla. */
function liveData(): ExportData {
  return {
    members: [
      member({ memberId: UM1, name: "Eva Test", sourceName: "Eva Test" }),
      member({ memberId: UM2, name: "Karel Zkouška", sourceName: "Karel Zkouška" }),
    ],
    situations: [
      sit({ memberId: UM1, slot: 1, sourceId: "S-1-1", title: "A" }),
      sit({ memberId: UM1, slot: 2, sourceId: "S-1-2", title: "B", updatedAt: "2026-12-02T10:00:00.001Z" }),
      sit({ memberId: UM2, slot: 1, sourceId: "S-2-1", title: "C", updatedAt: "2026-12-02T10:00:00.000Z" }),
      sit({ memberId: UM1, slot: 3, title: "D" }),
      sit({ memberId: UM2, slot: 2, title: "Nová" }),
    ],
  };
}

// ── 2. jméno na id ──
{
  const data = liveData();
  // přes id z verze 3 má přednost před jménem
  const byId = resolveMemberIds([{ jmeno: "Jiné jméno", id: UM1 }], data);
  assert.equal(byId.get("Jiné jméno"), UM1);
  // export verze 2: jen přes jméno ze zdroje (`sourceName`) a přes `name`
  const ds: ExportData = {
    members: [
      member({ memberId: UM1, name: "Přejmenovaná Eva", sourceName: "Eva Test" }),
      member({ memberId: UM2, name: "Karel Zkouška" }),
    ],
    situations: [],
  };
  const byName = resolveMemberIds([{ jmeno: "Eva Test", id: null }, { jmeno: "Karel Zkouška", id: null }], ds);
  assert.equal(byName.get("Eva Test"), UM1, "sourceName");
  assert.equal(byName.get("Karel Zkouška"), UM2, "name");
  // dvojí shoda = nepřevedeno
  const dup: ExportData = {
    members: [member({ memberId: UM1, name: "Shoda" }), member({ memberId: UM2, name: "Jiný", sourceName: "Shoda" })],
    situations: [],
  };
  assert.equal(resolveMemberIds([{ jmeno: "Shoda", id: null }], dup).get("Shoda"), null);
  // neznámé jméno, id neexistujícího člena (spadne na jméno), id, které není uuid
  assert.equal(resolveMemberIds([{ jmeno: "Neznámý", id: null }], data).get("Neznámý"), null);
  assert.equal(resolveMemberIds([{ jmeno: "Eva Test", id: UM3 }], data).get("Eva Test"), UM1, "neexistující id spadne na jméno");
  assert.equal(resolveMemberIds([{ jmeno: "Eva Test", id: "ne-uuid" }], data).get("Eva Test"), UM1);
  // jména jako vlastnosti objektu nic nerozbijí (Map)
  const odd = resolveMemberIds(
    [{ jmeno: "__proto__", id: null }, { jmeno: "constructor", id: null }, { jmeno: "Eva Test", id: null }],
    data
  );
  assert.equal(odd.get("__proto__"), null);
  assert.equal(odd.get("constructor"), null);
  assert.equal(odd.get("Eva Test"), UM1);
  assert.equal(Object.getPrototypeOf(odd), Map.prototype);

  // převod v payloadu: pokryje z jména, nikdo zůstane null, nepřevedené jméno zahodí předávku
  const parsed = good();
  const m = matchAnalysisToLive(parsed, data);
  assert.equal(m.payload.predavky.length, 2);
  assert.equal(m.payload.predavky[0].pokryje, UM2);
  assert.equal(m.payload.predavky[1].pokryje, null, "nepokryto s null zůstane");
  const dsNoKarel: ExportData = { members: [member({ memberId: UM1, name: "Eva Test" })], situations: data.situations };
  const m2 = matchAnalysisToLive(parsed, dsNoKarel);
  assert.equal(m2.payload.predavky.length, 1, "předávka s nepřevedeným jménem se zahodí");
  assert.equal(m2.payload.predavky[0].id, "P2");
  assert.equal(m2.report.droppedHandovers, 1);
  assert.deepEqual(m2.report.unmatchedNames, ["Karel Zkouška"]);
  // jméno ze souboru verze 3 s id: shoda přes id i při jiném jménu
  const f3 = fixture();
  (f3.situace.export as Record<string, unknown>).verze = 3;
  (f3.situace.clenove as Record<string, unknown>[])[1].id = UM2;
  const dsRenamed: ExportData = {
    members: [member({ memberId: UM1, name: "Eva Test" }), member({ memberId: UM2, name: "Karel Přejmenovaný" })],
    situations: data.situations,
  };
  assert.equal(matchAnalysisToLive(good(f3), dsRenamed).payload.predavky[0].pokryje, UM2);
  assert.equal(matchAnalysisToLive(parsed, dsRenamed).report.droppedHandovers, 1, "bez id v exportu verze 2 přejmenování rozbije shodu a hlásí se");
  ok("2. jméno na id: přes clenove[].id, přes sourceName a name, dvojí shoda, neznámé jméno, neexistující id, Map místo objektu, nepokryto s null");
}

// ── 3. matchAnalysisToLive ──
{
  const parsed = good();
  const data = liveData();
  const m = matchAnalysisToLive(parsed, data, { latestSha: null });
  // živé: 5 situací, analýza zná 4, S-1-2 je změněná o 1 ms později, S-Nbbbbbbbb-2 je nová
  assert.equal(m.report.total, 5);
  assert.equal(m.report.covered, 4);
  assert.equal(m.report.changed, 1);
  assert.equal(m.report.added, 1);
  assert.equal(m.report.missingCount, 0);
  assert.equal(m.report.droppedHandovers, 0);
  assert.equal(m.report.needsWithoutHandover, 0, "obě potřeby pozice mají předávku");
  assert.equal(m.report.sameAsLatest, false);
  assert.equal(matchAnalysisToLive(parsed, data, { latestSha: parsed.sha256 }).report.sameAsLatest, true, "shodný sha256");
  assert.equal(matchAnalysisToLive(parsed, data, { latestSha: "0".repeat(64) }).report.sameAsLatest, false);

  // situace z analýzy chybí v aplikaci (id není) nebo patří neaktivnímu členovi
  const gone: ExportData = {
    members: [
      member({ memberId: UM1, name: "Eva Test", sourceName: "Eva Test" }),
      member({ memberId: UM2, name: "Karel Zkouška", sourceName: "Karel Zkouška", active: false }),
    ],
    situations: data.situations.filter((s) => s.sourceId !== "S-1-2"),
  };
  const g = matchAnalysisToLive(parsed, gone);
  assert.deepEqual(g.report.missingIds.sort(), ["S-1-2", "S-2-1"].sort(), "chybějící a neaktivní");
  assert.equal(g.report.missingCount, 2);
  assert.equal(g.report.total, 2);
  assert.equal(g.report.covered, 2);

  // potřeba z pozic bez předávky
  const fp = fixture();
  ((fp.pozice as { pozice: { potreby: Record<string, unknown>[] }[] }).pozice[0].potreby).push({ situace: "S-1-2", potreba: "bez předávky" });
  assert.equal(matchAnalysisToLive(good(fp), data).report.needsWithoutHandover, 1);
  // pozice.json bez předávky: žádné potřeby, nic nehlásí
  const noPoz = parseAnalysisUpload({ situace: json(fixture().situace), vztahy: json(fixture().vztahy) }, NOW);
  assert.equal(noPoz.ok, true);
  if (noPoz.ok) assert.equal(matchAnalysisToLive(noPoz, data).report.needsWithoutHandover, 0);

  // prázdná situace (bez obsahu) na mapě není, stejně jako v exportu
  const withEmpty: ExportData = { ...data, situations: [...data.situations, sit({ memberId: UM1, slot: 3 })] };
  assert.equal(matchAnalysisToLive(parsed, withEmpty).report.total, 5);
  // id živých situací jsou shodná s buildSituaceJson (stejná prepareExport)
  const exportIds = buildSituaceJson(data, NOW).situace.map((x) => x.id);
  assert.deepEqual(exportIds.sort(), ["S-1-1", "S-1-2", "S-2-1", "S-Naaaaaaaa-3", "S-Nbbbbbbbb-2"].sort());
  // seznamy v náhledu jsou omezené
  const manyMissing: ExportData = { members: data.members, situations: [] };
  assert.ok(matchAnalysisToLive(parsed, manyMissing).report.missingIds.length <= 20);
  ok("3. matchAnalysisToLive: počty pokryto, změněno, nové, chybějící a neaktivní, potřeby pozic bez předávky, shodný sha256, prázdné situace mimo");
}

// ── 4. situationAnalysisState ──
{
  const st = (inAnalysis: boolean, updatedAt: string, exportedAt = EXPORTED) =>
    situationAnalysisState({ inAnalysis, updatedAt, exportedAt });
  assert.equal(st(true, "2026-12-01T10:00:00.000Z"), "analyzed");
  assert.equal(st(true, EXPORTED), "analyzed", "hranice: updated_at rovno času exportu");
  assert.equal(st(true, "2026-12-02T10:00:00.001Z"), "changed", "o milisekundu později");
  assert.equal(st(false, "2026-11-01T10:00:00.000Z"), "new");
  assert.equal(st(false, "2026-12-03T10:00:00.000Z"), "new");
  // čas exportu s offsetem +01:00 (11:00+01:00 = 10:00Z): řetězcové porovnání by dalo jiný výsledek
  const offset = parseExportedAt("2026-12-02T11:00:00+01:00", NOW);
  assert.ok(offset);
  assert.equal(st(true, "2026-12-02T10:30:00.000Z", offset), "changed");
  assert.equal(st(true, "2026-12-02T09:59:59.999Z", offset), "analyzed");
  assert.equal(st(true, "nesmysl"), "changed", "neplatné datum situace se bere jako změněná");
  ok("4. situationAnalysisState: analyzed, changed, new, hranice rovno času exportu, offset +01:00, neplatné datum");
}
{
  // uložený payload: kontrola tvaru
  const p = matchAnalysisToLive(good(), liveData()).payload;
  assert.deepEqual(parseStoredPayload(JSON.parse(json(p))), p);
  assert.deepEqual(parseStoredPayload(json(p)), p, "JSON text");
  assert.equal(parseStoredPayload({ v: 2 }), null);
  assert.equal(parseStoredPayload("{nejde"), null);
  assert.equal(parseStoredPayload(null), null);
  ok("4b. parseStoredPayload: platný objekt i JSON text projdou, špatný tvar vrátí null");
}

// ── Smyšlená data mapy (testy 5 až 7) ──

const UM4 = "dddddddd-4444-4444-8444-444444444444";
const LEAK = {
  sourceName: "SOURCE-NAME-EVA",
  origQ1: "ORIGINAL-TEXT-Q1",
  named: "JMENOVANY-CLEN",
  verifyReason: "DUVOD-OVERENI",
  noPosition: "DUVOD-BEZ-POZICE",
  secretSrc: "secret-src",
  competenceEmail: "eva.test@example.invalid",
  inactiveName: "Ivan Neaktivní",
  inactiveCompany: "Tajná firma",
  inactiveField: "Tajný obor",
  inactiveCompetence: "tajná kompetence",
  inactiveTitle: "Neaktivní situace",
};
const XSS = '<script>alert("x")</script> </script>';

function origOf(id: string) {
  return {
    id,
    nazev: "x",
    puvodni_q1: LEAK.origQ1,
    puvodni_q2: "q2",
    jmenovani_clenove: [LEAK.named],
    k_overeni: true,
    k_overeni_duvod: LEAK.verifyReason,
  };
}

function mapExport(): ExportData {
  return {
    members: [
      member({
        memberId: UM1,
        name: "Eva Test",
        company: "Firma Eva",
        obor: "Obor E",
        sourceName: LEAK.sourceName,
        competences: ["web", { kompetence: "účetnictví", zdroj: LEAK.secretSrc, email: LEAK.competenceEmail }, { zdroj: "secret-src2" }, 42, "  "],
      }),
      member({ memberId: UM2, name: "Karel Zkouška" }),
      member({ memberId: UM3, name: "Jana Pokusná" }),
      member({
        memberId: UM4,
        name: LEAK.inactiveName,
        active: false,
        sourceName: LEAK.inactiveName,
        company: LEAK.inactiveCompany,
        obor: LEAK.inactiveField,
        competences: [LEAK.inactiveCompetence],
      }),
    ],
    situations: [
      sit({
        memberId: UM1,
        slot: 1,
        sourceId: "S-1-1",
        title: "Eva A",
        client: "klient a",
        description: "popis a",
        original: origOf("S-1-1"),
        items: [
          { id: "i1", kind: "need", text: "potřeba a", importedText: null, createdAt: "2026-11-20T08:00:00.000Z", updatedAt: "2026-11-20T08:00:00.000Z" },
          { id: "i2", kind: "fear", text: "obava a", importedText: "obava a", createdAt: "2026-11-20T08:00:01.000Z", updatedAt: "2026-11-20T08:00:01.000Z" },
        ],
      }),
      sit({ memberId: UM1, slot: 2, sourceId: "S-1-2", title: "Eva B", updatedAt: "2026-12-02T10:00:00.001Z" }),
      sit({ memberId: UM1, slot: 3, title: "Eva D" }),
      sit({ memberId: UM2, slot: 1, sourceId: "S-2-1", title: "Karel C", original: origOf("S-2-1") }),
      sit({ memberId: UM2, slot: 2, sourceId: "S-2-2", title: XSS }),
      sit({ memberId: UM4, slot: 1, sourceId: "S-4-1", title: LEAK.inactiveTitle, original: origOf("S-4-1") }),
    ],
  };
}

function mapPayload(): AnalysisPayload {
  const vazba = (id: string, od: string, dom: string, extra: Partial<AnalysisPayload["vazby"][number]> = {}) => ({
    id,
    od,
    do: dom,
    typ: "A" as const,
    sila: 2 as const,
    doklad: "dolozeno" as const,
    vysvetleni: `vysvetleni ${id}`,
    citace_od: `citace od ${id}`,
    citace_do: `citace do ${id}`,
    ...extra,
  });
  const pred = (id: string, situace: string, potreba: string, extra: Partial<AnalysisPayload["predavky"][number]> = {}) => ({
    id,
    situace,
    potreba,
    stav: "nepokryto" as const,
    jistota: null,
    zdroj: null,
    kompetence: null,
    zduvodneni: "",
    pokryje: null,
    ...extra,
  });
  return {
    v: 1,
    zdroj: { verze: 2, situace: ["S-1-1", "S-1-2", "S-2-1", "S-2-2", "S-4-1", "S-GONE"] },
    vazby: [
      vazba("V1", "S-1-1", "S-2-1"),
      vazba("V2", "S-1-2", "S-2-1"),
      vazba("V3", "S-1-1", "S-4-1"),
      vazba("V4", "S-1-1", "S-GONE"),
    ],
    predavky: [
      pred("P1", "S-1-1", "web", { stav: "pokryto", jistota: 3, zdroj: "jmenovan_autorem", kompetence: "weby", zduvodneni: "z1", pokryje: UM2 }),
      pred("P3", "S-2-1", "mzdy"),
      pred("P4", "S-2-2", "Mzdy."),
      pred("P5", "S-1-2", "právník", { stav: "pokryto", jistota: 2, pokryje: UM4 }),
      pred("P6", "S-2-1", "marketing", { stav: "pokryto", jistota: 1, pokryje: UM1 }),
      pred("P7", "S-2-2", "překlady", { stav: "pokryto_mimo_chapter" }),
      pred("P8", "S-1-1", "daně", { stav: "nejasne" }),
      pred("P9", "S-4-1", "x"),
    ],
    shluky: [
      { id: "K1", nazev: "Shluk jedna", popis: "popis k1", situace: ["S-1-1", "S-2-1", "S-4-1"], hlavni_potreby: ["web"] },
      { id: "K2", nazev: "Jen neaktivní", popis: "", situace: ["S-4-1"], hlavni_potreby: [] },
      { id: "K3", nazev: "Největší shluk", popis: "", situace: ["S-1-2", "S-2-1", "S-2-2", "S-1-1"], hlavni_potreby: [] },
    ],
    pozice: {
      popis: "popis pozic",
      oblasti: [
        { id: "o1", nazev: "Oblast" },
        { id: "o2", nazev: "Prázdná oblast" },
      ],
      pozice: [
        { id: "p1", nazev: "Účetní", oblast: "o1", potreby: [{ situace: "S-2-1", potreba: "mzdy" }, { situace: "S-4-1", potreba: "mzdy" }] },
        { id: "p2", nazev: "Právník", oblast: "o1", potreby: [{ situace: "S-1-2", potreba: "právník" }] },
        { id: "p3", nazev: "Jen neaktivní", oblast: "o1", potreby: [{ situace: "S-4-1", potreba: "x" }] },
        { id: "p4", nazev: "Neznámá oblast", oblast: "zzz", potreby: [{ situace: "S-1-1", potreba: "web" }] },
      ],
      bez_pozice: [
        { situace: "S-1-1", potreba: "bp", duvod: LEAK.noPosition },
        { situace: "S-4-1", potreba: "bp2", duvod: "d" },
      ],
    },
    synonyma: [["mzdy", "účetnictví"]],
  };
}

const MAP_INPUT: MapAnalysisInput = { payload: mapPayload(), sourceExportedAt: EXPORTED };
const mapFor = (canManage: boolean, analysis: MapAnalysisInput | null = MAP_INPUT): MapData =>
  buildMapData(mapExport(), analysis, { canManage });

// ── 5. buildMapData: filtr 6.3 po jednom případu ──
{
  const d = mapFor(true);
  const ids = d.situace.map((x) => x.id).sort();
  assert.deepEqual(ids, ["s1", "s2", "s3", "s4", "s5"], "neaktivní člen a jeho situace mimo, neprůhledná id");
  // počet shodný s buildSituaceJson nad stejnými daty
  const exported = buildSituaceJson(mapExport(), NOW).situace.map((x) => String(x.id));
  assert.equal(ids.length, exported.length - 1, "export má navíc jen situaci neaktivního člena");
  // neaktivní člen: nikde jméno, firma, obor, kompetence ani situace
  assert.deepEqual(d.clenove.map((m) => m.name), ["Eva Test", "Karel Zkouška"].sort((a, b) => a.localeCompare(b, "cs")));
  assert.ok(!d.clenove.some((m) => m.memberId === UM4));
  // M-2a: člen bez situace, který není cílem předávky, v clenove není (Jana)
  assert.ok(!d.clenove.some((m) => m.memberId === UM3), "člen bez situace a bez předávky mimo");
  assert.ok(!JSON.stringify(d).includes(UM3), "uuid takového člena nikde v DTO");
  // ... ale jako cíl předávky v clenove je a vypadá stejně jako ostatní
  const toJana: AnalysisPayload = {
    ...mapPayload(),
    predavky: [{ ...mapPayload().predavky[0], pokryje: UM3 }],
    shluky: [],
    vazby: [],
  };
  const withJana = buildMapData(mapExport(), { payload: toJana, sourceExportedAt: EXPORTED }, { canManage: false });
  assert.deepEqual(withJana.clenove.find((m) => m.memberId === UM3), { memberId: UM3, name: "Jana Pokusná", company: "", obor: "", kompetence: [] });
  // zahozená předávka (situace neaktivního) člena do clenove nepřidá
  const droppedTarget: AnalysisPayload = { ...toJana, predavky: [{ ...toJana.predavky[0], situace: "S-4-1" }] };
  assert.ok(
    !buildMapData(mapExport(), { payload: droppedTarget, sourceExportedAt: EXPORTED }, { canManage: false }).clenove.some((m) => m.memberId === UM3),
    "zahozená předávka nikoho nepřidá"
  );
  assert.deepEqual(d.clenove.find((m) => m.memberId === UM1)?.kompetence, ["web", "účetnictví"], "objekt jen přes textové pole kompetence, číslo a prázdný text pryč");
  // vazby: V3 (neaktivní konec) a V4 (neexistující situace) pryč, V2 (změněný konec) bez citací
  assert.deepEqual(d.vazby.map((v) => v.id), ["V1", "V2"]);
  assert.equal(d.vazby[0].citace_od, "citace od V1");
  assert.equal(d.vazby[1].citace_od, "");
  assert.equal(d.vazby[1].citace_do, "");
  assert.equal(d.vazby[1].vysvetleni, "vysvetleni V2", "vazba zůstane, jen citace se skryjí");
  // předávky: P5 (pokrývá neaktivní) a P9 (situace neaktivního) pryč
  assert.deepEqual(d.predavky.map((p) => p.id), ["P1", "P3", "P4", "P6", "P7", "P8"]);
  assert.equal(d.predavky[0].pokryje, UM2);
  // shluky: K1 bez neaktivní situace, K2 zmizí
  assert.deepEqual(d.shluky.map((x) => x.id), ["K1", "K3"]);
  assert.deepEqual(d.shluky[0].situace, ["s1", "s4"]);
  // pozice: potřeba neaktivního pryč, pozice bez potřeb pryč, oblast zůstane
  assert.deepEqual(d.pozice?.pozice.map((x) => x.id), ["p1", "p2", "p4"]);
  assert.deepEqual(d.pozice?.pozice[0].potreby, [{ situace: "s4", potreba: "mzdy" }]);
  assert.equal(d.pozice?.oblasti.length, 2);
  // stav situace a řádek nad mapou
  const stav = (id: string) => d.situace.find((x) => x.id === id)?.stav;
  assert.equal(stav("s1"), "analyzed");
  assert.equal(stav("s2"), "changed");
  assert.equal(stav("s3"), "new");
  assert.deepEqual(d.analyza, { datum: "2. 12. 2026", pokryto: 4, zmeneno: 1, nove: 1, celkem: 5 });
  // vedení: zahozeno 9 (V3, V4, P5, P9, K1, K2, pozice p1, p3, bez_pozice)
  assert.equal(d.vedeni?.zahozeno, 9);
  assert.deepEqual(d.vedeni?.bezPozice, [{ situace: "s1", potreba: "bp", duvod: LEAK.noPosition }]);
  assert.deepEqual(d.synonyma, [["mzdy", "účetnictví"]]);
  // položky situace jen kind a text
  assert.deepEqual(d.situace.find((x) => x.id === "s1")?.items, [
    { kind: "need", text: "potřeba a" },
    { kind: "fear", text: "obava a" },
  ]);

  // bez analýzy: situace a členové jsou, vazby ne, analyza null, žádný štítek se nemá ukázat
  const none = mapFor(false, null);
  assert.equal(none.analyza, null);
  assert.equal(none.situace.length, 5);
  assert.deepEqual([none.vazby, none.predavky, none.shluky, none.synonyma], [[], [], [], []]);
  assert.equal(none.pozice, null);
  assert.equal("vedeni" in none, false);
  assert.deepEqual(mapFor(true, null).vedeni, { zahozeno: 0, bezPozice: [] });

  // nová situace a vyprázdněná po exportu: prázdná situace v mapě není
  const ex = mapExport();
  ex.situations.push(sit({ memberId: UM3, slot: 1, sourceId: "S-9-9" }));
  assert.equal(buildMapData(ex, MAP_INPUT, { canManage: false }).situace.length, 5, "prázdná situace mimo mapu");
  // neaktivní člen bez situací i jako cíl předávky
  const inactiveOnly: AnalysisPayload = { ...mapPayload(), predavky: [mapPayload().predavky[3]], shluky: [], vazby: [] };
  assert.equal(buildMapData(mapExport(), { payload: inactiveOnly, sourceExportedAt: EXPORTED }, { canManage: false }).predavky.length, 0);
  // potřeba bez předávek = nepokryto
  const needsOf = buildNeeds(d);
  assert.equal(needsOf.find((n) => n.potreba === "právník")?.state, "uncovered");

  // toCompetenceList
  assert.deepEqual(toCompetenceList({ a: 1 }), []);
  assert.deepEqual(toCompetenceList(null), []);
  assert.deepEqual(toCompetenceList([1, null, {}, [], "  ", { kompetence: 5 }]), []);
  assert.deepEqual(toCompetenceList(["  a  ", { kompetence: " b " }]), ["a", "b"]);
  assert.equal(toCompetenceList(["x".repeat(400)])[0].length, 300);
  assert.equal(toCompetenceList(Array.from({ length: 31 }, (_, i) => `k${i}`)).length, 30);
  ok("5. buildMapData: neaktivní člen pryč, id shodná s exportem, vazby, předávky, shluky a pozice podle 6.3, citace u změněné situace skryté, člen bez situací je prostě člen, bez analýzy, prázdná situace mimo, zahozeno pro vedení, toCompetenceList");
}

// ── 6. map-views: stav potřeby, slučování, souhrn, pozice, seznam, detail ──
{
  const p = (over: Partial<MapData["predavky"][number]>) => ({
    id: "x", situace: "s", potreba: "p", stav: "nepokryto" as const, jistota: null, zdroj: null, kompetence: null, zduvodneni: "", pokryje: null, ...over,
  });
  assert.equal(needStateOf([]), "uncovered");
  assert.equal(needStateOf([p({})]), "uncovered");
  assert.equal(needStateOf([p({ stav: "nejasne" })]), "unclear");
  assert.equal(needStateOf([p({ stav: "pokryto_mimo_chapter" })]), "outside");
  assert.equal(needStateOf([p({ stav: "pokryto", jistota: 1, pokryje: UM1 })]), "marginal");
  assert.equal(needStateOf([p({ stav: "pokryto", jistota: 2, pokryje: UM1 })]), "covered");
  assert.equal(needStateOf([p({ stav: "pokryto", jistota: null, pokryje: UM1 })]), "marginal", "jistota null není silná (původní mapa: (jistota or 0) >= 2)");
  assert.equal(needStateOf([p({ stav: "pokryto", jistota: null, pokryje: UM1 }), p({ stav: "pokryto", jistota: 2, pokryje: UM2 })]), "covered");
  assert.equal(needStateOf([p({ stav: "pokryto", jistota: 3, pokryje: null })]), "uncovered", "pokryto bez člena není pokryto");
  assert.equal(needStateOf([p({ stav: "nejasne" }), p({ stav: "pokryto", jistota: 1, pokryje: UM1 }), p({ stav: "pokryto", jistota: 3, pokryje: UM2 })]), "covered", "nejsilnější stav vyhrává");
  assert.equal(needStateOf([p({ stav: "nejasne" }), p({ stav: "pokryto_mimo_chapter" })]), "outside");

  // normalizace a klíč se synonymy
  assert.equal(normalizeNeedText("  Mzdy a Účetnictví. "), "mzdy a ucetnictvi");
  assert.equal(needTextKey("Účetnictví", [["mzdy", "účetnictví"]]), "mzdy");
  assert.equal(needTextKey("Daně", [["mzdy", "účetnictví"]]), "dane");
  assert.equal(needTextKey("__proto__", []), "__proto__");

  const d = mapFor(true);
  const needs = buildNeeds(d);
  assert.equal(needs.length, 7);
  const byText = (t: string) => needs.find((n) => n.potreba === t);
  assert.equal(byText("web")?.state, "covered");
  assert.deepEqual(byText("web")?.covers.map((m) => m.memberId), [UM2]);
  assert.equal(byText("marketing")?.state, "marginal");
  assert.equal(byText("překlady")?.state, "outside");
  assert.equal(byText("daně")?.state, "unclear");

  const sum = buildSummary(d);
  assert.deepEqual(sum.counts, {
    situace: 5, vazby: 2, predavky: 6, shluky: 2, potreby: 7,
    byState: { covered: 1, marginal: 1, outside: 1, unclear: 1, uncovered: 3 },
  });
  assert.deepEqual(sum.clusters.map((x) => x.id), ["K3", "K1"], "nejsilnější shluk první");
  assert.deepEqual(sum.uncovered.map((g) => [g.text, g.count, g.situace.length]), [["mzdy", 2, 2], ["právník", 1, 1]], "mzdy a Mzdy. se sloučí normalizací");
  const syn = buildSummary({ ...d, predavky: [...d.predavky, { ...d.predavky[1], id: "Pz", potreba: "Účetnictví" }] });
  assert.equal(syn.uncovered[0].count, 3, "synonymum se sloučí do první skupiny");

  // pozice
  const areas = buildPositions(d);
  assert.deepEqual(areas.map((a) => [a.nazev, a.pozice.map((x) => x.id)]), [["Oblast", ["p1", "p2"]], [null, ["p4"]]], "prázdná oblast pryč, neznámá oblast zvlášť");
  assert.equal(areas[0].pozice[0].copyText, "Účetní\n- mzdy");
  assert.equal(areas[0].pozice[0].needs[0].author?.memberId, UM2);
  assert.equal(positionCopyText("Pozice", ["a", "A.", "b"]), "Pozice\n- a\n- b");
  assert.ok(!areas.flatMap((a) => a.pozice).some((x) => x.copyText.includes("Karel")), "text do schránky bez jmen členů");
  assert.deepEqual(buildPositions(mapFor(false, null)), []);

  // seznam
  const all = buildList(d, { query: "", clusterId: null });
  assert.deepEqual(all.map((g) => [g.member.memberId, g.situations.map((x) => x.slot)]), [[UM1, [1, 2, 3]], [UM2, [1, 2]]], "jen členové se situacemi, řazeno");
  assert.deepEqual(buildList(d, { query: "EVA", clusterId: null }).map((g) => g.member.memberId), [UM1]);
  assert.deepEqual(buildList(d, { query: "zkouska", clusterId: null }).map((g) => g.member.memberId), [UM2], "bez diakritiky");
  assert.deepEqual(buildList(d, { query: "", clusterId: "K1" }).map((g) => g.situations.length), [1, 1]);
  assert.deepEqual(buildList(d, { query: "", clusterId: "neexistuje" }).length, 2, "neznámý shluk filtr nezapne");
  assert.deepEqual(buildList(d, { query: "nikdo", clusterId: null }), []);

  // detail situace
  const sd = situationDetail(d, "s1");
  assert.ok(sd);
  assert.equal(sd?.href, `/situace/${UM1}?s=1`);
  assert.deepEqual(sd?.vazby.map((v) => [v.vazba.id, v.other.id, v.ownQuote, v.otherQuote]), [["V1", "s4", "citace od V1", "citace do V1"]]);
  assert.deepEqual(sd?.needs.map((n) => n.potreba), ["web", "daně"]);
  assert.deepEqual(sd?.shluky.map((x) => x.id), ["K1", "K3"]);
  const sd2 = situationDetail(d, "s4");
  assert.deepEqual(sd2?.vazby.map((v) => [v.vazba.id, v.ownQuote === "" && v.otherQuote === ""]), [["V1", false], ["V2", true]]);
  assert.equal(sd2?.vazby[0].ownQuote, "citace do V1", "vlastní citace podle konce vazby");
  assert.equal(situationDetail(d, "S-4-1"), null, "neaktivní situace detail nemá");
  assert.equal(situationDetail(d, "__proto__"), null);
  // detail člena
  const md = memberDetail(d, UM2);
  assert.deepEqual(md?.sends.map((x) => x.predavka.id), ["P3", "P4", "P6", "P7"]);
  assert.equal(md?.sends.find((x) => x.predavka.id === "P6")?.other?.memberId, UM1);
  assert.equal(md?.sends.find((x) => x.predavka.id === "P3")?.other, null);
  assert.deepEqual(md?.receives.map((x) => [x.predavka.id, x.other?.memberId]), [["P1", UM1]]);
  assert.equal(memberDetail(d, UM3), null, "člen bez situace a bez předávky v mapě není");
  assert.equal(memberDetail(d, UM4), null, "neaktivní člen detail nemá");
  // detail shluku
  assert.deepEqual(clusterDetail(d, "K1")?.situations.map((x) => x.situation.id), ["s1", "s4"]);
  assert.equal(clusterDetail(d, "K2"), null);
  // odkaz jen z uuid a slotu 1 až 3
  assert.equal(situationHref(UM1, 3), `/situace/${UM1}?s=3`);
  assert.equal(situationHref(UM1, 4), null);
  assert.equal(situationHref(UM1, 0), null);
  assert.equal(situationHref("../../x", 1), null);
  assert.equal(situationHref(`${UM1}?x=1`, 1), null);
  ok("6. map-views: stav potřeby (5 stavů a priority), normalizace a synonyma, souhrn, pozice po oblastech, text do schránky, seznam s filtry, detail situace, člena a shluku, odkaz jen z uuid a slotu");
}

// ── 6b. buildGraphData (arch 9.4): whitelist klíčů, filtry, předávky po dvojicích ──
{
  const d = mapFor(true);
  const nodeKeys = new Set<string>(GRAPH_KEYS);
  const checkGraph = (g: GraphData, name: string) => {
    for (const x of [...g.nodes, ...g.edges]) {
      for (const k of Object.keys(x)) assert.ok(nodeKeys.has(k), `${name}: klíč ${k} mimo whitelist`);
      assert.ok(!("title" in x) && !("image" in x) && !("font" in x), `${name}: bez title, image, font`);
      assert.ok(!Object.values(x).some((v) => v === undefined), `${name}: žádná undefined hodnota`);
    }
    for (const nd of g.nodes) assert.equal(typeof nd.label, "string", `${name}: label je řetězec`);
    assert.equal(new Set(g.nodes.map((x) => x.id)).size, g.nodes.length, `${name}: unikátní id uzlů`);
    assert.equal(new Set(g.edges.map((x) => x.id)).size, g.edges.length, `${name}: unikátní id hran`);
    const ids = new Set(g.nodes.map((x) => x.id));
    for (const e of g.edges) assert.ok(ids.has(e.from) && ids.has(e.to), `${name}: hrana vede mezi uzly grafu`);
  };

  // Situace
  const g = buildGraphData(d, "situations", DEFAULT_GRAPH_FILTERS);
  checkGraph(g, "situace");
  assert.deepEqual(g.nodes.map((x) => x.id), d.situace.map((s) => s.id), "uzly v pořadí situací");
  assert.equal(g.nodes.length, d.situace.length, "všechny aktivní situace, i bez hrany");
  assert.equal(g.edges.length, 2, "V1 a V2, vazby na neaktivní nebo smazané situace nejsou");
  const node = (id: string) => g.nodes.find((x) => x.id === id);
  assert.equal(node("s1")?.group, "c0", "první shluk v pořadí");
  assert.equal(node("s1")?.color.background, clusterColor(0));
  assert.equal(node("s5")?.group, "c1");
  assert.equal(node("s5")?.color.background, clusterColor(1));
  const noCluster = d.situace.find((s) => !d.shluky.some((sh) => sh.situace.includes(s.id)));
  assert.ok(noCluster);
  assert.equal(node(noCluster!.id)?.group, "none");
  assert.equal(g.edges[0].dashes, false, "doloženo je plná čára");
  assert.equal(g.edges[0].width, 2.5, "síla 2");
  // XSS text jen jako řetězec beze změny (kreslí ho canvas)
  const xssFlat = XSS.replace(/\s+/g, " ");
  assert.equal(node("s5")?.label, `${[...xssFlat].slice(0, 31).join("")}…`, "řádkový oddělovač U+2028 se v popisku změní na mezeru, zbytek beze změny");
  assert.ok(g.nodes.every((x) => [...x.label].length <= 32));

  // filtry
  const hyp: MapData = { ...d, vazby: d.vazby.map((v, i) => (i === 1 ? { ...v, doklad: "hypoteza" as const, typ: "C" as const, sila: 3 as const } : v)) };
  const h1 = buildGraphData(hyp, "situations", DEFAULT_GRAPH_FILTERS);
  assert.deepEqual(h1.edges.map((e) => [e.dashes, e.width]), [[false, 2.5], [true, 5]]);
  assert.equal(buildGraphData(hyp, "situations", { ...DEFAULT_GRAPH_FILTERS, onlyDocumented: true }).edges.length, 1, "jen doložené");
  assert.equal(buildGraphData(hyp, "situations", { ...DEFAULT_GRAPH_FILTERS, types: ["C"] }).edges.length, 1, "jen typ C");
  assert.equal(buildGraphData(hyp, "situations", { ...DEFAULT_GRAPH_FILTERS, types: [] }).edges.length, 0, "žádný typ");
  assert.equal(buildGraphData(hyp, "situations", { ...DEFAULT_GRAPH_FILTERS, types: [] }).nodes.length, d.situace.length, "uzly zůstanou");
  const byCluster = buildGraphData(d, "situations", { ...DEFAULT_GRAPH_FILTERS, clusterId: "K1" });
  assert.deepEqual(byCluster.nodes.map((x) => x.id), ["s1", "s4"], "shluk K1 bez neaktivní situace");
  assert.deepEqual(byCluster.edges.length, 1);
  assert.equal(buildGraphData(d, "situations", { ...DEFAULT_GRAPH_FILTERS, clusterId: "neexistuje" }).nodes.length, d.situace.length, "neznámý shluk filtr nezapne");
  const byMember = buildGraphData(d, "situations", { ...DEFAULT_GRAPH_FILTERS, memberId: UM1 });
  checkGraph(byMember, "člen");
  assert.ok(byMember.nodes.some((x) => x.id === "s4"), "soused situace člena je v grafu");
  assert.ok(!byMember.nodes.some((x) => x.id === "s5"), "situace bez vazby na člena ne");
  assert.equal(buildGraphData(d, "situations", { ...DEFAULT_GRAPH_FILTERS, memberId: "__proto__" }).nodes.length, 0);
  // legenda: barvy shluků se opakují jen po vyčerpání tabulky
  assert.equal(clusterColor(CLUSTER_COLORS.length), clusterColor(0));
  assert.equal(clusterColor(-1), clusterColor(CLUSTER_COLORS.length - 1));

  // Předávky: dvojice, nikdo, bez vlastních předávek, jen členové s hranou
  const hv = buildGraphData(d, "handovers", DEFAULT_GRAPH_FILTERS);
  checkGraph(hv, "předávky");
  const pair = (from: string, to: string) => hv.edges.find((e) => e.from === from && e.to === to);
  assert.equal(pair(UM1, UM2)?.value, 1, "P1: Eva posílá Karlovi");
  assert.equal(pair(UM1, UM2)?.dashes, false, "silná předávka plná čára");
  assert.equal(pair(UM2, UM1)?.value, 1, "P6: Karel posílá Evě (okrajově)");
  assert.equal(pair(UM2, UM1)?.dashes, true, "okrajová čárkovaně");
  assert.equal(pair(UM2, NOBODY_NODE_ID)?.value, 3, "P3, P4, P7 jdou na nikdo");
  assert.equal(pair(UM2, NOBODY_NODE_ID)?.label, "3", "počet na hraně");
  assert.equal(pair(UM1, UM2)?.label, undefined, "jednička bez čísla");
  assert.equal(pair(UM1, NOBODY_NODE_ID)?.value, 1, "P8");
  assert.ok(!hv.nodes.some((x) => x.id === UM3 || x.id === UM4), "člen bez hrany a neaktivní člen v grafu nejsou");
  assert.equal(hv.nodes.find((x) => x.id === NOBODY_NODE_ID)?.label, MAP_TEXTS.needNobody);
  assert.equal(hv.edges.filter((e) => e.from === e.to).length, 0);
  assert.equal(hv.edges.length, 4);
  // všichni členové vypadají stejně (rozhodnutí Toma 2. 12.)
  const memberNodes = hv.nodes.filter((x) => x.id !== NOBODY_NODE_ID);
  assert.equal(new Set(memberNodes.map((x) => JSON.stringify([x.shape, x.group, x.color]))).size, 1, "členové bez odlišení");
  // filtr člena a shluku
  const hvMember = buildGraphData(d, "handovers", { ...DEFAULT_GRAPH_FILTERS, memberId: UM1 });
  assert.ok(hvMember.edges.every((e) => e.from === UM1 || e.to === UM1));
  assert.equal(hvMember.edges.length, 3);
  const hvCluster = buildGraphData(d, "handovers", { ...DEFAULT_GRAPH_FILTERS, clusterId: "K1" });
  assert.deepEqual(hvCluster.edges.map((e) => [e.from, e.to, e.value]).sort(), [[UM1, NOBODY_NODE_ID, 1], [UM1, UM2, 1], [UM2, NOBODY_NODE_ID, 1], [UM2, UM1, 1]].sort());
  assert.deepEqual(buildGraphData(mapFor(false, null), "handovers", DEFAULT_GRAPH_FILTERS), { nodes: [], edges: [] }, "bez analýzy prázdný graf");
  // vlastní předávka se nepočítá
  const selfData: MapData = { ...d, predavky: [{ ...d.predavky[0], pokryje: UM1 }] };
  assert.deepEqual(buildGraphData(selfData, "handovers", DEFAULT_GRAPH_FILTERS), { nodes: [], edges: [] });
  // texty grafu bez em dash a ve smyšlených datech žádný únik e-mailu a skrytých polí
  const dump = JSON.stringify([g, hv]);
  for (const bad of [LEAK.inactiveName, LEAK.inactiveCompany, LEAK.sourceName, LEAK.named, LEAK.competenceEmail, LEAK.origQ1]) {
    assert.ok(!dump.includes(bad), `v grafu není ${bad}`);
  }
  ok("6b. buildGraphData: whitelist klíčů bez title, image a font, label jen řetězec, filtry typ, doloženo, člen a shluk, barva podle shluku, předávky po dvojicích s počtem, uzel nikdo, bez vlastních předávek, členové bez hrany pryč a všichni stejní");
}

// ── 7. únik: hodnoty na smyšlených datech, výčty klíčů, escapování (LL-025) ──
{
  const keysOf = (o: object) => Object.keys(o).sort();
  const want = (a: readonly string[]) => [...a].sort();
  const forbiddenValues = [
    LEAK.sourceName, LEAK.origQ1, LEAK.named, LEAK.verifyReason, LEAK.noPosition, LEAK.secretSrc, "secret-src2",
    LEAK.competenceEmail, LEAK.inactiveName, LEAK.inactiveCompany, LEAK.inactiveField, LEAK.inactiveCompetence,
    LEAK.inactiveTitle, good().sha256, "k_overeni", "jmenovani_clenove", "upraveno", "sourceName",
  ];
  for (const canManage of [false, true]) {
    const d = mapFor(canManage);
    const text = JSON.stringify(d);
    for (const v of forbiddenValues) {
      if (canManage && v === LEAK.noPosition) continue; // bez_pozice smí jen vedení
      assert.ok(!text.includes(v), `canManage ${canManage}: v DTO je ${v}`);
    }
    assert.ok(!/@/.test(text), "žádný e-mail ani zavináč");
    assert.ok(!/vyplnil/i.test(text), "žádné vyplnil_formular");
    // výčet klíčů
    assert.deepEqual(keysOf(d), want(canManage ? MAP_DTO_KEYS.rootManage : MAP_DTO_KEYS.root));
    for (const s of d.situace) {
      assert.deepEqual(keysOf(s), want(MAP_DTO_KEYS.situace));
      for (const i of s.items) assert.deepEqual(keysOf(i), want(MAP_DTO_KEYS.item));
    }
    for (const m of d.clenove) assert.deepEqual(keysOf(m), want(MAP_DTO_KEYS.clen));
    for (const v of d.vazby) assert.deepEqual(keysOf(v), want(MAP_DTO_KEYS.vazba));
    for (const x of d.predavky) assert.deepEqual(keysOf(x), want(MAP_DTO_KEYS.predavka));
    for (const x of d.shluky) assert.deepEqual(keysOf(x), want(MAP_DTO_KEYS.shluk));
    assert.deepEqual(keysOf(d.pozice ?? {}), want(MAP_DTO_KEYS.pozice));
    for (const x of d.pozice?.pozice ?? []) assert.deepEqual(keysOf(x), want(MAP_DTO_KEYS.poziceItem));
    assert.deepEqual(keysOf(d.analyza ?? {}), want(MAP_DTO_KEYS.analyza));
    if (canManage) assert.deepEqual(keysOf(d.vedeni ?? {}), want(MAP_DTO_KEYS.vedeni));
    else assert.ok(!("vedeni" in d) && !text.includes('"vedeni"'), "bez práva klíč vedeni v objektu není");
    // všichni členové mají stejný tvar, nic neodlišuje člena bez situací
    assert.equal(new Set(d.clenove.map((m) => keysOf(m).join())).size, 1);
    // M-1: id situací jsou neprůhledná, žádné S-N, S-n-n ani fragment uuid
    assert.ok(d.situace.every((x) => /^s[1-9][0-9]*$/.test(x.id)), "id situací jsou s<číslo>");
    assert.ok(!/S-N|S-\d+-[123]|S-GONE/.test(text), "v DTO není původní id situace");
    // uuid členů jsou v DTO jen jako memberId (a v pokryje), nikdy uvnitř jiného řetězce
    const uuidHits = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? [];
    const memberIds = new Set([UM1, UM2]);
    assert.ok(uuidHits.every((u) => memberIds.has(u)), "jediná uuid v DTO jsou členové se situací nebo předávkou");
    const sidSet = new Set(d.situace.map((x) => x.id));
    assert.ok(d.vazby.every((v) => sidSet.has(v.od) && sidSet.has(v.do)), "vazby ukazují na opaque id");
    assert.ok(d.predavky.every((p) => sidSet.has(p.situace)), "předávky ukazují na opaque id");
    assert.ok(d.shluky.every((x) => x.situace.every((s) => sidSet.has(s))), "shluky ukazují na opaque id");
    assert.ok((d.pozice?.pozice ?? []).every((x) => x.potreby.every((n) => sidSet.has(n.situace))), "pozice ukazují na opaque id");
    assert.ok((d.vedeni?.bezPozice ?? []).every((b) => sidSet.has(b.situace)), "bez pozice ukazuje na opaque id");
    // text s <script>, </script>, U+2028 a uvozovkami projde beze změny jako řetězec
    assert.equal(d.situace.find((x) => x.id === "s5")?.title, XSS);
    assert.equal((JSON.parse(text) as MapData).situace.find((x) => x.id === "s5")?.title, XSS);
  }
  // vedení: bez_pozice je, zbytek zakázaných hodnot ne
  const m = JSON.stringify(mapFor(true));
  assert.ok(m.includes(LEAK.noPosition) && m.includes('"vedeni"'));
  // bez analýzy také nic neuniká
  const bare = JSON.stringify(mapFor(false, null));
  for (const v of forbiddenValues) assert.ok(!bare.includes(v), `bez analýzy: ${v}`);
  ok("7. únik: žádná z 18 zakázaných hodnot (jméno, firma, obor, kompetence neaktivního, sourceName, original, jmenovani_clenove, k_overeni_duvod, sha256, e-mail) v DTO, výčet klíčů každé části odpovídá 8.1, vedeni jen s canManage a bez_pozice jen pro vedení, text se <script> a U+2028 beze změny");
}

// ── Mapa nesmí ukazovat, kdo chyběl nebo nevyplnil (rozhodnutí Toma 2. 12.) ──
{
  const walkAll = (dir: string): string[] =>
    existsSync(path.join(ROOT, dir))
      ? readdirSync(path.join(ROOT, dir)).flatMap((f) => {
          const rel = `${dir}/${f}`;
          return statSync(path.join(ROOT, rel)).isDirectory() ? walkAll(rel) : [rel];
        })
      : [];
  const files = [
    ...readdirSync(path.join(ROOT, "lib/situations")).filter((f) => /^map-.*\.ts$/.test(f)).map((f) => `lib/situations/${f}`),
    ...walkAll("components/situation-map"),
    ...walkAll("app/(app)/situace/mapa"),
  ];
  assert.ok(files.length >= 12);
  const re = /vyplnil|chyběl|chyběj|nevyplnil|neodevzdal|bez formulář|22\.\s?10\./i;
  for (const f of files) {
    const src = read(f);
    assert.ok(!re.test(src), `${f}: údaj o chybějících nebo vyplnění formuláře`);
  }
  // DTO i texty jako hodnoty
  for (const v of Object.values({ ...MAP_TEXTS, ...VIEW_TEXTS })) assert.ok(!re.test(v), `text: ${v}`);
  assert.ok(!re.test(JSON.stringify(MAP_DTO_KEYS)));
  ok("Bez údajů o chybějících: ve zdrojích mapy, DTO ani textech není vyplnil_formular, chyběl, nevyplnil ani 22. 10.");
}

// ── 9. texty a konstanty štítků (gate změny 3 a 4) ──
{
  assert.deepEqual(TYPE_LABEL, { A: "stejná potřeba", B: "společná obava", C: "společný cíl", D: "příčina a důsledek", E: "jedno navazuje na druhé" });
  assert.deepEqual(TYPE_HELP, {
    A: "klienti řeší obdobný problém",
    B: "obava je výslovně v obou situacích",
    C: "různé problémy, podobný výsledek",
    D: "jedna situace vyvolává nebo zesiluje druhou",
    E: "vyřešení jedné je předpoklad pro druhou",
  });
  assert.deepEqual(SILA_TXT, { 1: "slabá", 2: "střední", 3: "silná" });
  assert.deepEqual(JIST_TXT, { 1: "hodí se částečně (náš odhad)", 2: "hodí se dobře", 3: "hodí se dobře" });
  assert.equal(MAP_TEXTS.overviewLink, "Mapa situací");
  assert.equal(MAP_TEXTS.uploadLink, "Nahrát analýzu pro mapu");
  assert.equal(MAP_TEXTS.mapTitle, "Mapa situací");
  assert.equal(MAP_TEXTS.uploadTitle, "Analýza pro mapu");
  assert.deepEqual(
    [MAP_TEXTS.tabList, MAP_TEXTS.tabSituations, MAP_TEXTS.tabHandovers, MAP_TEXTS.tabSummary, MAP_TEXTS.tabPositions],
    ["Seznam", "Situace", "Předávky", "Souhrn", "Hledané pozice"]
  );
  assert.equal(MAP_TEXTS.noAnalysis, "Vazby mezi situacemi zatím nejsou nahrané.");
  assert.equal(MAP_TEXTS.labelChanged, "změněno od analýzy");
  assert.equal(MAP_TEXTS.labelNew, "zatím bez analýzy");
  assert.deepEqual(
    [MAP_TEXTS.needCovered, MAP_TEXTS.needMarginal, MAP_TEXTS.needOutside, MAP_TEXTS.needUnclear, MAP_TEXTS.needUncovered, MAP_TEXTS.needNobody],
    ["pokryto", "okrajově", "mimo chapter", "nejasné", "nepokryto", "nikdo"]
  );
  assert.equal(MAP_TEXTS.openSituation, "Otevřít situaci");
  assert.equal(MAP_TEXTS.copyText, "Zkopírovat text");
  assert.equal(MAP_TEXTS.copied, "Zkopírováno");
  assert.equal(MAP_TEXTS.emptyField, "–");
  assert.equal(MAP_TEXTS.check, "Zkontrolovat");
  assert.equal(MAP_TEXTS.save, "Uložit analýzu");
  assert.equal(MAP_TEXTS.removeLatest, "Odebrat poslední analýzu");
  assert.equal(MAP_TEXTS.denied, "Na tuhle akci nemáš oprávnění.");
  assert.equal(MAP_TEXTS.alreadyUploaded, "Tahle analýza už je nahraná.");
  assert.equal(MAP_TEXTS.filesChanged, "Soubory se od náhledu změnily. Nahraj je znovu.");
  assert.equal(MAP_TEXTS.tooBigTotal, "Soubory jsou dohromady moc velké, nejvýš 900 kB.");
  assert.equal(MAP_TEXTS.alreadyRemoved, "Tahle verze už byla odebrána.");
  // hláška o oprávnění je stejná jako v Burze
  assert.ok(read("lib/burza/rules.ts").includes(`"${MAP_TEXTS.denied}"`));
  // řádek nad mapou: nulové části se vynechají
  const b = { datum: "2. 12. 2026", pokryto: 58, celkem: 60, zmeneno: 0, nove: 0 };
  assert.equal(analysisBannerText(b), "Analýza z 2. 12. 2026 zahrnuje 58 z 60 situací.");
  assert.equal(
    analysisBannerText({ ...b, zmeneno: 3, nove: 2 }),
    "Analýza z 2. 12. 2026 zahrnuje 58 z 60 situací. Změněné od té doby: 3. Nové: 2."
  );
  assert.equal(analysisBannerText({ ...b, nove: 2 }), "Analýza z 2. 12. 2026 zahrnuje 58 z 60 situací. Nové: 2.");
  assert.equal(droppedLinksText(4), "Odkazy na situace nebo členy, kteří v aplikaci už nejsou: 4.");
  assert.equal(czechDate("2026-12-02T10:00:00.000Z"), "2. 12. 2026");
  assert.equal(czechDate("nesmysl"), "");
  assert.deepEqual(DOKLAD_TXT, { dolozeno: "doloženo", hypoteza: "hypotéza" });
  assert.deepEqual(ITEM_KIND_TXT, { trait: "Vlastnosti klienta", need: "Potřeby", fear: "Obavy", desire: "Touhy", related: "Související potřeby" });
  assert.equal(VIEW_TEXTS.close, "Zavřít");
  assert.equal(VIEW_TEXTS.allClusters, "Všechny shluky");
  assert.equal(VIEW_TEXTS.nothingFound, "Nic nenalezeno.");
  // popisky, které jmenuje nápověda, existují v UI a nápověda je jmenuje doslova
  const helpSrc = read("components/help/sections/MemberHelp.tsx") + read("components/help/sections/ModeratorHelp.tsx");
  for (const label of [
    MAP_TEXTS.overviewLink, MAP_TEXTS.uploadLink, MAP_TEXTS.uploadTitle, MAP_TEXTS.check, MAP_TEXTS.save,
    MAP_TEXTS.removeLatest, MAP_TEXTS.labelChanged, MAP_TEXTS.labelNew,
  ]) {
    assert.ok(helpSrc.includes(label), `nápověda jmenuje „${label}“`);
  }
  assert.ok(!helpSrc.includes("assemble.sh") && !helpSrc.includes("check_vztahy"), "nápověda nemluví o starém sestavení mapy");
  assert.ok(helpSrc.includes("přihlášené heslem") && helpSrc.includes("nahrajte novou analýzu"), "ModeratorHelp: heslo a nová analýza po deaktivaci nebo smazání");
  const uiSrc = read("components/situation-map/SituationMap.tsx") + read("components/situation-map/DetailPanel.tsx") + read("components/situation-map/ListView.tsx");
  for (const k of ["labelChanged", "labelNew", "tabList", "tabSummary", "tabPositions", "openSituation"]) {
    assert.ok(uiSrc.includes(`MAP_TEXTS.${k}`) || read("components/situation-map/PositionsView.tsx").includes(`MAP_TEXTS.${k}`), `UI používá ${k}`);
  }
  // odkazy v přehledu /situace: mapa pro každého, nahrání jen v bloku Pro vedení
  const ov = read("components/situations/SituationsOverview.tsx");
  assert.ok(ov.includes('href="/situace/mapa"') && ov.includes("MAP_TEXTS.overviewLink"));
  assert.ok(ov.indexOf("MAP_TEXTS.uploadLink") > ov.indexOf("{canManage && ("), "odkaz na nahrání jen pro situations.manage");
  assert.equal(UPLOAD_MAX_TOTAL_BYTES, 900_000);
  assert.equal(ANALYSIS_LIMITS.bytesTotal, UPLOAD_MAX_TOTAL_BYTES, "server a formulář mají stejný strop");
  // náhled: prázdné části se vynechají
  const lines = previewLines({
    exportedAtText: "2. 12. 2026",
    counts: { situace: 4, vazby: 1, predavky: 2, shluky: 1, pozice: 1, bezPozice: 1 },
    report: { total: 4, covered: 3, changed: 1, added: 1, missingCount: 0, droppedHandovers: 0, unmatchedNames: [], needsWithoutHandover: 0 },
  });
  assert.equal(lines.length, 2);
  const lines2 = previewLines({
    exportedAtText: "2. 12. 2026",
    counts: { situace: 4, vazby: 1, predavky: 2, shluky: 1, pozice: 1, bezPozice: 1 },
    report: { total: 4, covered: 3, changed: 1, added: 1, missingCount: 2, droppedHandovers: 1, unmatchedNames: ["Jméno"], needsWithoutHandover: 5 },
  });
  assert.equal(lines2.length, 5);
  ok("9. texty a konstanty štítků doslova podle gate, řádek nad mapou bez nulových částí, stejný strop 900 kB na serveru i ve formuláři");
}

// ── 9b. texty grafů (C3) ──
{
  const dashChar = String.fromCharCode(0x2014);
  for (const [k, v] of Object.entries(GRAPH_TEXTS)) {
    assert.ok(v.length > 0 && !v.includes(dashChar), `GRAPH_TEXTS.${k}`);
  }
  assert.equal(MAP_TEXTS.tabSituations, "Situace");
  assert.equal(MAP_TEXTS.tabHandovers, "Předávky");
  assert.equal(GRAPH_TEXTS.legendNobody.includes(MAP_TEXTS.needNobody), true);
  ok("9b. texty grafů bez em dash a štítek „nikdo“ z gate");
}

// ── 8. statika (soubory kroku C1) ──
{
  const walk = (dir: string): string[] =>
    existsSync(path.join(ROOT, dir))
      ? readdirSync(path.join(ROOT, dir)).flatMap((f) => {
          const rel = `${dir}/${f}`;
          return statSync(path.join(ROOT, rel)).isDirectory() ? walk(rel) : [rel];
        })
      : [];
  const mapFiles = [
    "lib/situations/analysis.ts",
    "lib/situations/map-texts.ts",
    ...readdirSync(path.join(ROOT, "lib/situations")).filter((f) => /^map-.*\.ts$/.test(f)).map((f) => `lib/situations/${f}`),
    "lib/db/queries/client-situation-analysis.ts",
    "actions/situation-analysis.ts",
    "scripts/migrate-iter-052-analyza.ts",
    ...walk("components/situation-map"),
    ...walk("app/(app)/situace/mapa"),
  ].filter((f, i, a) => a.indexOf(f) === i);
  assert.ok(mapFiles.length >= 8, "soubory kroku C1 nalezeny");

  const dash = String.fromCharCode(0x2014);
  const forbidden: [RegExp, string][] = [
    [/dangerouslySetInnerHTML/, "dangerouslySetInnerHTML"],
    [/innerHTML/, "innerHTML"],
    [/insertAdjacentHTML/, "insertAdjacentHTML"],
    [/document\.write/, "document.write"],
    [/\beval\s*\(/, "eval"],
    [/new Function/, "new Function"],
    [/setAttribute/, "setAttribute"],
    [/window\.open/, "window.open"],
    [/\blocation\s*=[^=]/, "location ="],
    [/javascript:/i, "javascript:"],
    [/db\.transaction/, "db.transaction"],
    [/permissions\.size/, "permissions.size"],
    [/body_a\.js/, "body_a.js"],
    [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/, "e-mail"],
    [/(?<![\d.])(?:\+?420 ?)?\d{3} ?\d{3} ?\d{3}(?![\d.])/, "telefon"],
    [/from\s+["'](?:\.\.\/){3,}/, "import z cesty mimo repo"],
    [/from\s+["']\/(?!\/)/, "import z absolutní cesty"],
  ];
  for (const f of mapFiles) {
    const src = read(f);
    assert.ok(!src.includes(dash), `${f}: em dash`);
    const c = code(f);
    for (const [re, name] of forbidden) assert.ok(!re.test(c), `${f}: zakázané ${name}`);
  }

  // obě (všechny) akce začínají requirePermission("situations.manage")
  const act = read("actions/situation-analysis.ts");
  assert.ok(act.startsWith('"use server";'));
  const exportedFns = [...act.matchAll(/export async function (\w+)\([^)]*\)[^{]*\{\n([^\n]*)/g)];
  assert.equal(exportedFns.length, 3, "preview, save, remove");
  for (const m of exportedFns) {
    assert.equal(m[2].trim(), 'const auth = await requirePermission("situations.manage");', `${m[1]}: první krok`);
  }
  assert.ok(!/export (const|let|function) /.test(act), "use server exportuje jen async funkce");
  // velikost se čte před arrayBuffer(), součet před čtením
  const rf = code("actions/situation-analysis.ts");
  assert.ok(rf.indexOf("file.size > maxBytes") < rf.indexOf("arrayBuffer()"), "file.size před arrayBuffer()");
  assert.ok(rf.indexOf("bytesTotal") < rf.indexOf('await readOne(formData, "situace"'), "součet před čtením souborů");
  // SQL pojistka v INSERT i DELETE
  const q = code("lib/db/queries/client-situation-analysis.ts");
  assert.equal((q.match(/actorHasPermissionSql\([^)]*"situations\.manage"\)/g) ?? []).length, 2, "pojistka v INSERT i DELETE");
  assert.ok(!/memberActiveSql\(/.test(q), "aktivitu řeší actorHasPermissionSql");
  // stránka nahrání: právo, bez práva přesměrování na mapu
  const page = read("app/(app)/situace/mapa/analyza/page.tsx");
  assert.ok(page.includes('requirePageSession({ permission: "situations.manage"'));
  assert.ok(page.includes('denyTo: "/situace/mapa"'));
  // žádný loading.tsx pod app/(app)/situace (LL-017)
  assert.deepEqual(walk("app/(app)/situace").filter((f) => f.endsWith("/loading.tsx")), []);
  // klientské komponenty berou z analysis.ts jen `import type`
  for (const f of walk("components/situation-map")) {
    const src = read(f);
    for (const m of src.matchAll(/import\s+(type\s+)?[^;]*?from\s+["']@\/lib\/situations\/analysis["']/g)) {
      assert.ok(m[1], `${f}: z analysis.ts jen import type`);
    }
    assert.ok(!/from\s+["']node:/.test(src), `${f}: žádný node:`);
  }
  // nová akce ani komponenty nejsou v components/situations/
  assert.ok(!readdirSync(path.join(ROOT, "components/situations")).some((f) => /Analysis|RemoveLatest/.test(f)));
  // schema.ts a ddl.ts: stejné názvy tabulky, CHECK a indexu
  const ddlSrc = read("lib/situations/ddl.ts");
  const schemaSrc = read("lib/db/schema.ts");
  for (const name of ["client_situation_analysis", "csa_sha", "csa_payload_object", "csa_payload_size", "csa_uploaded_at"]) {
    assert.ok(ddlSrc.includes(name), `ddl.ts: ${name}`);
    assert.ok(schemaSrc.includes(`"${name}"`), `schema.ts: ${name}`);
  }
  assert.ok(schemaSrc.includes("clientSituationAnalysis"));
  assert.ok(/uploaded_by[\s\S]{0,80}ON DELETE SET NULL/.test(ddlSrc));
  assert.ok(/uploadedBy[\s\S]{0,120}onDelete: "set null"/.test(schemaSrc.slice(schemaSrc.indexOf("clientSituationAnalysis"))));
  // výřez ddl.ts před doBlock bez `${` a `$$` (LL-006)
  const ddlCode = code("lib/situations/ddl.ts");
  assert.ok(!ddlCode.slice(0, ddlCode.indexOf("export function doBlock")).includes("${"), "DDL konstanty bez interpolace");
  assert.ok(!CLIENT_SITUATION_ANALYSIS_DDL.includes("$$") && !CLIENT_SITUATION_ANALYSIS_DDL.includes("${"));
  assert.ok(doBlock(CLIENT_SITUATION_ANALYSIS_DDL).includes("set_config('lock_timeout', '5s', true)"), "lock_timeout doslova");
  // migrace: host, lock_timeout doslova, bez transakce, mimo npm skripty
  const mig = read("scripts/migrate-iter-052-analyza.ts");
  assert.ok(mig.includes("EXPECT_DB_HOST") && mig.includes("assertApplyAllowed"));
  assert.ok(mig.includes("doBlock(CLIENT_SITUATION_ANALYSIS_DDL)"));
  const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string>; dependencies: Record<string, string> };
  assert.ok(!Object.values(pkg.scripts).some((s) => s.includes("migrate-iter-052")), "migrace není v npm skriptech");
  assert.equal(pkg.dependencies["vis-network"], "9.1.9", "vis-network přesně 9.1.9 bez ^");
  assert.ok(pkg.scripts["test:iter-052"].includes("test:iter-052-mapa") && pkg.scripts["test:iter-052"].includes("test:iter-052-sql"));
  // export: verze 3 a čas před čtením dat
  const route = code("app/api/situace/export/json/route.ts");
  assert.ok(route.indexOf("const now = new Date()") !== -1 && route.indexOf("const now = new Date()") < route.indexOf("await getExportData()"));
  assert.ok(!route.includes("buildSituaceJson(data, new Date())"));
  // ── C2: model, stránka mapy, komponenty ──
  const modelFiles = ["lib/situations/map-model.ts", "lib/situations/map-views.ts", "lib/situations/map-dto.ts"];
  for (const f of modelFiles) {
    const c = code(f);
    assert.ok(!/\{\s*\.\.\./.test(c) && !/Object\.assign/.test(c), `${f}: žádný spread ani Object.assign nad vstupem (whitelist)`);
    assert.ok(!/from\s+["']node:/.test(c), `${f}: bez node:`);
    assert.ok(!/from\s+["']@\/lib\/db|from\s+["']drizzle|from\s+["']next|from\s+["']react/.test(c), `${f}: čistý modul`);
  }
  // klientský kód nesmí táhnout server (node:crypto přes analysis.ts)
  for (const f of ["lib/situations/map-views.ts", "lib/situations/map-dto.ts"]) {
    for (const m of read(f).matchAll(/import\s+(type\s+)?[^;]*?from\s+["'](\.\/analysis|\.\/map-model)["']/g)) {
      assert.ok(m[1], `${f}: z ${m[2]} jen import type`);
    }
  }
  const compFiles = walk("components/situation-map");
  for (const f of compFiles) {
    const src = read(f);
    assert.ok(!/from\s+["']@\/lib\/situations\/map-model["']/.test(src), `${f}: map-model je jen pro server`);
    assert.ok(!/\btitle\s*=/.test(code(f)), `${f}: žádný atribut title (DOM tooltip z dat)`);
    for (const m of code(f).matchAll(/href=\{([^}]*)\}/g)) assert.equal(m[1].trim(), "d.href", `${f}: href jen z situationHref`);
  }
  assert.equal((read("lib/situations/map-views.ts").match(/\/situace\/\$\{/g) ?? []).length, 1, "odkaz na situaci se skládá na jednom místě");
  // stránka mapy: každý přihlášený, bez práva, vedeni jen přes canManage, DTO z buildMapData
  const mapPage = read("app/(app)/situace/mapa/page.tsx");
  assert.ok(mapPage.includes("await requirePageSession();") && !/requirePageSession\(\{/.test(mapPage), "stránka mapy bez práva");
  assert.ok(mapPage.includes('const canManage = can(session, "situations.manage");') && mapPage.includes("{ canManage }"));
  assert.ok(mapPage.includes("buildMapData(") && mapPage.includes("<SituationMap data={data} />"), "do komponenty jde jen DTO");
  assert.ok(!/<SituationMap[^>]*exportData/.test(mapPage), "surová data exportu do komponenty nejdou");
  assert.ok(!mapPage.includes("\"use client\""), "stránka je serverová");
  // ── C3: grafy ──
  const canvas = read("components/situation-map/NetworkCanvas.tsx");
  const canvasCode = code("components/situation-map/NetworkCanvas.tsx");
  assert.ok(canvas.startsWith('"use client";'), "NetworkCanvas je klientská komponenta");
  assert.ok(/from\s+["']vis-network\/standalone["']/.test(canvasCode), "import vis-network/standalone");
  assert.ok(!/\btitle\b\s*:/.test(canvasCode), "NetworkCanvas: žádné title v datech ani volbách");
  assert.ok(!/\bmulti\b/.test(canvasCode), "NetworkCanvas: font.multi se nezapíná");
  assert.ok(!/\bimage\b|\bimages\b|\bhtml\b/i.test(canvasCode.replace(/aria-label/g, "")), "NetworkCanvas: bez image a html");
  assert.ok(/network\.destroy\(\)/.test(canvasCode), "úklid sítě v efektu");
  assert.ok(/stabilization/.test(canvasCode) && /iterations:\s*500/.test(canvasCode) && /randomSeed/.test(canvasCode));
  assert.ok(canvasCode.includes("{ nodes, edges }"), "uzly a hrany jdou jako prostá pole, ne DataSet");
  assert.ok(!/DataSet/.test(canvasCode), "bez DataSet (typově neprošel)");
  // vis-network se načítá jen přes dynamic s ssr:false v souboru s "use client"
  const gv = read("components/situation-map/GraphView.tsx");
  assert.ok(gv.startsWith('"use client";') && /dynamic\(/.test(gv) && /ssr:\s*false/.test(gv), "dynamic ssr:false v klientském souboru");
  for (const f of compFiles) {
    const src = read(f);
    const imp = /^import[^;]*from\s+["']vis-network/m.test(src);
    assert.equal(imp, f === "components/situation-map/NetworkCanvas.tsx", `${f}: vis-network jen v NetworkCanvas`);
    if (f !== "components/situation-map/NetworkCanvas.tsx") {
      assert.ok(!/import\s+\{[^}]*NetworkCanvas[^}]*\}\s+from/.test(src), `${f}: NetworkCanvas jen přes dynamic`);
    }
  }
  const page2 = read("app/(app)/situace/mapa/page.tsx");
  assert.ok(!/vis-network|NetworkCanvas/.test(page2), "serverová stránka graf neimportuje");
  // uzly a hrany pro NetworkCanvas jen z buildGraphData
  assert.ok(gv.includes("buildGraphData("), "GraphView bere data z buildGraphData");
  assert.ok(/from\s+["']@\/lib\/situations\/map-graph["']/.test(gv));
  // map-graph: čistý modul, jen import type a čisté moduly
  const mg = code("lib/situations/map-graph.ts");
  assert.ok(!/from\s+["']node:|from\s+["']react|from\s+["']next|from\s+["']@\/lib\/db|from\s+["']\.\/map-model|from\s+["']\.\/analysis/.test(mg.replace(/import type[^;]*;/g, "")), "map-graph je čistý");
  assert.ok(!/\btitle\b\s*:/.test(mg) && !/\bfont\b\s*:/.test(mg) && !/\bimage\b\s*:/.test(mg), "map-graph nevyrábí title, font ani image");
  assert.ok(!/\{\s*\.\.\./.test(mg), "map-graph bez spreadu");
  // záložky v SituationMap: grafy jen s analýzou
  const sm = read("components/situation-map/SituationMap.tsx");
  assert.ok(sm.includes("tabSituations") && sm.includes("tabHandovers") && /hasAnalysis\s*\?/.test(sm), "záložky grafů jen s analýzou");
  ok("8. statika kroků C1 až C3: model bez spreadu a bez Node API, klient nebere map-model ani analysis.ts jinak než type, href jen z situationHref, stránka mapy bez práva a jen s DTO, vis-network jen v NetworkCanvas přes dynamic ssr:false, bez title a multi, map-graph čistý, zákazy (XSS, eval, transakce, e-mail, telefon, em dash, body_a.js), akce začínají requirePermission, pojistka v SQL, stránka nahrání, bez loading.tsx, import type, schema.ts shodné s ddl.ts, migrace mimo npm, vis-network 9.1.9, čas exportu před čtením");
}

// ── 10. T-005d: opravy z review a security ──
{
  // M-1: id ve volném textu se přepíšou na neprůhledná, neznámá zmizí
  const d = mapFor(true);
  const withIds: AnalysisPayload = mapPayload();
  withIds.vazby[0].vysvetleni = "souvisí s S-2-1 a S-Naaaaaaaa-3, ne s S-77-1 nebo S-Nffffffff-2";
  const dd = buildMapData(mapExport(), { payload: withIds, sourceExportedAt: EXPORTED }, { canManage: false });
  assert.equal(dd.vazby[0].vysvetleni, "souvisí s s4 a s3, ne s situace nebo situace");
  assert.equal(scrubSituationIds("S-1-1", new Map([["S-1-1", "s1"]])), "s1");
  assert.equal(scrubSituationIds("bez id", new Map()), "bez id");
  // pořadí neprůhledných id je stabilní (člen, slot) a nezávisí na analýze
  assert.deepEqual(mapFor(false, null).situace.map((x) => x.id), d.situace.map((x) => x.id));
  assert.deepEqual(
    d.situace.map((x) => [x.id, x.memberId, x.slot]),
    [["s1", UM1, 1], ["s2", UM1, 2], ["s3", UM1, 3], ["s4", UM2, 1], ["s5", UM2, 2]]
  );
  // stav (changed) se počítá podle původních id: S-1-2 je změněná i po přemapování
  assert.equal(d.situace.find((x) => x.id === "s2")?.stav, "changed");
  assert.equal(d.situace.find((x) => x.id === "s1")?.stav, "analyzed");
  // liveSituationIds: jen aktivní členové, původní id
  assert.deepEqual([...liveSituationIds(mapExport())].sort(), ["S-1-1", "S-1-2", "S-2-1", "S-2-2", "S-Naaaaaaaa-3"].sort());

  // L-1: e-mail a telefon ve volných polích, jen počet a id záznamů
  const clean = findContactLikeFields(mapPayload());
  assert.deepEqual(clean, { count: 0, ids: [] });
  const dirty = mapPayload();
  dirty.vazby[0].vysvetleni = "napiš na jmeno@priklad.invalid";
  dirty.predavky[0].zduvodneni = "volat 602 123 456";
  dirty.predavky[0].potreba = "+420 602 123 456";
  dirty.pozice!.bez_pozice[0].duvod = "x@y.cz";
  dirty.shluky[0].hlavni_potreby = ["v pořádku", "a.b@c.org"];
  const found = findContactLikeFields(dirty);
  assert.equal(found.count, 5);
  assert.deepEqual([...found.ids].sort(), ["K1", "P1", "S-1-1", "V1"]);
  assert.ok(!JSON.stringify(found).includes("@") && !JSON.stringify(found).includes("602"), "bez obsahu");
  const base = { total: 1, covered: 1, changed: 0, added: 0, missingCount: 0, droppedHandovers: 0, unmatchedNames: [], needsWithoutHandover: 0 };
  const counts = { situace: 1, vazby: 1, predavky: 1, shluky: 1, pozice: 1, bezPozice: 1 };
  const w = previewLines({ exportedAtText: "2. 12. 2026", counts, report: { ...base, contactLikeFields: found.count, contactLikeIds: found.ids } });
  assert.equal(w.length, 3);
  assert.ok(w[2].includes("5 polí") && w[2].includes("P1") && !w[2].includes("@"));
  assert.equal(previewLines({ exportedAtText: "2. 12. 2026", counts, report: { ...base, contactLikeFields: 0, contactLikeIds: [] } }).length, 2);
  // nahrání se neblokuje: parse projde i s e-mailem v textu
  const f = fixture();
  (f.vztahy.vazby as Record<string, unknown>[])[0].vysvetleni = "kontakt a@b.cz";
  assert.equal(parseAnalysisUpload({ situace: json(f.situace), vztahy: json(f.vztahy), pozice: json(f.pozice) }, NOW).ok, true);

  // MINOR 2 až 4 a NIT: statika
  const act = code("actions/situation-analysis.ts");
  assert.ok(/if \(id === null\) \{[\s\S]*getLatestAnalysis\(\)[\s\S]*MAP_TEXTS\.denied/.test(act), "MINOR 2: při nevloženém řádku se rozliší ztráta práva");
  const q = code("lib/db/queries/client-situation-analysis.ts");
  assert.ok(/neprošel kontrolou tvaru/.test(q) && /broken: true/.test(q), "MINOR 3: poškozený payload se zaloguje bez obsahu");
  assert.ok(!/console\.error\([^)]*payload\)/.test(q), "log bez payloadu");
  assert.ok(code("app/(app)/situace/mapa/page.tsx").includes("brokenPayload"), "MINOR 3: vedení vidí hlášku na mapě");
  assert.ok(code("app/(app)/situace/mapa/analyza/page.tsx").includes("brokenPayload"), "MINOR 3: i na stránce nahrání");
  assert.ok(/showToast\("success"/.test(code("components/situation-map/RemoveLatestButton.tsx")), "MINOR 4: zpětná vazba po odebrání");
  const nc = code("components/situation-map/NetworkCanvas.tsx");
  assert.ok(/pointer: coarse/.test(nc) && /dragView: false/.test(nc), "NIT: na dotyku graf neblokuje posun do prvního klepnutí");
  const dp = code("components/situation-map/DetailPanel.tsx");
  assert.ok(/tabIndex=\{-1\}/.test(dp) && /panel\.current\?\.focus\(\)/.test(dp) && /previous\.focus\(\)/.test(dp), "NIT: fokus do panelu a zpět");
  assert.ok(code("app/(app)/situace/mapa/analyza/page.tsx").includes("liveSituationIds"), "NIT: potřeby bez pozice jen živých situací");
  ok("10. T-005d: neprůhledná id i ve volném textu a stabilní pořadí, stav podle původních id, varování na e-mail a telefon (jen počet a id, neblokuje), MINOR 2 až 4 a NIT staticky");
}

console.log(`\n${n} testů prošlo`);
