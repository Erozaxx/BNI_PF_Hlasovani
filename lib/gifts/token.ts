import { headers } from "next/headers";
import { getClientIp, throttleCheck, throttleFail } from "@/lib/auth/throttle";
import { decideGiftAccess } from "@/lib/gifts/access";
import { GIFT_TOKEN_FORMAT, hashGiftToken } from "@/lib/gifts/crypto";
import { getParticipantByTokenHash, type GiftDrawRow, type GiftParticipantRow } from "@/lib/db/queries/gifts";
import { pragueToday } from "@/lib/members/activity";

/**
 * iter-054 (arch 8): ověření osobního odkazu `/j/[token]`, po vzoru
 * `verifyAttendanceToken`. Formát, throttle `gift-link:<ip>`, hash, losování
 * `active` a dnes nejpozději `exchange_date + 7`, dárce aktivní. Neplatný stav
 * je jedna obecná hláška (nerozlišuje, proč odkaz neplatí). Odkaz NEVYTVÁŘÍ
 * session: dává jen balíček svého účastníka.
 */

export const GIFT_THROTTLE_SCOPE = "gift-link";

export type VerifyGiftTokenResult =
  | { status: "ok"; participant: GiftParticipantRow; draw: GiftDrawRow }
  | { status: "ended" }
  | { status: "invalid" }
  | { status: "rate_limited" };

export async function verifyGiftToken(
  rawToken: string,
  ip: string,
  now: Date = new Date()
): Promise<VerifyGiftTokenResult> {
  const key = `${GIFT_THROTTLE_SCOPE}:${ip}`;
  if ((await throttleCheck(key)).blocked) return { status: "rate_limited" };

  if (typeof rawToken !== "string" || !GIFT_TOKEN_FORMAT.test(rawToken)) {
    await throttleFail(key);
    return { status: "invalid" };
  }

  const found = await getParticipantByTokenHash(hashGiftToken(rawToken));
  if (!found) {
    await throttleFail(key);
    return { status: "invalid" };
  }

  const decision = decideGiftAccess({
    drawStatus: found.draw.status,
    exchangeDate: found.draw.exchangeDate,
    today: pragueToday(now),
    giverActive: found.participant.giverActive,
  });
  if (decision.status !== "ok") return { status: decision.status };
  return { status: "ok", participant: found.participant, draw: found.draw };
}

/** IP klienta z hlaviček požadavku (jako `/d/[token]`). */
export async function currentClientIp(): Promise<string> {
  return getClientIp(await headers());
}
