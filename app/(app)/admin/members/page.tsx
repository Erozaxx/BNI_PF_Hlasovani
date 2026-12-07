import { getMembers } from "@/lib/db/queries/members";
import { getMemberFunctionMap } from "@/lib/db/queries/member-functions";
import { deactivationLabel, isMemberActive, pragueToday } from "@/lib/members/activity";
import {
  getInterviewCountsByMember,
  getInterviewDueList,
} from "@/lib/db/queries/interviews";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { CreateMemberForm } from "./CreateMemberForm";
import { ImportMembersForm } from "./ImportMembersForm";
import { SortableMemberList } from "./SortableMemberList";
import { requirePageSession } from "@/lib/auth/page-guard";
import { can, hasRealPassword } from "@/lib/auth/permissions";
import { listPendingSetPasswordMemberIds } from "@/lib/db/queries/login-links";
import { roleLabel } from "@/lib/members/labels";
import { LeadershipPasswordList } from "./LeadershipPasswordList";
import { MedicalList } from "./MedicalList";
import { MemberCompanyList } from "./MemberCompanyList";
import { MemberOrderList } from "./MemberOrderList";
import { MAX_MEDICAL_DAYS, medicalLabel } from "@/lib/members/medical";
import { addDaysToDateString } from "@/lib/members/activity";

export default async function AdminMembersPage() {
  // iter-043 (K16 A): s `members.manage` dnešní stránka, jen s `access.password_reset`
  // (moderátor, Člen výboru) zúžený seznam „Hesla vedení“.
  // iter-053: + `members.reorder` (blok Pořadí členů), jinak by držitel jen
  // tohoto práva měl API bez UI.
  const session = await requirePageSession({
    anyOf: ["members.manage", "access.password_reset", "members.medical", "members.company", "members.reorder"],
  });

  if (!can(session, "members.manage")) {
    const [allMembers, functions, pendingIds] = await Promise.all([
      getMembers(),
      getMemberFunctionMap(),
      listPendingSetPasswordMemberIds(),
    ]);
    const todayPrague = pragueToday();
    const pending = new Set(pendingIds);
    // iter-046 (P1, gate změna 3): všichni členové, bez e-mailů (jen `hasEmail`).
    const rows = allMembers
      .map((m) => ({
        id: m.id,
        name: m.name,
        hasEmail: Boolean(m.email?.trim()),
        functionName: functions.get(m.id)?.name ?? null,
        roleLabel: roleLabel(m.managementRole),
        isAdmin: m.managementRole === "admin",
        hasPassword: hasRealPassword({
          hasHash: Boolean(m.passwordHash),
          pendingSetPasswordLink: pending.has(m.id),
        }),
        isInactive: !isMemberActive(m, todayPrague),
        isSelf: m.id === session.memberId,
      }));
    // iter-051 (gate Q3 b): blok Firma a obor pro držitele `members.company`.
    // Do klienta jde jen id, jméno, firma, obor a dva příznaky. Pořadí jako
    // `getMembers()` (`displayOrder`), všichni členové včetně neaktivních a sebe.
    const companyRows = can(session, "members.company")
      ? allMembers.map((m) => ({
          id: m.id,
          name: m.name,
          company: m.company ?? null,
          obor: m.obor ?? null,
          isAdmin: m.managementRole === "admin",
          isInactive: !isMemberActive(m, todayPrague),
        }))
      : [];
    // iter-053 (arch 5, gate změna 3): blok Pořadí členů pro držitele
    // `members.reorder`. Do klienta jde jen pět polí, všichni členové včetně
    // neaktivních a sebe v pořadí `getMembers()`, jinak route vrátí 400.
    const showOrder = can(session, "members.reorder");
    const orderRows = showOrder
      ? allMembers.map((m) => ({
          id: m.id,
          name: m.name,
          functionName: functions.get(m.id)?.name ?? null,
          roleLabel: roleLabel(m.managementRole),
          isInactive: !isMemberActive(m, todayPrague),
        }))
      : [];
    const showPasswords = can(session, "access.password_reset");
    const showCompany = can(session, "members.company");
    // iter-046 (arch 4.4): karta Medical pro držitele `members.medical`.
    // Do klienta jde jen id, jméno a konec ještě neskončeného období.
    const medicalRows = can(session, "members.medical")
      ? allMembers
          .filter((m) => isMemberActive(m, todayPrague) && m.id !== session.memberId)
          .map((m) => ({
            id: m.id,
            name: m.name,
            until: medicalLabel(m, todayPrague) ? (m.medicalUntil ?? null) : null,
          }))
          .sort((a, b) => a.name.localeCompare(b.name, "cs"))
      : [];
    return (
      <div className="space-y-6">
        {!showPasswords && <h1 className="text-2xl font-bold text-text-main">Členové</h1>}
        {showPasswords && (showCompany || showOrder) && (
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {showCompany && (
              <a href="#firma-obor" className="text-primary hover:underline">
                Firma a obor
              </a>
            )}
            {showOrder && (
              <a href="#poradi" className="text-primary hover:underline">
                Pořadí členů
              </a>
            )}
          </p>
        )}
        {showPasswords && <LeadershipPasswordList rows={rows} />}
        {can(session, "members.medical") && (
          <MedicalList
            rows={medicalRows}
            todayPrague={todayPrague}
            maxDate={addDaysToDateString(todayPrague, MAX_MEDICAL_DAYS)}
          />
        )}
        {showCompany && <MemberCompanyList rows={companyRows} />}
        {showOrder && <MemberOrderList rows={orderRows} />}
      </div>
    );
  }

  const [members, interviewCounts, dueList, functionMap] = await Promise.all([
    getMembers(),
    getInterviewCountsByMember(),
    getInterviewDueList(),
    getMemberFunctionMap(),
  ]);
  const today = pragueToday();
  const inactiveCount = members.filter((m) => !isMemberActive(m, today)).length;

  // memberId -> { due5, due10 } (arch iter-023 T-001 §3.1), getInterviewDueList()
  // itself is unchanged, this only maps its output for the sortable list.
  const dueByMember = new Map(dueList.map((d) => [d.memberId, d]));

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-text-main">Správa členů</h1>

      <Card>
        <h2 className="text-sm font-semibold text-text-muted mb-3">
          Nový člen
        </h2>
        <CreateMemberForm />
      </Card>

      <Card>
        <h2 className="text-sm font-semibold text-text-muted mb-3">
          Import členů z XLSX
        </h2>
        <ImportMembersForm />
      </Card>

      <section>
        <h2 className="text-lg font-semibold text-text-main mb-4">
          {inactiveCount > 0
            ? `Členové (${members.length}, z toho neaktivní: ${inactiveCount})`
            : `Členové (${members.length})`}
        </h2>
        {members.length > 0 ? (
          <SortableMemberList
            members={members.map((m) => ({
              id: m.id,
              name: m.name,
              email: m.email ?? null,
              company: m.company ?? null,
              obor: m.obor ?? null,
              managementRole: m.managementRole ?? null,
              functionName: functionMap.get(m.id)?.name ?? null,
              inactiveLabel: deactivationLabel(m, today, { withDate: true }),
              medicalLabel: medicalLabel(m, today),
              attendanceManager: m.attendanceManagerSince != null,
              interviewCount: interviewCounts.get(m.id) ?? 0,
              due5: dueByMember.get(m.id)?.due5 ?? false,
              due10: dueByMember.get(m.id)?.due10 ?? false,
            }))}
          />
        ) : (
          <Card>
            <EmptyState
              title="Zatím žádní členové"
              description="Přidej prvního člena ve formuláři výše."
            />
          </Card>
        )}
      </section>
    </div>
  );
}
