import { Resend } from "resend";
import type { BuiltMail } from "@/lib/attendance/report";

/**
 * iter-054 (arch 10): odeslání mailů Ježíškování přes Resend, po vzoru
 * lib/email/attendance.ts. Klient se vytváří až při prvním odeslání (líná
 * inicializace), takže import modulu bez `RESEND_API_KEY` nespadne a lokální
 * běh je fail-safe: bez klíče se nic neodešle a vrátí se chyba.
 *
 * Logování: jen `memberId` a třída chyby, nikdy adresa, odkaz, token ani druh
 * mailu. Texty a HTML staví čistá funkce v lib/gifts/mail.ts.
 */

export type GiftMailResult = { success: boolean; resendId?: string; error?: string };

let client: Resend | null = null;

function getClient(apiKey: string): Resend {
  if (!client) client = new Resend(apiKey);
  return client;
}

export async function sendGiftEmail(opts: {
  memberId: string;
  to: string;
  mail: BuiltMail;
}): Promise<GiftMailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error(`[sendGiftEmail] RESEND_API_KEY chybí memberId=${opts.memberId}`);
    return { success: false, error: "RESEND_API_KEY chybí" };
  }
  try {
    const { data, error } = await getClient(apiKey).emails.send({
      from: `BNI Plzeň <${process.env.RESEND_FROM_EMAIL ?? "onboarding@resend.dev"}>`,
      to: [opts.to],
      subject: opts.mail.subject,
      html: opts.mail.html,
      text: opts.mail.text,
    });
    if (error) {
      console.error(`[sendGiftEmail] resend error memberId=${opts.memberId}: ${error.name}`);
      return { success: false, error: "Mail se nepodařilo odeslat." };
    }
    return { success: true, resendId: data?.id };
  } catch (err) {
    const cls = err instanceof Error ? err.name : typeof err;
    console.error(`[sendGiftEmail] exception memberId=${opts.memberId}: ${cls}`);
    return { success: false, error: "Mail se nepodařilo odeslat." };
  }
}
