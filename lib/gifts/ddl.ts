/**
 * iter-054 (arch 4, sekce 21): DDL Ježíškování jako textové konstanty. Čte je
 * migrace `scripts/migrate-iter-054-jezisek.ts` i SQL test nad PGlite
 * (`scripts/test-iter-054-sql.ts`), takže test ověřuje přesně stejný tvar SQL
 * jako migrace (LL-006 bod 2). Čistý modul.
 *
 * V textu žádná JS interpolace: do `DO $$ ... $$` bloku by se dostala jako bind
 * parametr, který Postgres uvnitř dollar-quoted stringu nerozpozná (LL-006).
 * Idempotentní: `CREATE TABLE IF NOT EXISTS`, `CREATE UNIQUE INDEX IF NOT EXISTS`.
 *
 * Páry se NEŠIFRUJÍ (gate Q3 B): `gift_participant.receiver_id` je čitelné
 * `member.id`, NULL = obdarovaný byl smazán. Tajnost drží jen aplikace:
 * `receiver_id` čte jediná funkce `revealReceiver` (statický test).
 */

export const GIFT_DRAW_DDL = `
CREATE TABLE IF NOT EXISTS gift_draw (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  status            TEXT NOT NULL DEFAULT 'preparing',
  price_text        TEXT NOT NULL,
  exchange_date     DATE NOT NULL,
  participant_count INT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        UUID REFERENCES member(id) ON DELETE SET NULL,
  closed_at         TIMESTAMPTZ,
  CONSTRAINT gd_status CHECK (status IN ('preparing', 'active', 'closed')),
  CONSTRAINT gd_price CHECK (char_length(price_text) BETWEEN 1 AND 100),
  CONSTRAINT gd_count CHECK (participant_count >= 2)
);
CREATE UNIQUE INDEX IF NOT EXISTS gd_one_open
  ON gift_draw ((true)) WHERE status IN ('preparing', 'active');
`;

export const GIFT_PARTICIPANT_DDL = `
CREATE TABLE IF NOT EXISTS gift_participant (
  id           UUID PRIMARY KEY,
  draw_id      UUID NOT NULL REFERENCES gift_draw(id) ON DELETE CASCADE,
  giver_id     UUID NOT NULL REFERENCES member(id) ON DELETE CASCADE,
  receiver_id  UUID REFERENCES member(id) ON DELETE SET NULL,
  token_hash   TEXT NOT NULL,
  unwrapped_at TIMESTAMPTZ,
  bought_at    TIMESTAMPTZ,
  CONSTRAINT gp_draw_giver UNIQUE (draw_id, giver_id),
  CONSTRAINT gp_token UNIQUE (token_hash)
);
`;

export const GIFT_MAIL_DDL = `
CREATE TABLE IF NOT EXISTS gift_mail (
  participant_id  UUID NOT NULL REFERENCES gift_participant(id) ON DELETE CASCADE,
  mail_day        DATE NOT NULL,
  kind            TEXT NOT NULL,
  claimed_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at         TIMESTAMPTZ,
  resend_email_id TEXT,
  PRIMARY KEY (participant_id, mail_day),
  CONSTRAINT gm_kind CHECK (kind IN ('start', 'look', 'buy'))
);
`;

/** Nápady podle oboru (sekce 21, Q5 A): obsah jen v DB, import skriptem mimo repo. */
export const GIFT_OBOR_IDEAS_DDL = `
CREATE TABLE IF NOT EXISTS gift_obor_ideas (
  obor        TEXT PRIMARY KEY,
  ideas       JSONB NOT NULL,
  sells_gifts BOOLEAN NOT NULL DEFAULT false,
  shop_hint   TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT goi_ideas_array CHECK (jsonb_typeof(ideas) = 'array'),
  CONSTRAINT goi_hint_len CHECK (shop_hint IS NULL OR char_length(shop_hint) <= 300)
);
`;

/** Všechny čtyři tabulky v pořadí závislostí (draw, participant, mail, ideas). */
export const GIFT_DDL_STEPS: readonly { name: string; ddl: string }[] = [
  { name: "gift_draw + index gd_one_open", ddl: GIFT_DRAW_DDL },
  { name: "gift_participant", ddl: GIFT_PARTICIPANT_DDL },
  { name: "gift_mail", ddl: GIFT_MAIL_DDL },
  { name: "gift_obor_ideas", ddl: GIFT_OBOR_IDEAS_DDL },
];

/** Tělo v jednom `DO $$ ... $$` bloku s transakčně lokálním `lock_timeout` 5 s ('5s' doslovně). */
export function doBlock(body: string): string {
  if (body.includes("$$")) throw new Error("doBlock: tělo nesmí obsahovat $$");
  return `DO $$ BEGIN
PERFORM set_config('lock_timeout', '5s', true);
${body}
END $$`;
}
