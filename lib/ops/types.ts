/**
 * iter-027 (T-005) - datový model logu běhů (arch iter-027 T-001, sekce 3, 9).
 *
 * Čistý typový modul: žádný import drizzle-orm, @/lib/db/*, next/server ani
 * resend. Bezpečné pro scripts/test-ops-events.ts (tsx bez DATABASE_URL).
 *
 * `OpsEventInput` je záměrně uzavřený typ (9.1, vrstva 1 proti úniku tokenů):
 * NEMÁ pole `url`, `link`, `token`, `href` ani `rawToken`. Kdo by chtěl
 * zalogovat magic link, musí nejdřív rozšířit tenhle typ - to je viditelná
 * změna v code review, ne překlep v nějakém volajícím kódu.
 */

export type OpsEventSource = "cron" | "gui" | "manual" | "system";
export type OpsEventSeverity = "info" | "warn" | "error";

/**
 * Číselník `kind` (3.3). Autorita je tenhle union, NE databáze - `severity`
 * má CHECK, `kind` ne (bude přibývat, CHECK by znamenal migraci za každý
 * nový druh; chybný `kind` v logu nikomu neublíží, viz 3.2).
 */
export type OpsEventKind =
  | "cron.started"
  | "cron.finished"
  | "cron.failed"
  | "cron.phase-failed"
  | "meeting.closed"
  | "dispatch.started"
  | "dispatch.guard-failed"
  | "dispatch.failed"
  | "dispatch.finished"
  | "email.sent"
  | "email.failed"
  | "email.skipped"
  | "warning.sent"
  | "warning.failed"
  | "report.sent"
  | "report.failed"
  | "retention.purged"
  | "migration.applied"
  // iter-028 (T-006, arch 7): připomínky (fáze 8). "reminder.round" NENÍ
  // v TERMINAL_KINDS - je to souhrn kola, ne konec běhu, jinak by přebil
  // pozdější `cron.finished` v `deriveRunStatus` (7).
  | "reminder.sent"
  | "reminder.failed"
  | "reminder.round"
  // iter-032 (arch 9.5, K9, U1): změny přístupu z /admin/members a
  // /login/heslo. Každá je jednorázová událost s vlastním runId, proto
  // všechny v TERMINAL_KINDS (jinak by je /status po 5 minutách ukázal
  // jako zaseklý běh). Nikdy nenesou heslo ani odkaz.
  | "access.role-changed"
  | "access.password-reset"
  | "access.password-set"
  | "access.password-link-copied"
  // T-006r (review F-02): „Poslat znovu" jen vymění token nepoužitého odkazu.
  | "access.password-link-resent"
  // iter-037 (T-003b, arch 10, gate Z1): deaktivace a návrat člena, zneplatnění
  // osobního odkazu, změna funkce člena. Bez data deaktivace a bez důvodu.
  | "access.member-deactivated"
  | "access.member-reactivated"
  | "access.magic-link-revoked"
  | "access.functions-changed"
  // iter-043 (security M-2): změna e-mailu člena vedení. Bez starého i nového e-mailu.
  | "access.email-changed"
  // iter-051 (gate Q7 B): změna firmy a oboru člena. Bez starých i nových hodnot.
  | "access.company-changed"
  // iter-038 (T-003a, arch 14): přidání a odebrání příznaku Správce docházky.
  // Jednorázová událost s vlastním runId. Bez e-mailu a bez odkazu.
  | "access.attendance-manager-changed"
  // iter-038 (T-003b, arch 13.3, 14): zpětná oprava docházky s auditem.
  // Jednorázová událost s vlastním runId. Bez hodnot a bez jmen náhradníků.
  | "attendance.history-edited"
  // iter-040 (arch 10): založení a zrušení interní schůzky. Jednorázové události
  // s vlastním runId. Bez jmen, bez `memberId` a bez počtu smazaných omluv.
  | "attendance.internal-created"
  | "attendance.internal-cancelled"
  // iter-038 (T-003c, arch 14): ranní odkaz, uzavření dne a report. Události
  // UVNITŘ běhu cronu (`cron.started` až `cron.finished`), proto NEjsou
  // v TERMINAL_KINDS, jinak by první z nich přebila pozdější `cron.finished`
  // v `deriveRunStatus`. Nikdy token, URL, e-mail ani jméno náhradníka.
  | "attendance.link-sent"
  | "attendance.link-failed"
  | "attendance.link-skipped"
  | "attendance.day-finalized"
  | "attendance.report-sent"
  | "attendance.report-failed"
  | "attendance.report-skipped"
  // iter-033 (T-005, arch 10.1): zásobník „5 minut pro ostatní“. Jednorázové
  // události s vlastním runId, proto všechny v TERMINAL_KINDS. Nikdy nenesou
  // téma, text případu ani e-mailovou adresu.
  | "mastermind.scheduled"
  | "mastermind.unscheduled"
  | "mastermind.presented"
  | "mastermind.presented-undone"
  | "mastermind.removed"
  // iter-035 (T-005, arch 10, gate Z6): Burza pomoci. Jednorázové události
  // s vlastním runId, proto všechny v TERMINAL_KINDS. Loguje se jen zásah
  // vedení do cizích dat, nikdy text řádku, kontakt, poznámka ani e-mail.
  | "burza.offer-by-management"
  | "burza.offer-removed"
  | "burza.help-removed"
  | "burza.contact-by-management"
  | "burza.contact-use-removed"
  // iter-041 (arch 10, K15): semafor. Jednorázové události s vlastním runId,
  // proto všechny v TERMINAL_KINDS. Počty řádků ano, nikdy jména, `memberId`,
  // skóre ani hash souboru (`/status` vidí i moderátor).
  | "semafor.imported"
  | "semafor.month-deleted"
  | "semafor.row-deleted"
  | "semafor.alias-removed"
  // iter-044 (arch 6.4): vlastní body semaforu. Jen zásahy vedení, bez jména
  // příjemce, textu poděkování, popisu práce a názvu akce.
  | "semafor.points-added"
  | "semafor.activity-added"
  | "semafor.points-deleted"
  | "semafor.activity-deleted"
  // iter-042 (B5, security bod 6): změna Nastavení chapteru. Jednorázová událost
  // s vlastním runId. Bez jmen, `memberId` a e-mailu, v detailu jen klíče a hodnoty.
  | "settings.changed"
  // iter-054 (arch 10, m7): Ježíškování. Cron a souhrny jen v počtech, nikdy
  // druh mailu na osobu ani obdarovaný. `gift.cron-summary` a `gift.mail-failed`
  // jsou UVNITŘ běhu cronu, proto NEjsou v TERMINAL_KINDS. Události z GUI
  // (vlastní runId) jsou jednorázové, tedy v TERMINAL_KINDS.
  | "gift.draw-started"
  | "gift.start-summary"
  | "gift.draw-cancelled"
  | "gift.draw-closed"
  | "gift.cron-summary"
  | "gift.mail-failed";

/**
 * Explicitní množina terminálních kindů (3.3, MAJOR-2 review T-002).
 * Autorita pro detektor zaseklých běhů (`deriveRunStatus`, T-006,
 * lib/ops/run-status.ts). Konvence "končí na -failed" NENÍ dost -
 * `dispatch.failed` patří sem výslovně, ne odvozením z přípony, aby budoucí
 * nekonzistentní pojmenování nerozbilo detekci.
 */
export const TERMINAL_KINDS: readonly OpsEventKind[] = [
  "cron.finished",
  "cron.failed",
  "dispatch.finished",
  "dispatch.guard-failed",
  "dispatch.failed",
  "access.role-changed",
  "access.password-reset",
  "access.password-set",
  "access.password-link-copied",
  "access.password-link-resent",
  "access.member-deactivated",
  "access.member-reactivated",
  "access.magic-link-revoked",
  "access.functions-changed",
  "access.email-changed",
  "access.company-changed",
  "access.attendance-manager-changed",
  "attendance.history-edited",
  "attendance.internal-created",
  "attendance.internal-cancelled",
  "mastermind.scheduled",
  "mastermind.unscheduled",
  "mastermind.presented",
  "mastermind.presented-undone",
  "mastermind.removed",
  "burza.offer-by-management",
  "burza.offer-removed",
  "burza.help-removed",
  "burza.contact-by-management",
  "burza.contact-use-removed",
  "semafor.imported",
  "semafor.month-deleted",
  "semafor.row-deleted",
  "semafor.alias-removed",
  "semafor.points-added",
  "semafor.activity-added",
  "semafor.points-deleted",
  "semafor.activity-deleted",
  "settings.changed",
  "gift.draw-started",
  "gift.start-summary",
  "gift.draw-cancelled",
  "gift.draw-closed",
];

/**
 * Vstup do `logOpsEvent` / `buildOpsEvent`. `occurredAt` je nepovinné -
 * když chybí, `buildOpsEvent` ho doplní `new Date()` (3.2: "occurred_at
 * posílá aplikace", DB default `now()` je jen pojistka pro čas zápisu, ne
 * čas události).
 */
export interface OpsEventInput {
  runId: string;
  seq: number;
  source: OpsEventSource;
  kind: OpsEventKind;
  severity: OpsEventSeverity;
  actor?: string | null;
  meetingId?: string | null;
  meetingDate?: string | null; // "YYYY-MM-DD"
  memberId?: string | null;
  memberName?: string | null;
  email?: string | null;
  code?: string | null;
  message: string;
  detail?: Record<string, unknown> | null;
  resendEmailId?: string | null;
  resendMessageId?: string | null;
  occurredAt?: Date;
}

/**
 * Řádek připravený k INSERTu - výstup `buildOpsEvent`, už po redakci (9.2) a
 * zkrácení. Všechna nepovinná pole `OpsEventInput` jsou tu normalizovaná na
 * `null` (žádné `undefined` směrem do DB vrstvy).
 */
export interface OpsEventRow {
  runId: string;
  seq: number;
  occurredAt: Date;
  source: OpsEventSource;
  kind: OpsEventKind;
  severity: OpsEventSeverity;
  actor: string | null;
  meetingId: string | null;
  meetingDate: string | null;
  memberId: string | null;
  memberName: string | null;
  email: string | null;
  code: string | null;
  message: string;
  detail: Record<string, unknown> | null;
  resendEmailId: string | null;
  resendMessageId: string | null;
}
