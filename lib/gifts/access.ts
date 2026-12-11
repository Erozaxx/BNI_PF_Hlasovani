/**
 * iter-054 (arch 8): čisté rozhodnutí, jestli účastník smí k balíčku. Používá
 * ho ověření odkazu i stránka přihlášeného člena. Čistý modul.
 *
 * Losování musí být `active` (`preparing` a `closed` nic neukáže), dnešek
 * nejpozději `exchange_date + 7` a dárce aktivní.
 */
import { lastLinkDay } from "@/lib/gifts/dates";

export type GiftAccessDecision = { status: "ok" } | { status: "invalid" } | { status: "ended" };

export function decideGiftAccess(input: {
  drawStatus: string;
  exchangeDate: string;
  today: string;
  giverActive: boolean;
}): GiftAccessDecision {
  if (input.drawStatus === "closed") return { status: "ended" };
  if (input.drawStatus !== "active") return { status: "invalid" };
  if (input.today > lastLinkDay(input.exchangeDate)) return { status: "ended" };
  if (!input.giverActive) return { status: "invalid" };
  return { status: "ok" };
}
