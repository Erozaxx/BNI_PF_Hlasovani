/**
 * iter-054 (arch 10): události Ježíškování z GUI (vlastní runId, zdroj `gui`),
 * všechny jednorázové a v `TERMINAL_KINDS`. NENÍ čistý modul (ops log).
 * Nikdy nenese obdarovaného, druh mailu ani jméno účastníka. LL-011: stavba i
 * zápis jsou uvnitř try, log nikdy neshodí akci.
 */
import { randomUUID } from "node:crypto";
import { logOpsEvent } from "@/lib/ops/event-log";
import type { OpsEventKind, OpsEventSeverity } from "@/lib/ops/types";

export async function logGiftGuiEvent(input: {
  kind: Extract<OpsEventKind, "gift.draw-started" | "gift.start-summary" | "gift.draw-cancelled" | "gift.draw-closed">;
  severity?: OpsEventSeverity;
  actorName: string;
  message: string;
  detail?: Record<string, unknown>;
}): Promise<void> {
  try {
    await logOpsEvent({
      runId: randomUUID(),
      seq: 1,
      source: "gui",
      kind: input.kind,
      severity: input.severity ?? "info",
      actor: input.actorName,
      message: input.message,
      detail: input.detail ?? null,
    });
  } catch (err) {
    console.error(`[gift-ops] log failed: ${err instanceof Error ? err.name : typeof err}`);
  }
}
