/**
 * iter-054 (arch 11, sekce 21 Q5 A): nápady na dárek a tip na nákup. Čistý modul.
 *
 * Nápady pro konkrétní obor žijí JEN v DB (`gift_obor_ideas`, import skriptem
 * mimo repo), v repu je jen záložní obecná sada `GIFT_FALLBACK_IDEAS`. Párování
 * je přesná shoda `trim(member.obor)` na `gift_obor_ideas.obor`; bez shody
 * (obor se změnil, nový člen) se použije záložní sada. Žádné kategorie ani
 * klíčová slova. Zobrazí se všech 6 nápadů seřazených podle ceny.
 *
 * Hladiny 100, 200 a 300 Kč jsou letošní rozpětí 100 až 300 Kč a s cenovým
 * textem admina se nepárují; při jiném rozpětí je upravit.
 *
 * Tip na nákup: kandidáti jsou aktivní členové, jejichž obor má `sells_gifts`,
 * bez dárce a obdarovaného, výběr je deterministický podle seedu.
 *
 * Modul se importuje i z klientské komponenty (formátování nápadu), proto bez
 * `node:crypto`: seed se míchá obyčejným FNV-1a, nejde o bezpečnost.
 */

/** FNV-1a 32 bit, jen pro deterministický výběr. */
function seedHash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
export const IDEA_PRICES = [100, 200, 300] as const;
export type IdeaPrice = (typeof IDEA_PRICES)[number];

export interface GiftIdea {
  text: string;
  priceCzk: number;
}

/** Obecné nápady pro obor bez shody v `gift_obor_ideas` (2 na hladinu, jako data z DB). */
export const GIFT_FALLBACK_IDEAS: readonly GiftIdea[] = [
  { text: "dobrá čokoláda nebo perníčky", priceCzk: 100 },
  { text: "balení kvalitního čaje nebo kávy", priceCzk: 100 },
  { text: "vonná svíčka v dárkovém balení", priceCzk: 200 },
  { text: "karetní hra Dobble", priceCzk: 200 },
  { text: "poukaz do kina na dva", priceCzk: 300 },
  { text: "nerezový termohrnek", priceCzk: 300 },
];

export interface ShopTipCandidate {
  memberId: string;
  name: string;
  company: string | null;
  obor: string | null;
  /** `gift_obor_ideas.shop_hint`, nepovinný. */
  shopHint: string | null;
}

export interface ShopTip {
  name: string;
  company: string | null;
  obor: string | null;
  hint: string | null;
}

/** Obor tak, jak se páruje: oříznutý. Prázdný obor nemá shodu. */
export function normalizeObor(obor: string | null | undefined): string | null {
  if (typeof obor !== "string") return null;
  const t = obor.trim();
  return t === "" ? null : t;
}

/** Nápady z DB (JSONB) nebo `null`, když tvar nesedí. Zobrazí se všechny, řazené podle ceny, pak podle textu. */
export function parseStoredIdeas(value: unknown): GiftIdea[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const out: GiftIdea[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) return null;
    const { text, priceCzk } = item as { text?: unknown; priceCzk?: unknown };
    if (typeof text !== "string" || text.trim() === "") return null;
    if (typeof priceCzk !== "number" || !Number.isFinite(priceCzk)) return null;
    out.push({ text: text.trim(), priceCzk });
  }
  return sortIdeas(out);
}

export function sortIdeas(ideas: readonly GiftIdea[]): GiftIdea[] {
  return [...ideas].sort((a, b) => a.priceCzk - b.priceCzk || a.text.localeCompare(b.text, "cs"));
}

/** „{text} (kolem {priceCzk} Kč)“. */
export function formatIdea(idea: GiftIdea): string {
  return `${idea.text} (kolem ${idea.priceCzk} Kč)`;
}

/** Nápady obdarovaného: z DB, jinak záložní sada. */
export function ideasOrFallback(stored: unknown): GiftIdea[] {
  return parseStoredIdeas(stored) ?? sortIdeas(GIFT_FALLBACK_IDEAS);
}

/**
 * Tip na nákup: dárce i obdarovaný se vyřadí, z ostatních se deterministicky
 * (hash seedu) vybere jeden. Bez kandidáta `null`.
 */
export function pickShopTip(
  candidates: readonly ShopTipCandidate[],
  giverId: string,
  receiverId: string,
  seed: string
): ShopTip | null {
  const pool = candidates
    .filter((c) => c.memberId !== giverId && c.memberId !== receiverId)
    .sort((a, b) => (a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0));
  if (pool.length === 0) return null;
  const index = seedHash(seed) % pool.length;
  const c = pool[index];
  const hint = c.shopHint && c.shopHint.trim() !== "" ? c.shopHint.trim() : null;
  return { name: c.name, company: c.company, obor: c.obor, hint };
}
