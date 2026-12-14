/**
 * Test iter-054: Ježíškování (losování dárků). Bez DB, bez sítě a bez
 * `RESEND_API_KEY`: čisté funkce (losování, token, plán připomínky, maily,
 * datumy, přístup) a statické kontroly zdrojů (tajnost párů, zakázaná slova,
 * middleware, cron, menu, práva). SQL scénáře jsou v test-iter-054-sql.ts.
 *
 * Spuštění: npx tsx scripts/test-iter-054-jezisek.ts
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  ADMIN_DELEGABLE_MARKER,
  DEFAULT_FUNCTION_PERMISSIONS,
  DELEGABLE_PERMISSIONS,
  MODERATOR_ROLE_PERMISSIONS,
  PERMISSIONS,
  permissionsFor,
} from "../lib/auth/permissions";
import { decideGiftAccess } from "../lib/gifts/access";
import { GIFT_TOKEN_FORMAT, buildGiftLinkUrl, deriveGiftTokenKey, giftToken, hashGiftToken, readGiftKey } from "../lib/gifts/crypto";
import { defaultExchangeDate, formatExchangeDay, lastLinkDay } from "../lib/gifts/dates";
import { assertValidAssignment, buildGiftCycle, type GiftPair } from "../lib/gifts/draw";
import { buildGiftMail } from "../lib/gifts/mail";
import { planGiftMorning } from "../lib/gifts/reminder-plan";
import { GIFT_MAIL, GIFT_TEXTS } from "../lib/gifts/texts";
import { TERMINAL_KINDS } from "../lib/ops/types";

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

function walk(dir: string, out: string[] = []): string[] {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return out;
  for (const e of readdirSync(abs)) {
    if (e === "node_modules" || e === ".next") continue;
    const rel = join(dir, e);
    if (statSync(join(ROOT, rel)).isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx|css)$/.test(e)) out.push(rel);
  }
  return out;
}

/** Produkční soubory Ježíškování (testy a skripty mezi ně nepatří, test sám zakázaná slova obsahuje). */
function giftProdFiles(): string[] {
  const files = [
    ...walk("lib/gifts"),
    ...walk("components/gifts"),
    ...walk("app/(app)/jezisek"),
    ...walk("app/j"),
    ...walk("app/api/gifts"),
    ...walk("app/api/cron/gifts"),
    "actions/gifts.ts",
    "lib/email/gifts.ts",
    "lib/db/queries/gifts.ts",
  ];
  return files;
}

const TEST_KEY = "ab".repeat(32);

// ── 1. Losování ──────────────────────────────────────────────
t("1. buildGiftCycle n=2..40, 2000 běhů: permutace, bez pevného bodu, jeden cyklus, od 3 bez vzájemné dvojice", () => {
  for (let size = 2; size <= 40; size++) {
    const ids = Array.from({ length: size }, (_, i) => `m${i}`);
    for (let run = 0; run < 2000; run++) {
      const pairs = buildGiftCycle(ids);
      assert.equal(pairs.length, size);
      assert.deepEqual([...pairs.map((p) => p.giverId)].sort(), [...ids].sort());
      assert.deepEqual([...pairs.map((p) => p.receiverId)].sort(), [...ids].sort());
      const next = new Map(pairs.map((p) => [p.giverId, p.receiverId]));
      for (const [g, r] of next) assert.notEqual(g, r);
      let cur = ids[0];
      let steps = 0;
      do {
        cur = next.get(cur) as string;
        steps++;
      } while (cur !== ids[0] && steps <= size);
      assert.equal(steps, size, "jeden cyklus přes všechny");
      if (size >= 3) for (const [g, r] of next) assert.notEqual(next.get(r), g, "bez vzájemné dvojice");
    }
  }
});

t("1b. n < 2 chyba, duplicitní účastník chyba, každý možný obdarovaný se u dárce aspoň jednou objeví", () => {
  assert.throws(() => buildGiftCycle([]));
  assert.throws(() => buildGiftCycle(["a"]));
  assert.throws(() => buildGiftCycle(["a", "a"]));
  const ids = ["a", "b", "c", "d", "e"];
  const seen = new Set<string>();
  for (let i = 0; i < 2000; i++) {
    const p = buildGiftCycle(ids).find((x) => x.giverId === "a") as GiftPair;
    seen.add(p.receiverId);
  }
  assert.deepEqual([...seen].sort(), ["b", "c", "d", "e"]);
});

t("2. assertValidAssignment odmítne pevný bod, duplicitního obdarovaného, chybějícího a cizího; výjimka bez id", () => {
  const ids = ["id-aaa", "id-bbb", "id-ccc"];
  const bad: GiftPair[][] = [
    [
      { giverId: "id-aaa", receiverId: "id-aaa" },
      { giverId: "id-bbb", receiverId: "id-ccc" },
      { giverId: "id-ccc", receiverId: "id-bbb" },
    ],
    [
      { giverId: "id-aaa", receiverId: "id-bbb" },
      { giverId: "id-bbb", receiverId: "id-bbb" },
      { giverId: "id-ccc", receiverId: "id-aaa" },
    ],
    [
      { giverId: "id-aaa", receiverId: "id-bbb" },
      { giverId: "id-bbb", receiverId: "id-aaa" },
    ],
    [
      { giverId: "id-aaa", receiverId: "id-bbb" },
      { giverId: "id-bbb", receiverId: "id-ccc" },
      { giverId: "id-ccc", receiverId: "id-cizi" },
    ],
  ];
  for (const pairs of bad) {
    try {
      assertValidAssignment(ids, pairs);
      assert.fail("mělo vyhodit");
    } catch (e) {
      assert.ok(e instanceof Error);
      assert.ok(!/id-/.test(e.message), "výjimka bez id");
    }
  }
  assertValidAssignment(ids, [
    { giverId: "id-aaa", receiverId: "id-bbb" },
    { giverId: "id-bbb", receiverId: "id-ccc" },
    { giverId: "id-ccc", receiverId: "id-aaa" },
  ]);
});

// ── 3. Token ─────────────────────────────────────────────────
t("3. token: deterministický, různý pro různá id, 43 znaků base64url, hash sedí; jiný klíč jiný token", () => {
  const a = giftToken("11111111-1111-4111-8111-111111111111", TEST_KEY);
  assert.equal(a, giftToken("11111111-1111-4111-8111-111111111111", TEST_KEY));
  assert.notEqual(a, giftToken("22222222-2222-4222-8222-222222222222", TEST_KEY));
  assert.notEqual(a, giftToken("11111111-1111-4111-8111-111111111111", "cd".repeat(32)));
  assert.equal(a.length, 43);
  assert.match(a, GIFT_TOKEN_FORMAT);
  assert.match(hashGiftToken(a), /^[0-9a-f]{64}$/);
  assert.equal(hashGiftToken(a), hashGiftToken(a));
  assert.notEqual(deriveGiftTokenKey(TEST_KEY).toString("hex"), TEST_KEY);
  assert.equal(buildGiftLinkUrl("https://x.test/", a), `https://x.test/j/${a}`);
});

t("3b. chybějící, krátký a ne-hex klíč vyhodí jasnou chybu bez id", () => {
  const msg = "EVENT_TOKEN_ENCRYPTION_KEY chybí nebo nemá 64 hex znaků";
  for (const bad of [undefined, "", "ab".repeat(31), "zz".repeat(32), "ab".repeat(33)]) {
    assert.throws(() => readGiftKey(bad as string), { message: msg });
  }
  assert.equal(readGiftKey(TEST_KEY).length, 32);
});

// ── 4. Plán ranní připomínky ─────────────────────────────────
const DRAW = { status: "active", exchangeDate: "2026-12-17" };
const P = { memberActive: true, hasEmail: true, bought: false, unwrapped: false };
// Prosinec je SEČ (UTC+1): 6:00 v Praze = 05:00 UTC.
const at = (day: string, hhmmUtc: string) => new Date(`${day}T${hhmmUtc}:00Z`);

t("4. plán: okno 6:00 až 11:59 pražského času", () => {
  assert.equal(planGiftMorning(at("2026-12-15", "04:59"), DRAW, P, null).action, "none");
  assert.deepEqual(planGiftMorning(at("2026-12-15", "05:00"), DRAW, P, null), { action: "send", kind: "look" });
  assert.deepEqual(planGiftMorning(at("2026-12-15", "10:59"), DRAW, P, null), { action: "send", kind: "look" });
  assert.equal(planGiftMorning(at("2026-12-15", "11:00"), DRAW, P, null).action, "none");
});

t("4b. plán: den předání ano, den po něm ne; losování jen active", () => {
  assert.equal(planGiftMorning(at("2026-12-17", "06:10"), DRAW, P, null).action, "send");
  assert.equal(planGiftMorning(at("2026-12-18", "06:10"), DRAW, P, null).action, "none");
  for (const status of ["preparing", "closed"]) {
    assert.equal(planGiftMorning(at("2026-12-15", "06:10"), { ...DRAW, status }, P, null).action, "none");
  }
});

t("4c. plán: nakoupeno nic, vrácené šoupátko zase buy, neaktivní nic, bez e-mailu skip", () => {
  const now = at("2026-12-15", "06:10");
  assert.equal(planGiftMorning(now, DRAW, { ...P, bought: true, unwrapped: true }, null).action, "none");
  assert.deepEqual(planGiftMorning(now, DRAW, { ...P, bought: false, unwrapped: true }, null), { action: "send", kind: "buy" });
  assert.equal(planGiftMorning(now, DRAW, { ...P, memberActive: false }, null).action, "none");
  assert.deepEqual(planGiftMorning(now, DRAW, { ...P, hasEmail: false }, null), { action: "skip", reason: "no-email" });
});

t("4d. plán: odeslaný dnešní řádek nic; neodeslaný start u nerozbaleného dá start, u rozbaleného buy", () => {
  const now = at("2026-12-15", "06:10");
  assert.equal(planGiftMorning(now, DRAW, P, { kind: "look", sent: true }).action, "none");
  assert.equal(planGiftMorning(now, DRAW, P, { kind: "start", sent: true }).action, "none");
  assert.deepEqual(planGiftMorning(now, DRAW, P, { kind: "start", sent: false }), { action: "send", kind: "start" });
  assert.deepEqual(planGiftMorning(now, DRAW, { ...P, unwrapped: true }, { kind: "start", sent: false }), {
    action: "send",
    kind: "buy",
  });
  assert.deepEqual(planGiftMorning(now, DRAW, P, { kind: "look", sent: false }), { action: "send", kind: "look" });
});

// ── 5. Maily ─────────────────────────────────────────────────
const MAIL_IN = { priceText: "100 až 300 Kč", exchangeDate: "2026-12-17", url: "https://x.test/j/TOKEN" };

t("5. maily: start a look bez jména obdarovaného, buy ho má v těle a ne v předmětu; oslovení Ahoj,", () => {
  const start = buildGiftMail({ ...MAIL_IN, kind: "start", receiverName: "Petr Dvořák" });
  const look = buildGiftMail({ ...MAIL_IN, kind: "look", receiverName: "Petr Dvořák" });
  const buy = buildGiftMail({ ...MAIL_IN, kind: "buy", receiverName: "Petr Dvořák" });
  for (const m of [start, look]) {
    assert.ok(!m.text.includes("Petr") && !m.html.includes("Petr") && !m.subject.includes("Petr"));
    assert.ok(m.text.startsWith("Ahoj,"));
  }
  assert.ok(buy.text.includes("Ahoj, kupuješ dárek: Petr Dvořák"));
  assert.ok(buy.html.includes("Petr Dvořák"));
  assert.ok(!buy.subject.includes("Petr"));
  assert.equal(start.subject, "Ježíšek ti nechal balíček");
  assert.equal(look.subject, "Ježíšek ti připomíná: balíček máš pořád zabalený");
  assert.equal(buy.subject, "Ježíšek ti připomíná: nezapomeň na dárek");
  for (const m of [start, look, buy]) assert.ok(m.text.includes(MAIL_IN.url) && m.html.includes(MAIL_IN.url));
});

t("5b. maily: jméno i cena se escapují, den čtvrtek 17. 12., po dosazení nezůstane {, žádná dlouhá pomlčka", () => {
  const evil = buildGiftMail({
    ...MAIL_IN,
    kind: "buy",
    priceText: "<b>100</b>",
    receiverName: "<script>alert(1)</script>",
  });
  assert.ok(!evil.html.includes("<script>") && evil.html.includes("&lt;script&gt;"));
  assert.ok(!evil.html.includes("<b>100</b>") && evil.html.includes("&lt;b&gt;100&lt;/b&gt;"));
  for (const kind of ["start", "look", "buy"] as const) {
    const m = buildGiftMail({ ...MAIL_IN, kind, receiverName: "Hana Nová" });
    assert.ok(m.text.includes("čtvrtek 17. 12."), kind);
    assert.ok(!m.text.includes("{") && !m.html.includes("{"), kind);
    assert.ok(!m.text.includes(DASH) && !m.html.includes(DASH) && !m.subject.includes(DASH), kind);
    assert.ok(!/\.\./.test(m.text.replace(/\.\.\./g, "")), "žádná dvojitá tečka");
  }
  const start = buildGiftMail({ ...MAIL_IN, kind: "start" });
  assert.ok(start.text.includes("Cena dárku: 100 až 300 Kč. Předání: čtvrtek 17. 12. na interní."));
  assert.ok(start.text.includes("Ježíšek"));
});

t("5c. maily: bez nápadů (vlna 2 nenasazená) odkaz jako Tvůj balíček, s nápady Nápady a tip", () => {
  const without = buildGiftMail({ ...MAIL_IN, kind: "buy", receiverName: "A B", withIdeas: false });
  const withIdeas = buildGiftMail({ ...MAIL_IN, kind: "buy", receiverName: "A B", withIdeas: true });
  assert.ok(without.text.includes("Tvůj balíček: https://x.test/j/TOKEN"));
  assert.ok(withIdeas.text.includes("Nápady a tip, kde nakoupit: https://x.test/j/TOKEN"));
});

// ── 6. Datumy a přístup ──────────────────────────────────────
t("6. datumy: čtvrtek 17. 12., výchozí den předání po pátku 11. 12., poslední den odkazu +7", () => {
  assert.equal(formatExchangeDay("2026-12-17"), "čtvrtek 17. 12.");
  assert.equal(formatExchangeDay("2026-12-14"), "pondělí 14. 12.");
  assert.equal(defaultExchangeDate("2026-12-11", 4), "2026-12-17");
  assert.equal(defaultExchangeDate("2026-12-17", 4), "2026-12-24");
  assert.equal(lastLinkDay("2026-12-17"), "2026-12-24");
});

t("6b. přístup: active a do exchange+7 a aktivní dárce; closed a po lhůtě ended; preparing a neaktivní invalid", () => {
  const base = { drawStatus: "active", exchangeDate: "2026-12-17", today: "2026-12-20", giverActive: true };
  assert.deepEqual(decideGiftAccess(base), { status: "ok" });
  assert.deepEqual(decideGiftAccess({ ...base, today: "2026-12-24" }), { status: "ok" });
  assert.deepEqual(decideGiftAccess({ ...base, today: "2026-12-25" }), { status: "ended" });
  assert.deepEqual(decideGiftAccess({ ...base, drawStatus: "closed" }), { status: "ended" });
  assert.deepEqual(decideGiftAccess({ ...base, drawStatus: "preparing" }), { status: "invalid" });
  assert.deepEqual(decideGiftAccess({ ...base, giverActive: false }), { status: "invalid" });
});

// ── 7. Práva, ops ────────────────────────────────────────────
t("7. právo gifts.manage: v katalogu, delegovatelné, ne v sadě moderátora ani výchozí sadě funkce; admin a P/VP ano; odkaz ne", () => {
  assert.ok(PERMISSIONS.includes("gifts.manage"));
  assert.ok(DELEGABLE_PERMISSIONS.includes("gifts.manage"));
  assert.ok(!MODERATOR_ROLE_PERMISSIONS.includes("gifts.manage"));
  assert.ok(!DEFAULT_FUNCTION_PERMISSIONS.includes("gifts.manage"));
  const input = { authMethod: "password" as never, attendanceManager: false };
  assert.ok(permissionsFor({ ...input, managementRole: "admin", functions: [] }).has("gifts.manage"));
  assert.ok(
    permissionsFor({
      ...input,
      managementRole: null,
      functions: [{ name: "Prezident", permissions: [ADMIN_DELEGABLE_MARKER] }],
    }).has("gifts.manage")
  );
  assert.ok(!permissionsFor({ ...input, managementRole: "moderator", functions: [] }).has("gifts.manage"));
  assert.ok(
    !permissionsFor({ authMethod: "magic-link" as never, managementRole: "admin", functions: [], attendanceManager: false }).has(
      "gifts.manage"
    )
  );
});

t("7b. ops: čtyři události z GUI jsou v TERMINAL_KINDS, cron-summary a mail-failed ne", () => {
  for (const k of ["gift.draw-started", "gift.start-summary", "gift.draw-cancelled", "gift.draw-closed"] as const) {
    assert.ok(TERMINAL_KINDS.includes(k), k);
  }
  assert.ok(!TERMINAL_KINDS.includes("gift.cron-summary"));
  assert.ok(!TERMINAL_KINDS.includes("gift.mail-failed"));
});

// ── 8. Statické kontroly ─────────────────────────────────────
t("8. tajnost: receiver_enc nikde, revealReceiver jen v povolených souborech, receiver_id čte jen revealReceiver", () => {
  const roots = ["lib", "actions", "app", "components"];
  const all = roots.flatMap((r) => walk(r));
  const only = (re: RegExp) => all.filter((f) => re.test(strip(read(f)))).map((f) => relative(".", f).replace(/\\/g, "/"));
  assert.deepEqual(only(/receiver_enc/), []);
  const rr = only(/revealReceiver\b/).sort();
  assert.deepEqual(rr, ["lib/db/queries/gifts.ts", "lib/gifts/cron.ts", "lib/gifts/reveal.ts"]);
  const snake = only(/receiver_id/).sort();
  assert.deepEqual(snake, ["lib/db/queries/gifts.ts", "lib/db/schema.ts", "lib/gifts/ddl.ts"]);
  const camel = only(/\breceiverId\b/).sort();
  assert.deepEqual(camel, ["lib/db/queries/gifts.ts", "lib/db/schema.ts", "lib/gifts/absence.ts", "lib/gifts/draw.ts", "lib/gifts/ideas.ts", "lib/gifts/reveal.ts", "lib/gifts/start.ts"]);

  // V queries/gifts.ts se receiver_id smí objevit jen v zápisu (insertParticipantsSql), vynulování po uzavření (clearReceiversSql) a ve čtení revealReceiverSql.
  const q = strip(read("lib/db/queries/gifts.ts"));
  const without = q
    .replace(/export function insertParticipantsSql[\s\S]*?\n}\n/, "")
    .replace(/export function clearReceiversSql[\s\S]*?\n}\n/, "")
    .replace(/export function revealReceiverSql[\s\S]*?\n}\n/, "")
    .replace(/export async function revealReceiver\([\s\S]*?\n}\n/, "");
  assert.ok(!/receiver_id/.test(without), "receiver_id mimo zápis, vynulování po uzavření a revealReceiverSql");
  const overview = /export async function getAdminOverview[\s\S]*?\n}\n/.exec(q);
  assert.ok(overview && !/receiver/i.test(overview[0]), "přehled admina nečte obdarovaného");
  const cronTargets = /export async function listCronTargets[\s\S]*?\n}\n/.exec(q);
  assert.ok(cronTargets && !/receiver/i.test(cronTargets[0]), "cron targets nečtou obdarovaného");
});

t("8b. produkční soubory: žádné santa ani mikuláš (bez ohledu na velikost), žádná dlouhá pomlčka", () => {
  for (const f of giftProdFiles()) {
    const src = read(f);
    assert.ok(!/santa|mikul[aá]š/i.test(src), `zakázané slovo v ${f}`);
    assert.ok(!src.includes(DASH), `dlouhá pomlčka v ${f}`);
  }
  const help = /title="Ježíškování"[\s\S]*?\/>/.exec(read("components/help/sections/MemberHelp.tsx"));
  assert.ok(help && !/santa|mikul[aá]š/i.test(help[0]), "nápověda");
  for (const f of [
    "components/help/sections/MemberHelp.tsx",
    "scripts/migrate-iter-054-jezisek.ts",
    "scripts/test-iter-054-jezisek.ts",
  ]) {
    assert.ok(!read(f).includes(DASH), `dlouhá pomlčka v ${f}`);
  }
});

t("8c. výjimky v lib/gifts: throw new Error bez interpolace ${", () => {
  for (const f of walk("lib/gifts")) {
    for (const m of read(f).matchAll(/throw new Error\(([\s\S]*?)\);/g)) {
      assert.ok(!m[1].includes("${"), `${f}: ${m[0]}`);
    }
  }
});

t("8d. GET /j/[token] nezapisuje: stránka neimportuje zápisové funkce ani akce", () => {
  const page = strip(read("app/j/[token]/page.tsx"));
  for (const bad of ["markUnwrapped", "setBought", "claimGiftMail", "markGiftMailSent", "deleteDraw", "closeDraw", "insert", "@/actions/gifts"]) {
    assert.ok(!page.includes(bad), bad);
  }
  assert.ok(page.includes('export const dynamic = "force-dynamic"') || read("app/j/[token]/page.tsx").includes('dynamic = "force-dynamic"'));
  assert.ok(read("app/(app)/jezisek/page.tsx").includes('dynamic = "force-dynamic"'));
});

t("8e. bez loading.tsx v segmentech /jezisek a /j (LL-017)", () => {
  assert.ok(!existsSync(join(ROOT, "app/(app)/jezisek/loading.tsx")));
  assert.ok(!existsSync(join(ROOT, "app/j/loading.tsx")));
  assert.ok(!existsSync(join(ROOT, "app/j/[token]/loading.tsx")));
});

t("8f. middleware: /api/cron/gifts přesně, /j/ s no-store a no-referrer; vercel.json má oba rozvrhy", () => {
  const mw = strip(read("middleware.ts"));
  assert.ok(mw.includes('"/api/cron/gifts"'));
  const block = /startsWith\("\/j\/"\)[\s\S]{0,400}?return response;/.exec(mw);
  assert.ok(block, "větev /j/");
  assert.ok(block[0].includes('"Cache-Control", "no-store"') && block[0].includes('"Referrer-Policy", "no-referrer"'));
  const cfg = JSON.parse(read("vercel.json")) as { crons: { path: string; schedule: string }[] };
  const g = cfg.crons.filter((c) => c.path === "/api/cron/gifts").map((c) => c.schedule).sort();
  assert.deepEqual(g, ["0 6 * * *", "0 7 * * *"]);
});

t("8g. cron route: CRON_SECRET konstantním časem, maxDuration 60; akce nepřijímají id účastníka od klienta", () => {
  const route = read("app/api/cron/gifts/route.ts");
  assert.ok(route.includes("timingSafeEqual") && route.includes("maxDuration = 60") && route.includes("CRON_SECRET"));
  const actions = strip(read("actions/gifts.ts"));
  assert.ok(/export async function unwrapGift\(via: GiftVia\)/.test(actions));
  assert.ok(/export async function setGiftBought\(via: GiftVia, bought: boolean\)/.test(actions));
  assert.ok(!/participantId/.test(actions.split("function resolveParticipant")[0]));
});

t("8h. navigace jen pro gifts.manage, karta na dashboardu, nápověda netvrdí šifrování", () => {
  const layout = read("app/(app)/layout.tsx");
  assert.ok(layout.includes('can(session, "gifts.manage")') && layout.includes('href="/jezisek"'));
  assert.ok(read("components/layout/MobileNav.tsx").includes('href="/jezisek"'));
  assert.ok(read("app/(app)/dashboard/page.tsx").includes("<DashboardGift"));
  const help = read("components/help/sections/MemberHelp.tsx");
  const section = /title="Ježíškování"[\s\S]*?\/>/.exec(help);
  assert.ok(section, "sekce nápovědy");
  assert.ok(!/šifrov/i.test(section[0].replace("nejsou šifrované", "")) || /uložené čitelně/.test(section[0]));
  assert.ok(section[0].includes("čitelně") && section[0].includes("po přihlášení heslem"));
});

t("8i. texty: žádný jiný název než Ježíšek, nadpis Ježíškování 2026", () => {
  assert.equal(GIFT_TEXTS.navLabel, "Ježíškování");
  assert.equal(GIFT_MAIL.signature, "Ježíšek");
  assert.equal(GIFT_TEXTS.priceLine("100 až 300 Kč", "čtvrtek 17. 12."), "Cena: 100 až 300 Kč · Předání: čtvrtek 17. 12.");
  assert.equal(GIFT_TEXTS.sliderOn, "Mám nakoupeno. Připomínky už nechodí.");
  assert.equal(GIFT_TEXTS.receiverGone, "Člověk, kterému kupuješ, už v chapteru není. Ozvi se vedení.");
});

t("8j. GiftBox: po rozbalení se fáze vrací na idle, šoupátko nepoužívá disabled", () => {
  const box = readFileSync("components/gifts/GiftBox.tsx", "utf8");
  assert.ok(/setReveal\(res\.data\.reveal\);\s*setPhase\("idle"\);/.test(box), "po setReveal následuje setPhase(idle)");
  const slider = readFileSync("components/gifts/BoughtSlider.tsx", "utf8");
  assert.ok(!/(?<![-\w])disabled=\{/.test(slider), "šoupátko nesmí mít atribut disabled (ztráta fokusu)");
  assert.ok(slider.includes("aria-disabled"));
});

console.log(`\n${n} testů prošlo`);
