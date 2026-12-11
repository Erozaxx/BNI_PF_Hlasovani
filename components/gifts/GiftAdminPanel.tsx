"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { cancelGiftDrawAction, closeGiftDrawAction } from "@/actions/gifts";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { GIFT_TEXTS } from "@/lib/gifts/texts";

/**
 * iter-054 (arch 9): správa Ježíškování pro `gifts.manage`. Přehled nikdy
 * nedostane obdarovaného, jen jména dárců a stavy. Spuštění a „Poslat znovu“
 * jdou přes API route (Origin kontrola), zrušení a ukončení přes server action.
 * Po akci `router.refresh()`, trvalá informace (neodeslané maily) je v přehledu.
 */

export interface AdminPanelRow {
  participantId: string;
  name: string;
  active: boolean;
  unwrapped: boolean;
  bought: boolean;
  mailToday: "sent" | "pending" | null;
}

export type GiftAdminState =
  | {
      kind: "none";
      count: number;
      omitted: string[];
      defaultPrice: string;
      defaultDay: string;
      minDay: string;
    }
  | { kind: "preparing" }
  | {
      kind: "active";
      priceText: string;
      dayText: string;
      participantCount: number;
      rows: AdminPanelRow[];
      unwrappedCount: number;
      boughtCount: number;
      startUnsent: number;
      startUnsentStale: number;
    };

async function post(url: string, body?: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    // Odpověď bez těla: stačí stavový kód.
  }
  return { ok: res.ok, status: res.status, data };
}

export function GiftAdminPanel({ state }: { state: GiftAdminState }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [price, setPrice] = useState(state.kind === "none" ? state.defaultPrice : "");
  const [day, setDay] = useState(state.kind === "none" ? state.defaultDay : "");

  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await fn();
    } catch {
      setError(GIFT_TEXTS.adminStartFailed);
    } finally {
      setBusy(false);
    }
  }

  function start() {
    if (state.kind !== "none") return;
    if (!window.confirm(GIFT_TEXTS.adminStartConfirm)) return;
    void run(async () => {
      const res = await post("/api/gifts/start", {
        priceText: price,
        exchangeDate: day,
        expectedCount: state.count,
      });
      if (!res.ok) {
        setError(typeof res.data.error === "string" ? res.data.error : GIFT_TEXTS.adminStartFailed);
        if (res.status === 409) router.refresh();
        return;
      }
      setMessage(GIFT_TEXTS.adminStartSent(Number(res.data.sent ?? 0), Number(res.data.failed ?? 0)));
      router.refresh();
    });
  }

  function resend() {
    void run(async () => {
      const res = await post("/api/gifts/resend-start");
      if (!res.ok) {
        setError(typeof res.data.error === "string" ? res.data.error : GIFT_TEXTS.adminStartFailed);
        return;
      }
      setMessage(GIFT_TEXTS.adminStartSent(Number(res.data.sent ?? 0), Number(res.data.failed ?? 0)));
      router.refresh();
    });
  }

  function cancel() {
    if (!window.confirm(GIFT_TEXTS.adminCancelConfirm)) return;
    void run(async () => {
      const res = await cancelGiftDrawAction();
      if (!res.success) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  function close() {
    if (!window.confirm(GIFT_TEXTS.adminCloseConfirm)) return;
    void run(async () => {
      const res = await closeGiftDrawAction();
      if (!res.success) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <Card>
      <div className="space-y-4">
        <h2 className="text-lg font-bold text-text-main">{GIFT_TEXTS.adminTitle}</h2>
        <p className="text-xs text-text-muted">{GIFT_TEXTS.adminLinkNote}</p>

        {state.kind === "none" && (
          <div className="space-y-4">
            <p className="text-text-main">{GIFT_TEXTS.adminPreviewCount(state.count)}</p>
            {state.omitted.length > 0 && <p className="text-sm text-warning">{GIFT_TEXTS.adminOmitted(state.omitted)}</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm text-text-main">
                {GIFT_TEXTS.adminPriceLabel}
                <input
                  type="text"
                  value={price}
                  maxLength={100}
                  onChange={(e) => setPrice(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-border px-3 py-2 min-h-[44px] focus:outline-none focus:shadow-focus"
                />
              </label>
              <label className="block text-sm text-text-main">
                {GIFT_TEXTS.adminDayLabel}
                <input
                  type="date"
                  value={day}
                  min={state.minDay}
                  onChange={(e) => setDay(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-border px-3 py-2 min-h-[44px] focus:outline-none focus:shadow-focus"
                />
              </label>
            </div>
            <Button onClick={start} disabled={busy || state.count < 2 || price.trim() === "" || day === ""}>
              {busy ? GIFT_TEXTS.adminWorking : GIFT_TEXTS.adminStart}
            </Button>
            {state.count < 2 && <p className="text-sm text-text-muted">{GIFT_TEXTS.adminNeedTwo}</p>}
          </div>
        )}

        {state.kind === "preparing" && (
          <div className="space-y-3">
            <p className="text-text-main">{GIFT_TEXTS.adminPreparing}</p>
            <Button variant="danger" onClick={cancel} disabled={busy}>
              {GIFT_TEXTS.adminCancel}
            </Button>
          </div>
        )}

        {state.kind === "active" && <ActiveBlock state={state} busy={busy} onResend={resend} onCancel={cancel} onClose={close} />}

        {message && <p className="text-sm text-success">{message}</p>}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </Card>
  );
}

function ActiveBlock({
  state,
  busy,
  onResend,
  onCancel,
  onClose,
}: {
  state: Extract<GiftAdminState, { kind: "active" }>;
  busy: boolean;
  onResend: () => void;
  onCancel: () => void;
  onClose: () => void;
}) {
  const n = state.rows.length;
  const inactive = state.rows.filter((r) => !r.active);
  const removed = Math.max(0, state.participantCount - n);
  const canResend = state.startUnsentStale > 0;
  return (
    <div className="space-y-4">
      <p className="text-text-main">
        {state.priceText} · {state.dayText}
      </p>
      <p className="text-text-main">
        {GIFT_TEXTS.adminUnwrapped(state.unwrappedCount, n)} · {GIFT_TEXTS.adminBought(state.boughtCount, n)}
      </p>
      {inactive.length > 0 && (
        <p className="text-sm text-warning">
          {GIFT_TEXTS.adminInactive(
            inactive.length,
            inactive.map((r) => r.name)
          )}
        </p>
      )}
      {removed > 0 && <p className="text-sm text-warning">{GIFT_TEXTS.adminRemoved(removed)}</p>}
      {state.startUnsent > 0 && (
        <div className="space-y-2">
          <p className="text-sm text-warning">{GIFT_TEXTS.adminStartUnsent(state.startUnsent)}</p>
          <Button variant="secondary" size="sm" onClick={onResend} disabled={busy || !canResend}>
            {canResend ? GIFT_TEXTS.adminResend : GIFT_TEXTS.adminResendWait}
          </Button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-text-muted">
              <th className="py-2 pr-4 font-medium">{GIFT_TEXTS.adminTableGiver}</th>
              <th className="py-2 pr-4 font-medium">{GIFT_TEXTS.adminTableUnwrapped}</th>
              <th className="py-2 pr-4 font-medium">{GIFT_TEXTS.adminTableBought}</th>
              <th className="py-2 font-medium">{GIFT_TEXTS.adminTableMail}</th>
            </tr>
          </thead>
          <tbody>
            {state.rows.map((r) => (
              <tr key={r.participantId} className="border-t border-border">
                <td className="py-2 pr-4 text-text-main">
                  {r.name}
                  {!r.active && <span className="ml-2 text-xs text-warning">{GIFT_TEXTS.adminInactiveBadge}</span>}
                </td>
                <td className="py-2 pr-4">{r.unwrapped ? GIFT_TEXTS.adminYes : GIFT_TEXTS.adminNo}</td>
                <td className="py-2 pr-4">{r.bought ? GIFT_TEXTS.adminYes : GIFT_TEXTS.adminNo}</td>
                <td className="py-2">
                  {r.mailToday === "sent"
                    ? GIFT_TEXTS.adminMailSent
                    : r.mailToday === "pending"
                      ? GIFT_TEXTS.adminMailPending
                      : GIFT_TEXTS.adminMailNone}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-3">
        <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>
          {GIFT_TEXTS.adminClose}
        </Button>
        <Button variant="danger" size="sm" onClick={onCancel} disabled={busy}>
          {GIFT_TEXTS.adminCancel}
        </Button>
      </div>
    </div>
  );
}
