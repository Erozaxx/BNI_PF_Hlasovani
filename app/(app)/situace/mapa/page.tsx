export const dynamic = "force-dynamic";

import Link from "next/link";
import { requirePageSession } from "@/lib/auth/page-guard";
import { can } from "@/lib/auth/permissions";
import { getLatestAnalysisChecked } from "@/lib/db/queries/client-situation-analysis";
import { getExportData } from "@/lib/db/queries/client-situations";
import { buildMapData } from "@/lib/situations/map-model";
import { MAP_TEXTS, UPLOAD_TEXTS } from "@/lib/situations/map-texts";
import { SituationMap } from "@/components/situation-map/SituationMap";

/**
 * iter-052 (arch 7.1, 8, C2): mapa klientských situací. Každý přihlášený
 * (i přihlášený odkazem), `requirePageSession()` bez práva. Situace a členy
 * čte stejnou cestou jako export, vazby a pozice z poslední nahrané analýzy.
 * Do prohlížeče jde jen DTO z `buildMapData` (whitelist, neaktivní členové
 * vyřazeni na serveru, klíč `vedeni` jen s `situations.manage`). Bez
 * `loading.tsx` v segmentu (LL-017).
 */
export default async function SituationMapPage() {
  const session = await requirePageSession();
  const canManage = can(session, "situations.manage");
  const [exportData, { analysis, broken }] = await Promise.all([getExportData(), getLatestAnalysisChecked()]);
  const data = buildMapData(
    exportData,
    analysis ? { payload: analysis.payload, sourceExportedAt: analysis.sourceExportedAt } : null,
    { canManage }
  );

  return (
    <div className="max-w-5xl space-y-4">
      {canManage && broken && (
        <p role="alert" className="rounded-lg border border-border bg-surface p-3 text-sm text-text-main">
          {UPLOAD_TEXTS.brokenPayload}
        </p>
      )}
      <SituationMap data={data} />
      {canManage && (
        <Link
          href="/situace/mapa/analyza"
          className="inline-flex min-h-[44px] items-center text-sm font-medium text-primary underline hover:text-primary-hover focus:outline-none focus:shadow-focus"
        >
          {MAP_TEXTS.uploadLink}
        </Link>
      )}
    </div>
  );
}
