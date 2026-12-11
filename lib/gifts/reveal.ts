/**
 * iter-054 (arch 6, 11): co vidí dárce po rozbalení. Jediné místo vedle cronu
 * (mail „buy“), které volá `revealReceiver`. Na klienta jde jen jméno, příznak
 * aktivity, nápady a tip; id obdarovaného nikdy.
 *
 * Nápady a tip jsou doplněk: selhání čtení (chybějící tabulka `gift_obor_ideas`
 * před migrací, výpadek DB) rozbalení neshodí, nápady se vezmou ze záložní sady
 * a tip se vynechá.
 */
import { getIdeasJsonForObor, listShopTipCandidates, revealReceiver } from "@/lib/db/queries/gifts";
import { ideasOrFallback, pickShopTip, type GiftIdea, type ShopTip } from "@/lib/gifts/ideas";

export type GiftReveal =
  | { status: "ok"; name: string; active: boolean; ideas: GiftIdea[]; tip: ShopTip | null }
  | { status: "gone" };

function errClass(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}

export async function buildReveal(participantId: string, giverId: string): Promise<GiftReveal> {
  const r = await revealReceiver(participantId);
  if (r.status === "gone") return { status: "gone" };

  let ideas: GiftIdea[];
  try {
    ideas = ideasOrFallback(await getIdeasJsonForObor(r.obor));
  } catch (err) {
    console.error(`[gift-reveal] ideas failed: ${errClass(err)}`);
    ideas = ideasOrFallback(null);
  }

  let tip: ShopTip | null = null;
  try {
    tip = pickShopTip(await listShopTipCandidates(giverId, r.receiverId), giverId, r.receiverId, participantId);
  } catch (err) {
    console.error(`[gift-reveal] tip failed: ${errClass(err)}`);
  }
  return { status: "ok", name: r.name, active: r.active, ideas, tip };
}
