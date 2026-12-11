/**
 * iter-054 (arch 6, sekce 21 Q3 B): osobní odkaz Ježíškování. Páry se NEŠIFRUJÍ,
 * klíč slouží jen k odvození osobního tokenu: `token = HMAC-SHA256(kTok, participantId)`
 * v base64url (43 znaků), `kTok` z HKDF nad `EVENT_TOKEN_ENCRYPTION_KEY`
 * (`info = 'gift-token-v1'`). V DB je jen SHA-256 tokenu, každý mail ho spočítá
 * znovu. Čistý modul (jen node:crypto).
 *
 * Zprávy výjimek jsou pevné texty, nikdy id ani dvojice (runtime log, R16).
 */
import { createHash, createHmac, hkdfSync } from "node:crypto";

const HEX_KEY = /^[0-9a-fA-F]{64}$/;

/** Tvar osobního tokenu: 32 bajtů HMAC v base64url = 43 znaků. */
export const GIFT_TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

/** Klíč z prostředí; chybějící nebo špatný klíč je hlasitá chyba, žádné `!`. */
export function readGiftKey(raw: string | undefined = process.env.EVENT_TOKEN_ENCRYPTION_KEY): Buffer {
  if (typeof raw !== "string" || !HEX_KEY.test(raw)) {
    throw new Error("EVENT_TOKEN_ENCRYPTION_KEY chybí nebo nemá 64 hex znaků");
  }
  return Buffer.from(raw, "hex");
}

/** Odvozený klíč pro tokeny (32 bajtů). Prázdný salt, oddělení dělá `info`. */
export function deriveGiftTokenKey(raw?: string): Buffer {
  const ikm = readGiftKey(raw);
  return Buffer.from(hkdfSync("sha256", ikm, "", "gift-token-v1", 32));
}

/** Osobní token účastníka. Deterministický, stejné id a klíč dají stejný token. */
export function giftToken(participantId: string, rawKey?: string): string {
  return createHmac("sha256", deriveGiftTokenKey(rawKey)).update(participantId).digest("base64url");
}

export function hashGiftToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export function buildGiftLinkUrl(appUrl: string, rawToken: string): string {
  return `${appUrl.replace(/\/+$/, "")}/j/${rawToken}`;
}
