/**
 * iter-054 (arch 10): čistý plán ranní připomínky jednoho dárce. Čistý modul.
 *
 * Rozhoduje se z pražského času: okno 6:00 až 11:59, losování `active`, dnešek
 * nejpozději den předání, dárce aktivní s e-mailem a bez `bought_at`, dnešní
 * řádek neodeslaný. Druh: rozbaleno -> `buy`; nerozbaleno a dnešní neodeslaný
 * řádek je `start` -> `start` (dorozeslání úvodu); jinak `look`.
 */
import { pragueMinutesOfDay, MORNING_FROM_MINUTES, MORNING_TO_MINUTES } from "@/lib/attendance/cron-plan";
import { pragueToday } from "@/lib/members/activity";
import type { GiftMailKind } from "@/lib/gifts/mail";

export interface PlanDraw {
  status: string;
  /** „YYYY-MM-DD“ */
  exchangeDate: string;
}

export interface PlanParticipant {
  memberActive: boolean;
  hasEmail: boolean;
  bought: boolean;
  unwrapped: boolean;
}

export interface PlanTodayRow {
  kind: string;
  sent: boolean;
}

export type GiftMorningPlan =
  | { action: "send"; kind: GiftMailKind }
  | { action: "skip"; reason: "no-email" }
  | { action: "none"; reason: "window" | "draw" | "after-exchange" | "inactive" | "bought" | "already-sent" };

export function planGiftMorning(
  now: Date,
  draw: PlanDraw,
  p: PlanParticipant,
  todayRow: PlanTodayRow | null
): GiftMorningPlan {
  const minutes = pragueMinutesOfDay(now);
  if (minutes < MORNING_FROM_MINUTES || minutes >= MORNING_TO_MINUTES) return { action: "none", reason: "window" };
  if (draw.status !== "active") return { action: "none", reason: "draw" };
  if (pragueToday(now) > draw.exchangeDate) return { action: "none", reason: "after-exchange" };
  if (!p.memberActive) return { action: "none", reason: "inactive" };
  if (p.bought) return { action: "none", reason: "bought" };
  if (todayRow?.sent) return { action: "none", reason: "already-sent" };
  if (!p.hasEmail) return { action: "skip", reason: "no-email" };
  if (p.unwrapped) return { action: "send", kind: "buy" };
  if (todayRow && todayRow.kind === "start") return { action: "send", kind: "start" };
  return { action: "send", kind: "look" };
}
