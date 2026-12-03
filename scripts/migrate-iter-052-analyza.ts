/**
 * Migrace pro iter-052 (mapa klientských situací, arch T-001 kap. 4.4).
 * Aditivní a idempotentní: jedno `CREATE TABLE IF NOT EXISTS`
 * (`client_situation_analysis`) a index `csa_uploaded_at`.
 *
 * DŮLEŽITÉ: tenhle soubor coder NAPSAL, NESPUSTIL proti žádné DB. `.env.local`
 * míří na produkční Neon, dev databáze neexistuje. Nejdřív dočasná větev Neonu
 * (LL-010), druhé spuštění musí projít beze změny, teprve potom PROD PŘED
 * mergem (preview běží nad PROD DB). Bez migrace ukáže stránka mapy stav
 * „bez analýzy“ (42P01 se zachytí), ale nahrání analýzy nepůjde.
 *
 * lock_timeout (LL-006): DDL běží v DO bloku, který nejdřív nastaví
 * transakčně lokální lock_timeout přes set_config('lock_timeout', '5s', true).
 * Hodnota '5s' je napsaná DOSLOVNĚ, UVNITŘ `$$ ... $$` NENÍ ŽÁDNÁ JS interpolace.
 * Bez db.transaction() (LL-003).
 *
 * DDL žije v lib/situations/ddl.ts, stejný text čte PGlite test
 * (scripts/test-iter-052-sql.ts). Fragmenty v kontrolách [4b] jsou z výstupu
 * `pg_get_constraintdef` skutečného Postgresu (PGlite), ne psané z hlavy:
 * `octet_length((payload)::text)` a `'^[0-9a-f]{64}$'::text` (LL-006 bod 3).
 *
 * Kontrola hostu (security L-2): `EXPECT_DB_HOST` je POVINNÁ (aspoň 6 znaků) a
 * porovnává se přesně s hostem z `DATABASE_URL`. Bez ní nebo při neshodě skript
 * skončí s exit 1 dřív, než pošle první příkaz do DB.
 *
 * `--dry-run`: vypíše cílovou DB a DDL, spojení se neotevře a do DB se nepošle
 * nic. `EXPECT_DB_HOST` se v něm nevyžaduje (kdyby byl zadaný a nesedělo by,
 * skript skončí).
 *
 * ROLLBACK: vrátit kód, tabulku nechat (starý kód ji nečte). Data nemazat.
 *
 * Spuštění: EXPECT_DB_HOST=<host nebo první label> npx tsx scripts/migrate-iter-052-analyza.ts [--dry-run]
 */

import { neon } from "@neondatabase/serverless";
import * as dotenv from "dotenv";
import { PalmsError, assertApplyAllowed, hostOfUrl } from "../lib/attendance/palms";
import { CLIENT_SITUATION_ANALYSIS_DDL, doBlock } from "../lib/situations/ddl";

dotenv.config({ path: ".env.local" });

const DRY_RUN = process.argv.includes("--dry-run");

function fail(message: string): never {
  console.error(`FATAL: ${message}`);
  process.exit(1);
}

const COLUMNS: { column: string; data_type: string; is_nullable: "YES" | "NO" }[] = [
  { column: "id", data_type: "uuid", is_nullable: "NO" },
  { column: "uploaded_at", data_type: "timestamp with time zone", is_nullable: "NO" },
  { column: "uploaded_by", data_type: "uuid", is_nullable: "YES" },
  { column: "source_exported_at", data_type: "timestamp with time zone", is_nullable: "NO" },
  { column: "sha256", data_type: "text", is_nullable: "NO" },
  { column: "payload", data_type: "jsonb", is_nullable: "NO" },
];

/** [název omezení, typ `pg_constraint.contype`, kus definice, který musí obsahovat]. */
const CONSTRAINTS: [string, string, string][] = [
  ["csa_sha", "c", "'^[0-9a-f]{64}$'::text"],
  ["csa_payload_object", "c", "jsonb_typeof(payload) = 'object'::text"],
  ["csa_payload_size", "c", "octet_length((payload)::text) <= 1500000"],
];

async function main() {
  console.log(`Running iter-052 analyza migration${DRY_RUN ? " (--dry-run)" : ""}...`);
  console.log(`Target DB: ${process.env.DATABASE_URL?.replace(/:[^@]+@/, ":***@")}`);

  // Povinná a přesná kontrola hostu PŘED prvním dotazem (security L-2).
  try {
    assertApplyAllowed(!DRY_RUN, process.env.EXPECT_DB_HOST, hostOfUrl(process.env.DATABASE_URL));
  } catch (err) {
    if (err instanceof PalmsError) fail(err.message);
    throw err;
  }

  if (DRY_RUN) {
    console.log("\n--dry-run: do DB se nic neposílá. DDL:\n");
    console.log(doBlock(CLIENT_SITUATION_ANALYSIS_DDL));
    return;
  }

  const sql = neon(process.env.DATABASE_URL!);

  const m = (await sql`
    SELECT count(*)::int AS n FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'member'`) as { n: number }[];
  if (!m[0]?.n) fail("tabulka member nenalezena (špatná databáze)");

  await sql(doBlock(CLIENT_SITUATION_ANALYSIS_DDL));
  console.log("  [1/1] client_situation_analysis + index csa_uploaded_at");

  // [4] kontroly
  for (const e of COLUMNS) {
    const rows = (await sql`
      SELECT data_type, is_nullable FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'client_situation_analysis'
        AND column_name = ${e.column}`) as { data_type: string; is_nullable: string }[];
    const a = rows[0];
    if (!a || a.data_type !== e.data_type || a.is_nullable !== e.is_nullable) {
      fail(`[4a] client_situation_analysis.${e.column} nesedí: ${JSON.stringify(a)}`);
    }
  }
  console.log("  [4a] sloupce, typy a NOT NULL (source_exported_at, sha256, payload) sedí");

  for (const [name, contype, needle] of CONSTRAINTS) {
    const rows = (await sql`
      SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
      WHERE c.conrelid = 'public.client_situation_analysis'::regclass
        AND c.conname = ${name} AND c.contype = ${contype}`) as { def: string }[];
    if (rows.length !== 1 || !rows[0].def.includes(needle)) {
      fail(`[4b] omezení ${name} nesedí: ${JSON.stringify(rows)}`);
    }
  }
  console.log("  [4b] CHECK csa_sha, csa_payload_object, csa_payload_size sedí");

  const fks = (await sql`
    SELECT a.attname AS col, c.confdeltype::text AS del
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.contype = 'f' AND c.conrelid = 'public.client_situation_analysis'::regclass`) as {
    col: string;
    del: string;
  }[];
  const fk = fks.find((f) => f.col === "uploaded_by");
  if (!fk || fk.del !== "n") fail(`[4c] FK uploaded_by nesedí (čekáno ON DELETE SET NULL): ${JSON.stringify(fk)}`);
  console.log("  [4c] FK uploaded_by (SET NULL) sedí");

  const idx = (await sql`
    SELECT indexdef FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'csa_uploaded_at'`) as { indexdef: string }[];
  if (idx.length !== 1 || !idx[0].indexdef.includes("(uploaded_at DESC, id DESC)")) {
    fail(`[4d] index csa_uploaded_at nesedí: ${JSON.stringify(idx)}`);
  }
  console.log("  [4d] index csa_uploaded_at sedí");

  console.log("\niter-052 analyza migration complete.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
