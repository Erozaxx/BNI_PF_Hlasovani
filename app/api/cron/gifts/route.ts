import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAppUrl } from "@/lib/auth/login-link";
import { featureOff } from "@/lib/chapter/feature-guard";
import { getActiveDraw } from "@/lib/db/queries/gifts";
import { runGiftCron } from "@/lib/gifts/cron";

/**
 * iter-054 (arch 10): ranní připomínky Ježíškování. Vercel Hobby spouští cron
 * kdykoli během hodiny, `vercel.json` má dva rozvrhy (6:00 a 7:00 UTC, druhý
 * je záloha) a o tom, co se pošle, rozhoduje `planGiftMorning` z pražského času.
 * Handler je tenký obal nad `runGiftCron`; čas nejde přepsat parametrem
 * požadavku. Chráněno `CRON_SECRET` (konstantním časem). Odpověď nenese jména
 * ani adresy. Při vypnutém Ježíškování (Nastavení chapteru) se nic neposílá.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function secretMatches(given: string | null, expected: string): boolean {
  if (given === null) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handler(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret) {
    console.error("CRON_SECRET is not configured");
    return NextResponse.json({ error: "Server misconfiguration" }, { status: 500 });
  }
  if (!secretMatches(authHeader, `Bearer ${cronSecret}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  console.log(`gifts cron: schedule=${request.headers.get("x-vercel-cron-schedule") ?? "n/a"}`);

  try {
    if (await featureOff("gifts")) {
      // Bez losování mlčí. Vypnuto a losování běží je nečekaný stav, cesta ven je zapnutí přepínače.
      if (await getActiveDraw()) console.warn("gifts cron: část je vypnutá, ale losování běží");
      return NextResponse.json({ worked: false, sent: 0, failed: 0, skipped: 0 });
    }
    const result = await runGiftCron(new Date(), { appUrl: getAppUrl() });
    return NextResponse.json(result);
  } catch (err) {
    const cls = err instanceof Error ? err.name : typeof err;
    console.error(`gifts cron failed: ${cls}`);
    return NextResponse.json({ error: "Cron failed" }, { status: 500 });
  }
}

/** Vercel cron sends GET requests. */
export async function GET(request: NextRequest) {
  return handler(request);
}

/** Keep POST for manual/programmatic invocation. */
export async function POST(request: NextRequest) {
  return handler(request);
}
