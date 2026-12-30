/**
 * iter-054: DDL vypínače Ježíškování jako textová konstanta. Čte ji migrace
 * `scripts/migrate-iter-054-vypinac.ts` i PGlite test
 * (`scripts/test-iter-054-vypinac.ts`), takže test ověřuje přesně stejný tvar
 * SQL jako migrace (LL-006). Spouští se přes `doBlock` z lib/gifts/ddl.ts.
 * Čistý modul, v textu žádná JS interpolace.
 *
 * Sloupec i hodnota vzniknou v jednom bloku: když je při migraci losování
 * otevřené, zapíše se zapnuto. Druhý běh nic nemění a ruční volbu nepřepíše.
 */
export const GIFTS_ENABLED_DDL = `
IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
               AND table_name = 'chapter_settings' AND column_name = 'gifts_enabled') THEN
  ALTER TABLE chapter_settings ADD COLUMN gifts_enabled BOOLEAN NOT NULL DEFAULT FALSE;
  UPDATE chapter_settings SET gifts_enabled = TRUE
  WHERE id = 1 AND EXISTS (SELECT 1 FROM gift_draw WHERE status IN ('preparing', 'active'));
END IF;
`;
