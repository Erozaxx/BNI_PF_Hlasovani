"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAuth, requirePermission } from "@/lib/auth/guards";
import { featureOff } from "@/lib/chapter/feature-guard";
import {
  closeDraw,
  deleteDraw,
  getActiveDraw,
  getCurrentDraw,
  getParticipantForMember,
  markUnwrapped,
  setBought,
  type GiftDrawRow,
  type GiftParticipantRow,
} from "@/lib/db/queries/gifts";
import { decideGiftAccess } from "@/lib/gifts/access";
import { logGiftGuiEvent } from "@/lib/gifts/ops";
import { buildReveal, type GiftReveal } from "@/lib/gifts/reveal";
import { currentClientIp, verifyGiftToken } from "@/lib/gifts/token";
import { GIFT_TEXTS } from "@/lib/gifts/texts";
import { pragueToday } from "@/lib/members/activity";
import type { ActionResult } from "@/lib/types";

/**
 * iter-054 (arch 6, 8): akce člena (rozbalení, šoupátko) a správy (zrušení,
 * ukončení). Účastníka si server odvodí sám, ze session (`memberId`) nebo z
 * hashe tokenu; id účastníka od klienta nikdy nepřijímá. Zápisy mají WHERE
 * guard, bez transakcí (LL-003). Zprávy chyb jsou pevné texty, nikdy id.
 */

export type GiftVia = { kind: "session" } | { kind: "token"; token: string };

const viaSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("session") }),
  z.object({ kind: z.literal("token"), token: z.string().max(200) }),
]);

function errClass(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}

type Resolved = { ok: true; participant: GiftParticipantRow; draw: GiftDrawRow } | { ok: false; error: string };

async function resolveParticipant(rawVia: unknown): Promise<Resolved> {
  const parsed = viaSchema.safeParse(rawVia);
  if (!parsed.success) return { ok: false, error: GIFT_TEXTS.linkInvalid };
  const via = parsed.data;
  // iter-054: vypnutá část nic nezapíše, ani přes odkaz, ani přes session.
  if (await featureOff("gifts")) return { ok: false, error: GIFT_TEXTS.ended };

  if (via.kind === "token") {
    const verdict = await verifyGiftToken(via.token, await currentClientIp());
    if (verdict.status === "ok") return { ok: true, participant: verdict.participant, draw: verdict.draw };
    if (verdict.status === "rate_limited") return { ok: false, error: GIFT_TEXTS.rateLimited };
    if (verdict.status === "ended") return { ok: false, error: GIFT_TEXTS.ended };
    return { ok: false, error: GIFT_TEXTS.linkInvalid };
  }

  const auth = await requireAuth();
  if (!auth.success) return { ok: false, error: GIFT_TEXTS.denied };
  const draw = await getActiveDraw();
  if (!draw) return { ok: false, error: GIFT_TEXTS.notStarted };
  const participant = await getParticipantForMember(draw.id, auth.session.memberId);
  if (!participant) return { ok: false, error: GIFT_TEXTS.notInDraw };
  const decision = decideGiftAccess({
    drawStatus: draw.status,
    exchangeDate: draw.exchangeDate,
    today: pragueToday(),
    giverActive: participant.giverActive,
  });
  if (decision.status === "ended") return { ok: false, error: GIFT_TEXTS.ended };
  if (decision.status !== "ok") return { ok: false, error: GIFT_TEXTS.linkInvalid };
  return { ok: true, participant, draw };
}

export interface UnwrapData {
  reveal: GiftReveal;
}

/** Rozbalení balíčku (POST). GET na `/j/[token]` nikdy nezapisuje. Jméno jde jen vlastníkovi. */
export async function unwrapGift(via: GiftVia): Promise<ActionResult<UnwrapData>> {
  try {
    const r = await resolveParticipant(via);
    if (!r.ok) return { success: false, error: r.error };
    await markUnwrapped(r.participant.id);
    const reveal = await buildReveal(r.participant.id, r.participant.giverId);
    return { success: true, data: { reveal } };
  } catch (err) {
    console.error(`[unwrapGift] failed: ${errClass(err)}`);
    return { success: false, error: GIFT_TEXTS.unwrapFailed };
  }
}

/** Šoupátko „Mám nakoupeno“, vratné. */
export async function setGiftBought(via: GiftVia, bought: boolean): Promise<ActionResult<{ bought: boolean }>> {
  try {
    if (typeof bought !== "boolean") return { success: false, error: GIFT_TEXTS.actionFailed };
    const r = await resolveParticipant(via);
    if (!r.ok) return { success: false, error: r.error };
    await setBought(r.participant.id, bought);
    return { success: true, data: { bought } };
  } catch (err) {
    console.error(`[setGiftBought] failed: ${errClass(err)}`);
    return { success: false, error: GIFT_TEXTS.actionFailed };
  }
}

function revalidateGifts() {
  try {
    revalidatePath("/jezisek");
    revalidatePath("/dashboard");
  } catch {
    // Revalidace nesmí shodit akci po úspěšném zápisu.
  }
}

/*
 * iter-054: zrušení a ukončení jsou ZÁMĚRNĚ bez guardu vypnuté části. Jen
 * uklízejí, maily neposílají a musí fungovat vždy.
 */

/** Zrušení losování (i ve stavu `preparing`): kaskáda smaže páry, odkazy i záznamy mailů. */
export async function cancelGiftDrawAction(): Promise<ActionResult> {
  const auth = await requirePermission("gifts.manage");
  if (!auth.success) return { success: false, error: auth.error === "Not authenticated" ? auth.error : GIFT_TEXTS.denied };
  try {
    const draw = await getCurrentDraw();
    if (!draw || draw.status === "closed") return { success: false, error: GIFT_TEXTS.notStarted };
    const deleted = await deleteDraw(draw.id);
    if (deleted) {
      await logGiftGuiEvent({
        kind: "gift.draw-cancelled",
        actorName: auth.session.name,
        message: "Ježíškování zrušeno.",
        detail: { participants: draw.participantCount },
      });
    }
    revalidateGifts();
    return { success: true };
  } catch (err) {
    console.error(`[cancelGiftDrawAction] failed: ${errClass(err)}`);
    return { success: false, error: GIFT_TEXTS.adminCancelFailed };
  }
}

/** Ukončení: `status = 'closed'`, osobní odkazy přestanou platit. */
export async function closeGiftDrawAction(): Promise<ActionResult> {
  const auth = await requirePermission("gifts.manage");
  if (!auth.success) return { success: false, error: auth.error === "Not authenticated" ? auth.error : GIFT_TEXTS.denied };
  try {
    const draw = await getActiveDraw();
    if (!draw) return { success: false, error: GIFT_TEXTS.notStarted };
    if (await closeDraw(draw.id)) {
      await logGiftGuiEvent({
        kind: "gift.draw-closed",
        actorName: auth.session.name,
        message: "Ježíškování ukončeno.",
      });
    }
    revalidateGifts();
    return { success: true };
  } catch (err) {
    console.error(`[closeGiftDrawAction] failed: ${errClass(err)}`);
    return { success: false, error: GIFT_TEXTS.actionFailed };
  }
}
