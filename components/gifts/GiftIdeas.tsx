import { formatIdea, type GiftIdea, type ShopTip } from "@/lib/gifts/ideas";
import { GIFT_TEXTS } from "@/lib/gifts/texts";

/**
 * iter-054 (arch 11): nápady na dárek a tip na nákup, jen po rozbalení. Nápady
 * jsou seřazené podle ceny. Tip je jiný člen, který prodává něco, co jde
 * darovat; vidí ho jen dárce. Čistá prezentace bez stavu.
 */
export function GiftIdeas({ ideas, tip }: { ideas: GiftIdea[]; tip: ShopTip | null }) {
  if (ideas.length === 0 && !tip) return null;
  return (
    <div className="space-y-3 text-left">
      {ideas.length > 0 && (
        <div>
          <h2 className="text-base font-semibold text-text-main">{GIFT_TEXTS.ideasTitle}</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-text-main">
            {ideas.map((idea, i) => (
              <li key={i}>{formatIdea(idea)}</li>
            ))}
          </ul>
        </div>
      )}
      {tip && (
        <div className="text-sm text-text-main">
          <p className="font-medium">{GIFT_TEXTS.tipLabel(tip.name, tip.company, tip.obor)}</p>
          {tip.hint && <p className="mt-1 text-text-muted">{tip.hint}</p>}
        </div>
      )}
    </div>
  );
}
