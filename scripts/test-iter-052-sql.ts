/**
 * Test iter-052, SQL (testy 10 až 14 z arch kap. 12.1): produkční `*Sql` funkce
 * (`insertAnalysisSql`, `pruneAnalysesSql`, `deleteLatestAnalysisSql`,
 * `latestAnalysisSql`, `analysisVersionsSql`, `addItemSql`, `updateItemSql`,
 * `removeItemSql` a export dotazy) se vyrenderují přes `PgDialect.sqlToQuery` a
 * spustí nad PGlite in-process, DDL přesně z `lib/situations/ddl.ts` (LL-006).
 * Fixture `member`, `chapter_function`, `member_function` jako v
 * test-iter-051-sql.ts, ne `BASE_DDL` z iter-049, ať jde `actorHasPermissionSql`
 * nezjednodušený (LL-006 bod 2). Bez DATABASE_URL a bez sítě. `REQUIRE_PGLITE=1`
 * z chybějícího PGlite udělá chybu (npm run test:iter-052-sql). Data smyšlená.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  CLIENT_SITUATION_ANALYSIS_DDL,
  CLIENT_SITUATION_DDL,
  CLIENT_SITUATION_ITEM_DDL,
  CLIENT_SITUATION_SOURCE_DDL,
  doBlock,
} from "../lib/situations/ddl";
import {
  analysisVersionsSql,
  deleteLatestAnalysisSql,
  insertAnalysisSql,
  latestAnalysisSql,
  pruneAnalysesSql,
} from "../lib/db/queries/client-situation-analysis";
import {
  addItemSql,
  assembleExportData,
  exportItemsSql,
  exportMembersSql,
  exportSituationsSql,
  removeItemSql,
  updateItemSql,
  upsertHeadSql,
} from "../lib/db/queries/client-situations";
import { matchAnalysisToLive, parseAnalysisUpload, parseStoredPayload } from "../lib/situations/analysis";
import { buildMapData } from "../lib/situations/map-model";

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
      const mod = req("@electric-sql/pglite") as { PGlite: new () => PgLite };
      return mod.PGlite;
    } catch {
      /* zkusit další */
    }
  }
  return null;
}

let n = 0;
const ok = (m: string) => console.log(`ok ${++n}. ${m}`);

/** Jen sloupce, které dotazy čtou, včetně CHECK z ostré DB (fixture z test-iter-051-sql.ts). */
const DDL = `
CREATE TABLE member (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
  joined_at date NOT NULL DEFAULT '2020-01-01',
  password_hash text, management_role text,
  deactivated_at timestamptz, inactive_until date,
  company text, obor text
);
CREATE TABLE chapter_function (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, area text NOT NULL,
  display_order integer NOT NULL, permissions text[]
);
CREATE TABLE member_function (
  member_id uuid PRIMARY KEY REFERENCES member(id) ON DELETE CASCADE,
  function_id uuid NOT NULL REFERENCES chapter_function(id) ON DELETE RESTRICT
);
`;

const dialect = new PgDialect();

async function main() {
  const PGlite = loadPglite();
  if (!PGlite) {
    const msg =
      "PGlite nenalezen (nastav PGLITE_MODULE_DIR na adresář s node_modules/@electric-sql/pglite). SQL scénáře iter-052 PŘESKOČENY.";
    if (process.env.REQUIRE_PGLITE === "1") {
      console.error(msg);
      process.exit(1);
    }
    console.log(`UPOZORNĚNÍ: ${msg}`);
    return;
  }
  const db = new PGlite();
  await db.waitReady;
  await db.exec(DDL);

  const run = async (q: SQL) => {
    const c = dialect.sqlToQuery(q);
    try {
      return (await db.query(c.sql, c.params as unknown[])).rows;
    } catch (e) {
      console.error(`SQL selhalo:\n${c.sql}`);
      throw e;
    }
  };
  const rows = async (text: string, params: unknown[] = []) => (await db.query(text, params)).rows;
  const count = async (table: string, where = "true") =>
    Number((await rows(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`))[0].n);
  const rejects = async (text: string, params: unknown[] = []) => {
    try {
      await db.query(text, params);
      return false;
    } catch {
      return true;
    }
  };
  const mk = async (name: string, cols: Record<string, string | null> = {}): Promise<string> => {
    const keys = ["name", ...Object.keys(cols)];
    const vals = [name, ...Object.values(cols)];
    return String(
      (await rows(`INSERT INTO member (${keys.join(", ")}) VALUES (${vals.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`, vals))[0].id
    );
  };
  const fn = async (name: string, perms: string | null) =>
    String(
      (await rows(
        `INSERT INTO chapter_function (name, area, display_order, permissions) VALUES ($1, 'x', 1, ${perms === null ? "NULL" : `ARRAY[${perms}]`}) RETURNING id`,
        [name]
      ))[0].id
    );
  const give = (memberId: string, fnId: string) =>
    db.query(`INSERT INTO member_function (member_id, function_id) VALUES ($1, $2)`, [memberId, fnId]);

  // ── 10. DDL dvakrát po sobě, CHECK, NOT NULL ──
  for (const pass of [1, 2]) {
    for (const ddl of [
      CLIENT_SITUATION_DDL,
      CLIENT_SITUATION_ITEM_DDL,
      CLIENT_SITUATION_SOURCE_DDL,
      CLIENT_SITUATION_ANALYSIS_DDL,
    ]) {
      await db.exec(doBlock(ddl));
    }
    if (pass === 1) assert.equal(await count("information_schema.tables", "table_name = 'client_situation_analysis'"), 1);
  }
  assert.equal(await count("information_schema.tables", "table_name LIKE 'client_situation%'"), 4);

  const ins = (cols: string, vals: unknown[]) =>
    db.query(`INSERT INTO client_situation_analysis (${cols}) VALUES (${vals.map((_, i) => `$${i + 1}`).join(", ")})`, vals);
  const SHA = "a".repeat(64);
  const T0 = "2026-12-02T10:00:00Z";
  assert.equal(await rejects(`INSERT INTO client_situation_analysis (source_exported_at, sha256, payload) VALUES ($1, $2, '{}'::jsonb)`, [T0, "abc"]), true, "sha256 jen 64 hex");
  assert.equal(await rejects(`INSERT INTO client_situation_analysis (source_exported_at, sha256, payload) VALUES ($1, $2, '{}'::jsonb)`, [T0, "A".repeat(64)]), true, "sha256 jen malá písmena");
  assert.equal(await rejects(`INSERT INTO client_situation_analysis (source_exported_at, sha256, payload) VALUES ($1, $2, '[]'::jsonb)`, [T0, SHA]), true, "payload musí být objekt");
  assert.equal(await rejects(`INSERT INTO client_situation_analysis (source_exported_at, sha256, payload) VALUES ($1, $2, jsonb_build_object('x', repeat('x', 1600000)))`, [T0, SHA]), true, "payload nad 1,5 MB");
  assert.equal(await rejects(`INSERT INTO client_situation_analysis (sha256, payload) VALUES ($1, '{}'::jsonb)`, [SHA]), true, "source_exported_at NOT NULL");
  assert.equal(await rejects(`INSERT INTO client_situation_analysis (source_exported_at, payload) VALUES ($1, '{}'::jsonb)`, [T0]), true, "sha256 NOT NULL");
  assert.equal(await rejects(`INSERT INTO client_situation_analysis (source_exported_at, sha256) VALUES ($1, $2)`, [T0, SHA]), true, "payload NOT NULL");
  assert.equal(await count("client_situation_analysis"), 0, "žádný z odmítnutých řádků nevznikl");
  await ins("source_exported_at, sha256, payload", [T0, SHA, "{}"]);
  assert.equal(await count("client_situation_analysis"), 1, "platný řádek projde");
  await db.query(`DELETE FROM client_situation_analysis`);
  // fragmenty kontrol z migrace jsou z výstupu skutečného Postgresu (LL-006 bod 3)
  const migSrc = readFileSync(path.join(process.cwd(), "scripts/migrate-iter-052-analyza.ts"), "utf-8");
  const defs = await rows(
    `SELECT c.conname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c WHERE c.conrelid = 'public.client_situation_analysis'::regclass AND c.contype = 'c'`
  );
  const needles: Record<string, string> = {
    csa_sha: "'^[0-9a-f]{64}$'::text",
    csa_payload_object: "jsonb_typeof(payload) = 'object'::text",
    csa_payload_size: "octet_length((payload)::text) <= 1500000",
  };
  for (const [name, needle] of Object.entries(needles)) {
    const d = defs.find((r) => r.conname === name);
    assert.ok(d && String(d.def).includes(needle), `${name} v Postgresu: ${JSON.stringify(d)}`);
    assert.ok(migSrc.includes(needle), `migrace kontroluje ${name} stejným fragmentem`);
  }
  const fk = await rows(
    `SELECT c.confdeltype::text AS del FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey) WHERE c.contype = 'f' AND c.conrelid = 'public.client_situation_analysis'::regclass AND a.attname = 'uploaded_by'`
  );
  assert.equal(fk[0]?.del, "n", "FK uploaded_by ON DELETE SET NULL");
  const idx = await rows(`SELECT indexdef FROM pg_indexes WHERE indexname = 'csa_uploaded_at'`);
  assert.ok(String(idx[0]?.indexdef).includes("(uploaded_at DESC, id DESC)"));
  ok("10. DDL 2x z ddl.ts, CHECK na sha256, typ a velikost payload, NOT NULL na source_exported_at, sha256 a payload, FK SET NULL, index, fragmenty kontrol migrace sedí na skutečný Postgres");

  // ── členové ──
  const fnCommittee = await fn("Člen výboru", null);
  const fnPresident = await fn("Prezident", `'admin-delegable'`);
  const fnManual = await fn("Ruční", `'guests.manage'`);
  const moderator = await mk("Marie Testová", { password_hash: "x", management_role: "moderator" });
  const committee = await mk("Karel Zkušební", { password_hash: "x" });
  await give(committee, fnCommittee);
  const president = await mk("Jana Vzorová", { password_hash: "x" });
  await give(president, fnPresident);
  const admin = await mk("Adam Adminový", { password_hash: "x", management_role: "admin" });
  const plain = await mk("Petr Obyčejný", { password_hash: "x" });
  const noPassword = await mk("Ivo Bezheslový", { management_role: "moderator" });
  const inactiveMod = await mk("Olga Neaktivní", { password_hash: "x", management_role: "moderator" });
  await db.query(`UPDATE member SET deactivated_at = now() WHERE id = $1`, [inactiveMod]);
  const manual = await mk("Ruda Ruční", { password_hash: "x" });
  await give(manual, fnManual);

  const payload = (tag: string) => JSON.stringify({ v: 1, tag });
  const insert = (actor: string, sha: string, tag = sha.slice(0, 4), at = T0) =>
    run(insertAnalysisSql({ actor, sourceExportedAt: at, sha256: sha, payloadJson: payload(tag) }));
  const sha = (c: string) => c.repeat(64);

  // ── 11. insertAnalysisSql ──
  assert.equal((await insert(moderator, sha("1"))).length, 1, "moderátor s heslem");
  assert.equal((await insert(committee, sha("2"))).length, 1, "Člen výboru");
  assert.equal((await insert(president, sha("3"))).length, 1, "Prezident");
  assert.equal((await insert(admin, sha("4"))).length, 1, "admin");
  assert.equal(await count("client_situation_analysis"), 4);
  const before = await count("client_situation_analysis");
  for (const [who, why] of [
    [plain, "běžný člen s heslem"],
    [noPassword, "moderátor bez hesla (odkaz)"],
    [inactiveMod, "deaktivovaný držitel práva"],
    [manual, "funkce s ručním seznamem bez práva"],
    [randomUUID(), "neexistující člen"],
  ] as const) {
    assert.equal((await insert(who, sha("5"))).length, 0, why);
  }
  assert.equal(await count("client_situation_analysis"), before, "bez práva nevznikl žádný řádek");
  // stejný sha256 jako nejnovější řádek nevloží nic (dvojklik, opakované nahrání)
  assert.equal((await insert(admin, sha("4"))).length, 0, "stejný sha256 jako nejnovější");
  assert.equal(await count("client_situation_analysis"), before);
  // stejný sha256 jako starší verze vloží (vrácení k dřívější analýze)
  assert.equal((await insert(admin, sha("1"))).length, 1, "stejný sha256 jako starší verze");
  assert.equal(await count("client_situation_analysis", `sha256 = '${sha("1")}'`), 2);
  // uloženo přesně to, co přišlo, a kdo nahrál
  const stored = (await rows(`SELECT payload, uploaded_by, source_exported_at FROM client_situation_analysis WHERE sha256 = $1 ORDER BY uploaded_at DESC, id DESC LIMIT 1`, [sha("1")]))[0];
  assert.deepEqual(stored.payload, { v: 1, tag: "1111" });
  assert.equal(stored.uploaded_by, admin);
  ok("11. insertAnalysisSql: s právem vloží, bez práva (běžný člen, bez hesla, deaktivovaný, ruční funkce, neexistující) nic, stejné sha256 jako nejnovější nic, jako starší vloží");

  // ── 12. prune, latest, delete ──
  assert.equal(await count("client_situation_analysis"), 5);
  await run(pruneAnalysesSql());
  assert.equal(await count("client_situation_analysis"), 3, "zůstanou 3 nejnovější");
  const kept = (await rows(`SELECT sha256 FROM client_situation_analysis ORDER BY uploaded_at DESC, id DESC`)).map((r) => String(r.sha256));
  assert.deepEqual(kept, [sha("1"), sha("4"), sha("3")], "nejnovější tři");
  await run(pruneAnalysesSql());
  assert.equal(await count("client_situation_analysis"), 3, "prune je idempotentní");

  const latest = (await run(latestAnalysisSql()))[0];
  assert.equal(latest.sha256, sha("1"));
  assert.match(String(latest.uploaded_at), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, "čas jako ISO v UTC");
  assert.equal(latest.source_exported_at, "2026-12-02T10:00:00.000Z");
  // při shodném čase rozhodne id
  await db.query(`UPDATE client_situation_analysis SET uploaded_at = '2026-12-02T11:00:00Z'`);
  const maxId = String((await rows(`SELECT max(id::text) AS m FROM client_situation_analysis`))[0].m);
  assert.equal((await run(latestAnalysisSql()))[0].id, maxId, "shodný čas: větší id je nejnovější");

  // verze bez payload, jen počty
  await db.query(
    `UPDATE client_situation_analysis SET payload = $1::jsonb, uploaded_by = $2 WHERE id = $3`,
    [JSON.stringify({ v: 1, zdroj: { verze: 2, situace: ["a", "b"] }, vazby: [1, 2, 3], predavky: [1], shluky: [] }), admin, maxId]
  );
  const versions = await run(analysisVersionsSql());
  assert.equal(versions.length, 3);
  const vMax = versions.find((v) => v.id === maxId);
  assert.ok(vMax);
  assert.equal(Number(vMax.situations), 2);
  assert.equal(Number(vMax.links), 3);
  assert.equal(Number(vMax.handovers), 1);
  assert.equal(Number(vMax.clusters), 0);
  assert.equal(vMax.uploaded_by_name, "Adam Adminový");
  assert.ok(!("payload" in vMax), "seznam verzí bez payload");
  // řádek s payloadem bez polí nespadne (COALESCE)
  assert.ok(versions.every((v) => Number.isFinite(Number(v.links))));

  // mazání: jen nejnovější a jen se shodným id
  const all = (await rows(`SELECT id FROM client_situation_analysis ORDER BY uploaded_at DESC, id DESC`)).map((r) => String(r.id));
  const [newest, second] = all;
  assert.equal(newest, maxId);
  assert.equal((await run(deleteLatestAnalysisSql(second, admin))).length, 0, "id starší verze nesmaže nic");
  assert.equal(await count("client_situation_analysis"), 3);
  assert.equal((await run(deleteLatestAnalysisSql(newest, plain))).length, 0, "bez práva nic");
  assert.equal((await run(deleteLatestAnalysisSql(newest, inactiveMod))).length, 0, "deaktivovaný nic");
  assert.equal((await run(deleteLatestAnalysisSql(randomUUID(), admin))).length, 0, "neznámé id nic");
  assert.equal(await count("client_situation_analysis"), 3);
  assert.equal((await run(deleteLatestAnalysisSql(newest, committee))).length, 1, "nejnovější s právem");
  assert.equal(await count("client_situation_analysis"), 2);
  assert.equal((await run(deleteLatestAnalysisSql(newest, committee))).length, 0, "druhý souběžný pokus: už je pryč");
  assert.equal(await count("client_situation_analysis"), 2, "druhá verze zůstala");
  assert.equal((await run(latestAnalysisSql()))[0].id, second, "mapa spadne na předchozí verzi");
  ok("12. pruneAnalysesSql nechá 3 nejnovější, latestAnalysisSql vrátí nejnovější (při shodném čase rozhoduje id), seznam verzí bez payload, deleteLatestAnalysisSql maže jen nejnovější se shodným id a s právem");

  // ── 13. smazání člena ──
  await db.query(`DELETE FROM client_situation_analysis`);
  const uploader = await mk("Nahrávající Člen", { password_hash: "x", management_role: "moderator" });
  const eva = await mk("Eva Test");
  const karel = await mk("Karel Zkouška");
  await db.query(
    `INSERT INTO client_situation (member_id, slot, source_id, title) VALUES ($1, 1, 'S-1-1', 'A'), ($1, 2, 'S-1-2', 'B'), ($2, 1, 'S-2-1', 'C')`,
    [eva, karel]
  );
  const fx = {
    situace: {
      export: { vytvoreno: "2026-12-02T10:00:00.000Z", verze: 2 },
      situace: [{ id: "S-1-1" }, { id: "S-1-2" }, { id: "S-2-1" }],
      clenove: [{ jmeno: "Eva Test" }, { jmeno: "Karel Zkouška" }],
    },
    vztahy: {
      vazby: [{ id: "V1", od: "S-1-1", do: "S-2-1", typ: "A", sila: 2, doklad: "dolozeno" }],
      predavky: [
        { id: "P1", situace: "S-1-1", potreba: "web", clen_ktery_pokryje: "Karel Zkouška", stav: "pokryto", jistota: 2, zdroj: "jmenovan_autorem", kompetence: "weby", zduvodneni: "z" },
      ],
      shluky: [],
    },
  };
  const parsed = parseAnalysisUpload(
    { situace: JSON.stringify(fx.situace), vztahy: JSON.stringify(fx.vztahy) },
    new Date("2026-12-02T12:00:00.000Z")
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error("fixture neprošla");
  const loadExport = async () =>
    assembleExportData(
      (await run(exportMembersSql())) as never,
      (await run(exportSituationsSql())) as never,
      (await run(exportItemsSql())) as never
    );
  const m1 = matchAnalysisToLive(parsed, await loadExport());
  assert.equal(m1.report.total, 3);
  assert.equal(m1.report.missingCount, 0);
  assert.equal(m1.payload.predavky[0].pokryje, karel, "jméno převedeno na id z DB");
  const asInput = { payload: m1.payload, sourceExportedAt: parsed.exportedAt };
  const map1 = buildMapData(await loadExport(), asInput, { canManage: true });
  assert.equal(map1.situace.length, 3);
  assert.equal(map1.vazby.length, 1);
  assert.equal(map1.predavky.length, 1);
  assert.equal(map1.vedeni?.zahozeno, 0);
  const insertedRows = await run(
    insertAnalysisSql({ actor: uploader, sourceExportedAt: parsed.exportedAt, sha256: parsed.sha256, payloadJson: JSON.stringify(m1.payload) })
  );
  assert.equal(insertedRows.length, 1);
  const back = parseStoredPayload((await run(latestAnalysisSql()))[0].payload);
  assert.deepEqual(back, m1.payload, "payload se po cestě přes jsonb vrátí beze změny");

  // smaže se nahrávající člen: uploaded_by NULL, řádek zůstane
  await db.query(`DELETE FROM member WHERE id = $1`, [uploader]);
  assert.equal(await count("client_situation_analysis"), 1, "řádek analýzy zůstal");
  assert.equal(await count("client_situation_analysis", "uploaded_by IS NULL"), 1, "uploaded_by je NULL");
  // smaže se člen se situacemi: situace zmizí kaskádou, odkazy z analýzy se při porovnání zahodí
  await db.query(`DELETE FROM member WHERE id = $1`, [eva]);
  assert.equal(await count("client_situation", `member_id = '${eva}'`), 0, "situace člena zmizely kaskádou");
  const m2 = matchAnalysisToLive(parsed, await loadExport());
  assert.equal(m2.report.total, 1);
  assert.deepEqual(m2.report.missingIds.sort(), ["S-1-1", "S-1-2"], "odkazy na smazané situace se hlásí");
  const map2 = buildMapData(await loadExport(), asInput, { canManage: true });
  assert.deepEqual(map2.situace.map((x) => x.id), ["s1"]);
  assert.equal(map2.vazby.length, 0, "vazba na smazanou situaci zmizela");
  assert.equal(map2.predavky.length, 0, "předávka na smazanou situaci zmizela");
  assert.equal(map2.vedeni?.zahozeno, 2, "vazba a předávka se započítaly");
  assert.equal(buildMapData(await loadExport(), asInput, { canManage: false }).vedeni, undefined);
  // smaže se člen, který pokrývá potřebu: předávka s jeho jménem se při příštím nahrání zahodí
  await db.query(`DELETE FROM member WHERE id = $1`, [karel]);
  const m3 = matchAnalysisToLive(parsed, await loadExport());
  assert.equal(m3.report.total, 0);
  assert.equal(m3.report.droppedHandovers, 1);
  const map3 = buildMapData(await loadExport(), asInput, { canManage: false });
  assert.equal(map3.situace.length, 0);
  assert.ok(!map3.clenove.some((c) => c.memberId === eva || c.memberId === karel), "smazaní členové v mapě nejsou");
  assert.equal(map3.vazby.length + map3.predavky.length, 0);
  ok("13. smazání člena: uploaded_by na NULL a řádek analýzy zůstane, situace zmizí kaskádou a porovnání s živými daty odkazy zahodí a `buildMapData` je nad živými SQL daty zahodí také, payload se přes jsonb vrátí beze změny");

  // ── 14. úprava kartičky posune client_situation.updated_at ──
  const dana = await mk("Dana Editorka");
  const ago = "2000-01-01T00:00:00Z";
  const stamp = async () =>
    (await rows(`SELECT (updated_at > $1::timestamptz) AS moved FROM client_situation WHERE member_id = $2 AND slot = 1`, [ago, dana]))[0]
      .moved as boolean;
  const reset = () => db.query(`UPDATE client_situation SET updated_at = $1 WHERE member_id = $2 AND slot = 1`, [ago, dana]);
  assert.equal((await run(upsertHeadSql({ target: dana, slot: 1, actor: dana, field: "title", value: "Hlava" }))).length, 1);
  await reset();
  assert.equal(await stamp(), false, "reset funguje");
  const itemA = randomUUID();
  assert.equal((await run(addItemSql({ target: dana, slot: 1, actor: dana, itemId: itemA, kind: "need", text: "první" }))).length, 1);
  assert.equal(await stamp(), true, "přidání kartičky posune updated_at situace");
  await reset();
  assert.equal((await run(updateItemSql({ target: dana, actor: dana, itemId: itemA, kind: "need", text: "upravená" }))).length, 1);
  assert.equal(await stamp(), true, "úprava kartičky posune updated_at situace");
  await reset();
  assert.equal((await run(updateItemSql({ target: dana, actor: dana, itemId: itemA, kind: "need", text: "upravená" }))).length, 0, "stejný text nezapíše nic");
  assert.equal(await stamp(), false, "bez změny updated_at zůstane");
  assert.equal((await run(removeItemSql({ target: dana, actor: dana, itemId: itemA })))[0].n, 1);
  assert.equal(await stamp(), true, "smazání kartičky posune updated_at situace");
  // hlava beze změny updated_at neposune, změna hlavy ano (kontext pro stav „změněno od analýzy“)
  await reset();
  assert.equal((await run(upsertHeadSql({ target: dana, slot: 1, actor: dana, field: "title", value: "Hlava" }))).length, 0);
  assert.equal(await stamp(), false);
  assert.equal((await run(upsertHeadSql({ target: dana, slot: 1, actor: dana, field: "title", value: "Jiná hlava" }))).length, 1);
  assert.equal(await stamp(), true);
  ok("14. addItemSql, updateItemSql, removeItemSql i změna hlavy posunou client_situation.updated_at, beze změny ne");

  await db.close();
  console.log(`\n${n} SQL testů prošlo`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
