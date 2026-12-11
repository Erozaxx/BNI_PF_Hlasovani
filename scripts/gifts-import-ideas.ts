/**
 * iter-054 (sekce 21, Q5 A): import nápadů na dárek podle oboru do tabulky
 * `gift_obor_ideas`. Soubor s obsahem vzniká MIMO repo (obory členů, veřejné
 * repo) a do commitu nejde.
 *
 * Tvar souboru: `{ "obory": [ { "obor", "sellsGifts", "shopHint", "ideas": [6x {text, priceCzk}] } ] }`
 * (klíč `fallback` a `version` se ignorují, záložní sada je v kódu), nebo přímo
 * pole záznamů. Validace v lib/gifts/ideas-import.ts: 6 nápadů, 2 na hladinu
 * 100, 200 a 300 Kč, obor se neopakuje, žádná dlouhá pomlčka.
 *
 * Upsert podle `obor` (opakované spuštění přepíše nápady, `updated_at` se
 * obnoví). Do konzole jde jen počet oborů, kolik se vložilo a přepsalo, a
 * texty oborů AKTIVNÍCH členů bez shody (ty dostanou záložní sadu). Texty
 * nápadů se nevypisují.
 *
 * DŮLEŽITÉ: tenhle soubor coder NAPSAL, NESPUSTIL proti žádné DB. `.env.local`
 * míří na produkční Neon. Nejdřív `--dry-run`, pak ostře. Tabulku vytváří
 * migrace `scripts/migrate-iter-054-jezisek.ts` (musí proběhnout dřív).
 *
 * Kontrola hostu: `EXPECT_DB_HOST` (aspoň 6 znaků) se porovnává přesně s hostem
 * z `DATABASE_URL`. Ostrý běh ji vyžaduje. `--dry-run` nic nezapisuje; DB čte
 * (kontrola oborů členů) jen když je `EXPECT_DB_HOST` zadané a sedí, jinak
 * ověří jen soubor.
 *
 * Spuštění: EXPECT_DB_HOST=<host> npx tsx scripts/gifts-import-ideas.ts <cesta k JSON> [--dry-run]
 */
import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";
import * as dotenv from "dotenv";
import { PalmsError, assertApplyAllowed, hostOfUrl } from "../lib/attendance/palms";
import { parseIdeasFile } from "../lib/gifts/ideas-import";

dotenv.config({ path: ".env.local" });

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const FILE = args.find((a) => !a.startsWith("--"));

function fail(message: string): never {
  console.error(`FATAL: ${message}`);
  process.exit(1);
}

async function main() {
  if (!FILE) fail("Použití: gifts-import-ideas.ts <cesta k JSON> [--dry-run]");
  console.log(`Import nápadů iter-054${DRY_RUN ? " (--dry-run)" : ""}...`);

  let json: unknown;
  try {
    json = JSON.parse(readFileSync(FILE, "utf8"));
  } catch {
    fail("Soubor se nepodařilo přečíst nebo není platný JSON.");
  }
  const parsed = parseIdeasFile(json);
  if (parsed.errors.length > 0) {
    for (const e of parsed.errors) console.error(`  ${e}`);
    fail(`Soubor neprošel validací (${parsed.errors.length} chyb), nic se neimportuje.`);
  }
  const shops = parsed.rows.filter((r) => r.sellsGifts).length;
  console.log(`Soubor: ${parsed.rows.length} oborů, z toho ${shops} prodává dárky.`);

  const expectHost = process.env.EXPECT_DB_HOST;
  const useDb = !DRY_RUN || !!expectHost;
  if (!useDb) {
    console.log("--dry-run bez EXPECT_DB_HOST: DB se nečte, kontrola oborů členů se přeskakuje.");
    return;
  }
  try {
    assertApplyAllowed(true, expectHost, hostOfUrl(process.env.DATABASE_URL));
  } catch (err) {
    if (err instanceof PalmsError) fail(err.message);
    throw err;
  }
  console.log(`Target DB: ${process.env.DATABASE_URL?.replace(/:[^@]+@/, ":***@")}`);

  const sql = neon(process.env.DATABASE_URL!);
  const reg = (await sql`SELECT to_regclass('public.gift_obor_ideas') AS t`) as { t: string | null }[];
  if (!reg[0]?.t) fail("Tabulka gift_obor_ideas neexistuje, nejdřív proveď migrate-iter-054-jezisek.ts.");

  const existing = new Set(
    ((await sql`SELECT obor FROM gift_obor_ideas`) as { obor: string }[]).map((r) => r.obor)
  );
  const active = (await sql`
    SELECT btrim(obor) AS obor, count(*)::int AS n FROM member
    WHERE (deactivated_at IS NULL OR inactive_until < (now() AT TIME ZONE 'Europe/Prague')::date)
      AND obor IS NOT NULL AND btrim(obor) <> ''
    GROUP BY btrim(obor) ORDER BY 1`) as { obor: string; n: number }[];

  const inFile = new Set(parsed.rows.map((r) => r.obor));
  const unmatched = active.filter((a) => !inFile.has(a.obor));
  const activeMembers = active.reduce((sum, a) => sum + a.n, 0);
  const matchedMembers = active.filter((a) => inFile.has(a.obor)).reduce((sum, a) => sum + a.n, 0);
  const unusedInFile = parsed.rows.filter((r) => !active.some((a) => a.obor === r.obor)).length;

  const willInsert = parsed.rows.filter((r) => !existing.has(r.obor)).length;
  const willUpdate = parsed.rows.length - willInsert;
  console.log(`Aktivní členové s oborem: ${activeMembers}, se shodou v souboru: ${matchedMembers}, bez shody: ${activeMembers - matchedMembers}.`);
  if (unmatched.length > 0) {
    console.log("Obory aktivních členů bez shody (dostanou záložní sadu):");
    for (const u of unmatched) console.log(`  - ${u.obor} (${u.n})`);
  }
  console.log(`Obory v souboru, které žádný aktivní člen nemá: ${unusedInFile}.`);
  console.log(`${DRY_RUN ? "Vložilo by se" : "Vloží se"} ${willInsert}, ${DRY_RUN ? "přepsalo by se" : "přepíše se"} ${willUpdate}.`);

  if (DRY_RUN) {
    console.log("--dry-run: do DB se nic nezapsalo.");
    return;
  }

  for (const r of parsed.rows) {
    await sql`
      INSERT INTO gift_obor_ideas (obor, ideas, sells_gifts, shop_hint, updated_at)
      VALUES (${r.obor}, ${JSON.stringify(r.ideas)}::jsonb, ${r.sellsGifts}, ${r.shopHint}, now())
      ON CONFLICT (obor) DO UPDATE
        SET ideas = EXCLUDED.ideas, sells_gifts = EXCLUDED.sells_gifts,
            shop_hint = EXCLUDED.shop_hint, updated_at = now()`;
  }
  const total = (await sql`SELECT count(*)::int AS n FROM gift_obor_ideas`) as { n: number }[];
  console.log(`Hotovo: vloženo ${willInsert}, přepsáno ${willUpdate}, v tabulce je ${total[0].n} oborů.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.name : err);
  process.exit(1);
});
