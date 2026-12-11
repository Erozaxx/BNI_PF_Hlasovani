import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { getActiveDraw, getParticipantForMember } from "@/lib/db/queries/gifts";
import { decideGiftAccess } from "@/lib/gifts/access";
import { GIFT_TEXTS } from "@/lib/gifts/texts";
import { pragueToday } from "@/lib/members/activity";

/**
 * iter-054 (arch 8): karta „Ježíšek ti nechal balíček“ na dashboardu, jen
 * účastníkovi aktivního losování. Chyba čtení (chybějící tabulky před migrací)
 * kartu potichu vynechá, dashboard nesmí spadnout.
 */
export async function DashboardGift({ memberId }: { memberId: string }) {
  let show = false;
  try {
    const draw = await getActiveDraw();
    if (draw) {
      const participant = await getParticipantForMember(draw.id, memberId);
      show =
        !!participant &&
        decideGiftAccess({
          drawStatus: draw.status,
          exchangeDate: draw.exchangeDate,
          today: pragueToday(),
          giverActive: participant.giverActive,
        }).status === "ok";
    }
  } catch (err) {
    console.error(`[dashboard-gift] failed: ${err instanceof Error ? err.name : typeof err}`);
  }
  if (!show) return null;
  return (
    <Card>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <p className="text-text-main font-medium">{GIFT_TEXTS.dashboardCard}</p>
        <Link href="/jezisek">
          <Button variant="secondary" size="sm">
            {GIFT_TEXTS.dashboardOpen}
          </Button>
        </Link>
      </div>
    </Card>
  );
}
