"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import {
  previewSituationAnalysisAction,
  saveSituationAnalysisAction,
  type AnalysisPreviewData,
} from "@/actions/situation-analysis";
import { MAP_TEXTS, UPLOAD_MAX_TOTAL_BYTES, UPLOAD_TEXTS, previewLines } from "@/lib/situations/map-texts";

/**
 * iter-052 (arch 5.2, 5.5, review m5): nahrání tří souborů analýzy. Dva kroky:
 * „Zkontrolovat“ (soubory se zpracují na serveru, nic se neukládá) a „Uložit
 * analýzu“ (soubory se pošlou znovu s otiskem z náhledu). Součet velikostí se
 * hlídá před odesláním a volání akce je v `try/catch`: požadavek nad limit
 * Next vyhodí jako výjimku na klientovi a bez toho by stránka spadla na
 * `app/error.tsx`. Cíle klepnutí aspoň 44 px, na 390 px pod sebou.
 */

type Pending = "preview" | "save" | null;

export function AnalysisUploadForm() {
  const { showToast } = useToast();
  const [situace, setSituace] = useState<File | null>(null);
  const [vztahy, setVztahy] = useState<File | null>(null);
  const [pozice, setPozice] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [preview, setPreview] = useState<AnalysisPreviewData | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [error, setError] = useState<string | null>(null);

  function body(): FormData | null {
    if (!situace || !vztahy) {
      setError(UPLOAD_TEXTS.noFiles);
      return null;
    }
    const total = situace.size + vztahy.size + (pozice?.size ?? 0);
    if (total > UPLOAD_MAX_TOTAL_BYTES) {
      setError(MAP_TEXTS.tooBigTotal);
      return null;
    }
    const fd = new FormData();
    fd.set("situace", situace);
    fd.set("vztahy", vztahy);
    if (pozice) fd.set("pozice", pozice);
    return fd;
  }

  function reset() {
    setPreview(null);
    setError(null);
  }

  async function runPreview() {
    setError(null);
    const fd = body();
    if (!fd) return;
    setPending("preview");
    try {
      const res = await previewSituationAnalysisAction(fd);
      if (!res.success || !res.data) {
        setPreview(null);
        setError(res.success ? MAP_TEXTS.filesChanged : res.error);
        return;
      }
      setPreview(res.data);
    } catch {
      setPreview(null);
      setError(MAP_TEXTS.tooBigTotal);
    } finally {
      setPending(null);
    }
  }

  async function runSave() {
    if (!preview) return;
    setError(null);
    const fd = body();
    if (!fd) return;
    fd.set("sha", preview.sha256);
    setPending("save");
    try {
      const res = await saveSituationAnalysisAction(fd);
      if (!res.success) {
        setError(res.error);
        return;
      }
      showToast("success", res.data?.message ?? UPLOAD_TEXTS.saved);
      setPreview(null);
      setSituace(null);
      setVztahy(null);
      setPozice(null);
      setFileKey((k) => k + 1);
    } catch {
      setError(MAP_TEXTS.tooBigTotal);
    } finally {
      setPending(null);
    }
  }

  const pick = (set: (f: File | null) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    set(e.target.files?.[0] ?? null);
    reset();
  };

  return (
    <div className="space-y-4">
      <Card>
        <p className="text-sm text-text-muted">{UPLOAD_TEXTS.intro}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {(
            [
              [UPLOAD_TEXTS.fileSituace, setSituace],
              [UPLOAD_TEXTS.fileVztahy, setVztahy],
              [UPLOAD_TEXTS.filePozice, setPozice],
            ] as const
          ).map(([label, set]) => (
            <label key={label} className="flex flex-col gap-1 text-sm font-medium text-text-main">
              {label}
              <input
                key={`${label}-${fileKey}`}
                type="file"
                accept=".json,application/json"
                onChange={pick(set)}
                className="min-h-[44px] w-full rounded-lg border border-border bg-white px-2 py-2 text-sm"
              />
            </label>
          ))}
        </div>
        <Button
          type="button"
          size="sm"
          className="mt-3 min-h-[44px]"
          loading={pending === "preview"}
          disabled={pending !== null || !situace || !vztahy}
          onClick={runPreview}
        >
          {MAP_TEXTS.check}
        </Button>
        {error && (
          <p role="alert" className="mt-3 whitespace-pre-line break-words text-sm text-danger">
            {error}
          </p>
        )}
      </Card>

      {preview && (
        <Card>
          <ul className="space-y-1 text-sm text-text-main">
            {previewLines(preview).map((line) => (
              <li key={line} className="break-words">
                {line}
              </li>
            ))}
          </ul>
          {preview.report.sameAsLatest ? (
            <p role="status" className="mt-3 text-sm text-warning">
              {MAP_TEXTS.alreadyUploaded}
            </p>
          ) : (
            <>
              <Button
                type="button"
                className="mt-4 min-h-[44px] w-full sm:w-auto"
                loading={pending === "save"}
                disabled={pending !== null}
                onClick={runSave}
              >
                {MAP_TEXTS.save}
              </Button>
              <p className="mt-2 text-sm text-text-muted">{UPLOAD_TEXTS.confirmSave}</p>
            </>
          )}
        </Card>
      )}
    </div>
  );
}
