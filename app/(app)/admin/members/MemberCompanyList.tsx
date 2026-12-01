import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ADMIN_ONLY_MESSAGE } from "@/lib/auth/permissions";
import { EditMemberCompanyForm } from "./EditMemberCompanyForm";

/**
 * iter-051 (gate Q3 b): blok „Firma a obor“ v zúženém pohledu na `/admin/members`
 * pro držitele práva `members.company` (moderátor, Člen výboru). Do klienta jde
 * jen id, jméno, firma, obor a dva příznaky. Žádný odkaz na detail člena.
 */

export interface MemberCompanyRow {
  id: string;
  name: string;
  company: string | null;
  obor: string | null;
  isAdmin: boolean;
  isInactive: boolean;
}

export function MemberCompanyList({ rows }: { rows: MemberCompanyRow[] }) {
  return (
    <section id="firma-obor" className="scroll-mt-4 space-y-4">
      <div>
        <h2 className="text-xl font-bold text-text-main">Firma a obor</h2>
        <p className="mt-2 text-sm text-text-muted">
          Firma a obor se hned ukážou v Burze, v Klientských situacích a v exportu seznamu u schůzky.
        </p>
      </div>

      {rows.length === 0 ? (
        <Card>
          <EmptyState title="Zatím tu nikdo není" />
        </Card>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id}>
              <Card>
                <div className="flex flex-col gap-2">
                  <div>
                    <h3 className="text-base font-semibold break-words">{r.name}</h3>
                    {r.isInactive && (
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        <Badge variant="warning">Neaktivní</Badge>
                      </div>
                    )}
                  </div>
                  <dl className="text-sm">
                    <dt className="text-text-muted">Firma</dt>
                    <dd className="break-words">{r.company || "–"}</dd>
                    <dt className="mt-2 text-text-muted">Obor</dt>
                    <dd className="break-words">{r.obor || "–"}</dd>
                  </dl>
                  {r.isAdmin ? (
                    <p className="text-sm text-text-muted">{ADMIN_ONLY_MESSAGE}</p>
                  ) : (
                    <EditMemberCompanyForm
                      memberId={r.id}
                      memberName={r.name}
                      initialCompany={r.company}
                      initialObor={r.obor}
                    />
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
