import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { requirePermissionForRoute } from "@/lib/auth/guards";
import { NO_PERMISSION_MESSAGE } from "@/lib/auth/permissions";
import { getAppUrl } from "@/lib/auth/login-link";
import { isSameOrigin } from "@/lib/auth/same-origin";
import { requireFeature } from "@/lib/chapter/feature-guard";
import { getActiveDraw } from "@/lib/db/queries/gifts";
import { logGiftGuiEvent } from "@/lib/gifts/ops";
import { sendStartMails } from "@/lib/gifts/send-start";
import { GIFT_TEXTS } from "@/lib/gifts/texts";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

function err(status: number, message: string) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * POST /api/gifts/resend-start (arch 7, m9): „Poslat znovu“ úvodní mail těm,
 * kterým neodešel. Claim převezme jen řádky bez `sent_at` starší 5 minut,
 * dvojklik ani souběžný cron proto nepošle mail dvakrát.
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
    const draw = await getActiveDraw();
    if (!draw) return err(409, GIFT_TEXTS.notStarted);
    const res = await sendStartMails(draw, "resend", { appUrl: getAppUrl() });
    await logGiftGuiEvent({
      kind: "gift.start-summary",
      severity: res.failed > 0 ? "warn" : "info",
      actorName: session.name,
      message: "Úvodní maily Ježíškování poslány znovu.",
      detail: { sent: res.sent, failed: res.failed, resend: true },
    });
    try {
      revalidatePath("/jezisek");
    } catch {
      // Revalidace nesmí shodit odpověď po odeslání.
    }
    return NextResponse.json({ ok: true, sent: res.sent, failed: res.failed }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error(`[gifts/resend-start] failed: ${e instanceof Error ? e.name : typeof e}`);
    return err(500, GIFT_TEXTS.adminStartFailed);
  }
}
