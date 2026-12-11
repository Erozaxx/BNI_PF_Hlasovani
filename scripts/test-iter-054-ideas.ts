/**
 * Test iter-054 (commit 2): nápady podle oboru a tip na nákup. Bez DB, bez sítě
 * a bez `RESEND_API_KEY`. Čisté funkce (`lib/gifts/ideas.ts`, validace importu)
 * a statické kontroly (skript importu, reveal, žádné obory členů v repu).
 *
 * Spuštění: npx tsx scripts/test-iter-054-ideas.ts
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildGiftMail } from "../lib/gifts/mail";
import {
  GIFT_FALLBACK_IDEAS,
  IDEA_PRICES,
  formatIdea,
  ideasOrFallback,
  normalizeObor,
  parseStoredIdeas,
  pickShopTip,
  type ShopTipCandidate,
} from "../lib/gifts/ideas";
import { parseIdeasFile } from "../lib/gifts/ideas-import";
import { GIFT_IDEAS_ENABLED, GIFT_TEXTS } from "../lib/gifts/texts";

const ROOT = join(__dirname, "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
const strip = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const DASH = String.fromCharCode(0x2014);

let n = 0;
function t(name: string, fn: () => void) {
  fn();
  n += 1;
  console.log(`ok ${n}. ${name}`);
}

const idea = (text: string, priceCzk: number) => ({ text, priceCzk });
const SIX = [idea("b", 200), idea("a", 100), idea("d", 300), idea("c", 200), idea("f", 300), idea("e", 100)];
const entry = (obor: string, over: Record<string, unknown> = {}) => ({ obor, sellsGifts: false, shopHint: null, ideas: SIX, ...over });

t("1. záložní sada: 6 nápadů, 2 na každou hladinu 100, 200, 300, bez dlouhé pomlčky, nepatří k žádnému oboru", () => {
  assert.equal(GIFT_FALLBACK_IDEAS.length, 6);
  for (const level of IDEA_PRICES) assert.equal(GIFT_FALLBACK_IDEAS.filter((i) => i.priceCzk === level).length, 2, String(level));
  for (const i of GIFT_FALLBACK_IDEAS) {
    assert.ok(i.text.trim().length > 0 && i.text.length <= 120);
    assert.ok(!i.text.includes(DASH));
  }
});

t("2. parseStoredIdeas řadí podle ceny (pak podle textu), vrátí všech 6; špatný tvar dá null", () => {
  const parsed = parseStoredIdeas(SIX);
  assert.deepEqual(parsed?.map((i) => i.text), ["a", "e", "b", "c", "d", "f"]);
  assert.equal(parsed?.length, 6);
  for (const bad of [null, undefined, {}, [], [{ text: "x" }], [{ text: "", priceCzk: 100 }], [{ text: "x", priceCzk: "100" }], ["x"]]) {
    assert.equal(parseStoredIdeas(bad), null);
  }
});

t("3. ideasOrFallback: bez shody v DB záložní sada, se shodou data z DB; zobrazení „{text} (kolem {priceCzk} Kč)“", () => {
  assert.deepEqual(ideasOrFallback(null), [...GIFT_FALLBACK_IDEAS].sort((a, b) => a.priceCzk - b.priceCzk || a.text.localeCompare(b.text, "cs")));
  assert.equal(ideasOrFallback(SIX)[0].text, "a");
  assert.equal(formatIdea({ text: "termohrnek", priceCzk: 300 }), "termohrnek (kolem 300 Kč)");
});

t("4. normalizeObor: přesná shoda po oříznutí, prázdný obor nemá shodu", () => {
  assert.equal(normalizeObor("  Účetnictví a daně \n"), "Účetnictví a daně");
  assert.equal(normalizeObor(""), null);
  assert.equal(normalizeObor("   "), null);
  assert.equal(normalizeObor(null), null);
  assert.equal(normalizeObor(undefined), null);
});

const cand = (id: string, extra: Partial<ShopTipCandidate> = {}): ShopTipCandidate => ({
  memberId: id,
  name: `Člen ${id}`,
  company: `Firma ${id}`,
  obor: `Obor ${id}`,
  shopHint: null,
  ...extra,
});

t("5. tip: nikdy dárce ani obdarovaný, bez kandidátů null, deterministický podle seedu, hint jen vyplněný", () => {
  const all = ["a", "b", "c", "d", "e"].map((id) => cand(id));
  for (let i = 0; i < 300; i++) {
    const tip = pickShopTip(all, "a", "b", `seed-${i}`);
    assert.ok(tip);
    assert.ok(!["Člen a", "Člen b"].includes(tip.name));
  }
  assert.equal(pickShopTip([], "a", "b", "s"), null);
  assert.equal(pickShopTip([cand("a"), cand("b")], "a", "b", "s"), null);
  assert.deepEqual(pickShopTip(all, "a", "b", "stejny"), pickShopTip([...all].reverse(), "a", "b", "stejny"));
  const seen = new Set<string>();
  for (let i = 0; i < 300; i++) seen.add(pickShopTip(all, "a", "b", `seed-${i}`)?.name ?? "");
  assert.equal(seen.size, 3, "rozloží se na všechny tři způsobilé");
  assert.equal(pickShopTip([cand("c", { shopHint: "  Poukaz koupíš na recepci.  " })], "a", "b", "s")?.hint, "Poukaz koupíš na recepci.");
  assert.equal(pickShopTip([cand("c", { shopHint: "   " })], "a", "b", "s")?.hint, null);
});

t("5b. tip: text „Tip na nákup: {jméno} ({firma}, {obor})“, bez firmy jen „({obor})“", () => {
  assert.equal(GIFT_TEXTS.tipLabel("Hana Nová", "Knihkupectví Nová", "knihy a papírnictví"), "Tip na nákup: Hana Nová (Knihkupectví Nová, knihy a papírnictví)");
  assert.equal(GIFT_TEXTS.tipLabel("Hana Nová", null, "knihy"), "Tip na nákup: Hana Nová (knihy)");
  assert.equal(GIFT_TEXTS.tipLabel("Hana Nová", "  ", "knihy"), "Tip na nákup: Hana Nová (knihy)");
});

t("6. import: platný soubor (objekt s obory i holé pole), klíč fallback se ignoruje, obor se ořízne", () => {
  const ok = parseIdeasFile({ version: 1, fallback: [], obory: [entry("  Obor A  "), entry("Obor B", { sellsGifts: true, shopHint: " kup to tam " })] });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.rows.length, 2);
  assert.equal(ok.rows[0].obor, "Obor A");
  assert.equal(ok.rows[1].sellsGifts, true);
  assert.equal(ok.rows[1].shopHint, "kup to tam");
  assert.equal(ok.rows[0].shopHint, null);
  assert.deepEqual(parseIdeasFile([entry("X")]).errors, []);
});

t("6b. import: špatné soubory se odmítnou, chyby necitují texty oborů ani nápadů", () => {
  const bad: unknown[] = [
    null,
    {},
    { obory: [] },
    { obory: [entry("A"), entry("A")] },
    { obory: [entry("", {})] },
    { obory: [entry("A", { sellsGifts: "ano" })] },
    { obory: [entry("A", { ideas: SIX.slice(0, 5) })] },
    { obory: [entry("A", { ideas: [...SIX.slice(0, 5), idea("g", 150)] })] },
    { obory: [entry("A", { ideas: [idea("a", 100), idea("b", 100), idea("c", 100), idea("d", 200), idea("e", 200), idea("f", 300)] })] },
    { obory: [entry("A", { ideas: [...SIX.slice(0, 5), idea("", 300)] })] },
    { obory: [entry("A", { shopHint: "x".repeat(301) })] },
    { obory: [entry("A", { ideas: [...SIX.slice(0, 5), idea(`s${DASH}pomlčkou`, 300)] })] },
    { obory: [entry("TajnýObor", { ideas: SIX.slice(0, 1) })] },
  ];
  for (const b of bad) {
    const r = parseIdeasFile(b);
    assert.ok(r.errors.length > 0, JSON.stringify(b)?.slice(0, 80));
    assert.deepEqual(r.rows, []);
    for (const e of r.errors) assert.ok(!e.includes("TajnýObor") && !e.includes("pomlčkou"), e);
  }
});

t("7. maily: příznak vlny 2 zapnutý, buy odkazuje na nápady a tip", () => {
  assert.equal(GIFT_IDEAS_ENABLED, true);
  const buy = buildGiftMail({ kind: "buy", priceText: "100 až 300 Kč", exchangeDate: "2026-12-17", url: "https://x.test/j/T", receiverName: "Jana Nová" });
  assert.ok(buy.text.includes("Nápady a tip, kde nakoupit: https://x.test/j/T"));
  assert.ok(!buy.text.includes("Tvůj balíček"));
});

t("8. skript importu: EXPECT_DB_HOST, --dry-run, upsert podle oboru, bez výpisu nápadů, ignoruje fallback", () => {
  const src = read("scripts/gifts-import-ideas.ts");
  assert.ok(src.includes("EXPECT_DB_HOST") && src.includes("--dry-run") && src.includes("assertApplyAllowed"));
  assert.ok(src.includes("ON CONFLICT (obor) DO UPDATE"));
  assert.ok(src.includes("parseIdeasFile"));
  const code = strip(src);
  assert.ok(!/console\.(log|error)\([^)]*\.ideas/.test(code), "nevypisuje nápady");
  assert.ok(!/console\.(log|error)\([^)]*\.text\b/.test(code), "nevypisuje texty nápadů");
  assert.ok(!existsSync(join(ROOT, "scripts/gifts-obor-coverage.ts")), "coverage skript odpadá");
  assert.ok(!src.includes(DASH));
});

t("9. repo: žádné kategorie ani klíčová slova, žádný soubor s obory členů, GiftIdeas a reveal napojené", () => {
  for (const f of ["lib/gifts/ideas.ts", "lib/gifts/reveal.ts", "components/gifts/GiftIdeas.tsx", "components/gifts/GiftBox.tsx"]) {
    const src = read(f);
    assert.ok(!/GIFT_CATEGORIES|sellsGifts:\s*true|keywords/.test(strip(src)) || f === "lib/gifts/ideas.ts", f);
    assert.ok(!src.includes(DASH), f);
    assert.ok(!/santa|mikul[aá]š/i.test(src), f);
  }
  assert.ok(!/GIFT_CATEGORIES/.test(read("lib/gifts/ideas.ts")));
  assert.ok(read("components/gifts/GiftBox.tsx").includes("<GiftIdeas"));
  const reveal = read("lib/gifts/reveal.ts");
  assert.ok(reveal.includes("ideasOrFallback") && reveal.includes("pickShopTip") && reveal.includes("try"));
  for (const bad of ["gift_ideas_iter-054.json", "gift_ideas"]) {
    assert.ok(!existsSync(join(ROOT, "scripts", bad)) && !existsSync(join(ROOT, "lib/gifts", bad)));
  }
});

console.log(`\n${n} testů prošlo`);
