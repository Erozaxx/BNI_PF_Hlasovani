"use client";

import { DndContext, closestCenter } from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import Link from "next/link";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { roleLabel } from "@/lib/members/labels";
import { useMemberReorder } from "./useMemberReorder";

/**
 * iter-037 (T-003c, arch 8.1): seznam členů jako karty. Tabulka na 390 px
 * přetékala a deaktivace ani funkce se do buňky nevejdou. Údaje člena se
 * upravují na stránce člena (`/admin/members/[id]`), tady jen přehled,
 * štítky a přetahování pořadí.
 *
 * iter-053 (arch U1): logika přetahování (senzory, optimistický přesun, POST,
 * rollback, refresh) je v hooku `useMemberReorder`, sdílí ji blok Pořadí členů
 * (`MemberOrderList`) v zúženém pohledu. Vzhled a DOM tady beze změny.
 */
export interface MemberRow {
  id: string;
  name: string;
  email: string | null;
  company: string | null;
  obor: string | null;
  managementRole: string | null;
  /** Název funkce z katalogu (Prezident, Viceprezident, Člen výboru) nebo `null`. */
  functionName: string | null;
  /** „Neaktivní do 30. 11. 2026“ / „Neaktivní do odvolání“, u aktivního `null`. */
  inactiveLabel: string | null;
  /** iter-046: „medical do 30. 11.“ nebo `null`. */
  medicalLabel?: string | null;
  /** iter-038: člen má příznak Správce docházky (štítek v seznamu). */
  attendanceManager: boolean;
  /** Number of interview records (any status) that would cascade-delete with this member (R-11). */
  interviewCount: number;
  /** From getInterviewDueList() (arch iter-023 T-001 §3.1), unchanged upstream logic. */
  due5: boolean;
  due10: boolean;
}

/**
 * Chip linking to a pre-filled "founding interview" form (arch iter-023 T-001
 * §3.2). Plain <Link> wrapping a <Badge> (<span>), no interactive descendant,
 * not nested inside another <Link>/<button> (iter-022 lesson, kept even though
 * that regression never actually happened, see decision_iter-023_T-002 §3).
 */
function DueChip({
  type,
  memberId,
}: {
  type: "month_5" | "month_10";
  memberId: string;
}) {
  const label = type === "month_5" ? "5 měsíců" : "10 měsíců";
  const variant: BadgeVariant = type === "month_5" ? "success" : "warning";
  return (
    <Link
      href={`/interviews?memberId=${memberId}&type=${type}`}
      title={`Založit pohovor ${label}`}
      aria-label={`Založit pohovor ${label}`}
      className="inline-flex items-center min-h-[44px] hover:opacity-80"
    >
      <Badge variant={variant}>{label}</Badge>
    </Link>
  );
}

interface SortableMemberListProps {
  members: MemberRow[];
}

/** Drag handle icon (≡), cíl klepnutí 44 px. */
function DragHandle({
  attributes,
  listeners,
}: {
  attributes: React.HTMLAttributes<HTMLButtonElement>;
  listeners: Record<string, unknown> | undefined;
}) {
  return (
    <button
      type="button"
      aria-label="Přetáhnout pro změnu pořadí"
      className="flex h-11 w-11 shrink-0 cursor-grab touch-none select-none items-center justify-center text-text-muted hover:text-text-main active:cursor-grabbing"
      {...attributes}
      {...(listeners as Record<string, unknown>)}
    >
      ≡
    </button>
  );
}

function SortableMemberCard({ m }: { m: MemberRow }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: m.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : m.inactiveLabel ? 0.7 : 1,
  };

  const role = roleLabel(m.managementRole);
  const secondLine = [m.email, m.company].filter(Boolean).join(" · ");

  return (
    <li
      ref={setNodeRef}
      style={style}
      className="flex items-start gap-1 rounded-lg border border-border bg-surface p-2 sm:p-3"
    >
      <DragHandle attributes={attributes} listeners={listeners} />
      <div className="min-w-0 flex-1 py-1">
        <div className="font-medium break-words">{m.name}</div>
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {m.functionName && <Badge variant="category">{m.functionName}</Badge>}
          {m.attendanceManager && <Badge variant="info">Správce docházky</Badge>}
          {role && <Badge variant={m.managementRole === "admin" ? "danger" : "info"}>{role}</Badge>}
          {m.inactiveLabel && <Badge variant="neutral">{m.inactiveLabel}</Badge>}
          {m.medicalLabel && <Badge variant="warning">{m.medicalLabel}</Badge>}
          {m.due5 && <DueChip type="month_5" memberId={m.id} />}
          {m.due10 && <DueChip type="month_10" memberId={m.id} />}
        </div>
        {secondLine && (
          <div className="mt-1 text-sm text-text-muted break-all">{secondLine}</div>
        )}
      </div>
      <Link
        href={`/admin/members/${m.id}`}
        aria-label={`Upravit člena ${m.name}`}
        className="inline-flex min-h-[44px] shrink-0 items-center px-3 text-sm font-medium text-primary hover:underline focus:outline-none focus:shadow-focus"
      >
        Upravit ›
      </Link>
    </li>
  );
}

export function SortableMemberList({ members }: SortableMemberListProps) {
  const { items, sensors, handleDragEnd } = useMemberReorder(members);

  return (
    // Stabilní `id` (backlog iter-037): bez něj dnd-kit generuje `DndDescribedBy-N`
    // s počítadlem, které se liší na serveru a v klientu (hydratační varování).
    <DndContext
      id="members-dnd"
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={items.map((m) => m.id)}
        strategy={verticalListSortingStrategy}
      >
        <ul className="space-y-2">
          {items.map((m) => (
            <SortableMemberCard key={m.id} m={m} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}
