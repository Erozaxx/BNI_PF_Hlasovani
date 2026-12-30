/**
 * iter-054: datumy Ježíškování. Čistý modul. Den předání se skládá jako
 * „čtvrtek 17. 12.“ z `weekdayName` a data, bez předložky (arch 3, N2).
 */
import { weekdayName } from "@/lib/chapter/settings";
import { addDaysToDateString, isValidDateString } from "@/lib/members/activity";

/** Po tomhle počtu dní po dni předání odkazy přestanou platit. */
export const GIFT_LINK_GRACE_DAYS = 7;

/** „čtvrtek 17. 12.“ z „2026-12-17“. Neplatné datum vrátí vstup. */
export function formatExchangeDay(date: string): string {
  if (!isValidDateString(date)) return date;
  const [y, m, d] = date.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${weekdayName(weekday)} ${d}. ${m}.`;
}

/** Nejbližší den schůzky (`weekday`, 0 = neděle) striktně po dnešku. */
export function defaultExchangeDate(today: string, weekday: number): string {
  for (let i = 1; i <= 7; i++) {
    const candidate = addDaysToDateString(today, i);
    const [y, m, d] = candidate.split("-").map(Number);
    if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === weekday) return candidate;
  }
  return addDaysToDateString(today, 7);
}

/** Po víc než 90 dnech od předání bere stránka `/jezisek` ukončené losování jako loňské. */
export function isPastSeason(exchangeDate: string, today: string): boolean {
  return today > addDaysToDateString(exchangeDate, 90);
}

/** Poslední den, kdy osobní odkaz ještě platí. */
export function lastLinkDay(exchangeDate: string): string {
  return addDaysToDateString(exchangeDate, GIFT_LINK_GRACE_DAYS);
}
