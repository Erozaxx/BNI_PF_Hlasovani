"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { removeLatestAnalysisAction } from "@/actions/situation-analysis";
import { MAP_TEXTS, UPLOAD_TEXTS } from "@/lib/situations/map-texts";

/**
 * iter-052 (arch 4.2): „Odebrat poslední analýzu“. Dvoukrokové tlačítko v
 * místě, posílá id zobrazené verze (server smaže jen nejnovější řádek a jen s
 * tímhle id). Stránku obnoví `revalidatePath` v akci.
 */
export function RemoveLatestButton({ id }: { id: string }) {
  const { showToast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);

  async function go() {
    setPending(true);
    try {
      const res = await removeLatestAnalysisAction(id);
      if (res.success) showToast("success", UPLOAD_TEXTS.removed);
      else showToast("error", res.error);
    } catch {
      showToast("error", MAP_TEXTS.alreadyRemoved);
    } finally {
      setPending(false);
      setConfirming(false);
    }
  }

  if (!confirming) {
    return (
      <Button type="button" variant="secondary" size="sm" className="min-h-[44px]" onClick={() => setConfirming(true)}>
        {MAP_TEXTS.removeLatest}
      </Button>
    );
  }
  return (
    <div className="space-y-2" role="group" aria-label={MAP_TEXTS.removeLatest}>
      <p className="text-sm text-text-main">{UPLOAD_TEXTS.removeQuestion}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="danger" size="sm" className="min-h-[44px]" disabled={pending} onClick={go}>
          {UPLOAD_TEXTS.removeYes}
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="min-h-[44px]"
          disabled={pending}
          onClick={() => setConfirming(false)}
        >
          {UPLOAD_TEXTS.removeNo}
        </Button>
      </div>
    </div>
  );
}
