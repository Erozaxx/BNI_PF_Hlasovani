export const dynamic = "force-dynamic";

import { requirePageSession } from "@/lib/auth/page-guard";
import { can } from "@/lib/auth/permissions";
import { Card } from "@/components/ui/Card";
import { FeatureOff } from "@/components/chapter/FeatureOff";
import { featureOff } from "@/lib/chapter/feature-guard";
import { GiftAdminPanel, type GiftAdminState } from "@/components/gifts/GiftAdminPanel";
import { GiftBox } from "@/components/gifts/GiftBox";
import { getChapterSettings } from "@/lib/db/queries/chapter-settings";
import {
  getAdminOverview,
  getCurrentDraw,
  getParticipantForMember,
  listEligibleMembers,
  type GiftDrawRow,
} from "@/lib/db/queries/gifts";
import { decideGiftAccess } from "@/lib/gifts/access";
import { defaultExchangeDate, formatExchangeDay, isPastSeason } from "@/lib/gifts/dates";
import { buildReveal } from "@/lib/gifts/reveal";
import { GIFT_DEFAULT_PRICE, GIFT_TEXTS, giftPageTitle } from "@/lib/gifts/texts";
import { addDaysToDateString, pragueToday } from "@/lib/members/activity";

/**
 * iter-054 (arch 8, 9): `/jezisek` pro přihlášeného. Účastník vidí balíček,
 * `gifts.manage` navíc správu. Bez session s heslem (přihlášení odkazem) jsou
 * práva prázdná, takže správa se neukáže. Před rozbalením jde do payloadu jen
 * cena, den a stav; jméno obdarovaného ne. Bez `loading.tsx` v segmentu (LL-017).
 * Chybějící tabulky (merge před migrací) se chovají jako „zatím nezačalo“.
 */

async function loadDraw(): Promise<GiftDrawRow | null> {
  try {
    return await getCurrentDraw();
  } catch (err) {
    console.error(`[jezisek] draw load failed: ${err instanceof Error ? err.name : typeof err}`);
    return null;
  }
}

export default async function GiftPage() {
  const session = await requirePageSession();
  if (await featureOff("gifts")) return <FeatureOff canManageSettings={can(session, "chapter.settings")} />;
  const today = pragueToday();
  let draw = await loadDraw();
  // Loňské ukončené losování se nebere v potaz. `preparing` a `active` musí zůstat vidět kvůli zrušení a ukončení.
  if (draw?.status === "closed" && isPastSeason(draw.exchangeDate, today)) draw = null;
  const canManage = can(session, "gifts.manage");

  // ── Část pro účastníka ─────────────────────────────────────
  let member: React.ReactNode = null;
  if (!draw || draw.status === "preparing") {
    member = <p className="text-text-main">{GIFT_TEXTS.notStarted}</p>;
  } else if (draw.status === "closed") {
    member = <p className="text-text-main">{GIFT_TEXTS.ended}</p>;
  } else {
    const participant = await getParticipantForMember(draw.id, session.memberId);
    if (!participant) {
      member = <p className="text-text-main">{GIFT_TEXTS.notInDraw}</p>;
    } else {
      const decision = decideGiftAccess({
        drawStatus: draw.status,
        exchangeDate: draw.exchangeDate,
        today,
        giverActive: participant.giverActive,
      });
      if (decision.status === "ended") {
        member = <p className="text-text-main">{GIFT_TEXTS.ended}</p>;
      } else if (decision.status !== "ok") {
        member = <p className="text-text-main">{GIFT_TEXTS.notInDraw}</p>;
      } else {
        const reveal = participant.unwrapped ? await buildReveal(participant.id, participant.giverId) : null;
        member = (
          <Card>
            <GiftBox
              via={{ kind: "session" }}
              priceText={draw.priceText}
              dayText={formatExchangeDay(draw.exchangeDate)}
              initialReveal={reveal}
              initialBought={participant.bought}
            />
          </Card>
        );
      }
    }
  }

  // ── Správa ─────────────────────────────────────────────────
  let admin: GiftAdminState | null = null;
  if (canManage) {
    if (draw && draw.status === "preparing") {
      admin = { kind: "preparing" };
    } else if (draw && draw.status === "active") {
      const overview = await getAdminOverview(draw.id, today);
      admin = {
        kind: "active",
        priceText: draw.priceText,
        dayText: formatExchangeDay(draw.exchangeDate),
        participantCount: draw.participantCount,
        rows: overview.rows,
        unwrappedCount: overview.unwrappedCount,
        boughtCount: overview.boughtCount,
        startUnsent: overview.startUnsent,
        startUnsentStale: overview.startUnsentStale,
      };
    } else {
      const settings = await getChapterSettings();
      const eligible = await listEligibleMembers();
      admin = {
        kind: "none",
        count: eligible.filter((m) => m.hasEmail).length,
        omitted: eligible.filter((m) => !m.hasEmail).map((m) => m.name),
        defaultPrice: GIFT_DEFAULT_PRICE,
        defaultDay: defaultExchangeDate(today, settings.meetingWeekday),
        minDay: addDaysToDateString(today, 0),
      };
    }
  }

  const year = draw ? draw.exchangeDate.slice(0, 4) : today.slice(0, 4);
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold text-text-main">{giftPageTitle(year)}</h1>
      {member}
      {admin && <GiftAdminPanel state={admin} />}
    </div>
  );
}
