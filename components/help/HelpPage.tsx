import { HelpTabs } from "@/components/help/HelpTabs";
import { MemberHelp } from "@/components/help/sections/MemberHelp";
import { ModeratorHelp } from "@/components/help/sections/ModeratorHelp";
import { AdminHelp } from "@/components/help/sections/AdminHelp";
import { DEFAULT_CHAPTER_SETTINGS, type ChapterSettings } from "@/lib/chapter/settings";

interface HelpPageProps {
  /** Záložka pro vedení (člen s rolí a heslem). iter-037: počítá stránka. */
  showLeadershipHelp: boolean;
  /** Záložka pro správu členů (právo `members.manage`: admin, Prezident, Viceprezident). */
  showAdminHelp: boolean;
  /** Čtenář smí přidělovat admina a funkce (`access.manage`, jen admin). */
  canManageAccess?: boolean;
  /** iter-043: právo `access.password_reset` (nová otázka o zapomenutém hesle vedení v nápovědě pro vedení). */
  canResetPassword?: boolean;
  /** iter-038: právo `attendance.view_all` (správce docházky, i přihlášený odkazem). */
  showAttendanceHelp?: boolean;
  /** iter-038: právo `attendance.edit_history` (zpětné opravy). */
  showAttendanceHistoryHelp?: boolean;
  /** iter-040: právo `attendance.internal_manage` (zakládání interních schůzek). */
  showInternalMeetingHelp?: boolean;
  /** iter-041: právo `semafor.view_all` (přehled semaforu se jmény). */
  showSemaforHelp?: boolean;
  /** iter-041: právo `semafor.import` (nahrávání souboru, první tři body nápovědy). */
  showSemaforImportHelp?: boolean;
  /** iter-044: právo `semafor.points` (body o vlastních bodech v nápovědě pro vedení). */
  showSemaforPointsHelp?: boolean;
  /** iter-044: držitel funkce Člen výboru (bod o udělování ostatní práce). */
  showSemaforCommitteeHelp?: boolean;
  /** iter-046: právo `members.medical` (sekce Medical v nápovědě pro vedení). */
  showMedicalHelp?: boolean;
  /** iter-049: právo `situations.manage` (sekce Klientské situace v nápovědě pro vedení). */
  showSituationsHelp?: boolean;
  /** iter-051: právo `members.company` (sekce Firma a obor člena v nápovědě pro vedení). */
  showCompanyHelp?: boolean;
  /** iter-053: právo `members.reorder` bez `members.manage` (sekce Pořadí členů v nápovědě pro vedení). */
  showOrderHelp?: boolean;
  /**
   * iter-042: nastavení chapteru. Vypnutý Master mind, Burza a Semafor v nápovědě
   * zmizí (sekce i věty o nich), den a začátek schůzky se berou odsud.
   */
  settings?: ChapterSettings;
  /** iter-042: právo `chapter.settings` (sekce Nastavení chapteru v nápovědě admina). */
  canManageSettings?: boolean;
}

export function HelpPage({
  showLeadershipHelp,
  showAdminHelp,
  canManageAccess = false,
  canResetPassword = false,
  showAttendanceHelp = false,
  showAttendanceHistoryHelp = false,
  showInternalMeetingHelp = false,
  showSemaforHelp = false,
  showSemaforImportHelp = false,
  showSemaforPointsHelp = false,
  showSemaforCommitteeHelp = false,
  showMedicalHelp = false,
  showSituationsHelp = false,
  showCompanyHelp = false,
  showOrderHelp = false,
  settings = DEFAULT_CHAPTER_SETTINGS,
  canManageSettings = false,
}: HelpPageProps) {
  const semaforHelp = (showSemaforHelp || showSemaforPointsHelp) && settings.semaforEnabled;
  const tabs = [
    {
      id: "member",
      label: "Pro člena",
      content: <MemberHelp settings={settings} />,
    },
    ...(showLeadershipHelp || showAttendanceHelp || showInternalMeetingHelp || showMedicalHelp || showSituationsHelp || showCompanyHelp || showOrderHelp || semaforHelp
      ? [
          {
            id: "moderator",
            label: "Pro vedení",
            content: (
              <ModeratorHelp
                showLeadership={showLeadershipHelp}
                passwordReset={canResetPassword}
                attendance={showAttendanceHelp}
                attendanceHistory={showAttendanceHistoryHelp}
                internalMeetings={showInternalMeetingHelp}
                semafor={showSemaforHelp}
                semaforImport={showSemaforImportHelp}
                semaforPoints={showSemaforPointsHelp}
                semaforCommittee={showSemaforCommitteeHelp}
                medical={showMedicalHelp}
                situations={showSituationsHelp}
                company={showCompanyHelp}
                order={showOrderHelp}
                settings={settings}
              />
            ),
          },
        ]
      : []),
    ...(showAdminHelp
      ? [
          {
            id: "admin",
            label: "Pro admina",
            content: (
              <AdminHelp
                canManageAccess={canManageAccess}
                canManageSettings={canManageSettings}
                settings={settings}
              />
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="max-w-3xl">
      <h1 className="text-2xl font-bold mb-6">Nápověda</h1>
      <HelpTabs tabs={tabs} />
    </div>
  );
}
