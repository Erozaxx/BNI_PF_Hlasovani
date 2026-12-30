import Link from "next/link";
import { getMeetings, getLastMeetingDatesForGuests } from "@/lib/db/queries/meetings";
import { statusLabel } from "@/lib/meetings/statusLabel";
import { getGuests } from "@/lib/db/queries/guests";
import { requirePageSession } from "@/lib/auth/page-guard";
import { can } from "@/lib/auth/permissions";
import { PASSWORD_TEXTS } from "@/lib/auth/password-texts";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { InterviewDueSection } from "@/components/interviews/InterviewDueSection";
import { DashboardMastermind } from "@/components/mastermind/DashboardMastermind";
import { DashboardBurza } from "@/components/burza/DashboardBurza";
import { DashboardAttendance } from "@/components/attendance/DashboardAttendance";
import { formatWeekdayFull } from "@/lib/attendance/rules";
import { getChapterSettings } from "@/lib/db/queries/chapter-settings";
import { DashboardGift } from "@/components/gifts/DashboardGift";

export default async function DashboardPage() {
  const session = await requirePageSession();
  // iter-042 (B2): vypnutý Master mind nebo Burza z dashboardu zmizí.
  const settings = await getChapterSettings();
  const meetings = await getMeetings();
  const guests = await getGuests();

  const recentGuests = guests.slice(0, 4);
  const recentGuestIds = recentGuests.map((g) => g.id);
  const lastMeetingDates = recentGuestIds.length > 0
    ? await getLastMeetingDatesForGuests(recentGuestIds)
    : new Map<string, string>();
  const canMastermind = can(session, "mastermind.manage");
  const canGuests = can(session, "guests.manage");
  const canMeetings = can(session, "meetings.manage");
  const canInterviews = can(session, "interviews.manage");

  const upcomingMeeting = meetings.find(
    (m) => m.status === "draft" || m.status === "active" || m.status === "voting"
  );

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold text-text-main">Dashboard</h1>

      {/* iter-046 (arch 8.6): člen bez hesla dostane výzvu nahoře */}
      {session.passwordMode === "set" && (
        <Card>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <p className="text-text-main">{PASSWORD_TEXTS.dashboardCard}</p>
            <Link href="/settings">
              <Button variant="secondary" size="sm">
                {PASSWORD_TEXTS.setButton}
              </Button>
            </Link>
          </div>
        </Card>
      )}

      {/* iter-054: Ježíškování, karta jen účastníkovi aktivního losování */}
      {settings.giftsEnabled && <DashboardGift memberId={session.memberId} />}

      {/* Meeting status */}
      {upcomingMeeting ? (
        <Card>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <p className="text-text-main font-medium">
                Schůzka: {formatWeekdayFull(upcomingMeeting.date)}
              </p>
              <Badge variant="category" className="mt-1">
                {statusLabel[upcomingMeeting.status]}
              </Badge>
            </div>
            <Link href={`/meetings/${upcomingMeeting.id}`}>
              <Button variant="secondary" size="sm">
                Zobrazit
              </Button>
            </Link>
          </div>
        </Card>
      ) : null}

      {/* Master mind (iter-033, arch 8.1): samostatny radek pod kartou schuzky */}
      {settings.mastermindEnabled && (
        <DashboardMastermind memberId={session.memberId} isManagement={canMastermind} />
      )}

      {/* Burza pomoci (iter-035, Z4): jen výzva vlastníkovi se starým řádkem */}
      {settings.burzaEnabled && <DashboardBurza memberId={session.memberId} />}

      {/* Docházka (iter-038, arch 12.3): absence za plovoucích 6 měsíců, od 3 oranžově */}
      <DashboardAttendance memberId={session.memberId} />

      {/* Quick actions for management */}
      {(canGuests || canMeetings) && (
        <div className="flex flex-wrap gap-3">
          {canGuests && (
            <Link href="/guests/new">
              <Button variant="secondary" size="sm">
                + Nový host
              </Button>
            </Link>
          )}
          {canMeetings && (
            <Link href="/meetings">
              <Button variant="secondary" size="sm">
                Schůzky
              </Button>
            </Link>
          )}
        </div>
      )}

      {/* Pohovory k zalozeni (5/10 mesicu) - mod/admin only, arch section 7.2 */}
      {canInterviews && <InterviewDueSection />}

      {/* Recent guests */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-text-main">
            Poslední hosté
          </h2>
          <Link href="/guests">
            <Button variant="link" size="sm" className="min-h-[44px]">
              Zobrazit vše
            </Button>
          </Link>
        </div>

        {recentGuests.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {recentGuests.map((g) => (
              <Link key={g.id} href={`/guests/${g.id}`}>
                <Card variant="interactive">
                  <h3 className="font-medium text-text-main">{g.name}</h3>
                  <Badge variant="category" className="mt-2">
                    {g.categoryName ?? "Bez kategorie"}
                  </Badge>
                  {lastMeetingDates.get(g.id) && (
                    <p className="text-xs text-text-muted mt-2">
                      Posl. schůzka: {formatWeekdayFull(lastMeetingDates.get(g.id) ?? "")}
                    </p>
                  )}
                  {g.description && (
                    <p className="text-sm text-text-muted mt-2 line-clamp-2">
                      {g.description}
                    </p>
                  )}
                </Card>
              </Link>
            ))}
          </div>
        ) : (
          <Card>
            <EmptyState
              title="Zatím žádní hosté"
              description="Hosté se zobrazí po jejich přidání do systému."
            />
          </Card>
        )}
      </section>
    </div>
  );
}
