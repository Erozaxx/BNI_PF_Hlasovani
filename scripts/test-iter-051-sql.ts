/**
 * Test iter-051, SQL: produkční `updateMemberCompanySql` (arch 4, MAJ-1) se
 * vyrenderuje přes `PgDialect.sqlToQuery` a spustí nad PGlite in-process. Bez
 * DATABASE_URL a bez sítě. Modul PGlite se hledá v `PGLITE_MODULE_DIR` nebo v
 * cwd; `REQUIRE_PGLITE=1` z jeho chybění udělá chybu (npm run test:iter-051-sql).
 * Jména jsou smyšlená.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { updateMemberCompanySql } from "../lib/db/queries/members";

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
      "PGlite nenalezen (nastav PGLITE_MODULE_DIR na adresář s node_modules/@electric-sql/pglite). SQL scénáře iter-051 PŘESKOČENY.";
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
    return (await db.query(c.sql, c.params as unknown[])).rows;
  };
  const rows = async (text: string, params: unknown[] = []) => (await db.query(text, params)).rows;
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
  const state = async (id: string) => (await rows(`SELECT company, obor FROM member WHERE id = $1`, [id]))[0];
  const upd = (actorId: string, memberId: string, company: string | null, obor: string | null) =>
    run(updateMemberCompanySql({ memberId, company, obor, actorId }));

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
  const fnManualCompany = await fn("Ruční s firmou", `'members.company'`);
  const manualCompany = await mk("Rita Ruční", { password_hash: "x" });
  await give(manualCompany, fnManualCompany);
  const tempInactive = await mk("Tomáš Dočasný", { password_hash: "x", management_role: "moderator" });
  await db.query(`UPDATE member SET deactivated_at = now(), inactive_until = current_date + 30 WHERE id = $1`, [tempInactive]);
  const backActive = await mk("Běla Vrácená", { password_hash: "x", management_role: "moderator" });
  await db.query(`UPDATE member SET deactivated_at = now() - interval '60 days', inactive_until = current_date - 5 WHERE id = $1`, [backActive]);
  const target = await mk("Cíl Členský", { company: "Stará s.r.o.", obor: "Starý obor" });
  const adminTarget = await mk("Alois Cílový", { password_hash: "x", management_role: "admin", company: "Admin firma" });

  assert.equal((await upd(moderator, target, "Nová s.r.o.", "Nový obor")).length, 1);
  assert.deepEqual(await state(target), { company: "Nová s.r.o.", obor: "Nový obor" });
  ok("1. moderátor s heslem změní firmu a obor (1 řádek, hodnoty v tabulce)");

  assert.equal((await upd(committee, target, "Výbor s.r.o.", "Obor B")).length, 1);
  ok("2. Člen výboru (funkce s permissions NULL) smí");
  assert.equal((await upd(president, target, "Prezident a.s.", "Obor C")).length, 1);
  ok("3. Prezident (funkce s admin-delegable) smí");
  assert.equal((await upd(admin, target, "Admin a.s.", "Obor D")).length, 1);
  assert.equal((await upd(admin, adminTarget, "Admin firma 2", null)).length, 1);
  ok("4. admin smí i na cíl admin");

  const before = await state(adminTarget);
  assert.equal((await upd(moderator, adminTarget, "Cizí", "Cizí")).length, 0);
  assert.equal((await upd(committee, adminTarget, "Cizí", "Cizí")).length, 0);
  assert.deepEqual(await state(adminTarget), before);
  ok("5. moderátor ani Člen výboru nezmění účet admina, data beze změny");

  const keep = await state(target);
  assert.equal((await upd(plain, target, "X", "Y")).length, 0);
  ok("6. běžný člen s heslem ne");
  assert.equal((await upd(noPassword, target, "X", "Y")).length, 0);
  ok("7. moderátor bez hesla ne");
  assert.equal((await upd(inactiveMod, target, "X", "Y")).length, 0);
  ok("8. deaktivovaný moderátor ne");
  assert.equal((await upd(manual, target, "X", "Y")).length, 0);
  ok("9. funkce s ručním seznamem bez práva ne");
  assert.deepEqual(await state(target), keep);

  assert.equal((await upd(tempInactive, target, "X", "Y")).length, 0);
  ok("8b. moderátor časově neaktivní (inactive_until v budoucnu) ne");
  assert.equal((await upd(backActive, target, "Vrácená s.r.o.", "Obor V")).length, 1);
  ok("8c. moderátor, kterému neaktivita už skončila (inactive_until v minulosti), smí");
  assert.equal((await upd(manualCompany, target, "Ruční s.r.o.", "Obor R")).length, 1);
  ok("9b. funkce s ručním seznamem obsahujícím members.company smí");

  assert.equal((await upd(moderator, moderator, "Moje firma", "Můj obor")).length, 1);
  assert.deepEqual(await state(moderator), { company: "Moje firma", obor: "Můj obor" });
  ok("10. moderátor upraví sám sebe");

  assert.equal((await upd(moderator, target, null, null)).length, 1);
  assert.deepEqual(await state(target), { company: null, obor: null });
  ok("11. null u povoleného aktéra uloží NULL");

  const missing = await upd(moderator, "99999999-9999-4999-8999-999999999999", "X", "Y");
  assert.equal(missing.length, 0);
  ok("12. neexistující člen vrátí 0 řádků");

  await db.close();
  console.log(`\n${n} SQL testů prošlo`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
