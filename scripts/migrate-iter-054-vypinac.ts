/**
 * Migrace pro iter-054, vypínač Ježíškování: sloupec
 * `chapter_settings.gifts_enabled` (BOOLEAN NOT NULL DEFAULT FALSE). Když je
 * losování otevřené (`preparing`, `active`), nový sloupec dostane TRUE.
 * Idempotentní, druhý běh nic nemění a jen vypíše stav. DDL žije v
 * lib/chapter/gifts-ddl.ts, bez db.transaction() (LL-003), `lock_timeout` 5 s
 * přes `doBlock`.
 *
 * DŮLEŽITÉ: tenhle soubor coder NAPSAL, NESPUSTIL proti žádné DB. `.env.local`
 * míří na produkční Neon. Pořadí: dvakrát na dočasné větvi Neonu, pak PROD
 * před preview a před mergem, a hned po nasazení na PROD ještě jednou (kontrola
 * stavu; při WARN zapnout přepínač v Nastavení chapteru).
 *
 * Po téhle migraci už nepouštět migrate-iter-042-nastaveni.ts: jeho kontrola
 * čeká 8 sloupců a skončí s exit 1 (data nezmění).
 *
 * Kontrola hostu: `EXPECT_DB_HOST` je POVINNÁ a porovnává se s hostem z
 * `DATABASE_URL`. `--dry-run` vypíše DDL a do DB nepošle nic.
 *
 * ROLLBACK: vrátit kód, sloupec nechat (má výchozí hodnotu).
 *
 * Spuštění: EXPECT_DB_HOST=<host nebo první label> npx tsx scripts/migrate-iter-054-vypinac.ts [--dry-run]
 */

import { neon } from "@neondatabase/serverless";
import * as dotenv from "dotenv";
import { PalmsError, assertApplyAllowed, hostOfUrl } from "../lib/attendance/palms";
import { GIFTS_ENABLED_DDL } from "../lib/chapter/gifts-ddl";
import { doBlock } from "../lib/gifts/ddl";

dotenv.config({ path: ".env.local" });

const DRY_RUN = process.argv.includes("--dry-run");

function fail(message: string): never {
  console.error(`FATAL: ${message}`);
  process.exit(1);
}

async function main() {
  console.log(`Running iter-054 vypinac migration${DRY_RUN ? " (--dry-run)" : ""}...`);
  console.log(`Target DB: ${process.env.DATABASE_URL?.replace(/:[^@]+@/, ":***@")}`);

  try {
    assertApplyAllowed(!DRY_RUN, process.env.EXPECT_DB_HOST, hostOfUrl(process.env.DATABASE_URL));
  } catch (err) {
    if (err instanceof PalmsError) fail(err.message);
    throw err;
  }

  if (DRY_RUN) {
    console.log("\n--dry-run: do DB se nic neposílá. DDL:\n");
    console.log(doBlock(GIFTS_ENABLED_DDL));
    return;
  }

  const sql = neon(process.env.DATABASE_URL!);

  const tables = (await sql`
    SELECT count(*)::int AS n FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name IN ('chapter_settings', 'gift_draw')`) as { n: number }[];
  if (tables[0]?.n !== 2) fail("chybí tabulka chapter_settings nebo gift_draw (nejdřív dřívější migrace)");

  await sql(doBlock(GIFTS_ENABLED_DDL));
  console.log("  [1/1] chapter_settings.gifts_enabled");

  const col = (await sql`
    SELECT data_type, is_nullable, column_default FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'chapter_settings' AND column_name = 'gifts_enabled'`) as {
    data_type: string;
    is_nullable: string;
    column_default: string | null;
  }[];
  if (col[0]?.data_type !== "boolean" || col[0].is_nullable !== "NO" || col[0].column_default !== "false") {
    fail(`sloupec gifts_enabled nesedí: ${JSON.stringify(col)}`);
  }
  const rows = (await sql`SELECT gifts_enabled FROM chapter_settings`) as { gifts_enabled: boolean }[];
  if (rows.length !== 1) fail(`chapter_settings má mít právě jeden řádek, má ${rows.length}`);
  console.log("  sloupec boolean, NOT NULL, výchozí false; jeden řádek nastavení");

  const open = (await sql`
    SELECT status FROM gift_draw WHERE status IN ('preparing', 'active')`) as { status: string }[];
  const enabled = rows[0].gifts_enabled;
  console.log(`  přepínač Ježíškování: ${enabled ? "zapnuto" : "vypnuto"}`);
  console.log(`  otevřené losování: ${open.length ? `ano (${open[0].status})` : "ne"}`);
  if (!enabled && open.length) {
    console.warn("WARN: zapni Ježíškování v Nastavení chapteru, losování ukonči až po předání dárků");
  }

  console.log("\niter-054 vypinac migration complete.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
