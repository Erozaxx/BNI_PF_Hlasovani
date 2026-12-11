/**
 * iter-054 (arch 10): jádro ranního cronu Ježíškování. Handler
 * `app/api/cron/gifts/route.ts` je tenký obal, QA a testy volají toto jádro
 * se zadaným časem `now` a injektovaným `send`; produkční route čas nepřepisuje.
 *
 * Rozhoduje čistý `planGiftMorning` z pražského času. Idempotence: claim řádku
 * `gift_mail` (jeden na účastníka a den), druhý běh téhož dne i souběžný běh
 * claim nezíská. Bez transakcí (LL-003). Běh bez práce nic nezapisuje do ops
 * logu (druhý běh dne).
 *
 * Ops (m7): žádná událost na osobu s druhem mailu, jen souhrn v počtech
 * (`gift.cron-summary`) a chyba odeslání s `memberId` bez druhu
 * (`gift.mail-failed`). NENÍ čistý modul (DB, Resend, ops log).
 */
import { randomUUID } from "node:crypto";
import {
  claimGiftMail,
  getActiveDraw,
  listCronTargets,
  markGiftMailSent,
  releaseGiftMailClaim,
  revealReceiver,
  type CronTarget,
} from "@/lib/db/queries/gifts";
import { sendGiftEmail, type GiftMailResult } from "@/lib/email/gifts";
import { buildGiftLinkUrl, giftToken } from "@/lib/gifts/crypto";
import { buildGiftMail, type GiftMailKind } from "@/lib/gifts/mail";
import { planGiftMorning } from "@/lib/gifts/reminder-plan";
import { logOpsEvent } from "@/lib/ops/event-log";
import type { OpsEventInput } from "@/lib/ops/types";
import { pragueToday } from "@/lib/members/activity";

export interface GiftCronDeps {
  appUrl: string;
  send?: typeof sendGiftEmail;
  log?: (input: OpsEventInput) => Promise<boolean>;
  pauseMs?: number;
}

export interface GiftCronResult {
  worked: boolean;
  sent: number;
  failed: number;
  skipped: number;
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

function errClass(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}

export async function runGiftCron(now: Date, deps: GiftCronDeps): Promise<GiftCronResult> {
  const result: GiftCronResult = { worked: false, sent: 0, failed: 0, skipped: 0 };
  const send = deps.send ?? sendGiftEmail;
  const writeLog = deps.log ?? logOpsEvent;
  const pauseMs = deps.pauseMs ?? 250;

  const draw = await getActiveDraw();
  if (!draw) return result;
  const today = pragueToday(now);
  const targets = await listCronTargets(draw.id, today);

  const plans = targets.map((t) => ({
    target: t,
    plan: planGiftMorning(
      now,
      { status: draw.status, exchangeDate: draw.exchangeDate },
      { memberActive: t.active, hasEmail: t.email !== null, bought: t.bought, unwrapped: t.unwrapped },
      t.todayRow
    ),
  }));
  const toSend = plans.filter((p): p is { target: CronTarget; plan: { action: "send"; kind: GiftMailKind } } => p.plan.action === "send");
  if (toSend.length === 0) return result;
  result.skipped = plans.filter((p) => p.plan.action === "skip").length;

  const runId = randomUUID();
  let seq = 0;
  // LL-011: stavba události i zápis jsou uvnitř try, log nikdy neshodí cron.
  const emit = async (build: () => Omit<OpsEventInput, "runId" | "seq" | "source" | "actor">): Promise<void> => {
    try {
      await writeLog({ ...build(), runId, seq: seq++, source: "cron", actor: "cron" });
    } catch (err) {
      console.error(`[gift-cron] ops log failed: ${errClass(err)}`);
    }
  };

  // N-1: ops události vznikají až s prvním úspěšným claimem, běh bez práce nic nezapisuje.
  const ensureStarted = async (): Promise<void> => {
    if (result.worked) return;
    result.worked = true;
    await emit(() => ({ kind: "cron.started", severity: "info", meetingDate: today, message: "Cron Ježíškování spuštěn." }));
  };

  for (const { target: t, plan } of toSend) {
    try {
      let receiverName: string | undefined;
      if (plan.kind === "buy") {
        const reveal = await revealReceiver(t.participantId);
        if (reveal.status === "gone") {
          result.skipped++;
          continue;
        }
        receiverName = reveal.name;
      }
      const claimed = await claimGiftMail({ participantId: t.participantId, day: today, kind: plan.kind });
      if (!claimed) {
        result.skipped++;
        continue;
      }
      await ensureStarted();
      const mail = buildGiftMail({
        kind: plan.kind,
        priceText: draw.priceText,
        exchangeDate: draw.exchangeDate,
        url: buildGiftLinkUrl(deps.appUrl, giftToken(t.participantId)),
        receiverName,
      });
      let res: GiftMailResult;
      try {
        res = await send({ memberId: t.giverId, to: t.email as string, mail });
      } catch (err) {
        console.error(`[gift-cron] send threw: ${errClass(err)}`);
        res = { success: false, error: "Mail se nepodařilo odeslat." };
      }
      if (res.success) {
        result.sent++;
        try {
          await markGiftMailSent(t.participantId, today, res.resendId ?? null);
        } catch (err) {
          console.error(`[gift-cron] markSent failed: ${errClass(err)}`);
        }
      } else {
        result.failed++;
        try {
          await releaseGiftMailClaim(t.participantId, today);
        } catch (err) {
          console.error(`[gift-cron] release claim failed: ${errClass(err)}`);
        }
        await emit(() => ({
          kind: "gift.mail-failed",
          severity: "error",
          meetingDate: today,
          memberId: t.giverId,
          memberName: t.giverName,
          code: "send-failed",
          message: "Mail Ježíškování se nepodařilo odeslat.",
        }));
      }
    } catch (err) {
      result.failed++;
      console.error(`[gift-cron] participant failed: ${errClass(err)}`);
    }
    await sleep(pauseMs);
  }

  if (!result.worked) return result;
  await emit(() => ({
    kind: "gift.cron-summary",
    severity: result.failed > 0 ? "warn" : "info",
    meetingDate: today,
    message: "Ranní připomínky Ježíškování.",
    detail: { sent: result.sent, failed: result.failed, skipped: result.skipped },
  }));
  await emit(() => ({
    kind: "cron.finished",
    severity: result.failed > 0 ? "warn" : "info",
    meetingDate: today,
    message: "Cron Ježíškování dokončen.",
  }));
  return result;
}
