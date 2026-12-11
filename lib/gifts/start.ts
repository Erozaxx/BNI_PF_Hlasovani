/**
 * iter-054 (arch 5, 7): spuštění losování. NENÍ čistý modul (DB). Bez transakcí
 * (LL-003), každý krok je jeden SQL příkaz s guardem:
 *   1. `INSERT gift_draw` ve stavu `preparing` (souběh zastaví `gd_one_open`),
 *   2. jeden vícehodnotový `INSERT gift_participant`,
 *   3. jeden vícehodnotový `INSERT gift_mail` s `kind = 'start'` (claim úvodu),
 *   4. `UPDATE ... status = 'active' WHERE status = 'preparing'`.
 * Když (2) až (4) selže, `DELETE gift_draw` (kaskáda) a chyba. Když spadne celá
 * funkce a DELETE se nespustí, zůstane `preparing`: cron, stránky ani ověření
 * odkazu s ním nepracují a přehled nabídne „Zrušit losování“.
 *
 * Zprávy výjimek ani logů neobsahují id ani dvojice (R16).
 */
import { randomUUID } from "node:crypto";
import { pgErrorCode } from "@/lib/db/pg-error";
import {
  activateDraw,
  deleteDraw,
  insertDraw,
  insertParticipants,
  insertStartMails,
  listEligibleMembers,
  type NewParticipant,
} from "@/lib/db/queries/gifts";
import { buildGiftCycle } from "@/lib/gifts/draw";
import { giftToken, hashGiftToken, readGiftKey } from "@/lib/gifts/crypto";
import { GIFT_TEXTS } from "@/lib/gifts/texts";
import { pragueToday } from "@/lib/members/activity";

export type StartDrawResult =
  | { ok: true; drawId: string; count: number }
  | { ok: false; code: "too-few" | "changed" | "running" | "failed"; message: string };

function errClass(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}

export async function startGiftDraw(input: {
  priceText: string;
  exchangeDate: string;
  expectedCount: number;
  actorId: string;
  now?: Date;
}): Promise<StartDrawResult> {
  const failed: StartDrawResult = { ok: false, code: "failed", message: GIFT_TEXTS.adminStartFailed };

  let drawId: string | null = null;
  try {
    readGiftKey(); // špatný klíč shodí losování dřív, než se cokoli zapíše

    const eligible = (await listEligibleMembers()).filter((m) => m.hasEmail);
    if (eligible.length < 2) return { ok: false, code: "too-few", message: GIFT_TEXTS.adminNeedTwo };
    if (eligible.length !== input.expectedCount) {
      return { ok: false, code: "changed", message: GIFT_TEXTS.adminChanged };
    }

    const pairs = buildGiftCycle(eligible.map((m) => m.id));
    const rows: NewParticipant[] = pairs.map((p) => {
      const id = randomUUID();
      return { id, giverId: p.giverId, receiverId: p.receiverId, tokenHash: hashGiftToken(giftToken(id)) };
    });

    try {
      drawId = await insertDraw({
        priceText: input.priceText,
        exchangeDate: input.exchangeDate,
        count: rows.length,
        actorId: input.actorId,
      });
    } catch (err) {
      if (pgErrorCode(err) === "23505") return { ok: false, code: "running", message: GIFT_TEXTS.adminAlreadyRunning };
      throw err;
    }

    await insertParticipants(drawId, rows);
    await insertStartMails(
      rows.map((r) => r.id),
      pragueToday(input.now ?? new Date())
    );
    if (!(await activateDraw(drawId))) throw new Error("Losování se nepodařilo aktivovat");
    return { ok: true, drawId, count: rows.length };
  } catch (err) {
    console.error(`[startGiftDraw] failed: ${errClass(err)}`);
    if (drawId) {
      try {
        await deleteDraw(drawId);
      } catch (cleanupErr) {
        console.error(`[startGiftDraw] cleanup failed: ${errClass(cleanupErr)}`);
      }
    }
    return failed;
  }
}
