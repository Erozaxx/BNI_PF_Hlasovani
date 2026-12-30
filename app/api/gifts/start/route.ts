import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermissionForRoute } from "@/lib/auth/guards";
import { NO_PERMISSION_MESSAGE } from "@/lib/auth/permissions";
import { getAppUrl } from "@/lib/auth/login-link";
import { isSameOrigin } from "@/lib/auth/same-origin";
import { requireFeature } from "@/lib/chapter/feature-guard";
import { getCurrentDraw } from "@/lib/db/queries/gifts";
import { logGiftGuiEvent } from "@/lib/gifts/ops";
import { sendStartMails } from "@/lib/gifts/send-start";
import { startGiftDraw } from "@/lib/gifts/start";
import { GIFT_TEXTS } from "@/lib/gifts/texts";
import { isValidDateString, pragueToday } from "@/lib/members/activity";

// Rozesílání ~25 mailů (250 ms pauza) trvá řádově 7 s, strop Hobby je 60 s (arch 7).
export const maxDuration = 60;
export const dynamic = "force-dynamic";

function err(status: number, message: string) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

const bodySchema = z.object({
  priceText: z.string().trim().min(1).max(100),
  exchangeDate: z.string().refine(isValidDateString),
  expectedCount: z.number().int().min(0).max(1000),
});

/**
 * POST /api/gifts/start (arch 7): spuštění losování a úvodní maily.
 * Nejdřív Origin stejného hostu, pak právo `gifts.manage`, vše před čtením
 * těla. Odpověď nese jen počty, nikdy páry.
 */
export async function POST(req: NextRequest) {
  if (
    !isSameOrigin({
      origin: req.headers.get("origin"),
      forwardedHost: req.headers.get("x-forwarded-host"),
      host: req.headers.get("host"),
    })
  ) {
    return err(403, NO_PERMISSION_MESSAGE);
  }
  const authz = await requirePermissionForRoute("gifts.manage", { splitStatus: true });
  if ("response" in authz) return authz.response;
  const { session } = authz;
  try {
    const off = await requireFeature("gifts");
    if (off) return err(409, off.error);
  } catch (e) {
    console.error(`[gifts/start] failed: ${e instanceof Error ? e.name : typeof e}`);
    return err(500, GIFT_TEXTS.adminStartFailed);
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return err(400, GIFT_TEXTS.adminStartFailed);
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return err(400, GIFT_TEXTS.adminStartFailed);
  const { priceText, exchangeDate, expectedCount } = parsed.data;
  if (exchangeDate < pragueToday()) return err(400, "Den předání nesmí být v minulosti.");

  const started = await startGiftDraw({ priceText, exchangeDate, expectedCount, actorId: session.memberId });
  if (!started.ok) {
    const status = started.code === "changed" || started.code === "running" ? 409 : started.code === "too-few" ? 422 : 500;
    return err(status, started.message);
  }

  await logGiftGuiEvent({
    kind: "gift.draw-started",
    actorName: session.name,
    message: "Ježíškování spuštěno.",
    detail: { participants: started.count },
  });

  let sent = 0;
  let failed = 0;
  try {
    const draw = await getCurrentDraw();
    if (draw && draw.id === started.drawId) {
      const res = await sendStartMails(draw, "initial", { appUrl: getAppUrl() });
      sent = res.sent;
      failed = res.failed;
    }
  } catch (e) {
    console.error(`[gifts/start] send failed: ${e instanceof Error ? e.name : typeof e}`);
    failed = started.count - sent;
  }
  await logGiftGuiEvent({
    kind: "gift.start-summary",
    severity: failed > 0 ? "warn" : "info",
    actorName: session.name,
    message: "Úvodní maily Ježíškování.",
    detail: { sent, failed },
  });

  try {
    revalidatePath("/jezisek");
    revalidatePath("/dashboard");
  } catch {
    // Revalidace nesmí shodit odpověď po úspěšném losování.
  }
  return NextResponse.json({ ok: true, sent, failed }, { headers: { "Cache-Control": "no-store" } });
}
