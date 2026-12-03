import { MAP_TEXTS, analysisBannerText, droppedLinksText } from "@/lib/situations/map-texts";
import type { MapAnalyza, MapVedeni } from "@/lib/situations/map-dto";

/**
 * iter-052 (arch 7.3, gate změna 4): řádek nad mapou. S analýzou „Analýza z
 * {datum} zahrnuje {pokryto} z {celkem} situací.“ a jen nenulové části, bez
 * analýzy věta, že vazby nejsou nahrané. Řádek o zahozených odkazech vidí jen
 * vedení (`vedeni` v DTO je jen s právem) a jen při počtu nad nulou.
 */
export function AnalysisBanner({ analyza, vedeni }: { analyza: MapAnalyza | null; vedeni: MapVedeni | undefined }) {
  return (
    <div className="space-y-1 text-sm text-text-muted">
      <p>{analyza ? analysisBannerText(analyza) : MAP_TEXTS.noAnalysis}</p>
      {vedeni && vedeni.zahozeno > 0 && <p>{droppedLinksText(vedeni.zahozeno)}</p>}
    </div>
  );
}
