"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/guards";
import { getExportData } from "@/lib/db/queries/client-situations";
import {
  deleteLatestAnalysisGuarded,
  getLatestAnalysis,
  insertAnalysisGuarded,
  pruneAnalyses,
} from "@/lib/db/queries/client-situation-analysis";
import {
  ANALYSIS_LIMITS,
  matchAnalysisToLive,
  parseAnalysisUpload,
  type MatchReport,
  type UploadCounts,
  type UploadFiles,
} from "@/lib/situations/analysis";
import { MAP_TEXTS, czechDate, fileTooBigText } from "@/lib/situations/map-texts";
import { isUuid } from "@/lib/situations/rules";
import type { ActionResult } from "@/lib/types";

/**
 * iter-052 (arch 5.5, gate T-004): nahrání a odebrání analýzy mapy situací.
 * První krok KAŽDÉ akce je `requirePermission("situations.manage")`, druhá
 * pojistka je v SQL (`actorHasPermissionSql` v INSERT i DELETE).
 *
 * Dvoukrokový tok jako u semaforu: náhled (soubory se zpracují, nic se
 * neukládá) a uložení (soubory se zpracují znovu ze surových bajtů, otisk musí
 * sedět s náhledem). Bez transakcí (LL-003): uložení je jeden SQL příkaz.
 * Velikost se čte před `arrayBuffer()`, `JSON.parse` je uvnitř `try` v
 * `parseAnalysisUpload`. Hlášky a log serveru nikdy neobsahují obsah souborů,
 * jen název souboru, pole a pořadí záznamu, resp. třídu chyby.
 */

function errClass(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}

const shaSchema = z.string().regex(/^[0-9a-f]{64}$/);

const ERR_NO_FILE = "Nahraj aspoň soubory situace.json a vztahy.json.";
const ERR_BROKEN = "Analýzu se nepodařilo zpracovat. Zkus to znovu.";
const ERR_SAVE = "Analýzu se nepodařilo uložit. Zkus to znovu.";
const ERR_REMOVE = "Analýzu se nepodařilo odebrat. Zkus to znovu.";

function denied(error: string): string {
  return error === "Not authenticated" ? error : MAP_TEXTS.denied;
}

type ReadResult = { ok: true; files: UploadFiles } | { ok: false; error: string };

async function readOne(formData: FormData, field: string, maxBytes: number): Promise<
  { ok: true; bytes: Uint8Array | null } | { ok: false; error: string }
> {
  const file = formData.get(field);
  if (!(file instanceof File) || file.size === 0) return { ok: true, bytes: null };
  if (file.size > maxBytes) return { ok: false, error: fileTooBigText(`${field}.json`, Math.round(maxBytes / 1000)) };
  return { ok: true, bytes: new Uint8Array(await file.arrayBuffer()) };
}

/** Načte tři soubory z formuláře, velikosti se kontrolují PŘED `arrayBuffer()`. */
async function readFiles(formData: FormData): Promise<ReadResult> {
  const sizes = ["situace", "vztahy", "pozice"].map((f) => {
    const v = formData.get(f);
    return v instanceof File ? v.size : 0;
  });
  if (sizes.reduce((a, b) => a + b, 0) > ANALYSIS_LIMITS.bytesTotal) {
    return { ok: false, error: MAP_TEXTS.tooBigTotal };
  }
  const situace = await readOne(formData, "situace", ANALYSIS_LIMITS.bytesSituace);
  if (!situace.ok) return situace;
  const vztahy = await readOne(formData, "vztahy", ANALYSIS_LIMITS.bytesVztahy);
  if (!vztahy.ok) return vztahy;
  const pozice = await readOne(formData, "pozice", ANALYSIS_LIMITS.bytesPozice);
  if (!pozice.ok) return pozice;
  if (situace.bytes === null || vztahy.bytes === null) return { ok: false, error: ERR_NO_FILE };
  return { ok: true, files: { situace: situace.bytes, vztahy: vztahy.bytes, pozice: pozice.bytes } };
}

export interface AnalysisPreviewData {
  sha256: string;
  /** ISO čas z `export.vytvoreno`. */
  exportedAt: string;
  exportedAtText: string;
  counts: UploadCounts;
  report: MatchReport;
}

export interface AnalysisSavedData {
  message: string;
}

export async function previewSituationAnalysisAction(formData: FormData): Promise<ActionResult<AnalysisPreviewData>> {
  const auth = await requirePermission("situations.manage");
  if (!auth.success) return { success: false, error: denied(auth.error) };

  try {
    const read = await readFiles(formData);
    if (!read.ok) return { success: false, error: read.error };

    const parsed = parseAnalysisUpload(read.files, new Date());
    if (!parsed.ok) return { success: false, error: parsed.errors.join("\n") };

    const [data, latest] = await Promise.all([getExportData(), getLatestAnalysis()]);
    const match = matchAnalysisToLive(parsed, data, { latestSha: latest?.sha256 ?? null });
    return {
      success: true,
      data: {
        sha256: parsed.sha256,
        exportedAt: parsed.exportedAt,
        exportedAtText: czechDate(parsed.exportedAt),
        counts: parsed.counts,
        report: match.report,
      },
    };
  } catch (err) {
    console.error(`[previewSituationAnalysisAction] failed: ${errClass(err)}`);
    return { success: false, error: ERR_BROKEN };
  }
}

export async function saveSituationAnalysisAction(formData: FormData): Promise<ActionResult<AnalysisSavedData>> {
  const auth = await requirePermission("situations.manage");
  if (!auth.success) return { success: false, error: denied(auth.error) };

  const previewSha = shaSchema.safeParse(formData.get("sha"));
  if (!previewSha.success) return { success: false, error: MAP_TEXTS.filesChanged };

  try {
    const read = await readFiles(formData);
    if (!read.ok) return { success: false, error: read.error };

    const parsed = parseAnalysisUpload(read.files, new Date());
    if (!parsed.ok) return { success: false, error: parsed.errors.join("\n") };
    // Otisk z náhledu musí sedět se soubory, které právě přišly.
    if (parsed.sha256 !== previewSha.data) return { success: false, error: MAP_TEXTS.filesChanged };

    const [data, latest] = await Promise.all([getExportData(), getLatestAnalysis()]);
    const match = matchAnalysisToLive(parsed, data, { latestSha: latest?.sha256 ?? null });
    if (match.report.sameAsLatest) return { success: false, error: MAP_TEXTS.alreadyUploaded };

    const id = await insertAnalysisGuarded({
      actor: auth.session.memberId,
      sourceExportedAt: parsed.exportedAt,
      sha256: parsed.sha256,
      payloadJson: JSON.stringify(match.payload),
    });
    // Nic nevloženo: buď stejný otisk vložil mezitím někdo jiný (dvojklik), nebo
    // aktér přišel o právo. Rozliší se podle nejnovější verze (MINOR 2).
    if (id === null) {
      const now = await getLatestAnalysis();
      return {
        success: false,
        error: now !== null && now.sha256 === parsed.sha256 ? MAP_TEXTS.alreadyUploaded : MAP_TEXTS.denied,
      };
    }

    try {
      await pruneAnalyses();
    } catch (err) {
      console.error(`[saveSituationAnalysisAction] prune failed: ${errClass(err)}`);
    }
    revalidatePath("/situace/mapa");
    revalidatePath("/situace/mapa/analyza");
    return { success: true, data: { message: "Analýza je uložená." } };
  } catch (err) {
    console.error(`[saveSituationAnalysisAction] failed: ${errClass(err)}`);
    return { success: false, error: ERR_SAVE };
  }
}

export async function removeLatestAnalysisAction(id: string): Promise<ActionResult> {
  const auth = await requirePermission("situations.manage");
  if (!auth.success) return { success: false, error: denied(auth.error) };

  if (!isUuid(id)) return { success: false, error: MAP_TEXTS.alreadyRemoved };

  try {
    const removed = await deleteLatestAnalysisGuarded(id, auth.session.memberId);
    if (!removed) return { success: false, error: MAP_TEXTS.alreadyRemoved };
    revalidatePath("/situace/mapa");
    revalidatePath("/situace/mapa/analyza");
    return { success: true };
  } catch (err) {
    console.error(`[removeLatestAnalysisAction] failed: ${errClass(err)}`);
    return { success: false, error: ERR_REMOVE };
  }
}
