/**
 * Test iter-054, vypínač Ježíškování (arch T-011 kap. 8, gate T-014 U1 až U4).
 * Čisté funkce, SQL nad PGlite in-process (DDL a dotazy stejné jako v
 * produkci, LL-006) a statické kontroly zdrojáků. Bez DATABASE_URL a bez sítě.
 * `REQUIRE_PGLITE=1` z chybějícího PGlite udělá chybu.
 *
 * Spuštění: REQUIRE_PGLITE=1 npx tsx scripts/test-iter-054-vypinac.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { GIFTS_ENABLED_DDL } from "../lib/chapter/gifts-ddl";
import {
  DEFAULT_CHAPTER_SETTINGS,
  changedSettingKeys,
  isFeatureEnabled,
  resolveChapterSettings,
  settingsFromRow,
  type ChapterSettings,
} from "../lib/chapter/settings";
import { CHAPTER_SETTINGS_TEXTS, FEATURE_LABELS, disableConfirmText, settingsConfirmTexts } from "../lib/chapter/texts";
import { isPastSeason } from "../lib/gifts/dates";
import { GIFT_DDL_STEPS, doBlock } from "../lib/gifts/ddl";
import { GIFT_TEXTS } from "../lib/gifts/texts";

interface PgLite {
  waitReady: Promise<unknown>;
  exec(sql: string): Promise<unknown>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  close(): Promise<void>;
}

function loadPglite(): (new () => PgLite) | null {
  const dirs = [process.env.PGLITE_MODULE_DIR, process.cwd()].filter((d): d is string => !!d);
  for (const dir of dirs) {
    try {
      const req = createRequire(path.join(dir, "noop.js"));
      return (req("@electric-sql/pglite") as { PGlite: new () => PgLite }).PGlite;
    } catch {
      /* zkusit další */
    }
  }
  return null;
}

let n = 0;
const ok = (m: string) => console.log(`ok ${++n}. ${m}`);
const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8").replace(/\r\n/g, "\n");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const code = (f: string) => stripComments(read(f));

/** `first` i `second` v `src` existují a `first` je dřív. */
function before(src: string, first: string, second: string, label: string) {
  const a = src.indexOf(first);
  const b = src.indexOf(second);
  assert.ok(a >= 0, `${label}: chybí ${first}`);
  assert.ok(b >= 0, `${label}: chybí ${second}`);
  assert.ok(a < b, `${label}: ${first} musí být před ${second}`);
}

/** Tabulka před migrací (iter-042) a minimum z member pro cizí klíče. */
const BASE_DDL = `
CREATE TABLE member (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL
);
CREATE TABLE chapter_settings (
  id smallint PRIMARY KEY DEFAULT 1,
  mastermind_enabled boolean NOT NULL DEFAULT TRUE,
  burza_enabled boolean NOT NULL DEFAULT TRUE,
  semafor_enabled boolean NOT NULL DEFAULT TRUE,
  meeting_weekday smallint NOT NULL DEFAULT 4,
  meeting_time time NOT NULL DEFAULT '07:30',
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES member(id) ON DELETE SET NULL,
  CONSTRAINT chapter_settings_singleton CHECK (id = 1)
);
INSERT INTO chapter_settings (id) VALUES (1);
`;

const dialect = new PgDialect();

function pureTests() {
  const on: ChapterSettings = { ...DEFAULT_CHAPTER_SETTINGS, giftsEnabled: true };
  assert.equal(DEFAULT_CHAPTER_SETTINGS.giftsEnabled, false);
  assert.equal(isFeatureEnabled({ ...on, semaforEnabled: false }, "gifts"), true);
  assert.equal(isFeatureEnabled({ ...DEFAULT_CHAPTER_SETTINGS, semaforEnabled: true }, "gifts"), false);
  assert.deepEqual(changedSettingKeys(DEFAULT_CHAPTER_SETTINGS, on), ["gifts_enabled"]);
  ok("isFeatureEnabled(gifts) nezávisí na semaforu, výchozí vypnuto");

  const off = { mastermind_enabled: false, burza_enabled: true, semafor_enabled: false, meeting_weekday: 2, meeting_time: "08:00" };
  for (const value of [null, undefined, "false"]) {
    const s = settingsFromRow({ ...off, gifts_enabled: value });
    assert.ok(s);
    assert.equal(s.giftsEnabled, true);
    assert.equal(s.mastermindEnabled, false);
    assert.equal(s.semaforEnabled, false);
    assert.equal(s.meetingWeekday, 2);
  }
  assert.equal(settingsFromRow({ ...off, gifts_enabled: false })?.giftsEnabled, false);
  ok("chybějící sloupec dá zapnuto, ostatní vypnuté části zůstanou vypnuté");

  assert.deepEqual(FEATURE_LABELS.gifts, { nominative: "Ježíškování", accusative: "Ježíškování" });
  const confirm = "Vypnout Ježíškování? Zmizí z menu, dashboardu i nápovědy. Před dalšími Vánoci ho tu zase zapneš.";
  for (const semafor of [true, false]) assert.equal(disableConfirmText("gifts", semafor), confirm);
  assert.ok(!confirm.includes("bonus"));
  const all = settingsConfirmTexts(on, { ...on, burzaEnabled: false, giftsEnabled: false });
  assert.equal(all[all.length - 1], confirm);
  assert.deepEqual(settingsConfirmTexts(DEFAULT_CHAPTER_SETTINGS, on), []);
  assert.equal(
    CHAPTER_SETTINGS_TEXTS.giftsHint,
    "Ježíškování zapni před Vánoci. Po předání dárků ho na jeho stránce ukonči a tady zase vypni."
  );
  assert.equal(
    CHAPTER_SETTINGS_TEXTS.giftOpen,
    "Nastavení se neuložilo. Dokud běží losování, Ježíškování vypnout nejde. Po předání dárků klikni na stránce Ježíškování na Ukončit a pak ho tady vypni. Pokud se losování nedokončilo, klikni tam na Zrušit losování."
  );
  assert.equal(
    GIFT_TEXTS.adminCloseConfirm,
    "Ukončit Ježíškování? Smažou se všechny páry a osobní odkazy přestanou fungovat. Kdo ještě nerozbalil, už neuvidí, komu kupuje. Vrátit to nejde."
  );
  assert.ok(
    read("components/help/sections/AdminHelp.tsx").includes(
      "Před Vánoci. Po zapnutí se v menu objeví stránka Ježíškování, kde losování spustíte. Po předání dárků ho tam ukončete a pak Ježíškování v Nastavení chapteru zase vypněte. Dokud losování běží, vypnout nejde. Neukončujte ho před předáním, páry i osobní odkazy tím zaniknou a vrátit to nejde."
    )
  );
  ok("texty doslova, potvrzení vypnutí bez bonusu a jako poslední");

  for (const [today, expected] of [
    ["2027-01-01", false],
    ["2027-03-17", false],
    ["2027-03-18", true],
    ["2027-12-01", true],
  ] as const) {
    assert.equal(isPastSeason("2026-12-17", today), expected, today);
  }
  ok("isPastSeason: víc než 90 dní po předání");
}

async function sqlTests() {
  // `chapter-settings.ts` používá React `cache`, v holém Node chybí. Průchozí náhrada dotazy nemění.
  const reactMod = createRequire(__filename)("react") as { cache?: unknown };
  if (typeof reactMod.cache !== "function") reactMod.cache = <T>(fn: T): T => fn;
  const { readSettingsSql, saveChapterSettingsSql } = await import("../lib/db/queries/chapter-settings");

  const PGlite = loadPglite();
  if (!PGlite) {
    const msg = "PGlite nenalezen (nastav PGLITE_MODULE_DIR). SQL scénáře vypínače PŘESKOČENY.";
    if (process.env.REQUIRE_PGLITE === "1") {
      console.error(msg);
      process.exit(1);
    }
    console.log(`UPOZORNĚNÍ: ${msg}`);
    return;
  }

  const fresh = async () => {
    const db = new PGlite();
    await db.waitReady;
    await db.exec(BASE_DDL);
    for (const step of GIFT_DDL_STEPS) await db.exec(doBlock(step.ddl));
    const run = async (q: SQL) => {
      const c = dialect.sqlToQuery(q);
      return (await db.query(c.sql, c.params as unknown[])).rows;
    };
    const draw = async (status: string | null) => {
      await db.exec("DELETE FROM gift_draw");
      if (status) {
        await db.query(
          "INSERT INTO gift_draw (status, price_text, exchange_date, participant_count) VALUES ($1, 'x', '2026-12-17', 2)",
          [status]
        );
      }
    };
    const enabled = async () => (await db.query("SELECT gifts_enabled FROM chapter_settings")).rows[0].gifts_enabled;
    const settings = () => resolveChapterSettings(async () => (await run(readSettingsSql()))[0]);
    return { db, run, draw, enabled, settings };
  };

  for (const [status, expected] of [
    [null, false],
    ["closed", false],
    ["active", true],
    ["preparing", true],
  ] as const) {
    const t = await fresh();
    await t.draw(status);
    await t.db.exec(doBlock(GIFTS_ENABLED_DDL));
    assert.equal(await t.enabled(), expected, `losování ${status}`);
    await t.db.exec(`UPDATE chapter_settings SET gifts_enabled = ${!expected}`);
    await t.db.exec(doBlock(GIFTS_ENABLED_DDL));
    assert.equal(await t.enabled(), !expected, `druhý běh nepřepíše ruční volbu (${status})`);
    const col = (
      await t.db.query(
        "SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'chapter_settings' AND column_name = 'gifts_enabled'"
      )
    ).rows[0];
    assert.deepEqual(col, { data_type: "boolean", is_nullable: "NO", column_default: "false" });
    await t.db.close();
  }
  ok("migrace dvakrát pro stavy žádné, closed, active, preparing");

  const t = await fresh();
  const actor = String((await t.db.query("INSERT INTO member (name) VALUES ($1) RETURNING id", [`A ${randomUUID()}`])).rows[0].id);
  await t.db.exec("UPDATE chapter_settings SET burza_enabled = false, meeting_weekday = 2, meeting_time = '08:15'");
  const beforeMigration = await t.settings();
  assert.deepEqual(beforeMigration, {
    mastermindEnabled: true,
    burzaEnabled: false,
    semaforEnabled: true,
    giftsEnabled: true,
    meetingWeekday: 2,
    meetingTime: "08:15",
  });
  ok("čtení bez sloupce projde a ostatní nastavení zůstanou skutečná");

  await assert.rejects(t.run(saveChapterSettingsSql(beforeMigration, actor)), (e: unknown) => (e as { code?: string }).code === "42703");
  ok("uložení před migrací dá 42703");

  await t.db.exec(doBlock(GIFTS_ENABLED_DDL));
  assert.equal((await t.settings()).giftsEnabled, false);
  const save = async (input: ChapterSettings) => (await t.run(saveChapterSettingsSql(input, actor)))[0];
  const on: ChapterSettings = { ...beforeMigration, giftsEnabled: true };
  let row = await save(on);
  assert.equal(row.gift_blocked, false);
  assert.equal(Number(row.updated), 1);
  assert.equal((await t.settings()).giftsEnabled, true);
  ok("čtení po migraci a zapnutí");

  for (const status of ["active", "preparing"]) {
    await t.draw(status);
    const snapshot = JSON.stringify((await t.db.query("SELECT * FROM chapter_settings")).rows);
    row = await save({ ...on, giftsEnabled: false, burzaEnabled: true, meetingTime: "09:00" });
    assert.equal(row.gift_blocked, true, status);
    assert.equal(Number(row.updated), 0, status);
    assert.equal(JSON.stringify((await t.db.query("SELECT * FROM chapter_settings")).rows), snapshot, status);
    row = await save({ ...on, meetingTime: "09:00" });
    assert.equal(row.gift_blocked, false);
    assert.equal(Number(row.updated), 1);
    await save(on);
  }
  ok("vypnutí při active a preparing nezapíše nic, ostatní nastavení uložit jde");

  await t.db.exec("UPDATE chapter_settings SET gifts_enabled = false");
  row = await save({ ...on, giftsEnabled: false, meetingTime: "09:15" });
  assert.equal(row.gift_blocked, false);
  assert.equal(Number(row.updated), 1);
  row = await save(on);
  assert.equal(Number(row.updated), 1);
  assert.equal(await t.enabled(), true);
  ok("„vypnuto a losování běží“: jiné nastavení i zapnutí jde uložit");

  await t.draw("closed");
  row = await save({ ...on, giftsEnabled: false });
  assert.equal(row.gift_blocked, false);
  assert.equal(await t.enabled(), false);
  ok("po ukončení losování jde vypnout");
  await t.db.close();
}

function staticTests() {
  before(code("app/api/gifts/start/route.ts"), 'await requireFeature("gifts")', "await req.json(", "start");
  const resend = code("app/api/gifts/resend-start/route.ts");
  before(resend, 'await requireFeature("gifts")', "await getActiveDraw(", "resend-start");
  before(resend, 'await requireFeature("gifts")', "await sendStartMails(", "resend-start");
  ok("start a resend-start: guard před čtením těla, losování i rozesílkou");

  const page = code("app/(app)/jezisek/page.tsx");
  before(page, 'await featureOff("gifts")', "await loadDraw(", "/jezisek");
  assert.ok(page.includes('draw?.status === "closed" && isPastSeason(draw.exchangeDate, today)) draw = null'));
  before(code("app/j/[token]/page.tsx"), 'await featureOff("gifts")', "await verifyGiftToken(", "/j");
  ok("/jezisek a /j: guard před čtením, staré losování jen ukončené");

  const actions = code("actions/gifts.ts");
  const resolve = actions.slice(actions.indexOf("async function resolveParticipant"), actions.indexOf("export interface UnwrapData"));
  before(resolve, 'await featureOff("gifts")', "await verifyGiftToken(", "resolveParticipant");
  before(resolve, 'await featureOff("gifts")', "await requireAuth(", "resolveParticipant");
  const parts = new Map(actions.split("export async function ").slice(1).map((p) => [p.slice(0, p.indexOf("(")), p]));
  for (const name of ["unwrapGift", "setGiftBought"]) assert.ok(parts.get(name)?.includes("await resolveParticipant("), name);
  for (const name of ["cancelGiftDrawAction", "closeGiftDrawAction"]) {
    const body = parts.get(name);
    assert.ok(body && !/featureOff|requireFeature/.test(body), name);
  }
  ok("akce člena mají guard, zrušení a ukončení záměrně ne");

  const cron = code("app/api/cron/gifts/route.ts");
  before(cron, 'await featureOff("gifts")', "await runGiftCron(", "cron");
  assert.ok(/if \(await getActiveDraw\(\)\) console\.warn\(/.test(cron));
  assert.ok(cron.includes("{ worked: false, sent: 0, failed: 0, skipped: 0 }"));
  ok("cron: vypnutá část nevolá rozesílku, varuje jen při běžícím losování");

  const libs = readdirSync(path.join(process.cwd(), "lib/gifts")).map((f) => `lib/gifts/${f}`);
  for (const f of [...libs, "lib/db/queries/gifts.ts"]) {
    assert.ok(!/from\s+["'][^"']*(chapter-settings|feature-guard)["']/.test(read(f)), f);
  }
  const migration = read("scripts/migrate-iter-054-vypinac.ts");
  assert.ok(!/gift_participant|receiver|giver|member_id|\bname\b/.test(migration));
  ok("lib/gifts a queries bez guardu, migrace nevypisuje id ani jména");
}

async function main() {
  pureTests();
  await sqlTests();
  staticTests();
  console.log(`\n${n} testů prošlo.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
