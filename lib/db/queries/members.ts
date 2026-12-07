import { eq, asc, and, isNotNull, ne, gte, sql, getTableColumns, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import { getSql } from "@/lib/db/client";
import { member, memberFunction, chapterFunction } from "@/lib/db/schema";
import type { MemberAuthState } from "@/lib/auth/session-check";
import { normalizeEmailForStorage } from "@/lib/auth/login-link-core";
import {
  actorHasPermissionSql,
  actorIsAdminSql,
  actorMayChangeSql,
  memberActiveSql,
  memberHasManageFunctionSql,
  memberManagesMembersSql,
} from "@/lib/db/queries/member-active";

function getDb() { return drizzle(getSql()); }

/**
 * Postgres 23505 (unique_violation), typicky unikátní index
 * `member_email_lower_unique` (iter-032, K13). Stejný vzor jako ostatní
 * akce v repu (`err.code`).
 */
export function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === "23505";
}

/**
 * Get all members ordered by drag&drop display order, then creation time.
 * displayOrder is backfilled (migration) and always set on insert, so it is
 * effectively non-null; createdAt is a stable tiebreaker.
 */
export async function getMembers() {
  return getDb()
    .select()
    .from(member)
    .orderBy(asc(member.displayOrder), asc(member.createdAt));
}

/**
 * iter-037 (arch 5.3): jen aktivní členové (deaktivace včetně data, vyhodnoceno
 * v Praze v SQL). Pro rozesílání, připomínky, výstupy a výběry. Správa členů
 * a dispatch (který potřebuje i neaktivní řádky kvůli `skip "inactive"`)
 * používají `getMembers()`.
 */
export async function getActiveMembers() {
  return getDb()
    .select()
    .from(member)
    .where(memberActiveSql("member"))
    .orderBy(asc(member.displayOrder), asc(member.createdAt));
}

/**
 * Get a single member by ID.
 */
export async function getMemberById(id: string) {
  const results = await getDb()
    .select()
    .from(member)
    .where(eq(member.id, id))
    .limit(1);

  return results[0] ?? null;
}

/**
 * Create a new member.
 *
 * joinedAt (iter-020, MAJOR-3): optional "YYYY-MM-DD" entry date, normally
 * sourced from the XLSX import's "Datum vstupu" column. When omitted/null the
 * column is left out of the insert values entirely so the schema's own
 * default (CURRENT_DATE) applies, the import must never be blocked by a
 * missing entry date.
 */
export async function createMember(data: {
  name: string;
  email?: string | null;
  company?: string | null;
  obor?: string | null;
  joinedAt?: string | null;
}) {
  // iter-032 (K8): nový člen vzniká vždy bez role a hesla, roli dostane jen
  // přes setMemberRoleGuarded. U3 (K13): e-mail jen normalizovaně, prázdný
  // jako NULL.
  const results = await getDb()
    .insert(member)
    .values({
      name: data.name,
      email: normalizeEmailForStorage(data.email),
      company: data.company || null,
      obor: data.obor || null,
      ...(data.joinedAt ? { joinedAt: data.joinedAt } : {}),
      // New members go to the end of the global order (max+1).
      // COALESCE(MAX,0)+1 yields 1 for the first member. Subquery resolves at
      // INSERT time; concurrent admin creates are rare and ties break on createdAt.
      displayOrder: sql`(SELECT COALESCE(MAX(display_order), 0) + 1 FROM member)`,
    })
    .returning();

  return results[0];
}

/**
 * iter-051 (arch 4, MAJ-1): SQL změny firmy a oboru jako stavebnice, aby ji
 * PGlite test spustil přesně v téhle podobě. Účet admina mění jen admin
 * (`actorMayChangeSql`, iter-037 M-1) a volající musí mít právo `members.company`
 * (`actorHasPermissionSql`, druhá pojistka vedle kontroly v akci).
 */
export function updateMemberCompanySql(input: {
  memberId: string;
  company: string | null;
  obor: string | null;
  actorId: string;
}): SQL {
  const { memberId, company, obor, actorId } = input;
  return sql`
    UPDATE member SET company = ${company}::text, obor = ${obor}::text
    WHERE id = ${memberId}::uuid
      AND ${actorMayChangeSql("member", actorId)}
      AND ${actorHasPermissionSql(actorId, "members.company")}
    RETURNING id`;
}

/**
 * Update company and obor for a member. Vrací `false`, když pojistka v SQL
 * neprošla (účet admina, chybějící právo), a nic se nezmění.
 */
export async function updateMemberCompany(
  memberId: string,
  company: string | null,
  obor: string | null,
  actorId: string
): Promise<boolean> {
  const result = await getDb().execute<{ id: string }>(
    updateMemberCompanySql({ memberId, company, obor, actorId })
  );
  return result.rows.length > 0;
}

/**
 * Změna e-mailu (iter-032, 4.4, U3). Ukládá `lower(trim(email))`, prázdný
 * jako NULL. U člena vedení se změnou e-mailu (přihlašovací jméno) zvýší
 * `session_version`. Člen vedení bez e-mailu neprojde CHECKem
 * `member_management_requires_credentials`, akce to hlídá hláškou předem.
 *
 * Security M-1: když se adresa opravdu změní, všechny nepoužité odkazy
 * člena (`login` i `set-password`) přestanou platit v tomtéž příkazu. Odkaz
 * poslaný na překlep v adrese tak po opravě nikoho nepřihlásí. Jeden
 * příkaz s datově modifikujícím CTE, bez transakce (LL-003). Vrací, jestli
 * se adresa změnila a kolik odkazů přestalo platit; `null` = člen neexistuje.
 * CTE se jmenuje `prev`, ne `old`: PostgreSQL 18 má v RETURNING vlastní
 * alias `old` a jméno by se s ním potkalo.
 *
 * iter-046 (L-3): každá skutečná změna adresy zvýší `session_version` (dřív jen
 * vedení). Běžný člen má teď heslo i session z odkazu, staré session i heslo
 * po změně schránky přestanou platit.
 *
 * iter-037 (M-1): e-mail je přihlašovací jméno i adresa pro odkazy, proto účet
 * admina mění jen admin (`actorId`). `null` i pro člena, kterého volající
 * měnit nesmí (akce to pozná předem a řekne proč).
 */
export function updateMemberEmailSql(memberId: string, normalized: string | null, actorId: string) {
  return sql`
    WITH prev AS (
      SELECT id, email FROM member t
      WHERE t.id = ${memberId}::uuid AND ${actorMayChangeSql("t", actorId)}
      FOR UPDATE OF t
    ), upd AS (
      UPDATE member m SET
        email = ${normalized}::text,
        session_version = CASE
          WHEN prev.email IS DISTINCT FROM ${normalized}::text
          THEN m.session_version + 1
          ELSE m.session_version END
      FROM prev
      WHERE m.id = prev.id
      RETURNING m.id, (prev.email IS DISTINCT FROM ${normalized}::text) AS changed
    ), revoked AS (
      UPDATE member_login_link SET used_at = now()
      WHERE member_id IN (SELECT id FROM upd WHERE changed)
        AND used_at IS NULL
      RETURNING id
    )
    SELECT upd.changed, (SELECT count(*)::int FROM revoked) AS revoked_links
    FROM upd
  `;
}

export async function updateMemberEmail(
  memberId: string,
  email: string | null,
  actorId: string
): Promise<{ changed: boolean; revokedLinks: number } | null> {
  const normalized = normalizeEmailForStorage(email);
  const result = await getDb().execute<{ changed: boolean; revoked_links: number }>(
    updateMemberEmailSql(memberId, normalized, actorId)
  );
  const row = result.rows[0];
  if (!row) return null;
  return { changed: !!row.changed, revokedLinks: Number(row.revoked_links) };
}

/**
 * Update the joined_at (entry date) for a member. Admin-only at the action
 * layer (arch 7.1), this query itself has no guard, callers must enforce it.
 * `joinedAt` is a "YYYY-MM-DD" string (DATE column, no timezone).
 */
export async function updateMemberJoinedAt(
  memberId: string,
  joinedAt: string,
  actorId: string
): Promise<boolean> {
  const rows = await getDb()
    .update(member)
    .set({ joinedAt })
    .where(and(eq(member.id, memberId), actorMayChangeSql("member", actorId)))
    .returning({ id: member.id });
  return rows.length > 0;
}

/**
 * Find a member by email address, case-insensitive (iter-032, K13, N9).
 * Used for admin/moderator password login and the member login link request.
 * Unikátní index `member_email_lower_unique` drží shodu nejvýš jednu.
 */
export async function getMemberByEmail(email: string) {
  // iter-037: `hasFunction` (člen má funkci) kvůli přihlášení heslem bez role.
  const results = await getDb()
    .select({
      ...getTableColumns(member),
      hasFunction: sql<boolean>`EXISTS (SELECT 1 FROM member_function mf WHERE mf.member_id = ${member.id})`,
    })
    .from(member)
    .where(sql`lower(${member.email}) = lower(trim(${email}))`)
    .limit(1);

  return results[0] ?? null;
}

/**
 * Find a member by email, case-insensitive and trimmed (iter-022, arch T-003
 * MINOR-3). Used by promoteGuestToMemberAction's duplicate pre-check instead
 * of getMemberByEmail, so a guest email differing only by case/whitespace
 * still lands in the repair/conflict branch instead of a raw INSERT that
 * would hit the (case-sensitive) member_email_unique constraint.
 *
 * getMemberByEmail itself is NOT touched -- it backs admin/moderator login
 * and changing its semantics is out of scope for this feature.
 *
 * NULL member emails never match (lower(trim(NULL)) is NULL), so members
 * without an email correctly fall outside this lookup.
 */
export async function findMemberByEmailInsensitive(email: string) {
  const results = await getDb()
    .select()
    .from(member)
    .where(sql`lower(trim(${member.email})) = lower(trim(${email}))`)
    .limit(1);

  return results[0] ?? null;
}

/**
 * Find a member by name, case-insensitive and trimmed (iter-022, arch T-001
 * 7.1 / T-003 §7). Used by promoteGuestToMemberAction for guests without an
 * email: member.name has no UNIQUE constraint, so this is the only signal
 * available to block a promotion that would otherwise silently create a
 * same-named duplicate member.
 */
export async function findMemberByNameInsensitive(name: string) {
  const results = await getDb()
    .select()
    .from(member)
    .where(sql`lower(trim(${member.name})) = lower(trim(${name}))`)
    .limit(1);

  return results[0] ?? null;
}

/**
 * Find a member by current magic token hash.
 * Only returns ACTIVE members with a valid (non-expired, non-used) token.
 *
 * iter-037: `token_used = false` (zneplatněný odkaz nepřihlásí, druhá pojistka
 * k `revokeMagicLinkGuarded`) a `memberActiveSql` (neaktivní člen odkazem
 * nevstoupí). Neaktivní i zneplatněný dopadne na `invalid`.
 */
export async function getMemberByTokenHash(tokenHash: string) {
  const results = await getDb()
    .select()
    .from(member)
    .where(
      and(
        eq(member.magicTokenHash, tokenHash),
        eq(member.tokenUsed, false),
        memberActiveSql("member")
      )
    )
    .limit(1);

  const m = results[0] ?? null;
  if (!m) return null;

  // Check expiry only, token is valid for its full 7-day lifetime
  if (!m.tokenExpiresAt || m.tokenExpiresAt < new Date()) return null;

  return m;
}

/**
 * Find a member by previous token hash (graceful fallback).
 * Only returns a match if previous_token_expires_at is set and
 * the previous token expired no more than 7 days ago.
 */
export async function getMemberByPreviousTokenHash(tokenHash: string) {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000);

  const results = await getDb()
    .select()
    .from(member)
    .where(
      and(
        eq(member.previousTokenHash, tokenHash),
        isNotNull(member.previousTokenExpiresAt),
        gte(member.previousTokenExpiresAt, sevenDaysAgo),
        // iter-037: zneplatněný ani neaktivní člen nedostane fallback mail.
        eq(member.tokenUsed, false),
        memberActiveSql("member")
      )
    )
    .limit(1);

  return results[0] ?? null;
}

/**
 * iter-037 (arch 7.1, gate K11): „Zneplatnit odkaz“. Jeden příkaz (LL-003):
 * vynuluje oba tokeny (aktuální i předchozí), nastaví `token_used = true`,
 * zvýší `session_version` (odhlášení ze všech zařízení) a zneplatní nepoužité
 * přihlašovací odkazy z mailu (`member_login_link`, účel `login`). Žádný
 * záložní nový odkaz: `getMemberByPreviousTokenHash` zneplatněného nevrátí a
 * hlasovací odkazy ani týdenní obnova se nemění. Nový 7denní odkaz vznikne až
 * ruční akcí admina (`updateMagicToken` vrací `token_used = false`).
 * Vrací člena, nebo `null` (neexistuje).
 */
export function revokeMagicLinkSql(memberId: string, actorId: string) {
  return sql`
    WITH upd AS (
      UPDATE member SET
        magic_token_hash = NULL,
        token_expires_at = NULL,
        previous_token_hash = NULL,
        previous_token_expires_at = NULL,
        token_used = true,
        session_version = session_version + 1
      WHERE id = ${memberId}::uuid
        AND ${actorMayChangeSql("member", actorId)}
      RETURNING id, name
    ), revoked AS (
      UPDATE member_login_link SET used_at = now()
      WHERE member_id IN (SELECT id FROM upd)
        AND purpose = 'login'
        AND used_at IS NULL
    )
    SELECT id, name FROM upd
  `;
}

export async function revokeMagicLinkGuarded(
  memberId: string,
  actorId: string
): Promise<{ id: string; name: string } | null> {
  const result = await getDb().execute<{ id: string; name: string }>(
    revokeMagicLinkSql(memberId, actorId)
  );
  return result.rows[0] ?? null;
}

/**
 * Delete a member by ID. Bez pojistek, jen pro skripty. Akce používá
 * `deleteMemberGuarded` (iter-032, N4).
 */
export async function deleteMember(id: string) {
  await getDb().delete(member).where(eq(member.id, id));
}

// ============================================================
// iter-032: role, hesla vedení, revokace session (arch 4.3, 5, 7.2)
// Bez transakcí (LL-003): každá změna je jeden příkaz s pojistkami
// ve WHERE. Pojistku posledního admina drží CTE s FOR UPDATE (F11).
// ============================================================

/**
 * `session_version`, role a funkce člena pro `getSession()` (iter-037, arch
 * 6.3). Jeden SELECT (LEFT JOIN na funkce), počet dotazů na požadavek je
 * stejný jako před iter-037. Bez migrace iter-037 spadne na 42P01 a
 * `getSession()` to vyřeší fail closed (R2). iter-038: čte i
 * `attendance_manager_since`, bez migrace iter-038 spadne na 42703 a
 * fail closed odhlásí všechny (R6), proto PROD migrace před preview i mergem.
 */
export async function getMemberAuthState(
  memberId: string
): Promise<MemberAuthState | null> {
  const rows = await getDb()
    .select({
      sessionVersion: member.sessionVersion,
      managementRole: member.managementRole,
      deactivatedAt: member.deactivatedAt,
      inactiveUntil: member.inactiveUntil,
      attendanceManagerSince: member.attendanceManagerSince,
      // iter-046 (arch 8.3): režim vlastního hesla bez dalšího dotazu.
      hasHash: sql<boolean>`(${member.passwordHash} IS NOT NULL)`,
      pendingSetPassword: sql<boolean>`EXISTS (SELECT 1 FROM member_login_link l WHERE l.member_id = ${member.id} AND l.purpose = 'set-password' AND l.used_at IS NULL)`,
      functionName: chapterFunction.name,
      functionPermissions: chapterFunction.permissions,
    })
    .from(member)
    .leftJoin(memberFunction, eq(memberFunction.memberId, member.id))
    .leftJoin(chapterFunction, eq(chapterFunction.id, memberFunction.functionId))
    .where(eq(member.id, memberId))
    .orderBy(asc(chapterFunction.displayOrder));
  if (rows.length === 0) return null;
  return {
    sessionVersion: rows[0].sessionVersion,
    managementRole: rows[0].managementRole,
    deactivatedAt: rows[0].deactivatedAt,
    inactiveUntil: rows[0].inactiveUntil,
    attendanceManagerSince: rows[0].attendanceManagerSince,
    hasHash: !!rows[0].hasHash,
    pendingSetPassword: !!rows[0].pendingSetPassword,
    hasFunction: rows.some((r) => r.functionName !== null),
    functions: rows
      .filter((r) => r.functionName !== null)
      .map((r) => ({
        name: r.functionName as string,
        permissions: r.functionPermissions ?? null,
      })),
  };
}

/**
 * iter-037 (T-003b): kolik aktivních účtů se správou členů je (role admin,
 * nebo funkce s `members.manage`, s heslem). Dřív `countAdmins` (jen role
 * admin). Pro srozumitelnou hlášku, správnost drží CTE `managers` ve WHERE.
 */
export async function countActiveMemberManagers(): Promise<number> {
  const rows = await getDb().execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM member m
    WHERE ${memberActiveSql("m")} AND ${memberManagesMembersSql("m")}
  `);
  return Number(rows.rows[0]?.n ?? 0);
}

type GuardedMemberRow = { id: string; email: string | null; name: string };

/**
 * Změna role jedním příkazem (4.3 krok 5). Vrátí `null`, když neprošla
 * některá pojistka: cíl je volající, role se mezitím změnila
 * (`expectedOldRole`), povýšení bez e-mailu, nebo by zmizel poslední admin.
 *
 * `password`: `promote` = zámkový hash, `keep` = beze změny (switch),
 * `clear` = NULL (demote, K5), ALE jen když člen nemá ani funkci (T-003b:
 * držitel funkce bez role si heslo ponechá, `hasPasswordAccess`).
 * `session_version` se zvýší vždy.
 *
 * iter-037 (T-003b): pojistka „poslední účet se správou členů“. CTE `managers`
 * = aktivní členové s heslem, kteří jsou admin NEBO mají funkci s
 * `members.manage`. Sesazení admina neprojde, když je cíl dnes takový účet,
 * po změně už by jím nebyl (nemá funkci s `members.manage`) a nikdo jiný
 * takový účet není. Vyhodnotí se jen tam, kde se na něj podmínka odkazuje,
 * tedy když nová role není admin.
 *
 * `IS NOT DISTINCT FROM 'admin'` místo `= 'admin'` z návrhu 4.3: u člena
 * bez role je `NULL = 'admin'` NULL, `NOT (NULL AND true)` je taky NULL a
 * WHERE by řádek vyřadil. Povýšení by pak při jediném adminovi vždy
 * vrátilo 0 řádků.
 *
 * Security L-5: povýšení i sesazení (`promote`, `clear`) zneplatní
 * nepoužité odkazy `set-password` v tomtéž příkazu, ne až v kroku mailu.
 * Přepnutí role (`keep`) odkazy nechává: člen, který heslo ještě nenastavil,
 * by jinak zůstal se zámkovým hashem bez odkazu.
 */
export async function setMemberRoleGuarded(input: {
  targetId: string;
  actorId: string;
  expectedOldRole: "admin" | "moderator" | null;
  newRole: "admin" | "moderator" | null;
  password: { mode: "promote"; hash: string } | { mode: "keep" } | { mode: "clear" };
}): Promise<GuardedMemberRow | null> {
  const { targetId, actorId, expectedOldRole, newRole, password } = input;

  const roleValue = newRole === null ? sql`NULL` : sql`${newRole}::text`;
  const passwordValue =
    password.mode === "promote"
      ? sql`${password.hash}::text`
      : password.mode === "clear"
        ? sql`CASE WHEN EXISTS (SELECT 1 FROM member_function mf WHERE mf.member_id = member.id)
                   THEN password_hash ELSE NULL END`
        : sql`password_hash`;
  const expectedRoleCond =
    expectedOldRole === null
      ? sql`management_role IS NULL`
      : sql`management_role = ${expectedOldRole}::text`;
  const emailCond =
    newRole === null ? sql`` : sql`AND email IS NOT NULL AND email <> ''`;
  // M-1: role (admin i moderátor) se přiděluje a odebírá přes `access.manage`, které má
  // jen admin. V SQL je to druhá pojistka: volající je v DB admin. Roli admin navíc
  // nesmí měnit nikdo jiný (actorMayChangeSql výše).
  const adminOnlyCond = sql`AND ${actorIsAdminSql(actorId)}`;
  const lastAdminCond =
    newRole === "admin"
      ? sql``
      : sql`AND NOT (
          EXISTS (SELECT 1 FROM managers WHERE managers.id = member.id)
          AND NOT ${memberHasManageFunctionSql("member")}
          AND (SELECT count(*) FROM managers WHERE managers.id <> member.id) = 0
        )`;

  // `clear`: odkazy `set-password` se zneplatní jen tomu, komu se heslo
  // opravdu smazalo (bez funkce). Držitel funkce si heslo i odkaz ponechává.
  const revokeLinks =
    password.mode === "keep"
      ? sql``
      : password.mode === "clear"
        ? sql`, revoked AS (
          UPDATE member_login_link SET used_at = now()
          WHERE member_id IN (SELECT id FROM upd)
            AND purpose = 'set-password'
            AND used_at IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM member_function mf WHERE mf.member_id = member_login_link.member_id
            )
        )`
        : sql`, revoked AS (
          UPDATE member_login_link SET used_at = now()
          WHERE member_id IN (SELECT id FROM upd)
            AND purpose = 'set-password'
            AND used_at IS NULL
        )`;

  const result = await getDb().execute<GuardedMemberRow>(sql`
    WITH managers AS (
      SELECT m.id FROM member m
      WHERE ${memberActiveSql("m")} AND ${memberManagesMembersSql("m")}
      ORDER BY m.id FOR UPDATE OF m
    ), upd AS (
      UPDATE member SET
        management_role = ${roleValue},
        password_hash   = ${passwordValue},
        session_version = session_version + 1
      WHERE id = ${targetId}::uuid
        AND id <> ${actorId}::uuid
        AND ${expectedRoleCond}
        AND ${actorMayChangeSql("member", actorId)}
        ${adminOnlyCond}
        ${emailCond}
        ${lastAdminCond}
      RETURNING id, email, name
    )${revokeLinks}
    SELECT id, email, name FROM upd
  `);
  return result.rows[0] ?? null;
}

/**
 * Smazání člena s pojistkami (4.3, N4): ne sám sebe, ne poslední aktivní účet
 * se správou členů (iter-037 T-003b: admin NEBO funkce s `members.manage`).
 * Vrací `true`, když řádek zmizel.
 */
export async function deleteMemberGuarded(
  targetId: string,
  actorId: string
): Promise<boolean> {
  const result = await getDb().execute<{ id: string }>(sql`
    WITH managers AS (
      SELECT m.id FROM member m
      WHERE ${memberActiveSql("m")} AND ${memberManagesMembersSql("m")}
      ORDER BY m.id FOR UPDATE OF m
    )
    DELETE FROM member
    WHERE id = ${targetId}::uuid
      AND id <> ${actorId}::uuid
      AND ${actorMayChangeSql("member", actorId)}
      AND NOT (
        EXISTS (SELECT 1 FROM managers WHERE managers.id = member.id)
        AND (SELECT count(*) FROM managers WHERE managers.id <> member.id) = 0
      )
    RETURNING id
  `);
  return result.rows.length > 0;
}

/**
 * Reset hesla člena (5.3, iter-046 8.5): zámkový hash, nová verze session.
 * Volající s právem `access.password_reset` (iter-043), cíl kterýkoli člen
 * s e-mailem (iter-046, P1: heslo smí mít každý), nikdy volající a účet admina
 * jen pro admina. Staré heslo i všechny session končí hned.
 *
 * Security L-5: nepoužité odkazy `set-password` přestanou platit v tomtéž
 * příkazu. Reset tak funguje jako nouzové zablokování i tehdy, když
 * následné vystavení odkazu nebo mail selže.
 */
export function resetPasswordSql(targetId: string, actorId: string, lockHash: string) {
  return sql`
    WITH upd AS (
      UPDATE member SET
        password_hash   = ${lockHash}::text,
        session_version = session_version + 1
      WHERE id = ${targetId}::uuid
        AND id <> ${actorId}::uuid
        AND ${actorMayChangeSql("member", actorId)}
        AND ${actorHasPermissionSql(actorId, "access.password_reset")}
        AND email IS NOT NULL AND email <> ''
      RETURNING id, email, name
    ), revoked AS (
      UPDATE member_login_link SET used_at = now()
      WHERE member_id IN (SELECT id FROM upd)
        AND purpose = 'set-password'
        AND used_at IS NULL
    )
    SELECT id, email, name FROM upd
  `;
}

export async function resetPasswordGuarded(
  targetId: string,
  actorId: string,
  lockHash: string
): Promise<GuardedMemberRow | null> {
  const result = await getDb().execute<GuardedMemberRow>(
    resetPasswordSql(targetId, actorId, lockHash)
  );
  return result.rows[0] ?? null;
}

export type OwnPasswordWrite =
  | { mode: "set" }
  | { mode: "change"; verifiedHash: string };

/**
 * iter-046 (arch 8.4): vlastní heslo člena jedním příkazem. Režim `set`: běžný
 * člen (bez role i funkce) bez hashe (`password_hash IS NULL`). Zámek po
 * resetu nebo povýšení se heslem ze session nepřepíše (M-1), jde jen odkazem
 * `set-password` z mailu. Režim `change`: hash se mezitím
 * nezměnil (`password_hash = verifiedHash`), souběžný reset vedením heslo
 * přepíše a změna neprojde. Obojí jen pro aktivního člena. Nepoužité odkazy
 * `set-password` jsou po zápisu použité. `null` = pojistka nepustila.
 */
export function setOwnPasswordSql(memberId: string, newHash: string, write: OwnPasswordWrite) {
  const cond =
    write.mode === "set"
      ? sql`AND management_role IS NULL
        AND NOT EXISTS (SELECT 1 FROM member_function mf WHERE mf.member_id = ${memberId}::uuid)
        AND password_hash IS NULL`
      : sql`AND password_hash = ${write.verifiedHash}::text`;
  return sql`
    WITH upd AS (
      UPDATE member SET
        password_hash   = ${newHash}::text,
        session_version = session_version + 1
      WHERE id = ${memberId}::uuid
        AND ${memberActiveSql("member")}
        ${cond}
      RETURNING session_version, management_role, name
    ), revoked AS (
      UPDATE member_login_link SET used_at = now()
      WHERE member_id IN (SELECT ${memberId}::uuid FROM upd)
        AND purpose = 'set-password'
        AND used_at IS NULL
    )
    SELECT session_version, management_role, name FROM upd
  `;
}

type OwnPasswordRow = { session_version: number; management_role: string | null; name: string };

export async function setOwnPasswordGuarded(
  memberId: string,
  newHash: string,
  write: OwnPasswordWrite
): Promise<{ sessionVersion: number; managementRole: string | null; name: string } | null> {
  const result = await getDb().execute<OwnPasswordRow>(setOwnPasswordSql(memberId, newHash, write));
  const row = result.rows[0];
  if (!row) return null;
  return {
    sessionVersion: Number(row.session_version),
    managementRole: row.management_role,
    name: row.name,
  };
}

/**
 * iter-046 (arch 8.4): heslo z odkazu „nastav si heslo“ (po resetu nebo
 * povýšení). Odkaz vystavuje jen vedení, proto se role ani funkce nevyžaduje,
 * stačí aktivní člen. Odkaz je v tu chvíli už spotřebovaný.
 */
export function setPasswordFromLinkSql(memberId: string, newHash: string) {
  return sql`
    UPDATE member SET
      password_hash   = ${newHash}::text,
      session_version = session_version + 1
    WHERE id = ${memberId}::uuid
      AND ${memberActiveSql("member")}
    RETURNING session_version, management_role, name
  `;
}

export async function setPasswordFromLink(
  memberId: string,
  newHash: string
): Promise<{ sessionVersion: number; managementRole: string | null; name: string } | null> {
  const result = await getDb().execute<OwnPasswordRow>(setPasswordFromLinkSql(memberId, newHash));
  const row = result.rows[0];
  if (!row) return null;
  return {
    sessionVersion: Number(row.session_version),
    managementRole: row.management_role,
    name: row.name,
  };
}

/**
 * iter-053 (gate Q5 K1): id všech členů včetně neaktivních. Route
 * `/api/members/reorder` z nich ověří, že seznam je přesně permutace všech
 * členů (M-1), dřív než zapíše první řádek.
 */
export async function getMemberIds(): Promise<string[]> {
  const rows = await getDb().select({ id: member.id }).from(member);
  return rows.map((r) => r.id);
}

/**
 * Reorder members by setting display_order = index+1 (1-based) for each id in
 * orderedIds. 1-based matches the insert (COALESCE(MAX,0)+1) and migration
 * backfill (ROW_NUMBER) schemes, keeping display_order consistent (M-2).
 * Sequential UPDATEs (LL-003: no db.transaction in Vercel serverless).
 * Each UPDATE is guarded by WHERE id = <id> and is idempotent on retry.
 */
export async function reorderMembers(orderedIds: string[]): Promise<void> {
  const db = getDb();
  for (let i = 0; i < orderedIds.length; i++) {
    await db
      .update(member)
      .set({ displayOrder: i + 1 })
      .where(eq(member.id, orderedIds[i]));
  }
}

/**
 * Get all members with only the fields needed for import preview.
 * More efficient than getMembers() when full member data is not required.
 */
export async function getMembersForImport(): Promise<
  { id: string; name: string; obor: string | null }[]
> {
  return getDb()
    .select({ id: member.id, name: member.name, obor: member.obor })
    .from(member)
    .orderBy(asc(member.name));
}

/**
 * Update only the obor field for a member.
 * Used during bulk import to avoid accidentally overwriting other fields.
 */
export async function updateMemberObor(
  memberId: string,
  obor: string | null,
  actorId: string
): Promise<boolean> {
  const rows = await getDb()
    .update(member)
    .set({ obor })
    .where(and(eq(member.id, memberId), actorMayChangeSql("member", actorId)))
    .returning({ id: member.id });
  return rows.length > 0;
}

/**
 * Update magic token for a member (used during token generation/renewal).
 * Moves current token to previous before setting the new one.
 * Uses a single atomic UPDATE to avoid race conditions in serverless.
 */
export async function updateMagicToken(
  memberId: string,
  newTokenHash: string,
  expiresAt: Date
) {
  await getDb()
    .update(member)
    .set({
      previousTokenHash: sql`${member.magicTokenHash}`,
      previousTokenExpiresAt: sql`${member.tokenExpiresAt}`,
      magicTokenHash: newTokenHash,
      tokenExpiresAt: expiresAt,
      tokenUsed: false,
    })
    .where(eq(member.id, memberId));
}

/**
 * Totéž jako `updateMagicToken`, ale pro ruční akci vedení: osobní odkaz admina
 * vystaví jen admin (M-1). `false` = nic se nezměnilo (člen neexistuje, nebo je
 * to admin a volající není).
 */
export async function updateMagicTokenAs(
  memberId: string,
  newTokenHash: string,
  expiresAt: Date,
  actorId: string
): Promise<boolean> {
  const rows = await getDb()
    .update(member)
    .set({
      previousTokenHash: sql`${member.magicTokenHash}`,
      previousTokenExpiresAt: sql`${member.tokenExpiresAt}`,
      magicTokenHash: newTokenHash,
      tokenExpiresAt: expiresAt,
      tokenUsed: false,
    })
    .where(and(eq(member.id, memberId), actorMayChangeSql("member", actorId)))
    .returning({ id: member.id });
  return rows.length > 0;
}

/**
 * Get admin and moderator members with a non-null, non-empty email,
 * recipients for the čtvrteční varovný mail (iter-026, arch 7.2) and, since
 * it filters in SQL and returns name + role too, the new backing
 * implementation for `getManagementEmails()` in lib/email/resend.ts (which
 * used to load *every* member via getMembers() and filter in JS, two
 * definitions of "management" would otherwise drift apart).
 *
 * `ne(member.email, "")` alongside `isNotNull`, review MINOR-2 (T-006r):
 * bez něj by jeden admin/moderátor s prázdným řetězcem místo NULL prošel do
 * `to` pole volání Resendu a mohl shodit celý varovný mail pro všechny
 * příjemce. Stejná podmínka jako `voting-dispatch.ts` (`!!m.email`) a
 * `voting-plan.ts` (`!member.memberEmail`) jinde ve stejném PR.
 */
export async function getManagementRecipients(): Promise<
  { memberId: string; name: string; email: string; role: string }[]
> {
  const rows = await getDb()
    .select({
      memberId: member.id,
      name: member.name,
      email: member.email,
      role: member.managementRole,
    })
    .from(member)
    .where(
      and(
        // iter-037 (T-003b): vedení = role NEBO funkce (funkce bez role
        // má heslo i práva), jen aktivní členové.
        sql`(${member.managementRole} IN ('admin', 'moderator') OR EXISTS (
          SELECT 1 FROM member_function mf WHERE mf.member_id = ${member.id}
        ))`,
        memberActiveSql("member"),
        isNotNull(member.email),
        ne(member.email, "")
      )
    );

  return rows.map((r) => ({
    memberId: r.memberId,
    name: r.name,
    email: r.email as string,
    role: (r.role as string | null) ?? "function",
  }));
}
