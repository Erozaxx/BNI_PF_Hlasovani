/**
 * iter-054 (arch 7): rozeslání úvodních mailů. NENÍ čistý modul (DB, Resend).
 *
 * `initial`: po spuštění losování projde předvytvořené řádky `start` bez
 * `sent_at`, pošle (pauza mezi maily kvůli limitu Resendu) a zapíše `sent_at`.
 * Řádky založil právě tenhle běh, proto se nepřebírají claimem.
 * `resend`: „Poslat znovu“ převezme jen řádky starší než 5 minut (claim), takže
 * souběžný cron ani dvojklik nepošle mail dvakrát.
 */
import { buildGiftMail } from "@/lib/gifts/mail";
import { buildGiftLinkUrl, giftToken } from "@/lib/gifts/crypto";
import { claimGiftMail, listUnsentStartMails, markGiftMailSent, releaseGiftMailClaim, type GiftDrawRow } from "@/lib/db/queries/gifts";
import { pragueToday } from "@/lib/members/activity";
import { sendGiftEmail, type GiftMailResult } from "@/lib/email/gifts";

export interface SendStartResult {
  sent: number;
  failed: number;
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

function errClass(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}

async function releaseClaim(participantId: string, day: string): Promise<void> {
  try {
    await releaseGiftMailClaim(participantId, day);
  } catch (err) {
    console.error(`[sendStartMails] release claim failed: ${errClass(err)}`);
  }
}

export async function sendStartMails(
  draw: GiftDrawRow,
  mode: "initial" | "resend",
  deps: { appUrl: string; send?: typeof sendGiftEmail; pauseMs?: number; now?: Date }
): Promise<SendStartResult> {
  const send = deps.send ?? sendGiftEmail;
  const pauseMs = deps.pauseMs ?? 250;
  const result: SendStartResult = { sent: 0, failed: 0 };

  const targets = await listUnsentStartMails(draw.id, pragueToday(deps.now ?? new Date()));
  for (const t of targets) {
    if (mode === "resend") {
      const claimed = await claimGiftMail({
        participantId: t.participantId,
        day: t.mailDay,
        kind: "start",
        onlyStart: true,
      });
      if (!claimed) continue;
    }
    if (!t.email) {
      result.failed++;
      continue;
    }
    let res: GiftMailResult;
    try {
      const mail = buildGiftMail({
        kind: "start",
        priceText: draw.priceText,
        exchangeDate: draw.exchangeDate,
        url: buildGiftLinkUrl(deps.appUrl, giftToken(t.participantId)),
      });
      res = await send({ memberId: t.giverId, to: t.email, mail });
    } catch (err) {
      console.error(`[sendStartMails] send threw: ${errClass(err)}`);
      res = { success: false, error: "Mail se nepodařilo odeslat." };
    }
    if (res.success) {
      result.sent++;
      try {
        await markGiftMailSent(t.participantId, t.mailDay, res.resendId ?? null);
      } catch (err) {
        console.error(`[sendStartMails] markSent failed: ${errClass(err)}`);
      }
    } else {
      result.failed++;
      await releaseClaim(t.participantId, t.mailDay);
    }
    await sleep(pauseMs);
  }
  return result;
}
