"use client";

import { useRef, useState } from "react";
import { setGiftBought, unwrapGift, type GiftVia } from "@/actions/gifts";
import { BoughtSlider } from "@/components/gifts/BoughtSlider";
import { GiftIdeas } from "@/components/gifts/GiftIdeas";
import type { GiftReveal } from "@/lib/gifts/reveal";
import { GIFT_TEXTS } from "@/lib/gifts/texts";
import "./gifts.css";

/**
 * iter-054 (arch 8): okno s balíčkem. Před rozbalením jde do payloadu jen cena,
 * den předání a stav, jméno obdarovaného NE. Rozbalení je POST (server action),
 * během čekání se balíček třese, po odpovědi víko odletí a mašle spadne
 * (CSS transform a opacity, asi 800 ms), jméno se objeví v `aria-live`. Při
 * `prefers-reduced-motion` bez animace (CSS) a bez čekání (tady). Po rozbalení
 * se znovu nebalí. Šoupátko je vratné, optimisticky, při chybě návrat a hláška.
 */

const ANIMATION_MS = 800;

function Package() {
  return (
    <svg viewBox="0 0 200 190" aria-hidden="true" focusable="false">
      <rect x="25" y="85" width="150" height="95" rx="6" fill="#cf2e2e" />
      <rect x="92" y="85" width="16" height="95" fill="#f5eddc" />
      <g className="gift-lid">
        <rect x="15" y="62" width="170" height="30" rx="6" fill="#b02626" />
        <rect x="92" y="62" width="16" height="30" fill="#f5eddc" />
      </g>
      <g className="gift-bow">
        <ellipse cx="80" cy="50" rx="26" ry="16" fill="#C69E63" transform="rotate(-18 80 50)" />
        <ellipse cx="120" cy="50" rx="26" ry="16" fill="#C69E63" transform="rotate(18 120 50)" />
        <circle cx="100" cy="58" r="9" fill="#a8803f" />
      </g>
    </svg>
  );
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

export interface GiftBoxProps {
  via: GiftVia;
  priceText: string;
  /** „čtvrtek 17. 12.“ */
  dayText: string;
  initialReveal: GiftReveal | null;
  initialBought: boolean;
}

export function GiftBox({ via, priceText, dayText, initialReveal, initialBought }: GiftBoxProps) {
  const [reveal, setReveal] = useState<GiftReveal | null>(initialReveal);
  const [phase, setPhase] = useState<"idle" | "working" | "opening">("idle");
  const [bought, setBought] = useState(initialBought);
  const [error, setError] = useState<string | null>(null);
  const [sliderBusy, setSliderBusy] = useState(false);
  const busy = useRef(false);

  async function onUnwrap() {
    if (busy.current || reveal) return;
    busy.current = true;
    setError(null);
    setPhase("working");
    try {
      const res = await unwrapGift(via);
      if (!res.success || !res.data) {
        setPhase("idle");
        setError(res.success ? GIFT_TEXTS.unwrapFailed : res.error);
        return;
      }
      if (!prefersReducedMotion()) {
        setPhase("opening");
        await new Promise((resolve) => setTimeout(resolve, ANIMATION_MS));
      }
      setReveal(res.data.reveal);
      setPhase("idle");
    } catch {
      setPhase("idle");
      setError(GIFT_TEXTS.unwrapFailed);
    } finally {
      busy.current = false;
    }
  }

  async function onToggle(next: boolean) {
    if (sliderBusy) return;
    const before = bought;
    setError(null);
    setBought(next);
    setSliderBusy(true);
    try {
      const res = await setGiftBought(via, next);
      if (!res.success) {
        setBought(before);
        setError(res.error);
      }
    } catch {
      setBought(before);
      setError(GIFT_TEXTS.actionFailed);
    } finally {
      setSliderBusy(false);
    }
  }

  const boxClass = `gift-box${phase === "working" ? " gift-box--working" : ""}${phase === "opening" ? " gift-box--open" : ""}`;

  return (
    <div className="space-y-6 text-center">
      <p className="text-base text-text-main">
        {reveal ? GIFT_TEXTS.giverLabelUnwrapped : GIFT_TEXTS.giverLabelWrapped}
      </p>

      {!reveal || phase === "opening" ? (
        <button
          type="button"
          className={boxClass}
          aria-label={GIFT_TEXTS.boxAria}
          disabled={phase !== "idle"}
          onClick={onUnwrap}
        >
          <Package />
        </button>
      ) : null}

      <div aria-live="polite" className="min-h-[1px]">
        {reveal?.status === "ok" && phase !== "opening" && (
          <div className="gift-reveal-name space-y-2">
            <p className="text-3xl font-bold text-text-main break-words">{reveal.name}</p>
            <p className="text-sm text-text-muted">{GIFT_TEXTS.priceLine(priceText, dayText)}</p>
            {!reveal.active && <p className="text-sm text-warning">{GIFT_TEXTS.receiverInactive}</p>}
          </div>
        )}
        {reveal?.status === "gone" && phase !== "opening" && (
          <p className="gift-reveal-name text-base text-warning">{GIFT_TEXTS.receiverGone}</p>
        )}
      </div>

      {!reveal && <p className="text-sm text-text-muted">{GIFT_TEXTS.priceLine(priceText, dayText)}</p>}

      {reveal?.status === "ok" && phase !== "opening" && (
        <div className="flex flex-col items-center gap-2">
          <p className="text-sm text-text-muted">{GIFT_TEXTS.sliderHint}</p>
          <BoughtSlider
            checked={bought}
            disabled={sliderBusy}
            ariaLabel={GIFT_TEXTS.sliderAria}
            labelOn={GIFT_TEXTS.sliderOn}
            labelOff={GIFT_TEXTS.sliderOff}
            onToggle={onToggle}
          />
        </div>
      )}

      {reveal?.status === "ok" && phase !== "opening" && <GiftIdeas ideas={reveal.ideas} tip={reveal.tip} />}

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      <p className="text-xs text-text-muted">{GIFT_TEXTS.spamNote}</p>
    </div>
  );
}
