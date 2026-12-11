/**
 * iter-037 (T-003b, arch 4.2): SQL protějšek `isMemberActive` z
 * lib/members/activity.ts. Dnešek se počítá v DB v Europe/Prague, takže
 * aktivita se vyhodnocuje při každém čtení a na cronu nestojí.
 *
 * Alias se skládá přes `sql.raw` JEN z pevných literálů v kódu (typ
 * `MemberAlias`), nikdy ze vstupu. Statický test 12a hlídá, že se funkce volá
 * jen s řetězcovým literálem.
 */
import { sql, type SQL } from "drizzle-orm";
import {
  ADMIN_DELEGABLE_MARKER,
  COMMITTEE_FUNCTION_AREA,
  DEFAULT_FUNCTION_PERMISSIONS,
  NON_DELEGABLE,
  roleGrants,
  type Permission,
} from "@/lib/auth/permissions";

/** Povolené aliasy tabulky `member` v dotazech. Přidávat jen pevné literály. */
export type MemberAlias = "member" | "m" | "p" | "hm" | "rm" | "pm" | "t" | "o" | "gm" | "act" | "em" | "r";

export function memberActiveSql(alias: MemberAlias): SQL {
  const a = sql.raw(alias);
  return sql`(${a}.deactivated_at IS NULL OR COALESCE(${a}.inactive_until < (now() AT TIME ZONE 'Europe/Prague')::date, false))`;
}

/**
 * iter-046 (arch 4.1): medical člena platí v den `day` (SQL protějšek
 * `isMedicalOn` z lib/members/medical.ts). `day` je pražský dnešek (`TODAY_SQL`)
 * nebo bind parametr `${date}::date`, alias jen z pevných literálů.
 */
export function memberMedicalOnSql(alias: MemberAlias, day: SQL): SQL {
  const a = sql.raw(alias);
  return sql`(${a}.medical_until IS NOT NULL AND ${day} BETWEEN ${a}.medical_from AND ${a}.medical_until)`;
}

/**
 * iter-046 (gate změna 4): jedna podmínka „medical období platí v den `day`“
 * pro všechna místa (krok 0 uzávěrky, zápis, souhrny dne, pohled všech).
 * Období platí jen tam, kde by člen nebyl přítomen: explicitní zápis
 * `present`, `substitute` nebo `unexcused` i omluva s náhradníkem mají
 * přednost. `writePresenceGuarded` (`excuse_ok`) používá holé
 * `memberMedicalOnSql`.
 */
export function medicalPeriodAppliesSql(alias: MemberAlias, day: SQL): SQL {
  const a = sql.raw(alias);
  return sql`(${memberMedicalOnSql(alias, day)}
    AND NOT EXISTS (SELECT 1 FROM attendance_record mpr
                    WHERE mpr.member_id = ${a}.id AND mpr.attendance_date = ${day}
                      AND mpr.status IN ('present', 'substitute', 'unexcused'))
    AND NOT EXISTS (SELECT 1 FROM member_absence mpa
                    WHERE mpa.member_id = ${a}.id AND mpa.absence_date = ${day}
                      AND mpa.substitute_name IS NOT NULL))`;
}

/**
 * SQL protějšek `functionGrants` (lib/auth/permissions.ts): `perms` (sloupec
 * `chapter_function.permissions`) dává právo `permission`. `NULL` = výchozí
 * sada, značka `admin-delegable` = všechna delegovatelná práva, jinak jmenovitě.
 * Nedelegovatelná práva nedává nikdy. `permission` je typ `Permission`, ne
 * vstup, jde jako bind parametr.
 */
export function functionGrantsSql(perms: SQL, permission: Permission): SQL {
  if (NON_DELEGABLE.includes(permission)) return sql`false`;
  const viaDefault = DEFAULT_FUNCTION_PERMISSIONS.includes(permission)
    ? sql`${perms} IS NULL OR `
    : sql``;
  return sql`(${viaDefault}(${perms} IS NOT NULL AND (${permission}::text = ANY(${perms}) OR ${ADMIN_DELEGABLE_MARKER}::text = ANY(${perms}))))`;
}

/**
 * Člen má funkci, jejíž `chapter_function.permissions` dává `members.manage`
 * (značka „admin bez nedelegovatelných“ ano, `NULL` = výchozí sada ne). Heslo
 * ani aktivita se tu nekontrolují.
 */
export function memberHasManageFunctionSql(alias: MemberAlias): SQL {
  const a = sql.raw(alias);
  return sql`EXISTS (
    SELECT 1 FROM member_function mf
    JOIN chapter_function cf ON cf.id = mf.function_id
    WHERE mf.member_id = ${a}.id
      AND ${functionGrantsSql(sql`cf.permissions`, "members.manage")}
  )`;
}

/**
 * Rozhodnutí Toma 19. 10. (M-1): účet s rolí admin smí měnit jen admin. Cíl
 * (alias) není admin, NEBO volající (`actorId`) je v DB admin (role, ne
 * funkce). Slouží jako podmínka ve WHERE každého zápisu do cizího člena, UI jen
 * skrývá. Volající může měnit i sám sebe (je admin).
 */
export function actorMayChangeSql(alias: MemberAlias, actorId: string): SQL {
  const a = sql.raw(alias);
  return sql`(${a}.management_role IS DISTINCT FROM 'admin' OR ${actorIsAdminSql(actorId)})`;
}

/** Volající je v DB admin (jen role admin dává `access.manage`, tohle je druhá pojistka v SQL). */
export function actorIsAdminSql(actorId: string): SQL {
  return sql`EXISTS (SELECT 1 FROM member adm WHERE adm.id = ${actorId}::uuid AND adm.management_role = 'admin')`;
}

/**
 * iter-043 (gate změna 4): volající má v DB právo `permission`. Admin vždy,
 * jinak aktivní člen s heslem, jehož role moderátor (sada z `roleGrants`) nebo
 * funkce (`functionGrantsSql`) právo dává. SQL protějšek `permissionsFor`,
 * sady se berou z TS konstant a test R6 renderuje výsledné SQL. Druhá pojistka
 * v SQL vedle kontroly v akci, přihlášení odkazem se tu nerozlišuje (práva
 * odkazem jsou prázdná už v `permissionsFor`, akce se ptá přes `requirePermission`).
 */
export function actorHasPermissionSql(actorId: string, permission: Permission): SQL {
  const viaRole = roleGrants("moderator", permission)
    ? sql` OR act.management_role = 'moderator'`
    : sql``;
  return sql`EXISTS (
    SELECT 1 FROM member act
    WHERE act.id = ${actorId}::uuid
      AND (act.management_role = 'admin' OR (
        act.password_hash IS NOT NULL
        AND ${memberActiveSql("act")}
        AND (false${viaRole} OR EXISTS (
          SELECT 1 FROM member_function mf
          JOIN chapter_function cf ON cf.id = mf.function_id
          WHERE mf.member_id = act.id
            AND ${functionGrantsSql(sql`cf.permissions`, permission)}
        ))
      ))
  )`;
}

/**
 * iter-044 (Tom 30. 10.): volající drží funkci s `chapter_function.area =
 * COMMITTEE_FUNCTION_AREA` (Člen výboru). Heslo ani aktivitu nekontroluje, vždy
 * se kombinuje s `actorHasPermissionSql(…, "semafor.points")`. Prezident a
 * Viceprezident (`area = 'vedeni'`) tu vždy vyjdou `false`, admin bez funkce také.
 */
export function actorHoldsCommitteeFunctionSql(actorId: string): SQL {
  return sql`EXISTS (
    SELECT 1 FROM member_function mf
    JOIN chapter_function cf ON cf.id = mf.function_id
    WHERE mf.member_id = ${actorId}::uuid AND cf.area = ${COMMITTEE_FUNCTION_AREA}::text
  )`;
}

/**
 * Účet se správou členů: člen s heslem, který je admin, nebo má funkci
 * s právem `members.manage`. Slouží pojistce „poslední účet se správou členů“
 * (odebrání role, odebrání funkce, deaktivace, smazání). Bez aktivity:
 * kombinuje se s `memberActiveSql` tam, kde se počítají jen aktivní účty.
 * Heslo se počítá, protože bez něj se držitel funkce nepřihlásí. Počítá se i
 * zámkový hash (člen ještě nenastavil heslo z mailu): nevadí, protože volající
 * akce je vždy přihlášený aktivní správce (sebe měnit nesmí), takže po změně
 * aspoň jeden použitelný účet zůstane (review NIT-2). Kdyby vznikla funkce s
 * `members.deactivate` bez `members.manage`, tuhle vlastnost je nutné přehodnotit.
 */
export function memberManagesMembersSql(alias: MemberAlias): SQL {
  const a = sql.raw(alias);
  return sql`(${a}.password_hash IS NOT NULL AND (${a}.management_role = 'admin' OR ${memberHasManageFunctionSql(alias)}))`;
}
