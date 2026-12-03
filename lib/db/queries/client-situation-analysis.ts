/**
 * iter-052 (arch 4.2, 5.5): DB vrstva nahrané analýzy mapy situací
 * (`client_situation_analysis`).
 *
 * Bez transakcí (LL-003): každý zápis je JEDEN SQL příkaz, jehož WHERE drží
 * autoritu (`actorHasPermissionSql`, druhá pojistka vedle `requirePermission`
 * v akci). SQL se skládá funkcemi `*Sql` (testuje je PGlite nad skutečným
 * DDL), `execute` volají tenké obalové funkce.
 *
 * Idempotence nahrání: `INSERT` nic nevloží, když nejnovější řádek má stejné
 * `sha256` (dvojklik ani opakované nahrání téhož souboru nevytlačí starší
 * verzi z posledních 3). Mazání jde jen na nejnovější řádek a jen podle id,
 * které uživatel viděl.
 *
 * NENÍ čistý modul (importuje drizzle-orm a @/lib/db/*).
 */
import { sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import { getSql } from "@/lib/db/client";
import { actorHasPermissionSql } from "@/lib/db/queries/member-active";
import { PG_UNDEFINED_TABLE, pgErrorCode } from "@/lib/db/pg-error";
import { parseStoredPayload, type AnalysisPayload } from "@/lib/situations/analysis";

function getDb() {
  return drizzle(getSql());
}

/** Časy se čtou jako ISO text v UTC, aby je driver nepřevedl na Date v lokálním pásmu. */
const ISO_FORMAT = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;
function isoSql(column: string): SQL {
  return sql.raw(`to_char(${column} AT TIME ZONE 'UTC', ${ISO_FORMAT})`);
}

/** Kolik verzí se drží. */
export const KEEP_VERSIONS = 3;

/** Id nejnovější verze (`ORDER BY uploaded_at DESC, id DESC LIMIT 1`). */
function latestIdSql(): SQL {
  return sql`(SELECT l.id FROM client_situation_analysis l ORDER BY l.uploaded_at DESC, l.id DESC LIMIT 1)`;
}

// ── Zápisy (SQL builder + obal) ──

export interface InsertAnalysisArgs {
  actor: string;
  /** ISO čas z `export.vytvoreno`. */
  sourceExportedAt: string;
  sha256: string;
  /** Payload jako JSON text, kastuje se na `jsonb`. */
  payloadJson: string;
}

/**
 * Vloží novou verzi. Bez práva aktéra (běžný člen, deaktivovaný držitel práva)
 * nevloží nic a stejné `sha256` jako nejnovější řádek také ne (starší verze se
 * stejným otiskem nevadí).
 */
export function insertAnalysisSql(a: InsertAnalysisArgs): SQL {
  return sql`
    INSERT INTO client_situation_analysis (uploaded_by, source_exported_at, sha256, payload)
    SELECT ${a.actor}::uuid, ${a.sourceExportedAt}::timestamptz, ${a.sha256}::text, ${a.payloadJson}::jsonb
     WHERE ${actorHasPermissionSql(a.actor, "situations.manage")}
       AND NOT EXISTS (
         SELECT 1 FROM client_situation_analysis latest
          WHERE latest.id = ${latestIdSql()} AND latest.sha256 = ${a.sha256}::text)
    RETURNING id
  `;
}

export async function insertAnalysisGuarded(a: InsertAnalysisArgs): Promise<string | null> {
  const result = await getDb().execute<{ id: string }>(insertAnalysisSql(a));
  return result.rows[0]?.id ?? null;
}

/** Nechá poslední `KEEP_VERSIONS` verze. Když selže, nic se neděje, proběhne při dalším nahrání. */
export function pruneAnalysesSql(): SQL {
  return sql`
    DELETE FROM client_situation_analysis
     WHERE id NOT IN (
       SELECT k.id FROM client_situation_analysis k
        ORDER BY k.uploaded_at DESC, k.id DESC LIMIT ${KEEP_VERSIONS}::int)
  `;
}

export async function pruneAnalyses(): Promise<void> {
  await getDb().execute(pruneAnalysesSql());
}

/** Smaže jen nejnovější verzi a jen když má zobrazené id. Bez práva nic. */
export function deleteLatestAnalysisSql(id: string, actor: string): SQL {
  return sql`
    DELETE FROM client_situation_analysis
     WHERE id = ${id}::uuid
       AND id = ${latestIdSql()}
       AND ${actorHasPermissionSql(actor, "situations.manage")}
    RETURNING id
  `;
}

export async function deleteLatestAnalysisGuarded(id: string, actor: string): Promise<boolean> {
  const result = await getDb().execute<{ id: string }>(deleteLatestAnalysisSql(id, actor));
  return result.rows.length > 0;
}

// ── Čtení ──

export function latestAnalysisSql(): SQL {
  return sql`
    SELECT a.id, ${isoSql("a.uploaded_at")} AS uploaded_at,
           ${isoSql("a.source_exported_at")} AS source_exported_at,
           a.sha256, a.payload
      FROM client_situation_analysis a
     ORDER BY a.uploaded_at DESC, a.id DESC
     LIMIT 1
  `;
}

export interface LatestAnalysis {
  id: string;
  uploadedAt: string;
  sourceExportedAt: string;
  sha256: string;
  payload: AnalysisPayload;
}

type LatestAnalysisDb = {
  id: string;
  uploaded_at: string;
  source_exported_at: string;
  sha256: string;
  payload: unknown;
};

/**
 * Nejnovější verze, nebo `null` (žádný řádek, tabulka ještě neexistuje před
 * migrací, payload neprošel kontrolou tvaru). Jiná chyba se vyhazuje dál.
 */
export async function getLatestAnalysis(): Promise<LatestAnalysis | null> {
  return (await getLatestAnalysisChecked()).analysis;
}

/**
 * Totéž jako `getLatestAnalysis`, ale s příznakem `broken`: nejnovější řádek
 * existuje, jenže jeho payload neprošel kontrolou tvaru. Do logu jde jen věta
 * bez obsahu a bez id (MINOR 3), vedení ukáže stránka hlášku.
 */
export async function getLatestAnalysisChecked(): Promise<{ analysis: LatestAnalysis | null; broken: boolean }> {
  try {
    const result = await getDb().execute<LatestAnalysisDb>(latestAnalysisSql());
    const row = result.rows[0];
    if (!row) return { analysis: null, broken: false };
    const payload = parseStoredPayload(row.payload);
    if (!payload) {
      console.error("[getLatestAnalysis] uložený payload neprošel kontrolou tvaru");
      return { analysis: null, broken: true };
    }
    return {
      analysis: {
        id: row.id,
        uploadedAt: row.uploaded_at,
        sourceExportedAt: row.source_exported_at,
        sha256: row.sha256,
        payload,
      },
      broken: false,
    };
  } catch (err) {
    if (pgErrorCode(err) === PG_UNDEFINED_TABLE) return { analysis: null, broken: false };
    throw err;
  }
}

/** Seznam uložených verzí pro stránku nahrání, bez `payload` (jen počty). */
export function analysisVersionsSql(): SQL {
  return sql`
    SELECT a.id, ${isoSql("a.uploaded_at")} AS uploaded_at,
           ${isoSql("a.source_exported_at")} AS source_exported_at,
           a.sha256, m.name AS uploaded_by_name,
           jsonb_array_length(COALESCE(a.payload->'zdroj'->'situace', '[]'::jsonb)) AS situations,
           jsonb_array_length(COALESCE(a.payload->'vazby', '[]'::jsonb)) AS links,
           jsonb_array_length(COALESCE(a.payload->'predavky', '[]'::jsonb)) AS handovers,
           jsonb_array_length(COALESCE(a.payload->'shluky', '[]'::jsonb)) AS clusters
      FROM client_situation_analysis a
      LEFT JOIN member m ON m.id = a.uploaded_by
     ORDER BY a.uploaded_at DESC, a.id DESC
     LIMIT ${KEEP_VERSIONS}::int
  `;
}

export interface AnalysisVersion {
  id: string;
  uploadedAt: string;
  sourceExportedAt: string;
  sha256: string;
  uploadedByName: string | null;
  situations: number;
  links: number;
  handovers: number;
  clusters: number;
}

type AnalysisVersionDb = {
  id: string;
  uploaded_at: string;
  source_exported_at: string;
  sha256: string;
  uploaded_by_name: string | null;
  situations: number | string;
  links: number | string;
  handovers: number | string;
  clusters: number | string;
};

export async function getAnalysisVersions(): Promise<AnalysisVersion[]> {
  try {
    const result = await getDb().execute<AnalysisVersionDb>(analysisVersionsSql());
    return result.rows.map((r) => ({
      id: r.id,
      uploadedAt: r.uploaded_at,
      sourceExportedAt: r.source_exported_at,
      sha256: r.sha256,
      uploadedByName: r.uploaded_by_name,
      situations: Number(r.situations),
      links: Number(r.links),
      handovers: Number(r.handovers),
      clusters: Number(r.clusters),
    }));
  } catch (err) {
    if (pgErrorCode(err) === PG_UNDEFINED_TABLE) return [];
    throw err;
  }
}
