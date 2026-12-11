/**
 * iter-054 (arch 6, 11): co vidí dárce po rozbalení. Jediné místo vedle cronu
 * (mail „buy“), které volá `revealReceiver`. Na klienta jde jen jméno, příznak
 * aktivity a (od commitu 2) nápady a tip; id obdarovaného nikdy.
 */
import { revealReceiver } from "@/lib/db/queries/gifts";

export type GiftReveal =
  | { status: "ok"; name: string; active: boolean }
  | { status: "gone" };

export async function buildReveal(participantId: string): Promise<GiftReveal> {
  const r = await revealReceiver(participantId);
  if (r.status === "gone") return { status: "gone" };
  return { status: "ok", name: r.name, active: r.active };
}
