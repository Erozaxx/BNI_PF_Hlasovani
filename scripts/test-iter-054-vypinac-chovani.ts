/**
 * Test iter-054, vypínač Ježíškování, chování (review T-016 MINOR-1, MINOR-2,
 * NIT-2): spouští skutečné route handlery, akce, stránky a formulář a ověřuje,
 * že guard opravdu něco zastaví. Náhrady (přes `require.cache`) jsou jen na
 * okrajích: session, losování, rozesílky, komponenty a driver DB, pod kterým
 * běží PGlite, takže nastavení se čte a ukládá produkčním SQL. Bez
 * DATABASE_URL a bez sítě. `REQUIRE_PGLITE=1` z chybějícího PGlite udělá chybu.
 *
 * Spuštění: REQUIRE_PGLITE=1 npx tsx scripts/test-iter-054-vypinac-chovani.ts
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { NextRequest } from "next/server";
import { GIFTS_ENABLED_DDL } from "../lib/chapter/gifts-ddl";
import { CHAPTER_SETTINGS_TEXTS, FEATURE_OFF_ACTION_TEXT } from "../lib/chapter/texts";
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

const req = createRequire(__filename);
function stub(id: string, exports: Record<string, unknown>) {
  const file = req.resolve(id);
  req.cache[file] = { id: file, filename: file, loaded: true, exports } as unknown as NodeJS.Module;
}

/** Záznam volání náhrad. */
let calls: string[] = [];
const spy =
  <T>(name: string, result: T) =>
  async () => {
    calls.push(name);
    return result;
  };

type El = { type: unknown; props: Record<string, unknown> };
/** Všechny elementy vráceného stromu (komponenty se nespouštějí). */
function elements(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) for (const child of node) elements(child, out);
  else if (node && typeof node === "object" && "props" in node) {
    out.push(node as El);
    elements((node as El).props.children, out);
  }
  return out;
}
const texts = (node: unknown) => elements(node).map((e) => e.props.children).filter((c) => typeof c === "string");

async function main() {
  const PGlite = loadPglite();
  if (!PGlite) {
    const msg = "PGlite nenalezen (nastav PGLITE_MODULE_DIR). Testy chování vypínače PŘESKOČENY.";
    if (process.env.REQUIRE_PGLITE === "1") {
      console.error(msg);
      process.exit(1);
    }
    console.log(`UPOZORNĚNÍ: ${msg}`);
    return;
  }

  const db = new PGlite();
  await db.waitReady;
  await db.exec(`
    CREATE TABLE member (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL);
    CREATE TABLE chapter_settings (
      id smallint PRIMARY KEY DEFAULT 1,
      mastermind_enabled boolean NOT NULL DEFAULT TRUE,
      burza_enabled boolean NOT NULL DEFAULT TRUE,
      semafor_enabled boolean NOT NULL DEFAULT TRUE,
      meeting_weekday smallint NOT NULL DEFAULT 4,
      meeting_time time NOT NULL DEFAULT '07:30',
      updated_at timestamptz NOT NULL DEFAULT now(),
      updated_by uuid REFERENCES member(id) ON DELETE SET NULL
    );
    INSERT INTO chapter_settings (id) VALUES (1);
  `);
  for (const step of GIFT_DDL_STEPS) await db.exec(doBlock(step.ddl));
  await db.exec(doBlock(GIFTS_ENABLED_DDL));
  const actorId = String((await db.query("INSERT INTO member (name) VALUES ('A') RETURNING id")).rows[0].id);

  // ── Náhrady na okrajích ────────────────────────────────────
  const reactMod = req("react") as Record<string, unknown>;
  reactMod.cache = <T>(fn: T): T => fn;
  const dialect = new PgDialect();
  let dbDown = false;
  stub("drizzle-orm/neon-http", {
    drizzle: () => ({
      execute: async (q: SQL) => {
        if (dbDown) throw new Error("db down");
        const c = dialect.sqlToQuery(q);
        return { rows: (await db.query(c.sql, c.params as unknown[])).rows };
      },
    }),
  });
  stub("../lib/db/client", { getSql: () => null });

  const session = { memberId: actorId, name: "A", role: "member", permissions: [] };
  const allowed = async () => ({ success: true, session });
  stub("../lib/auth/guards", {
    requireAuth: allowed,
    requirePermission: allowed,
    requirePasswordSession: allowed,
    requirePermissionForRoute: async () => ({ session }),
  });
  stub("../lib/auth/page-guard", { requirePageSession: async () => session });
  stub("next/cache", { revalidatePath: () => {} });
  stub("../lib/ops/event-log", { logOpsEvent: async () => {} });
  stub("../lib/gifts/ops", { logGiftGuiEvent: async () => {} });
  stub("../lib/auth/login-link", { getAppUrl: () => "https://example.invalid" });

  let activeDraw: Record<string, unknown> | null = null;
  const participant = { id: "p", giverId: "g", giverActive: true, unwrapped: false, bought: false };
  const draw = { id: "d", status: "active", exchangeDate: "2999-12-17", priceText: "x", participantCount: 2 };
  stub("../lib/db/queries/gifts", {
    getActiveDraw: async () => {
      calls.push("getActiveDraw");
      return activeDraw;
    },
    getCurrentDraw: async () => {
      calls.push("getCurrentDraw");
      return activeDraw;
    },
    getParticipantForMember: spy("getParticipantForMember", participant),
    getAdminOverview: spy("getAdminOverview", null),
    listEligibleMembers: spy("listEligibleMembers", []),
    markUnwrapped: spy("markUnwrapped", undefined),
    setBought: spy("setBought", undefined),
    closeDraw: spy("closeDraw", true),
    deleteDraw: spy("deleteDraw", true),
  });
  stub("../lib/gifts/token", {
    currentClientIp: async () => "ip",
    verifyGiftToken: async () => {
      calls.push("verifyGiftToken");
      return { status: "ok", participant, draw };
    },
  });
  stub("../lib/gifts/reveal", { buildReveal: spy("buildReveal", {}) });
  stub("../lib/gifts/send-start", { sendStartMails: spy("sendStartMails", { sent: 1, failed: 0 }) });
  stub("../lib/gifts/start", { startGiftDraw: spy("startGiftDraw", { ok: true, drawId: "d", count: 2 }) });
  const cronResult = { worked: true, sent: 3, failed: 0, skipped: 1 };
  stub("../lib/gifts/cron", { runGiftCron: spy("runGiftCron", cronResult) });
  const FeatureOff = () => null;
  const GiftBox = () => null;
  stub("../components/chapter/FeatureOff", { FeatureOff });
  stub("../components/gifts/GiftBox", { GiftBox });
  stub("../components/gifts/GiftAdminPanel", { GiftAdminPanel: () => null });
  stub("../components/ui/Card", { Card: () => null });
  stub("next/link", { default: () => null, __esModule: true });

  const setEnabled = async (value: boolean) => {
    await db.exec(`UPDATE chapter_settings SET gifts_enabled = ${value}`);
    calls = [];
  };

  const start = await import("../app/api/gifts/start/route");
  const resend = await import("../app/api/gifts/resend-start/route");
  const cron = await import("../app/api/cron/gifts/route");
  const actions = await import("../actions/gifts");
  const settingsActions = await import("../actions/chapter-settings");
  const JezisekPage = (await import("../app/(app)/jezisek/page")).default;
  const LinkPage = (await import("../app/j/[token]/page")).default;

  const post = (url: string, body?: unknown) =>
    new NextRequest(url, {
      method: "POST",
      headers: { origin: "https://example.invalid", host: "example.invalid" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const startRequest = () =>
    post("https://example.invalid/api/gifts/start", { priceText: "x", exchangeDate: "2999-12-17", expectedCount: 2 });
  const resendRequest = () => post("https://example.invalid/api/gifts/resend-start");

  // ── Route start a resend-start ─────────────────────────────
  activeDraw = draw;
  for (const [name, handler, request] of [
    ["start", start.POST, startRequest],
    ["resend-start", resend.POST, resendRequest],
  ] as const) {
    await setEnabled(false);
    const off = await handler(request());
    assert.equal(off.status, 409, name);
    assert.deepEqual(await off.json(), { error: FEATURE_OFF_ACTION_TEXT }, name);
    assert.deepEqual([...calls], [], `${name}: vypnutá část nesmí nic spustit`);

    await setEnabled(true);
    const on = await handler(request());
    assert.equal(on.status, 200, name);
    assert.ok(calls.includes("sendStartMails"), name);

    calls = [];
    dbDown = true;
    const broken = await handler(request());
    dbDown = false;
    assert.equal(broken.status, 500, name);
    assert.equal(broken.headers.get("cache-control"), "no-store", name);
    assert.deepEqual(await broken.json(), { error: GIFT_TEXTS.adminStartFailed }, name);
    assert.deepEqual([...calls], [], name);
  }
  ok("start a resend-start: vypnuto 409 a nic se nespustí, zapnuto rozešle, chyba čtení 500 JSON");

  // ── Cron ───────────────────────────────────────────────────
  process.env.CRON_SECRET = "test-secret";
  const warnings: string[] = [];
  const realWarn = console.warn;
  const realLog = console.log;
  const runCron = async () => {
    console.warn = (m: string) => void warnings.push(m);
    console.log = () => {};
    try {
      const res = await cron.GET(
        new NextRequest("https://example.invalid/api/cron/gifts", { headers: { authorization: "Bearer test-secret" } })
      );
      return (await res.json()) as unknown;
    } finally {
      console.warn = realWarn;
      console.log = realLog;
    }
  };
  const idle = { worked: false, sent: 0, failed: 0, skipped: 0 };
  activeDraw = null;
  await setEnabled(false);
  assert.deepEqual(await runCron(), idle);
  assert.ok(!calls.includes("runGiftCron"));
  assert.deepEqual(warnings, []);
  activeDraw = draw;
  calls = [];
  assert.deepEqual(await runCron(), idle);
  assert.ok(!calls.includes("runGiftCron"));
  assert.equal(warnings.length, 1);
  await setEnabled(true);
  assert.deepEqual(await runCron(), cronResult);
  assert.ok(calls.includes("runGiftCron"));
  assert.equal(warnings.length, 1);
  ok("cron: vypnuto nic neposílá a varuje jen při běžícím losování, zapnuto rozesílá");

  // ── Akce člena a správy ────────────────────────────────────
  for (const via of [{ kind: "session" }, { kind: "token", token: "t" }] as const) {
    await setEnabled(false);
    for (const result of [await actions.unwrapGift(via), await actions.setGiftBought(via, true)]) {
      assert.deepEqual(result, { success: false, error: GIFT_TEXTS.ended }, via.kind);
    }
    assert.deepEqual([...calls], [], `${via.kind}: vypnutá část nic nečte ani nezapíše`);
    await setEnabled(true);
    assert.equal((await actions.unwrapGift(via)).success, true, via.kind);
    assert.equal((await actions.setGiftBought(via, true)).success, true, via.kind);
    assert.ok(calls.includes("markUnwrapped") && calls.includes("setBought"), via.kind);
  }
  await setEnabled(false);
  assert.equal((await actions.cancelGiftDrawAction()).success, true);
  assert.equal((await actions.closeGiftDrawAction()).success, true);
  assert.ok(calls.includes("deleteDraw") && calls.includes("closeDraw"));
  ok("rozbalení a šoupátko vypnutá část odmítne, zrušení a ukončení fungují vždy");

  // ── Stránky ────────────────────────────────────────────────
  activeDraw = null;
  const linkProps = { params: Promise.resolve({ token: "t" }) };
  await setEnabled(false);
  let tree: unknown = await JezisekPage();
  assert.equal((tree as El).type, FeatureOff);
  assert.deepEqual([...calls], []);
  tree = await LinkPage(linkProps);
  assert.ok(texts(tree).includes(GIFT_TEXTS.ended));
  assert.ok(!elements(tree).some((e) => e.type === GiftBox));
  assert.deepEqual([...calls], []);
  await setEnabled(true);
  tree = await JezisekPage();
  assert.ok(!elements(tree).some((e) => e.type === FeatureOff));
  assert.ok(texts(tree).includes(GIFT_TEXTS.notStarted));
  assert.ok(calls.includes("getCurrentDraw"));
  calls = [];
  tree = await LinkPage(linkProps);
  assert.ok(elements(tree).some((e) => e.type === GiftBox));
  assert.ok(calls.includes("verifyGiftToken"));
  ok("/jezisek a /j: vypnuto ukáže vypnutou část a nic nečte, zapnuto balíček");

  // ── Uložení nastavení ──────────────────────────────────────
  await setEnabled(true);
  await db.exec(
    "INSERT INTO gift_draw (status, price_text, exchange_date, participant_count) VALUES ('active', 'x', '2026-12-17', 2)"
  );
  const input = {
    mastermindEnabled: true,
    burzaEnabled: true,
    semaforEnabled: true,
    giftsEnabled: false,
    meetingWeekday: 4,
    meetingTime: "09:00",
  };
  assert.deepEqual(await settingsActions.saveChapterSettingsAction(input), {
    success: false,
    error: CHAPTER_SETTINGS_TEXTS.giftOpen,
  });
  assert.equal((await db.query("SELECT gifts_enabled FROM chapter_settings")).rows[0].gifts_enabled, true);
  ok("uložení: vypnutí při otevřeném losování vrátí chybu giftOpen");

  // ── Formulář (vlastní minimální hooky, bez DOM) ────────────
  const state: unknown[] = [];
  let hook = 0;
  reactMod.useState = (initial: unknown) => {
    const i = hook++;
    if (i >= state.length) state.push(initial);
    return [state[i], (next: unknown) => (state[i] = typeof next === "function" ? next(state[i]) : next)];
  };
  const sent: (typeof input)[] = [];
  stub("../actions/chapter-settings", {
    saveChapterSettingsAction: async (draft: typeof input) => {
      sent.push(draft);
      return sent.length === 1
        ? { success: false, error: CHAPTER_SETTINGS_TEXTS.giftOpen }
        : { success: true, data: { settings: draft, changed: true } };
    },
  });
  stub("../components/ui/Toast", { useToast: () => ({ showToast: () => {} }) });
  stub("../components/ui/Select", { Select: () => null });
  const confirms: string[] = [];
  (globalThis as { window?: unknown }).window = { confirm: (t: string) => confirms.push(t) > 0 };
  const { ChapterSettingsForm } = await import("../app/(app)/admin/nastaveni/ChapterSettingsForm");

  const render = () => {
    hook = 0;
    return ChapterSettingsForm({ initial: { ...input, giftsEnabled: true, meetingTime: "07:30" } }) as unknown as El;
  };
  const toggle = (name: string) => {
    const label = elements(render()).find((e) => e.type === "label" && texts(e).includes(name));
    assert.ok(label, `přepínač ${name} chybí`);
    const box = elements(label).find((e) => e.type === "input");
    assert.ok(box);
    return box.props as { checked: boolean; onChange: (e: unknown) => void };
  };
  const submit = async () => {
    (render().props.onSubmit as (e: unknown) => void)({ preventDefault: () => {} });
    await new Promise((resolve) => setImmediate(resolve));
  };
  assert.equal(toggle("Ježíškování").checked, true);
  toggle("Ježíškování").onChange({ target: { checked: false } });
  toggle("Burza pomoci").onChange({ target: { checked: false } });
  await submit();
  assert.equal(toggle("Ježíškování").checked, true, "po odmítnutí zpět zapnuto");
  assert.equal(toggle("Burza pomoci").checked, false, "ostatní rozdělané změny zůstanou");
  assert.ok(texts(render()).includes(CHAPTER_SETTINGS_TEXTS.giftOpen), "hláška zůstane");
  confirms.length = 0;
  await submit();
  assert.equal(sent[1].giftsEnabled, true);
  assert.ok(!confirms.some((t) => t.includes("Ježíškování")));
  assert.ok(!texts(render()).includes(CHAPTER_SETTINGS_TEXTS.giftOpen));
  ok("formulář: přepínač Ježíškování existuje, po odmítnutí se vrátí a další uložení projde");

  await db.close();
  console.log(`\n${n} testů prošlo.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
