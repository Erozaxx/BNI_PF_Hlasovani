/**
 * iter-052 (arch 7.5, gate T-004 změny 3 a 4): texty mapy situací na jednom
 * místě, ať je může doslova hlídat test. UI tyká. Bez em dash. Čistý modul.
 *
 * Štítky typů vazeb a jistoty jsou převzaté doslova z konstant původní mapy
 * (gate změna 3), nic jiného z původních souborů se nepřebírá.
 */

export const TYPE_LABEL = {
  A: "stejná potřeba",
  B: "společná obava",
  C: "společný cíl",
  D: "příčina a důsledek",
  E: "jedno navazuje na druhé",
} as const;

export const TYPE_HELP = {
  A: "klienti řeší obdobný problém",
  B: "obava je výslovně v obou situacích",
  C: "různé problémy, podobný výsledek",
  D: "jedna situace vyvolává nebo zesiluje druhou",
  E: "vyřešení jedné je předpoklad pro druhou",
} as const;

export const SILA_TXT = { 1: "slabá", 2: "střední", 3: "silná" } as const;

export const JIST_TXT = {
  1: "hodí se částečně (náš odhad)",
  2: "hodí se dobře",
  3: "hodí se dobře",
} as const;

/** Součet tří nahrávaných souborů (pod výchozím 1 MB server action). Čte ho formulář i server. */
export const UPLOAD_MAX_TOTAL_BYTES = 900_000;

export const MAP_TEXTS = {
  // odkazy v přehledu /situace
  overviewLink: "Mapa situací",
  uploadLink: "Nahrát analýzu pro mapu",
  // nadpisy stránek
  mapTitle: "Mapa situací",
  uploadTitle: "Analýza pro mapu",
  // záložky
  tabList: "Seznam",
  tabSituations: "Situace",
  tabHandovers: "Předávky",
  tabSummary: "Souhrn",
  tabPositions: "Hledané pozice",
  // stav bez analýzy
  noAnalysis: "Vazby mezi situacemi zatím nejsou nahrané.",
  // štítky situací
  labelChanged: "změněno od analýzy",
  labelNew: "zatím bez analýzy",
  // stav potřeby
  needCovered: "pokryto",
  needMarginal: "okrajově",
  needOutside: "mimo chapter",
  needUnclear: "nejasné",
  needUncovered: "nepokryto",
  needNobody: "nikdo",
  // panel a pozice
  openSituation: "Otevřít situaci",
  copyText: "Zkopírovat text",
  copied: "Zkopírováno",
  emptyField: "–",
  // nahrání
  check: "Zkontrolovat",
  save: "Uložit analýzu",
  removeLatest: "Odebrat poslední analýzu",
  denied: "Na tuhle akci nemáš oprávnění.",
  alreadyUploaded: "Tahle analýza už je nahraná.",
  filesChanged: "Soubory se od náhledu změnily. Nahraj je znovu.",
  tooBigTotal: "Soubory jsou dohromady moc velké, nejvýš 900 kB.",
  alreadyRemoved: "Tahle verze už byla odebrána.",
} as const;

export const DOKLAD_TXT = { dolozeno: "doloženo", hypoteza: "hypotéza" } as const;

/** Štítky druhů kartiček v panelu detailu. */
export const ITEM_KIND_TXT = {
  trait: "Vlastnosti klienta",
  need: "Potřeby",
  fear: "Obavy",
  desire: "Touhy",
  related: "Související potřeby",
} as const;

/** Texty pohledů Seznam, Souhrn, Hledané pozice a panelu detailu (C2). UI tyká, bez em dash. */
export const VIEW_TEXTS = {
  tabsLabel: "Pohledy na mapu",
  searchMember: "Hledat člena",
  filterCluster: "Shluk",
  allClusters: "Všechny shluky",
  nothingFound: "Nic nenalezeno.",
  panelLabel: "Detail",
  close: "Zavřít",
  situationsOf: "Situace",
  company: "Firma",
  field: "Obor",
  competences: "Kompetence",
  links: "Vazby",
  needs: "Potřeby",
  clusters: "Shluky",
  mainNeeds: "Hlavní potřeby",
  covers: "Kdo pokryje",
  sends: "Komu posílá",
  receives: "Od koho dostává",
  author: "Člen",
  quoteOwn: "Citace z téhle situace",
  quoteOther: "Citace z druhé situace",
  basis: "Hodnocení",
  summaryCounts: "Počty",
  summaryClusters: "Shluky podle počtu situací",
  summaryUncovered: "Nepokryté potřeby",
  countSituations: "Situací",
  countLinks: "Vazeb",
  countHandovers: "Předávek",
  countClusters: "Shluků",
  countNeeds: "Potřeb",
  otherArea: "Ostatní",
} as const;

/** Řádek nad mapou: „Analýza z {datum} zahrnuje {pokryto} z {celkem} situací.“ plus jen nenulové části. */
export function analysisBannerText(a: {
  datum: string;
  pokryto: number;
  celkem: number;
  zmeneno: number;
  nove: number;
}): string {
  const parts = [`Analýza z ${a.datum} zahrnuje ${a.pokryto} z ${a.celkem} situací.`];
  if (a.zmeneno > 0) parts.push(`Změněné od té doby: ${a.zmeneno}.`);
  if (a.nove > 0) parts.push(`Nové: ${a.nove}.`);
  return parts.join(" ");
}

/** Jen pro vedení, řádek se ukáže jen při N větším než 0. */
export function droppedLinksText(n: number): string {
  return `Odkazy na situace nebo členy, kteří v aplikaci už nejsou: ${n}.`;
}

/** Soubor nad vlastním limitem (limity jednotlivých souborů z arch 5.2). */
export function fileTooBigText(file: string, maxKb: number): string {
  return `Soubor ${file} je moc velký, nejvýš ${maxKb} kB.`;
}

/** „2. 12. 2026“ z ISO okamžiku (pražské datum), prázdný řetězec při neplatném vstupu. */
export function czechDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("cs-CZ", { timeZone: "Europe/Prague", day: "numeric", month: "numeric", year: "numeric" });
}

/** Texty stránky nahrání analýzy (UI tyká). */
export const UPLOAD_TEXTS = {
  intro:
    "Nahraj tři soubory z analýzy: situace.json (ten, nad kterým analýza vznikla), vztahy.json a pozice.json. Soubor pozice.json je nepovinný.",
  fileSituace: "situace.json",
  fileVztahy: "vztahy.json",
  filePozice: "pozice.json (nepovinný)",
  noFiles: "Nahraj aspoň soubory situace.json a vztahy.json.",
  saved: "Analýza je uložená.",
  versionsTitle: "Nahrané verze",
  noVersions: "Zatím není nahraná žádná analýza.",
  noPositionLines: "–",
  positionsTitle: "Potřeby bez pozice",
  positionsIntro: "Z poslední analýzy, vidí je jen vedení přihlášené heslem.",
  removed: "Poslední analýza je odebraná.",
  brokenPayload:
    "Poslední nahraná analýza je poškozená a mapa ji nepoužívá. Nahraj analýzu znovu, nebo poslední verzi odeber.",
  removeQuestion: "Opravdu odebrat poslední analýzu? Mapa se vrátí k předchozí verzi.",
  removeYes: "Ano, odebrat",
  removeNo: "Ne",
  confirmSave: "Po uložení uvidí analýzu všichni přihlášení.",
} as const;

export function versionText(v: {
  uploadedAt: string;
  sourceExportedAt: string;
  uploadedByName: string | null;
  situations: number;
  links: number;
  handovers: number;
  clusters: number;
}): string {
  const who = v.uploadedByName ? ` (${v.uploadedByName})` : "";
  return (
    `Nahráno ${czechDate(v.uploadedAt)}${who}, export z ${czechDate(v.sourceExportedAt)}: ` +
    `situací ${v.situations}, vazeb ${v.links}, předávek ${v.handovers}, shluků ${v.clusters}.`
  );
}

/** Věty náhledu před uložením, prázdné části se vynechají. */
export function previewLines(p: {
  exportedAtText: string;
  counts: { situace: number; vazby: number; predavky: number; shluky: number; pozice: number; bezPozice: number };
  report: {
    total: number;
    covered: number;
    changed: number;
    added: number;
    missingCount: number;
    droppedHandovers: number;
    unmatchedNames: string[];
    needsWithoutHandover: number;
    contactLikeFields?: number;
    contactLikeIds?: string[];
  };
}): string[] {
  const { counts: c, report: r } = p;
  const lines = [
    `Export z ${p.exportedAtText}: situací ${c.situace}, vazeb ${c.vazby}, předávek ${c.predavky}, shluků ${c.shluky}, pozic ${c.pozice}.`,
    `Na mapě je ${r.total} situací, analýza jich pokrývá ${r.covered}, od exportu se změnilo ${r.changed}, nových je ${r.added}.`,
  ];
  if (r.droppedHandovers > 0) {
    const names = r.unmatchedNames.length > 0 ? ` Jména: ${r.unmatchedNames.join(", ")}.` : "";
    lines.push(`Předávky se jménem, které nejde převést na člena (při uložení se zahodí): ${r.droppedHandovers}.${names}`);
  }
  if (r.missingCount > 0) {
    lines.push(`Situace z analýzy, které v aplikaci nejsou nebo patří neaktivnímu členovi: ${r.missingCount}.`);
  }
  if (r.needsWithoutHandover > 0) {
    lines.push(`Potřeby z pozice.json bez předávky: ${r.needsWithoutHandover}.`);
  }
  if ((r.contactLikeFields ?? 0) > 0) {
    const ids = (r.contactLikeIds ?? []).length > 0 ? ` Záznamy: ${(r.contactLikeIds ?? []).join(", ")}.` : "";
    lines.push(
      `Texty obsahují něco, co vypadá jako e-mail nebo telefon: ${r.contactLikeFields} polí. Zkontroluj je před uložením, uvidí je všichni přihlášení.${ids}`
    );
  }
  return lines;
}

/** Texty grafů Situace a Předávky a jejich filtrů a legendy (C3). UI tyká, bez em dash. */
export const GRAPH_TEXTS = {
  graphLabelSituations: "Graf situací a vazeb mezi nimi",
  graphLabelHandovers: "Graf předávek mezi členy",
  loading: "Graf se načítá.",
  empty: "Pro tenhle výběr není co ukázat.",
  show: "Zobrazit graf",
  hide: "Skrýt graf",
  clickHint: "Klikni na uzel a otevře se detail. Totéž najdeš v záložce Seznam.",
  filterTypes: "Typ vazby",
  onlyDocumented: "Jen doložené",
  filterMember: "Člen",
  allMembers: "Všichni členové",
  legend: "Legenda",
  legendNodeColor: "Barva uzlu je shluk",
  legendNoCluster: "bez shluku",
  legendEdgeColor: "Barva čáry je typ vazby",
  legendWidth: "Tloušťka čáry je síla vazby: slabá, střední, silná",
  legendDashes: "Plná čára je doloženo, čárkovaná je hypotéza",
  legendHandoverArrow: "Šipka vede od člena, který má situaci, k tomu, kdo potřebu pokryje",
  legendHandoverCount: "Číslo na šipce a její tloušťka ukazují počet předávek",
  legendHandoverDashes: "Čárkovaná šipka je jen okrajové pokrytí (hodí se částečně) nebo nikdo",
  legendNobody: "Uzel „nikdo“ jsou potřeby, které nikdo nepokryje",
} as const;
