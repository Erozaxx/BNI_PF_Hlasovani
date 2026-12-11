/**
 * iter-054 (sekce 21 Q5): validace souboru s nápady pro import
 * `scripts/gifts-import-ideas.ts`. Čistý modul. Soubor žije mimo repo (obory
 * členů, veřejné repo) a do commitu nejde. Chyby odkazují na pořadí záznamu,
 * nikdy necitují texty oborů ani nápadů.
 *
 * Tvar: `{ "obory": [ { "obor", "sellsGifts", "shopHint", "ideas": [ {text, priceCzk} x6 ] } ] }`
 * nebo přímo pole záznamů. Klíč `fallback` a `version` se ignorují (záložní
 * sada je v kódu).
 */
import { IDEA_PRICES } from "@/lib/gifts/ideas";

export interface ImportRow {
  obor: string;
  sellsGifts: boolean;
  shopHint: string | null;
  ideas: { text: string; priceCzk: number }[];
}

export interface ImportParse {
  rows: ImportRow[];
  errors: string[];
}

const MAX_OBOR = 200;
const MAX_TEXT = 120;
const MAX_HINT = 300;
const DASH = String.fromCharCode(0x2014);

export function parseIdeasFile(raw: unknown): ImportParse {
  const errors: string[] = [];
  const rows: ImportRow[] = [];
  const list = Array.isArray(raw) ? raw : (raw as { obory?: unknown } | null)?.obory;
  if (!Array.isArray(list)) return { rows, errors: ["Soubor nemá pole obory."] };
  if (list.length === 0) return { rows, errors: ["Pole obory je prázdné."] };

  const seen = new Set<string>();
  list.forEach((entry, i) => {
    const at = `Záznam ${i + 1}`;
    if (typeof entry !== "object" || entry === null) {
      errors.push(`${at}: není objekt.`);
      return;
    }
    const e = entry as Record<string, unknown>;
    const obor = typeof e.obor === "string" ? e.obor.trim() : "";
    if (obor === "" || obor.length > MAX_OBOR) errors.push(`${at}: obor chybí nebo je moc dlouhý.`);
    else if (seen.has(obor)) errors.push(`${at}: obor se opakuje.`);
    else seen.add(obor);

    if (typeof e.sellsGifts !== "boolean") errors.push(`${at}: sellsGifts musí být true nebo false.`);
    const hint = e.shopHint === undefined || e.shopHint === null ? null : e.shopHint;
    if (hint !== null && (typeof hint !== "string" || hint.length > MAX_HINT)) {
      errors.push(`${at}: shopHint musí být text do ${MAX_HINT} znaků nebo null.`);
    }

    const ideas = Array.isArray(e.ideas) ? e.ideas : null;
    const parsed: { text: string; priceCzk: number }[] = [];
    if (!ideas || ideas.length !== 6) {
      errors.push(`${at}: ideas musí mít přesně 6 nápadů.`);
    } else {
      const perLevel = new Map<number, number>();
      ideas.forEach((idea, j) => {
        const it = idea as { text?: unknown; priceCzk?: unknown } | null;
        const text = typeof it?.text === "string" ? it.text.trim() : "";
        const price = it?.priceCzk;
        if (text === "" || text.length > MAX_TEXT) errors.push(`${at}, nápad ${j + 1}: text chybí nebo je moc dlouhý.`);
        else if (text.includes(DASH)) errors.push(`${at}, nápad ${j + 1}: text obsahuje dlouhou pomlčku.`);
        if (typeof price !== "number" || !(IDEA_PRICES as readonly number[]).includes(price)) {
          errors.push(`${at}, nápad ${j + 1}: priceCzk musí být 100, 200 nebo 300.`);
        } else {
          perLevel.set(price, (perLevel.get(price) ?? 0) + 1);
          parsed.push({ text, priceCzk: price });
        }
      });
      for (const level of IDEA_PRICES) {
        if ((perLevel.get(level) ?? 0) !== 2) errors.push(`${at}: hladina ${level} Kč musí mít 2 nápady.`);
      }
    }
    if (typeof hint === "string" && hint.includes(DASH)) errors.push(`${at}: shopHint obsahuje dlouhou pomlčku.`);

    if (errors.length === 0 || !errors.some((m) => m.startsWith(`${at}`))) {
      rows.push({
        obor,
        sellsGifts: e.sellsGifts === true,
        shopHint: typeof hint === "string" && hint.trim() !== "" ? hint.trim() : null,
        ideas: parsed,
      });
    }
  });
  return { rows: errors.length === 0 ? rows : [], errors };
}
