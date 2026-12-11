/**
 * Test iter-054, SQL (arch kap. 15 bod 8): produkční `*Sql` funkce z
 * lib/db/queries/gifts.ts se vyrenderují přes `PgDialect.sqlToQuery` a spustí
 * nad PGlite in-process, DDL přesně z lib/gifts/ddl.ts (LL-006). Bez
 * DATABASE_URL, bez sítě a bez Resendu. `REQUIRE_PGLITE=1` z chybějícího PGlite
 * udělá chybu. Data smyšlená.
 *
 * Spuštění: REQUIRE_PGLITE=1 npx tsx scripts/test-iter-054-sql.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { GIFT_DDL_STEPS, doBlock } from "../lib/gifts/ddl";
import {
  activateDrawSql,
  activeDrawSql,
  adminUnsentStartSql,
  claimGiftMailSql,
  clearReceiversSql,
  eligibleMembersSql,
  insertDrawSql,
  insertParticipantsSql,
  insertStartMailsSql,
  listUnsentStartMailsSql,
  oborIdeasSql,
  releaseGiftMailClaimSql,
  revealReceiverSql,
  shopTipCandidatesSql,
} from "../lib/db/queries/gifts";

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

/** Jen sloupce, které dotazy čtou (fixture jako v ostatních SQL testech). */
const MEMBER_DDL = `
CREATE TABLE member (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, email text,
  company text, obor text, display_order integer,
  deactivated_at timestamptz, inactive_until date
);`;

const dialect = new PgDialect();

async function main() {
  const PGlite = loadPglite();
  if (!PGlite) {
    const msg = "PGlite nenalezen (nastav PGLITE_MODULE_DIR). SQL scénáře iter-054 PŘESKOČENY.";
    if (process.env.REQUIRE_PGLITE === "1") {
      console.error(msg);
      process.exit(1);
    }
    console.log(`UPOZORNĚNÍ: ${msg}`);
    return;
  }
  const db = new PGlite();
  await db.waitReady;
  await db.exec(MEMBER_DDL);

  let expectFail = false;
  const run = async (q: SQL) => {
    const c = dialect.sqlToQuery(q);
    try {
      return (await db.query(c.sql, c.params as unknown[])).rows;
    } catch (e) {
      if (!expectFail) console.error(`SQL selhalo:\n${c.sql}`);
      throw e;
    }
  };
  const rows = async (text: string, params: unknown[] = []) => (await db.query(text, params)).rows;
  const count = async (table: string, where = "true") =>
    Number((await rows(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`))[0].n);
  const rejects = async (q: SQL): Promise<string | null> => {
    expectFail = true;
    try {
      await run(q);
      return null;
    } catch (e) {
      return String((e as { code?: string }).code ?? "err");
    } finally {
      expectFail = false;
    }
  };
  const mk = async (name: string, o: { email?: string | null; order?: number | null; deact?: string; until?: string | null } = {}) =>
    String(
      (
        await rows(
          `INSERT INTO member (name, email, display_order, deactivated_at, inactive_until)
           VALUES ($1, $2, $3, $4::timestamptz, $5::date) RETURNING id`,
          [name, o.email === undefined ? `${name.toLowerCase()}@example.invalid` : o.email, o.order ?? null, o.deact ?? null, o.until ?? null]
        )
      )[0].id
    );

  // ── 1. DDL dvakrát, v DO bloku jako migrace ──────────────
  for (const s of GIFT_DDL_STEPS) await db.exec(doBlock(s.ddl));
  for (const s of GIFT_DDL_STEPS) await db.exec(doBlock(s.ddl));
  assert.equal(await count("information_schema.tables", "table_name LIKE 'gift_%'"), 4);
  ok("DDL z lib/gifts/ddl.ts (4 tabulky) projde dvakrát bez chyby i v DO bloku");

  // ── 2. Aktivní členové, pořadí, e-mail ───────────────────
  const a = await mk("Adam", { order: 2 });
  const b = await mk("Božena", { order: 1 });
  const c = await mk("Cyril", { order: 3, email: "" });
  const d = await mk("Dana", { order: 4 });
  const eNever = await mk("Eva", { order: 5, deact: "2026-01-01T00:00:00Z" });
  const fTemp = await mk("Filip", { order: 6, deact: "2026-01-01T00:00:00Z", until: "2999-01-01" });
  const gBack = await mk("Gita", { order: 7, deact: "2026-01-01T00:00:00Z", until: "2026-01-02" });
  void d; void eNever; void fTemp;
  const el = await run(eligibleMembersSql());
  assert.deepEqual(
    el.map((r) => r.name),
    ["Božena", "Adam", "Cyril", "Dana", "Gita"],
    "pořadí podle display_order, trvale i dočasně neaktivní chybí, vrácená Gita je aktivní"
  );
  assert.equal(el.find((r) => r.name === "Cyril")?.has_email, false);
  assert.equal(el.find((r) => r.name === "Adam")?.has_email, true);
  ok("eligibleMembersSql: display_order, bez trvale i dočasně neaktivních, prázdný e-mail has_email=false");

  // ── 3. Jedno otevřené losování (gd_one_open) ─────────────
  const actor = a;
  const [d1] = await run(insertDrawSql({ priceText: "100 až 300 Kč", exchangeDate: "2026-12-17", count: 3, actorId: actor }));
  const drawId = String(d1.id);
  assert.equal(await rejects(insertDrawSql({ priceText: "x", exchangeDate: "2026-12-17", count: 3, actorId: actor })), "23505");
  ok("druhé losování při preparing: 23505 (gd_one_open)");

  assert.equal((await run(activeDrawSql())).length, 0);
  ok("dotaz na aktivní losování `preparing` nevidí");

  // ── 4. Účastníci a startovní maily ───────────────────────
  const ids = [a, b, c];
  const parts = [
    { id: randomUUID(), giverId: a, receiverId: b, tokenHash: "t1" },
    { id: randomUUID(), giverId: b, receiverId: c, tokenHash: "t2" },
    { id: randomUUID(), giverId: c, receiverId: a, tokenHash: "t3" },
  ];
  await run(insertParticipantsSql(drawId, parts));
  assert.equal(await count("gift_participant"), 3);
  await run(insertStartMailsSql(parts.map((p) => p.id), "2026-12-11"));
  assert.equal(await count("gift_mail", "kind = 'start' AND sent_at IS NULL"), 3);
  assert.equal(await rejects(insertParticipantsSql(drawId, [{ id: randomUUID(), giverId: a, receiverId: c, tokenHash: "t9" }])), "23505");
  assert.equal(await rejects(insertParticipantsSql(drawId, [{ id: randomUUID(), giverId: d, receiverId: c, tokenHash: "t1" }])), "23505");
  void ids;
  ok("INSERT účastníků a startovních claimů; duplicitní dárce i token odmítnuty");

  // ── 5. Aktivace s guardem ────────────────────────────────
  assert.equal((await run(activateDrawSql(drawId))).length, 1);
  assert.equal((await run(activateDrawSql(drawId))).length, 0);
  assert.equal((await run(activeDrawSql())).length, 1);
  assert.equal(await rejects(insertDrawSql({ priceText: "x", exchangeDate: "2026-12-17", count: 3, actorId: actor })), "23505");
  ok("aktivace podruhé 0 řádků; druhé losování při active: 23505; aktivní losování se najde");

  // ── 6. Claim: předvytvořený start blokuje cron téhož dne ─
  const p1 = parts[0].id;
  const claim = (kind: string, onlyStart = false, day = "2026-12-11") =>
    run(claimGiftMailSql({ participantId: p1, day, kind, onlyStart }));
  assert.equal((await claim("look")).length, 0);
  ok("předvytvořený start řádek (čerstvý) blokuje claim cronu téhož dne");

  await db.exec(`UPDATE gift_mail SET claimed_at = now() - interval '6 minutes' WHERE participant_id = '${p1}'`);
  assert.equal((await claim("look", true)).length, 1, "start je start, onlyStart ho smí převzít");
  assert.equal((await claim("look")).length, 0, "čerstvě převzatý řádek druhý claim nezíská");
  await db.exec(`UPDATE gift_mail SET claimed_at = now() - interval '6 minutes' WHERE participant_id = '${p1}'`);
  assert.equal(String((await rows(`SELECT kind FROM gift_mail WHERE participant_id = '${p1}'`))[0].kind), "look");
  ok("claim po 6 minutách bez sent_at uspěje a přepíše kind; hned další claim ne");

  assert.equal((await claim("buy", true)).length, 0, "onlyStart nepřevezme look");
  assert.equal((await claim("buy")).length, 1, "cron převezme zastaralý look");
  await db.exec(`UPDATE gift_mail SET sent_at = now(), claimed_at = now() - interval '10 minutes' WHERE participant_id = '${p1}'`);
  assert.equal((await claim("buy")).length, 0, "odeslaný řádek se nepřebírá");
  assert.equal((await claim("look", false, "2026-12-12")).length, 1, "další den nový řádek");
  ok("onlyStart převezme jen start; odeslaný řádek nikdy; další den nový claim");

  // ── 7. revealReceiver: jméno, aktivita, smazaný ──────────
  const r1 = await run(revealReceiverSql(parts[0].id));
  assert.equal(r1[0].name, "Božena");
  assert.equal(r1[0].active, true);
  await db.exec(`UPDATE member SET deactivated_at = now(), inactive_until = NULL WHERE id = '${b}'`);
  assert.equal((await run(revealReceiverSql(parts[0].id)))[0].active, false);
  await db.exec(`DELETE FROM member WHERE id = '${b}'`);
  const gone = await run(revealReceiverSql(parts[0].id));
  assert.equal(gone[0].receiver_id, null);
  assert.equal(gone[0].name, null);
  assert.equal(await count("gift_participant"), 2, "smazaný obdarovaný dárce nesmaže, smaže se jen jeho vlastní účast (kaskáda přes giver_id)");
  ok("revealReceiverSql: jméno a aktivita; smazaný obdarovaný dá NULL (SET NULL), smazaný člen kaskádou smaže jen svou účast");

  // ── 8. Kaskáda z gift_draw ───────────────────────────────
  assert.ok(await count("gift_mail") > 0);
  await db.exec(`DELETE FROM gift_draw WHERE id = '${drawId}'`);
  assert.equal(await count("gift_participant"), 0);
  assert.equal(await count("gift_mail"), 0);
  ok("ON DELETE CASCADE z gift_draw smaže účastníky i záznamy mailů");

  // ── 9. closed uvolní místo pro nové losování ─────────────
  const [d2] = await run(insertDrawSql({ priceText: "x", exchangeDate: "2026-12-17", count: 2, actorId: gBack }));
  await db.exec(`UPDATE gift_draw SET status = 'closed' WHERE id = '${String(d2.id)}'`);
  const [d3] = await run(insertDrawSql({ priceText: "y", exchangeDate: "2026-12-24", count: 2, actorId: gBack }));
  assert.ok(d3.id);
  assert.equal(await rejects(insertDrawSql({ priceText: "", exchangeDate: "2026-12-24", count: 2, actorId: gBack })), "23514");
  assert.equal(await rejects(insertDrawSql({ priceText: "z", exchangeDate: "2026-12-24", count: 1, actorId: gBack })), "23514");
  ok("uzavřené losování nebrání novému; CHECK na cenu a počet účastníků");

  // ── 10. gift_obor_ideas ──────────────────────────────────
  await db.exec(`INSERT INTO gift_obor_ideas (obor, ideas) VALUES ('Test', '[]'::jsonb)`);
  let bad = false;
  try {
    await db.exec(`INSERT INTO gift_obor_ideas (obor, ideas) VALUES ('Zle', '{}'::jsonb)`);
  } catch {
    bad = true;
  }
  assert.ok(bad, "ideas musí být pole");
  ok("gift_obor_ideas: CHECK na pole");

  // ── 11. Nápady podle oboru: přesná shoda trim(obor) ──────
  await db.exec(
    `INSERT INTO gift_obor_ideas (obor, ideas, sells_gifts, shop_hint) VALUES
       ('Knihy', '[{"text":"a","priceCzk":100}]'::jsonb, true, 'Nakup v prodejně.'),
       ('Reality', '[{"text":"b","priceCzk":200}]'::jsonb, false, NULL),
       ('Kavárna', '[{"text":"c","priceCzk":300}]'::jsonb, true, NULL)`
  );
  assert.equal((await run(oborIdeasSql("Knihy"))).length, 1);
  assert.equal((await run(oborIdeasSql("knihy"))).length, 0, "přesná shoda, ne bez ohledu na velikost");
  assert.equal((await run(oborIdeasSql("Knihy a papír"))).length, 0, "bez shody se použije záložní sada");
  ok("oborIdeasSql: přesná shoda na obor, bez shody žádný řádek");

  // ── 12. Tip: aktivní prodejci, bez dárce a obdarovaného ──
  const setObor = (id: string, obor: string) => db.exec(`UPDATE member SET obor = '${obor}', company = 'Firma ${obor}' WHERE id = '${id}'`);
  const giver = await mk("Dárce", { order: 20 });
  const receiver = await mk("Obdarovaný", { order: 21 });
  const shopA = await mk("ProdejceA", { order: 22 });
  const shopB = await mk("ProdejceB", { order: 23 });
  const shopOff = await mk("ProdejceNeaktivni", { order: 24, deact: "2026-01-01T00:00:00Z" });
  const noShop = await mk("Realitka", { order: 25 });
  await setObor(giver, " Knihy ");
  await setObor(receiver, "Kavárna");
  await setObor(shopA, " Knihy");
  await setObor(shopB, "Kavárna ");
  await setObor(shopOff, "Knihy");
  await setObor(noShop, "Reality");
  const cands = await run(shopTipCandidatesSql(giver, receiver));
  assert.deepEqual(cands.map((r) => r.name).sort(), ["ProdejceA", "ProdejceB"]);
  assert.equal(cands.find((r) => r.name === "ProdejceA")?.shop_hint, "Nakup v prodejně.");
  assert.equal((await run(shopTipCandidatesSql(shopA, shopB))).filter((r) => r.name === "Dárce").length, 1, "dárce z jiné dvojice smí být tip");
  ok("shopTipCandidatesSql: obor po trim, jen sells_gifts, jen aktivní, bez dárce a obdarovaného");

  // ── 13. M-1: panel a „Poslat znovu“ počítají totéž ───────
  await db.exec(`UPDATE gift_draw SET status = 'closed' WHERE status <> 'closed'`);
  const [d4] = await run(insertDrawSql({ priceText: "q", exchangeDate: "2026-12-30", count: 4, actorId: gBack }));
  const d4id = String(d4.id);
  const m1 = await mk("M1", { order: 31 });
  const m2 = await mk("M2", { order: 32 });
  const m3 = await mk("M3", { order: 33 });
  const m4 = await mk("M4", { order: 34 });
  const gp = [
    { id: randomUUID(), g: m1, r: m2 },
    { id: randomUUID(), g: m2, r: m3 },
    { id: randomUUID(), g: m3, r: m4 },
    { id: randomUUID(), g: m4, r: m1 },
  ];
  await run(insertParticipantsSql(d4id, gp.map((x, i) => ({ id: x.id, giverId: x.g, receiverId: x.r, tokenHash: `h${i}` }))));
  await run(insertStartMailsSql(gp.map((x) => x.id), "2026-12-11"));
  const both = async () => ({
    total: Number((await run(adminUnsentStartSql(d4id, "2026-12-11")))[0].total),
    list: (await run(listUnsentStartMailsSql(d4id, "2026-12-11"))).length,
  });
  assert.deepEqual(await both(), { total: 4, list: 4 });
  await db.exec(`UPDATE member SET deactivated_at = now(), inactive_until = NULL WHERE id = '${m1}'`);
  await db.exec(`UPDATE member SET email = '' WHERE id = '${m2}'`);
  assert.deepEqual(await both(), { total: 2, list: 2 }, "neaktivní dárce a prázdný e-mail se nepočítají");
  await db.exec(`UPDATE gift_mail SET mail_day = '2026-12-10' WHERE participant_id = '${gp.find((x) => x.g === m3)!.id}'`);
  assert.deepEqual(await both(), { total: 1, list: 1 }, "řádek z jiného dne se nepočítá");
  await db.exec(`UPDATE gift_mail SET kind = 'look' WHERE participant_id = '${gp.find((x) => x.g === m4)!.id}'`);
  assert.deepEqual(await both(), { total: 0, list: 0 }, "řádek, který už není start, se nepočítá");
  ok("M-1: adminUnsentStartSql a listUnsentStartMailsSql sdílejí podmínky (aktivní, e-mail, dnešní start)");

  // ── 14. M-4: vrácení claimu po selhání odeslání ──────────
  const pm = gp.find((x) => x.g === m4)!.id;
  await db.exec(`UPDATE gift_mail SET kind = 'look', claimed_at = now(), sent_at = NULL WHERE participant_id = '${pm}'`);
  assert.equal((await run(claimGiftMailSql({ participantId: pm, day: "2026-12-11", kind: "look", onlyStart: false }))).length, 0, "čerstvý claim blokuje");
  await run(releaseGiftMailClaimSql(pm, "2026-12-11"));
  assert.equal((await run(claimGiftMailSql({ participantId: pm, day: "2026-12-11", kind: "look", onlyStart: false }))).length, 1, "po vrácení smí záloha hned převzít");
  await db.exec(`UPDATE gift_mail SET sent_at = now(), claimed_at = now() WHERE participant_id = '${pm}'`);
  await run(releaseGiftMailClaimSql(pm, "2026-12-11"));
  assert.equal(await count("gift_mail", `participant_id = '${pm}' AND claimed_at > now() - interval '1 minute'`), 1, "odeslaný řádek se nevrací");
  ok("M-4: releaseGiftMailClaimSql uvolní jen neodeslaný řádek, claim jde převzít hned");

  // ── 15. M-3: vynulování párů po uzavření ─────────────────
  assert.equal(await count("gift_participant", `draw_id = '${d4id}' AND receiver_id IS NOT NULL`), 4);
  await run(clearReceiversSql(d4id));
  assert.equal(await count("gift_participant", `draw_id = '${d4id}' AND receiver_id IS NULL`), 4);
  assert.equal(await count("gift_participant", `draw_id = '${d4id}'`), 4, "účastníci i odkazy zůstávají");
  ok("M-3: clearReceiversSql vynuluje receiver_id, účastníci zůstanou");

  await db.close();
  console.log(`\n${n} testů prošlo`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
