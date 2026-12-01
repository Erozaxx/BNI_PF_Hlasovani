/**
 * iter-051 (security LOW-1): řídicí znaky U+0000 až U+001F a U+007F ve firmě a
 * oboru (např. tabulátor vložený z Excelu) se nahradí mezerou. Pak se ořízne,
 * prázdný text je `null`.
 */
export function normalizeCompanyText(value: string): string | null {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").trim() || null;
}
