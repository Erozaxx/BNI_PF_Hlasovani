/**
 * Migrace pro iter-054 (Ježíškování, arch T-001 kap. 4, sekce 21).
 * Aditivní a idempotentní: čtyři `CREATE TABLE IF NOT EXISTS` (`gift_draw`,
 * `gift_participant`, `gift_mail`, `gift_obor_ideas`) a unikátní index
 * `gd_one_open`.
 *
 * DŮLEŽITÉ: tenhle soubor coder NAPSAL, NESPUSTIL proti žádné DB. `.env.local`
 * míří na produkční Neon, dev databáze neexistuje. Nejdřív dočasná větev Neonu
 * (LL-010), druhé spuštění musí projít beze změny, teprve potom PROD PŘED
 * mergem (Vercel deployuje na merge, pořadí nelze obrátit).
 *
 * lock_timeout (LL-006): DDL běží v DO bloku, který nejdřív nastaví
 * transakčně lokální lock_timeout přes set_config('lock_timeout', '5s', true).
 * Hodnota '5s' je napsaná DOSLOVNĚ, UVNITŘ `$$ ... $$` NENÍ ŽÁDNÁ JS interpolace.
 * Bez db.transaction() (LL-003).
 *
 * DDL žije v lib/gifts/ddl.ts, stejný text čte PGlite test
 * (scripts/test-iter-054-sql.ts). Fragmenty v kontrolách jsou z výstupu
 * `pg_get_constraintdef` skutečného Postgresu (PGlite), ne psané z hlavy
 * (LL-006 bod 3).
 *
 * Kontrola hostu: `EXPECT_DB_HOST` je POVINNÁ (aspoň 6 znaků) a porovnává se
 * přesně s hostem z `DATABASE_URL`. Bez ní nebo při neshodě skript skončí s
 * exit 1 dřív, než pošle první příkaz do DB. `--dry-run` vypíše DDL a do DB
 * nepošle nic (`EXPECT_DB_HOST` se v něm nevyžaduje).
 *
 * Páry se NEŠIFRUJÍ (gate Q3 B). Osobní odkazy ale jsou HMAC z
 * `EVENT_TOKEN_ENCRYPTION_KEY`: v prosinci klíč neměnit (R8), po rotaci by
 * `token_hash` neodpovídal tokenům v mailech a pomohlo by jen zrušení losování.
 *
 * ROLLBACK: vrátit kód, tabulky nechat (starý kód je nečte). Data nemazat.
 *
 * Spuštění: EXPECT_DB_HOST=<host nebo první label> npx tsx scripts/migrate-iter-054-jezisek.ts [--dry-run]
 */

import { neon } from "@neondatabase/serverless";
import * as dotenv from "dotenv";
import { PalmsError, assertApplyAllowed, hostOfUrl } from "../lib/attendance/palms";
import { GIFT_DDL_STEPS, doBlock } from "../lib/gifts/ddl";

dotenv.config({ path: ".env.local" });

const DRY_RUN = process.argv.includes("--dry-run");

function fail(message: string): never {
  console.error(`FATAL: ${message}`);
  process.exit(1);
}

type Col = { column: string; data_type: string; is_nullable: "YES" | "NO" };

const COLUMNS: Record<string, Col[]> = {
  gift_draw: [
    { column: "id", data_type: "uuid", is_nullable: "NO" },
    { column: "status", data_type: "text", is_nullable: "NO" },
    { column: "price_text", data_type: "text", is_nullable: "NO" },
    { column: "exchange_date", data_type: "date", is_nullable: "NO" },
    { column: "participant_count", data_type: "integer", is_nullable: "NO" },
    { column: "created_at", data_type: "timestamp with time zone", is_nullable: "NO" },
    { column: "created_by", data_type: "uuid", is_nullable: "YES" },
    { column: "closed_at", data_type: "timestamp with time zone", is_nullable: "YES" },
  ],
  gift_participant: [
    { column: "id", data_type: "uuid", is_nullable: "NO" },
    { column: "draw_id", data_type: "uuid", is_nullable: "NO" },
    { column: "giver_id", data_type: "uuid", is_nullable: "NO" },
    { column: "receiver_id", data_type: "uuid", is_nullable: "YES" },
    { column: "token_hash", data_type: "text", is_nullable: "NO" },
    { column: "unwrapped_at", data_type: "timestamp with time zone", is_nullable: "YES" },
    { column: "bought_at", data_type: "timestamp with time zone", is_nullable: "YES" },
  ],
  gift_mail: [
    { column: "participant_id", data_type: "uuid", is_nullable: "NO" },
    { column: "mail_day", data_type: "date", is_nullable: "NO" },
    { column: "kind", data_type: "text", is_nullable: "NO" },
    { column: "claimed_at", data_type: "timestamp with time zone", is_nullable: "NO" },
    { column: "sent_at", data_type: "timestamp with time zone", is_nullable: "YES" },
    { column: "resend_email_id", data_type: "text", is_nullable: "YES" },
  ],
  gift_obor_ideas: [
    { column: "obor", data_type: "text", is_nullable: "NO" },
    { column: "ideas", data_type: "jsonb", is_nullable: "NO" },
    { column: "sells_gifts", data_type: "boolean", is_nullable: "NO" },
    { column: "shop_hint", data_type: "text", is_nullable: "YES" },
    { column: "updated_at", data_type: "timestamp with time zone", is_nullable: "NO" },
  ],
};

/** [tabulka, název omezení, typ `pg_constraint.contype`, kus definice, který musí obsahovat]. */
const CONSTRAINTS: [string, string, string, string][] = [
  ["gift_draw", "gd_status", "c", "ARRAY['preparing'::text, 'active'::text, 'closed'::text]"],
  ["gift_draw", "gd_price", "c", "char_length(price_text) <= 100"],
  ["gift_draw", "gd_count", "c", "participant_count >= 2"],
  ["gift_participant", "gp_draw_giver", "u", "UNIQUE (draw_id, giver_id)"],
  ["gift_participant", "gp_token", "u", "UNIQUE (token_hash)"],
  ["gift_mail", "gm_kind", "c", "ARRAY['start'::text, 'look'::text, 'buy'::text]"],
  ["gift_mail", "gift_mail_pkey", "p", "PRIMARY KEY (participant_id, mail_day)"],
  ["gift_obor_ideas", "goi_ideas_array", "c", "jsonb_typeof(ideas) = 'array'::text"],
  ["gift_obor_ideas", "goi_hint_len", "c", "char_length(shop_hint) <= 300"],
];

/** [tabulka, sloupec, `confdeltype`]: n = SET NULL, c = CASCADE. */
const FKS: [string, string, string][] = [
  ["gift_draw", "created_by", "n"],
  ["gift_participant", "draw_id", "c"],
  ["gift_participant", "giver_id", "c"],
  ["gift_participant", "receiver_id", "n"],
  ["gift_mail", "participant_id", "c"],
];

async function main() {
  console.log(`Running iter-054 jezisek migration${DRY_RUN ? " (--dry-run)" : ""}...`);
  console.log(`Target DB: ${process.env.DATABASE_URL?.replace(/:[^@]+@/, ":***@")}`);

  try {
    assertApplyAllowed(!DRY_RUN, process.env.EXPECT_DB_HOST, hostOfUrl(process.env.DATABASE_URL));
  } catch (err) {
    if (err instanceof PalmsError) fail(err.message);
    throw err;
  }

  if (DRY_RUN) {
    console.log("\n--dry-run: do DB se nic neposílá. DDL:\n");
    for (const step of GIFT_DDL_STEPS) {
      console.log(`-- ${step.name}`);
      console.log(doBlock(step.ddl));
    }
    return;
  }

  const sql = neon(process.env.DATABASE_URL!);

  const m = (await sql`
    SELECT count(*)::int AS n FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'member'`) as { n: number }[];
  if (!m[0]?.n) fail("tabulka member nenalezena (špatná databáze)");

  let i = 0;
  for (const step of GIFT_DDL_STEPS) {
    await sql(doBlock(step.ddl));
    console.log(`  [${++i}/${GIFT_DDL_STEPS.length}] ${step.name}`);
  }

  for (const [table, cols] of Object.entries(COLUMNS)) {
    for (const e of cols) {
      const rows = (await sql`
        SELECT data_type, is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ${table} AND column_name = ${e.column}`) as {
        data_type: string;
        is_nullable: string;
      }[];
      const a = rows[0];
      if (!a || a.data_type !== e.data_type || a.is_nullable !== e.is_nullable) {
        fail(`[4a] ${table}.${e.column} nesedí: ${JSON.stringify(a)}`);
      }
    }
  }
  console.log("  [4a] sloupce, typy a NOT NULL sedí (4 tabulky)");

  for (const [table, name, contype, needle] of CONSTRAINTS) {
    const rows = (await sql`
      SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
      WHERE c.conrelid = ${`public.${table}`}::regclass AND c.conname = ${name} AND c.contype = ${contype}`) as {
      def: string;
    }[];
    if (rows.length !== 1 || !rows[0].def.includes(needle)) {
      fail(`[4b] omezení ${table}.${name} nesedí: ${JSON.stringify(rows)}`);
    }
  }
  console.log("  [4b] CHECK, UNIQUE a PRIMARY KEY sedí");

  for (const [table, column, del] of FKS) {
    const rows = (await sql`
      SELECT c.confdeltype::text AS del
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
      WHERE c.contype = 'f' AND c.conrelid = ${`public.${table}`}::regclass AND a.attname = ${column}`) as {
      del: string;
    }[];
    if (rows.length !== 1 || rows[0].del !== del) {
      fail(`[4c] FK ${table}.${column} nesedí (čekáno ${del}): ${JSON.stringify(rows)}`);
    }
  }
  console.log("  [4c] cizí klíče a jejich ON DELETE sedí (receiver_id SET NULL)");

  const idx = (await sql`
    SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'gd_one_open'`) as {
    indexdef: string;
  }[];
  if (
    idx.length !== 1 ||
    !idx[0].indexdef.includes("UNIQUE") ||
    !idx[0].indexdef.includes("ARRAY['preparing'::text, 'active'::text]")
  ) {
    fail(`[4d] index gd_one_open nesedí: ${JSON.stringify(idx)}`);
  }
  console.log("  [4d] unikátní index gd_one_open sedí");

  console.log("\niter-054 jezisek migration complete.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
