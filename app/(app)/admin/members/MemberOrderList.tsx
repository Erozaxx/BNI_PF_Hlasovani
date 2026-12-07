"use client";

import { DndContext, closestCenter } from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { useMemberReorder } from "./useMemberReorder";

/**
 * iter-053 (arch 5, gate změna 3): blok „Pořadí členů“ v zúženém pohledu na
 * `/admin/members` pro držitele práva `members.reorder` (moderátor, Člen výboru).
 * Do klienta jde jen pět polí řádku. Žádný odkaz na detail člena ani akce,
 * jen přetažení za ≡. Logiku sdílí s admin seznamem přes `useMemberReorder`.
 */
export interface MemberOrderRow {
  id: string;
  name: string;
  /** Název funkce z katalogu nebo `null`. */
  functionName: string | null;
  /** Text role (Moderátor, Admin) nebo `null`. */
  roleLabel: string | null;
  isInactive: boolean;
}

function OrderCard({ row }: { row: MemberOrderRow }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: row.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : row.isInactive ? 0.7 : 1,
  };

  return (
    <li
      ref={setNodeRef}
      style={style}
      className="flex items-start gap-1 rounded-lg border border-border bg-surface p-2 sm:p-3"
    >
      <button
        type="button"
        aria-label={`Přetáhnout pro změnu pořadí: ${row.name}`}
        className="flex h-11 w-11 shrink-0 cursor-grab touch-none select-none items-center justify-center text-text-muted hover:text-text-main active:cursor-grabbing"
        {...attributes}
        {...listeners}
      >
        ≡
      </button>
      <div className="min-w-0 flex-1 py-1">
        <div className="font-medium break-words">{row.name}</div>
        {(row.functionName || row.roleLabel || row.isInactive) && (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {row.functionName && <Badge variant="category">{row.functionName}</Badge>}
            {row.roleLabel && <Badge variant="info">{row.roleLabel}</Badge>}
            {row.isInactive && <Badge variant="neutral">Neaktivní</Badge>}
          </div>
        )}
      </div>
    </li>
  );
}

export function MemberOrderList({ rows }: { rows: MemberOrderRow[] }) {
  const { items, sensors, handleDragEnd } = useMemberReorder(rows);

  return (
    <section id="poradi" className="scroll-mt-4 space-y-4">
      <div>
        <h2 className="text-xl font-bold text-text-main">Pořadí členů</h2>
        <p className="mt-2 text-sm text-text-muted">
          Pořadí přetažením za ≡. Platí pro sekci Členové a pro export seznamu u schůzky.
        </p>
      </div>

      {items.length === 0 ? (
        <Card>
          <EmptyState title="Zatím tu nikdo není" />
        </Card>
      ) : (
        // Stabilní `id` jako u admin seznamu (hydratace), ale vlastní.
        <DndContext
          id="members-order-dnd"
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={items.map((r) => r.id)}
            strategy={verticalListSortingStrategy}
          >
            <ul className="space-y-2">
              {items.map((r) => (
                <OrderCard key={r.id} row={r} />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}
    </section>
  );
}
