export const dynamic = "force-dynamic";

import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { GiftBox } from "@/components/gifts/GiftBox";
import { featureOff } from "@/lib/chapter/feature-guard";
import { formatExchangeDay } from "@/lib/gifts/dates";
import { buildReveal, type GiftReveal } from "@/lib/gifts/reveal";
import { currentClientIp, verifyGiftToken } from "@/lib/gifts/token";
import { GIFT_TEXTS, giftPageTitle } from "@/lib/gifts/texts";

/**
 * iter-054 (arch 8): balíček přes osobní odkaz z mailu. Server komponenta bez
 * iron-session, token je jediná autorita (`verifyGiftToken` v tomhle procesu,
 * ne HTTP voláním, aby throttle viděl skutečnou IP). GET NIKDY nezapisuje:
 * rozbalení je POST (server action) a skener odkazů v poště nic nerozbalí.
 * Neplatný stav je jedna obecná hláška.
 */
export default async function GiftLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  let message: string = GIFT_TEXTS.linkInvalid;
  let loaded: {
    priceText: string;
    exchangeDate: string;
    bought: boolean;
    reveal: GiftReveal | null;
  } | null = null;
  try {
    // iter-054: vypnutá část. Stejná věta pro platný i neplatný token, token se nehledá.
    if (await featureOff("gifts")) {
      message = GIFT_TEXTS.ended;
    } else {
      const verdict = await verifyGiftToken(token, await currentClientIp());
      if (verdict.status === "ok") {
        const reveal = verdict.participant.unwrapped ? await buildReveal(verdict.participant.id, verdict.participant.giverId) : null;
        loaded = {
          priceText: verdict.draw.priceText,
          exchangeDate: verdict.draw.exchangeDate,
          bought: verdict.participant.bought,
          reveal,
        };
      } else if (verdict.status === "rate_limited") {
        message = GIFT_TEXTS.rateLimited;
      } else if (verdict.status === "ended") {
        message = GIFT_TEXTS.ended;
      }
    }
  } catch {
    loaded = null;
  }

  if (!loaded) {
    return (
      <div className="mx-auto max-w-sm space-y-4 pt-10 text-center">
        <p className="text-base text-text-main">{message}</p>
        <Link
          href="/login"
          className="inline-flex min-h-[44px] items-center rounded-lg border border-border bg-surface px-4 text-sm font-medium text-text-main hover:bg-background focus:outline-none focus:shadow-focus"
        >
          Přihlásit se
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-text-main">{giftPageTitle(loaded.exchangeDate.slice(0, 4))}</h1>
      <Card>
        <GiftBox
          via={{ kind: "token", token }}
          priceText={loaded.priceText}
          dayText={formatExchangeDay(loaded.exchangeDate)}
          initialReveal={loaded.reveal}
          initialBought={loaded.bought}
        />
      </Card>
    </div>
  );
}
