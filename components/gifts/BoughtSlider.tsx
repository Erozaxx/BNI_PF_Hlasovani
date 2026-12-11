"use client";

import { useRef, useState } from "react";
import "./gifts.css";

/**
 * iter-054 (arch 8): šoupátko „Mám nakoupeno“. `<button role="switch">` jako
 * široká dráha s jezdcem. Ovládání: táhnutí (pointer events, `touch-action:
 * pan-y`, přepne se po 60 % dráhy), klik nebo tap, Tab a mezerník nebo Enter.
 * Vratné. Stav textem vedle dráhy, ne jen barvou.
 *
 * Táhnutí rozhoduje při puštění, krátké dotyky (pod 6 px) nechají na `click`,
 * který přepíná i klávesnici. Po tažení se následný `click` potlačí.
 */

const THUMB = 44;
const PAD = 2;
const THRESHOLD = 0.6;
const TAP_PX = 6;

export interface BoughtSliderProps {
  checked: boolean;
  disabled?: boolean;
  ariaLabel: string;
  labelOn: string;
  labelOff: string;
  onToggle: (next: boolean) => void;
}

export function BoughtSlider({ checked, disabled, ariaLabel, labelOn, labelOff, onToggle }: BoughtSliderProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ startX: number; moved: boolean; pointerId: number } | null>(null);
  const suppressClick = useRef(false);
  const [dx, setDx] = useState<number | null>(null);

  const travel = () => Math.max(1, (ref.current?.clientWidth ?? 0) - THUMB - PAD * 2 - 4);
  const base = () => (checked ? travel() : 0);

  function clampPos(x: number) {
    return Math.min(travel(), Math.max(0, x));
  }

  function onPointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (disabled) return;
    drag.current = { startX: e.clientX, moved: false, pointerId: e.pointerId };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Starší prohlížeče bez capture: táhnutí pořád funguje nad dráhou.
    }
  }

  function onPointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d) return;
    const delta = e.clientX - d.startX;
    if (!d.moved && Math.abs(delta) < TAP_PX) return;
    d.moved = true;
    setDx(clampPos(base() + delta));
  }

  function onPointerUp(e: React.PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.moved) {
      setDx(null);
      return;
    }
    const frac = clampPos(base() + (e.clientX - d.startX)) / travel();
    const next = checked ? frac > 1 - THRESHOLD : frac >= THRESHOLD;
    suppressClick.current = true;
    setDx(null);
    if (next !== checked) onToggle(next);
  }

  function onPointerCancel() {
    drag.current = null;
    setDx(null);
  }

  function onClick() {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    if (disabled) return;
    onToggle(!checked);
  }

  const x = dx ?? base();
  return (
    <div className="space-y-2">
      <button
        ref={ref}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
        aria-disabled={disabled ? true : undefined}
        className="gift-slider"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onClick={onClick}
      >
        <span
          className={`gift-slider-thumb${dx !== null ? " gift-slider-thumb--drag" : ""}`}
          style={{ transform: `translateX(${x}px)` }}
        />
      </button>
      <p className="text-sm text-text-main" aria-live="polite">
        {checked ? labelOn : labelOff}
      </p>
    </div>
  );
}
