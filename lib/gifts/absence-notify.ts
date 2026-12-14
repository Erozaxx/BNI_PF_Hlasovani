/**
 * iter-054 (T-010b): čisté kontroly pro `--notify` ve skriptu
 * `scripts/gifts-remove-absent.ts`. Žádná DB ani síť. Hlášky neobsahují id,
 * jména ani páry.
 */
import { hashGiftToken } from "./crypto";

/** Chyby env pro odeslání mailů; prázdné pole = vše v pořádku. */
export function validateNotifyEnv(env: Record<string, string | undefined>): string[] {
  const errors: string[] = [];
  if (!env.RESEND_API_KEY?.trim()) errors.push("RESEND_API_KEY chybí.");
  if (!env.RESEND_FROM_EMAIL?.trim()) errors.push("RESEND_FROM_EMAIL chybí (jinak by mail odešel ze sandbox adresy).");
  const url = env.NEXT_PUBLIC_APP_URL?.trim();
  if (!url) errors.push("NEXT_PUBLIC_APP_URL chybí.");
  else if (!/^https:\/\//i.test(url) || /localhost|127\.0\.0\.1/.test(url)) {
    errors.push("NEXT_PUBLIC_APP_URL musí být https a nesmí mířit na localhost.");
  }
  return errors;
}

export interface TokenTarget {
  id: string;
  tokenHash: string;
}

/** Porovná uložený hash s hashem tokenu odvozeným z lokálního klíče. */
export function verifyTokenHashes(
  targets: readonly TokenTarget[],
  tokenFor: (participantId: string) => string,
): { matched: number; mismatched: number } {
  let matched = 0;
  for (const t of targets) if (hashGiftToken(tokenFor(t.id)) === t.tokenHash) matched++;
  return { matched, mismatched: targets.length - matched };
}

export interface NotifyCandidate {
  id: string;
  /** `gift_participant.unwrapped_at IS NULL` */
  notUnwrapped: boolean;
}

/**
 * Samostatné `--notify <ids>`: ID musí být v aktivním losování (nalezená) a
 * mít `unwrapped_at IS NULL`. Vrací počet problémových ID (0 = povoleno).
 */
export function countInvalidNotifyIds(ids: readonly string[], found: readonly NotifyCandidate[]): number {
  const byId = new Map(found.map((f) => [f.id, f]));
  return ids.filter((id) => !byId.get(id)?.notUnwrapped).length;
}
