/**
 * iter-054 (arch 4 až 10, sekce 21): dotazy Ježíškování. NENÍ čistý modul
 * (importuje drizzle-orm a @/lib/db/*).
 *
 * Bez transakcí (LL-003): každý krok je JEDEN SQL příkaz s WHERE guardem,
 * pořadí kroků je zvolené tak, aby pád uprostřed nikdy neposlal mail dvakrát
 * a nenechal aktivní prázdné losování. Datum se počítá v Europe/Prague. Žádná
 * JS interpolace do textu SQL, všechno jsou bind parametry.
 *
 * TAJNOST PÁRŮ: sloupec `receiver_id` čte JEDINÁ funkce `revealReceiver`.
 * Přehled admina, cron ani žádný jiný dotaz ho nečtou (statický test). Zápis
 * `receiver_id` dělá jen `insertParticipantsSql` při losování; jediná další
 * změna je vynulování po uzavření (`clearReceiversSql`).
 */
import { sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import { getSql } from "@/lib/db/client";
import { memberActiveSql } from "@/lib/db/queries/member-active";
import { CLAIM_STALE_MINUTES } from "@/lib/attendance/cron-plan";
import { normalizeObor, type ShopTipCandidate } from "@/lib/gifts/ideas";

function getDb() {
  return drizzle(getSql());
}

// ── Typy ─────────────────────────────────────────────────────

export interface EligibleMember {
  id: string;
  name: string;
  hasEmail: boolean;
}

export interface GiftDrawRow {
  id: string;
  status: "preparing" | "active" | "closed";
  priceText: string;
  /** „YYYY-MM-DD“ */
  exchangeDate: string;
  participantCount: number;
}

export interface GiftParticipantRow {
  id: string;
  drawId: string;
  giverId: string;
  giverName: string;
  giverActive: boolean;
  unwrapped: boolean;
  bought: boolean;
}

export interface NewParticipant {
  id: string;
  giverId: string;
  receiverId: string;
  tokenHash: string;
}

// ── Losování: zápis (arch 5) ─────────────────────────────────

/** Aktivní členové k okamžiku spuštění, v pořadí `display_order`; `hasEmail` rozhoduje o účasti. */
export function eligibleMembersSql(): SQL {
  return sql`
    SELECT m.id, m.name, (m.email IS NOT NULL AND btrim(m.email) <> '') AS has_email
    FROM member m
    WHERE ${memberActiveSql("m")}
    ORDER BY m.display_order NULLS LAST, m.name, m.id
  `;
}

export async function listEligibleMembers(): Promise<EligibleMember[]> {
  const result = await getDb().execute<{ id: string; name: string; has_email: boolean }>(eligibleMembersSql());
  return result.rows.map((r) => ({ id: r.id, name: r.name, hasEmail: Boolean(r.has_email) }));
}

export function insertDrawSql(input: { priceText: string; exchangeDate: string; count: number; actorId: string }): SQL {
  return sql`
    INSERT INTO gift_draw (status, price_text, exchange_date, participant_count, created_by)
    VALUES ('preparing', ${input.priceText}, ${input.exchangeDate}::date, ${input.count}::int, ${input.actorId}::uuid)
    RETURNING id
  `;
}

/** Souběh zastaví `gd_one_open` (23505), volající ho přeloží na „Losování už běží.“. */
export async function insertDraw(input: {
  priceText: string;
  exchangeDate: string;
  count: number;
  actorId: string;
}): Promise<string> {
  const result = await getDb().execute<{ id: string }>(insertDrawSql(input));
  return result.rows[0].id;
}

/** Jeden vícehodnotový INSERT, řádky seřazené podle `giver_id` (R4), ne v pořadí cyklu. */
export function insertParticipantsSql(drawId: string, rows: readonly NewParticipant[]): SQL {
  const sorted = [...rows].sort((a, b) => (a.giverId < b.giverId ? -1 : a.giverId > b.giverId ? 1 : 0));
  const values = sorted.map(
    (r) => sql`(${r.id}::uuid, ${drawId}::uuid, ${r.giverId}::uuid, ${r.receiverId}::uuid, ${r.tokenHash})`
  );
  return sql`
    INSERT INTO gift_participant (id, draw_id, giver_id, receiver_id, token_hash)
    VALUES ${sql.join(values, sql`, `)}
  `;
}

export async function insertParticipants(drawId: string, rows: readonly NewParticipant[]): Promise<void> {
  await getDb().execute(insertParticipantsSql(drawId, rows));
}

/** Předvytvořený claim úvodního mailu pro všechny účastníky (sekce 7). */
export function insertStartMailsSql(participantIds: readonly string[], day: string): SQL {
  const values = [...participantIds].sort().map((id) => sql`(${id}::uuid, ${day}::date, 'start', now())`);
  return sql`
    INSERT INTO gift_mail (participant_id, mail_day, kind, claimed_at)
    VALUES ${sql.join(values, sql`, `)}
  `;
}

export async function insertStartMails(participantIds: readonly string[], day: string): Promise<void> {
  await getDb().execute(insertStartMailsSql(participantIds, day));
}

export function activateDrawSql(drawId: string): SQL {
  return sql`UPDATE gift_draw SET status = 'active' WHERE id = ${drawId}::uuid AND status = 'preparing' RETURNING id`;
}

/** `false`, když losování už není `preparing` (druhé volání, zrušení mezitím). */
export async function activateDraw(drawId: string): Promise<boolean> {
  const result = await getDb().execute<{ id: string }>(activateDrawSql(drawId));
  return result.rows.length > 0;
}

/** Zrušení i úklid po pádu: kaskáda smaže účastníky, odkazy i záznamy mailů. */
export async function deleteDraw(drawId: string): Promise<boolean> {
  const result = await getDb().execute<{ id: string }>(sql`
    DELETE FROM gift_draw WHERE id = ${drawId}::uuid RETURNING id
  `);
  return result.rows.length > 0;
}

/** Po uzavření losování páry nikdo nečte, proto se z DB mažou (jediná výjimka kromě insertu). */
export function clearReceiversSql(drawId: string): SQL {
  return sql`UPDATE gift_participant SET receiver_id = NULL WHERE draw_id = ${drawId}::uuid`;
}

export async function closeDraw(drawId: string): Promise<boolean> {
  const result = await getDb().execute<{ id: string }>(sql`
    UPDATE gift_draw SET status = 'closed', closed_at = now()
    WHERE id = ${drawId}::uuid AND status = 'active' RETURNING id
  `);
  if (result.rows.length === 0) return false;
  try {
    await getDb().execute(clearReceiversSql(drawId));
  } catch (err) {
    // Uzavření už proběhlo, vynulování párů se dá zopakovat; chyba nesmí shodit akci.
    console.error(`[closeDraw] clear receivers failed: ${err instanceof Error ? err.name : typeof err}`);
  }
  return true;
}

// ── Čtení losování ───────────────────────────────────────────

const DRAW_COLUMNS = sql`d.id AS d_id, d.status AS d_status, d.price_text, to_char(d.exchange_date, 'YYYY-MM-DD') AS exchange_date, d.participant_count`;

type RawDraw = {
  d_id: string;
  d_status: string;
  price_text: string;
  exchange_date: string;
  participant_count: number;
};

function mapDraw(r: RawDraw): GiftDrawRow {
  return {
    id: r.d_id,
    status: r.d_status as GiftDrawRow["status"],
    priceText: r.price_text,
    exchangeDate: r.exchange_date,
    participantCount: Number(r.participant_count),
  };
}

/** Poslední losování (jakýkoli stav). Otevřené je nejvýš jedno (`gd_one_open`). */
export async function getCurrentDraw(): Promise<GiftDrawRow | null> {
  const result = await getDb().execute<RawDraw>(sql`
    SELECT ${DRAW_COLUMNS} FROM gift_draw d ORDER BY d.created_at DESC, d.id DESC LIMIT 1
  `);
  return result.rows[0] ? mapDraw(result.rows[0]) : null;
}

/** Jen `active`: cron, stránky i ověření odkazu s `preparing` ani `closed` nepracují. */
export function activeDrawSql(): SQL {
  return sql`SELECT ${DRAW_COLUMNS} FROM gift_draw d WHERE d.status = 'active' LIMIT 1`;
}

export async function getActiveDraw(): Promise<GiftDrawRow | null> {
  const result = await getDb().execute<RawDraw>(activeDrawSql());
  return result.rows[0] ? mapDraw(result.rows[0]) : null;
}

type RawParticipant = {
  id: string;
  giver_id: string;
  giver_name: string;
  giver_active: boolean;
  unwrapped: boolean;
  bought: boolean;
};

function mapParticipant(r: RawParticipant, drawId: string): GiftParticipantRow {
  return {
    id: r.id,
    drawId,
    giverId: r.giver_id,
    giverName: r.giver_name,
    giverActive: Boolean(r.giver_active),
    unwrapped: Boolean(r.unwrapped),
    bought: Boolean(r.bought),
  };
}

const PARTICIPANT_COLUMNS = sql`
  p.id, p.giver_id, m.name AS giver_name, ${memberActiveSql("m")} AS giver_active,
  (p.unwrapped_at IS NOT NULL) AS unwrapped, (p.bought_at IS NOT NULL) AS bought`;

export interface ParticipantView {
  participant: GiftParticipantRow;
  draw: GiftDrawRow;
}

/** Osobní odkaz: účastník a jeho losování podle SHA-256 tokenu. */
export async function getParticipantByTokenHash(tokenHash: string): Promise<ParticipantView | null> {
  const result = await getDb().execute<RawParticipant & RawDraw>(sql`
    SELECT ${PARTICIPANT_COLUMNS}, ${DRAW_COLUMNS}
    FROM gift_participant p
    JOIN gift_draw d ON d.id = p.draw_id
    JOIN member m ON m.id = p.giver_id
    WHERE p.token_hash = ${tokenHash}
    LIMIT 1
  `);
  const r = result.rows[0];
  return r ? { participant: mapParticipant(r, r.d_id), draw: mapDraw(r) } : null;
}

/** Přihlášený člen: jeho účastník v daném losování. */
export async function getParticipantForMember(drawId: string, memberId: string): Promise<GiftParticipantRow | null> {
  const result = await getDb().execute<RawParticipant>(sql`
    SELECT ${PARTICIPANT_COLUMNS}
    FROM gift_participant p
    JOIN member m ON m.id = p.giver_id
    WHERE p.draw_id = ${drawId}::uuid AND p.giver_id = ${memberId}::uuid
    LIMIT 1
  `);
  return result.rows[0] ? mapParticipant(result.rows[0], drawId) : null;
}

// ── Rozbalení, šoupátko ──────────────────────────────────────

/** Idempotentní: druhé rozbalení nic nepřepíše. */
export async function markUnwrapped(participantId: string): Promise<void> {
  await getDb().execute(sql`
    UPDATE gift_participant SET unwrapped_at = now()
    WHERE id = ${participantId}::uuid AND unwrapped_at IS NULL
  `);
}

/** Vratné: `bought = false` šoupátko vrátí, další ráno zase chodí připomínka. */
export async function setBought(participantId: string, bought: boolean): Promise<void> {
  await getDb().execute(sql`
    UPDATE gift_participant SET bought_at = CASE WHEN ${bought}::boolean THEN now() ELSE NULL END
    WHERE id = ${participantId}::uuid
  `);
}

// ── Obdarovaný: jediné místo, které čte receiver_id ──────────

export type RevealResult =
  | {
      status: "ok";
      /** Jen pro výběr nápadů a tipu na serveru, na klienta nejde. */
      receiverId: string;
      name: string;
      active: boolean;
      company: string | null;
      obor: string | null;
    }
  | { status: "gone" };

/**
 * JEDINÝ čtenář `gift_participant.receiver_id`. Volá ho stránka a akce člena po
 * ověření vlastnictví a cron pro mail „buy“ téhož dárce. Smazaný obdarovaný
 * (`receiver_id` NULL kvůli `ON DELETE SET NULL`) je stav `gone`, nikdy 500.
 */
export function revealReceiverSql(participantId: string): SQL {
  return sql`
    SELECT p.receiver_id, r.name, ${memberActiveSql("r")} AS active, r.company, r.obor
    FROM gift_participant p
    LEFT JOIN member r ON r.id = p.receiver_id
    WHERE p.id = ${participantId}::uuid
  `;
}

export async function revealReceiver(participantId: string): Promise<RevealResult> {
  const result = await getDb().execute<{
    receiver_id: string | null;
    name: string | null;
    active: boolean | null;
    company: string | null;
    obor: string | null;
  }>(revealReceiverSql(participantId));
  const row = result.rows[0];
  if (!row || !row.receiver_id || row.name === null) return { status: "gone" };
  return {
    status: "ok",
    receiverId: row.receiver_id,
    name: row.name,
    active: Boolean(row.active),
    company: row.company,
    obor: row.obor,
  };
}

// ── Přehled admina (bez obdarovaných) ────────────────────────

export interface AdminRow {
  name: string;
  active: boolean;
  unwrapped: boolean;
  bought: boolean;
  /** Dnešní řádek `gift_mail`: `null` = žádný, jinak odeslán nebo čeká. */
  mailToday: "sent" | "pending" | null;
}

export interface AdminOverview {
  rows: AdminRow[];
  unwrappedCount: number;
  boughtCount: number;
  /** Účastníci, kterým úvodní mail ještě neodešel. */
  startUnsent: number;
  /** Z nich těch, které smí „Poslat znovu“ převzít (claim starší 5 minut). */
  startUnsentStale: number;
}

/** Společná podmínka: co smí „Poslat znovu“ i co panel ohlásí jako neodeslané. */
function unsentStartWhere(drawId: string, today: string): SQL {
  return sql`p.draw_id = ${drawId}::uuid AND gm.kind = 'start' AND gm.sent_at IS NULL
    AND gm.mail_day = ${today}::date AND ${memberActiveSql("m")} AND btrim(coalesce(m.email, '')) <> ''`;
}

/** Počet neodeslaných úvodních mailů (celkem a těch, které smí převzít claim). */
export function adminUnsentStartSql(drawId: string, today: string): SQL {
  return sql`
    SELECT count(*)::int AS total,
           count(*) FILTER (WHERE gm.claimed_at < now() - make_interval(mins => ${CLAIM_STALE_MINUTES}::int))::int AS stale
    FROM gift_mail gm
    JOIN gift_participant p ON p.id = gm.participant_id
    JOIN member m ON m.id = p.giver_id
    WHERE ${unsentStartWhere(drawId, today)}
  `;
}

export async function getAdminOverview(drawId: string, today: string): Promise<AdminOverview> {
  const db = getDb();
  const list = await db.execute<{
    name: string;
    active: boolean;
    unwrapped: boolean;
    bought: boolean;
    mail_sent: boolean | null;
    mail_exists: boolean;
  }>(sql`
    SELECT m.name, ${memberActiveSql("m")} AS active,
           (p.unwrapped_at IS NOT NULL) AS unwrapped, (p.bought_at IS NOT NULL) AS bought,
           (gm.sent_at IS NOT NULL) AS mail_sent, (gm.participant_id IS NOT NULL) AS mail_exists
    FROM gift_participant p
    JOIN member m ON m.id = p.giver_id
    LEFT JOIN gift_mail gm ON gm.participant_id = p.id AND gm.mail_day = ${today}::date
    WHERE p.draw_id = ${drawId}::uuid
    ORDER BY m.display_order NULLS LAST, m.name, m.id
  `);
  const unsent = await db.execute<{ total: number; stale: number }>(adminUnsentStartSql(drawId, today));
  const rows: AdminRow[] = list.rows.map((r) => ({
    name: r.name,
    active: Boolean(r.active),
    unwrapped: Boolean(r.unwrapped),
    bought: Boolean(r.bought),
    mailToday: !r.mail_exists ? null : r.mail_sent ? "sent" : "pending",
  }));
  return {
    rows,
    unwrappedCount: rows.filter((r) => r.unwrapped).length,
    boughtCount: rows.filter((r) => r.bought).length,
    startUnsent: Number(unsent.rows[0]?.total ?? 0),
    startUnsentStale: Number(unsent.rows[0]?.stale ?? 0),
  };
}

// ── Maily: claim a odeslání (arch 7, 10) ─────────────────────

export interface StartMailTarget {
  participantId: string;
  giverId: string;
  email: string | null;
  mailDay: string;
}

/** Dnešní úvodní maily bez `sent_at` pro aktivní dárce s e-mailem (prvotní rozeslání i „Poslat znovu“). */
export function listUnsentStartMailsSql(drawId: string, today: string): SQL {
  return sql`
    SELECT p.id, p.giver_id, m.email, to_char(gm.mail_day, 'YYYY-MM-DD') AS mail_day
    FROM gift_mail gm
    JOIN gift_participant p ON p.id = gm.participant_id
    JOIN member m ON m.id = p.giver_id
    WHERE ${unsentStartWhere(drawId, today)}
    ORDER BY m.display_order NULLS LAST, m.name, m.id
  `;
}

export async function listUnsentStartMails(drawId: string, today: string): Promise<StartMailTarget[]> {
  const result = await getDb().execute<{ id: string; giver_id: string; email: string | null; mail_day: string }>(
    listUnsentStartMailsSql(drawId, today)
  );
  return result.rows.map((r) => ({ participantId: r.id, giverId: r.giver_id, email: r.email, mailDay: r.mail_day }));
}

/**
 * Claim řádku mailu. Vrácený řádek = tenhle běh smí poslat. Převezme jen
 * neodeslaný řádek starší než `CLAIM_STALE_MINUTES`; při převzetí se `kind`
 * přepíše na to, co odejde. `onlyStart` omezí převzetí na úvodní maily
 * („Poslat znovu“).
 */
export function claimGiftMailSql(input: {
  participantId: string;
  day: string;
  kind: string;
  onlyStart: boolean;
}): SQL {
  return sql`
    INSERT INTO gift_mail (participant_id, mail_day, kind, claimed_at)
    VALUES (${input.participantId}::uuid, ${input.day}::date, ${input.kind}, now())
    ON CONFLICT (participant_id, mail_day) DO UPDATE
      SET claimed_at = now(), kind = EXCLUDED.kind
      WHERE gift_mail.sent_at IS NULL
        AND gift_mail.claimed_at < now() - make_interval(mins => ${CLAIM_STALE_MINUTES}::int)
        AND (NOT ${input.onlyStart}::boolean OR gift_mail.kind = 'start')
    RETURNING participant_id
  `;
}

export async function claimGiftMail(input: {
  participantId: string;
  day: string;
  kind: string;
  onlyStart?: boolean;
}): Promise<boolean> {
  const result = await getDb().execute<{ participant_id: string }>(
    claimGiftMailSql({ ...input, onlyStart: input.onlyStart ?? false })
  );
  return result.rows.length > 0;
}

/** Selhané odeslání vrátí claim, aby ho záloha cronu nebo „Poslat znovu“ mohly převzít hned. */
export function releaseGiftMailClaimSql(participantId: string, day: string): SQL {
  return sql`
    UPDATE gift_mail SET claimed_at = 'epoch'::timestamptz
    WHERE participant_id = ${participantId}::uuid AND mail_day = ${day}::date AND sent_at IS NULL
  `;
}

export async function releaseGiftMailClaim(participantId: string, day: string): Promise<void> {
  await getDb().execute(releaseGiftMailClaimSql(participantId, day));
}

export async function markGiftMailSent(participantId: string, day: string, resendId: string | null): Promise<void> {
  await getDb().execute(sql`
    UPDATE gift_mail SET sent_at = now(), resend_email_id = ${resendId}
    WHERE participant_id = ${participantId}::uuid AND mail_day = ${day}::date AND sent_at IS NULL
  `);
}

export interface CronTarget {
  participantId: string;
  giverId: string;
  giverName: string;
  email: string | null;
  active: boolean;
  unwrapped: boolean;
  bought: boolean;
  todayRow: { kind: string; sent: boolean } | null;
}

/** Účastníci aktivního losování s dnešním řádkem mailu. Obdarovaného nečte. */
export async function listCronTargets(drawId: string, today: string): Promise<CronTarget[]> {
  const result = await getDb().execute<{
    id: string;
    giver_id: string;
    name: string;
    email: string | null;
    active: boolean;
    unwrapped: boolean;
    bought: boolean;
    gm_kind: string | null;
    gm_sent: boolean | null;
  }>(sql`
    SELECT p.id, p.giver_id, m.name, m.email, ${memberActiveSql("m")} AS active,
           (p.unwrapped_at IS NOT NULL) AS unwrapped, (p.bought_at IS NOT NULL) AS bought,
           gm.kind AS gm_kind, (gm.sent_at IS NOT NULL) AS gm_sent
    FROM gift_participant p
    JOIN member m ON m.id = p.giver_id
    LEFT JOIN gift_mail gm ON gm.participant_id = p.id AND gm.mail_day = ${today}::date
    WHERE p.draw_id = ${drawId}::uuid
    ORDER BY m.display_order NULLS LAST, m.name, m.id
  `);
  return result.rows.map((r) => ({
    participantId: r.id,
    giverId: r.giver_id,
    giverName: r.name,
    email: r.email && r.email.trim() !== "" ? r.email : null,
    active: Boolean(r.active),
    unwrapped: Boolean(r.unwrapped),
    bought: Boolean(r.bought),
    todayRow: r.gm_kind ? { kind: r.gm_kind, sent: Boolean(r.gm_sent) } : null,
  }));
}

// ── Nápady a tip (sekce 21, Q5 A) ────────────────────────────

/** Přesná shoda `trim(member.obor)` na `gift_obor_ideas.obor`, `trimmed` už je oříznutý. */
export function oborIdeasSql(trimmed: string): SQL {
  return sql`SELECT ideas FROM gift_obor_ideas WHERE obor = ${trimmed} LIMIT 1`;
}

/** JSONB nápadů pro obor, nebo `null` bez shody (volající použije záložní sadu). */
export async function getIdeasJsonForObor(obor: string | null): Promise<unknown | null> {
  const trimmed = normalizeObor(obor);
  if (!trimmed) return null;
  const result = await getDb().execute<{ ideas: unknown }>(oborIdeasSql(trimmed));
  return result.rows[0]?.ideas ?? null;
}

/**
 * Kandidáti na tip: aktivní členové, jejichž obor má `sells_gifts`, bez dárce a
 * obdarovaného. Čte jen `gift_obor_ideas` a `member`, ne `gift_participant`.
 */
export function shopTipCandidatesSql(giverId: string, receiverId: string): SQL {
  return sql`
    SELECT m.id, m.name, m.company, m.obor, i.shop_hint
    FROM member m
    JOIN gift_obor_ideas i ON i.obor = btrim(m.obor)
    WHERE ${memberActiveSql("m")}
      AND i.sells_gifts = true
      AND m.id <> ${giverId}::uuid AND m.id <> ${receiverId}::uuid
    ORDER BY m.id
  `;
}

export async function listShopTipCandidates(giverId: string, receiverId: string): Promise<ShopTipCandidate[]> {
  const result = await getDb().execute<{
    id: string;
    name: string;
    company: string | null;
    obor: string | null;
    shop_hint: string | null;
  }>(shopTipCandidatesSql(giverId, receiverId));
  return result.rows.map((r) => ({
    memberId: r.id,
    name: r.name,
    company: r.company,
    obor: r.obor,
    shopHint: r.shop_hint,
  }));
}
