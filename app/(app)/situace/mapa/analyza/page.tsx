export const dynamic = "force-dynamic";

import { requirePageSession } from "@/lib/auth/page-guard";
import { getAnalysisVersions, getLatestAnalysisChecked } from "@/lib/db/queries/client-situation-analysis";
import { getExportData } from "@/lib/db/queries/client-situations";
import { liveSituationIds } from "@/lib/situations/map-model";
import { MAP_TEXTS, UPLOAD_TEXTS, versionText } from "@/lib/situations/map-texts";
import { Card } from "@/components/ui/Card";
import { AnalysisUploadForm } from "@/components/situation-map/AnalysisUploadForm";
import { RemoveLatestButton } from "@/components/situation-map/RemoveLatestButton";

/**
 * iter-052 (arch 7.1, gate T-004): nahrání analýzy pro mapu situací. Jen
 * `situations.manage` (heslo, přihlášení odkazem práva nemá), ostatní jdou na
 * mapu. Ukazuje poslední 3 verze (kdy, kdo, počty) a potřeby bez pozice z
 * nejnovější analýzy, které vidí jen vedení. Bez `loading.tsx` (LL-017).
 */
export default async function SituationAnalysisPage() {
  await requirePageSession({ permission: "situations.manage", denyTo: "/situace/mapa" });
  const [versions, { analysis: latest, broken }, exportData] = await Promise.all([
    getAnalysisVersions(),
    getLatestAnalysisChecked(),
    getExportData(),
  ]);
  // Jen potřeby živých situací (neaktivní člen po nahrání z výpisu zmizí).
  const live = liveSituationIds(exportData);
  const withoutPosition = (latest?.payload.pozice?.bez_pozice ?? []).filter((b) => live.has(b.situace));

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-bold text-text-main">{MAP_TEXTS.uploadTitle}</h1>

      {broken && (
        <p role="alert" className="rounded-lg border border-border bg-surface p-3 text-sm text-text-main">
          {UPLOAD_TEXTS.brokenPayload}
        </p>
      )}

      <AnalysisUploadForm />

      <Card>
        <h2 className="text-base font-semibold text-text-main">{UPLOAD_TEXTS.versionsTitle}</h2>
        {versions.length === 0 ? (
          <p className="mt-2 text-sm text-text-muted">{UPLOAD_TEXTS.noVersions}</p>
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {versions.map((v, i) => (
              <li key={v.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
                <span className="break-words text-text-main">{versionText(v)}</span>
                {i === 0 && <RemoveLatestButton id={v.id} />}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {withoutPosition.length > 0 && (
        <Card>
          <h2 className="text-base font-semibold text-text-main">{UPLOAD_TEXTS.positionsTitle}</h2>
          <p className="mt-1 text-sm text-text-muted">{UPLOAD_TEXTS.positionsIntro}</p>
          <ul className="mt-2 divide-y divide-border">
            {withoutPosition.map((b, i) => (
              <li key={`${i}-${b.situace}`} className="py-2 text-sm break-words text-text-main">
                {b.situace}: {b.potreba}
                {b.duvod !== "" && <span className="text-text-muted">{` (${b.duvod})`}</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
