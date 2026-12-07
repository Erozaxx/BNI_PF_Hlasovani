"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useToast } from "@/components/ui/Toast";

/**
 * iter-053 (arch U1): sdílená logika přetahování pořadí členů pro admin seznam
 * (`SortableMemberList`) i blok Pořadí členů (`MemberOrderList`). Senzory
 * (myš od 5 px, klávesnice), optimistický přesun, POST celé permutace na
 * `/api/members/reorder`, toast, při chybě návrat k předchozímu pořadí,
 * po úspěchu `router.refresh()`.
 */
export function useMemberReorder<T extends { id: string }>(rows: T[]) {
  const router = useRouter();
  const { showToast } = useToast();
  const [items, setItems] = useState<T[]>(rows);

  // Sync local optimistic state with server props after router.refresh()
  // (e.g. when a member is added/removed/imported), otherwise the new row
  // would not appear until a hard reload (H-1).
  useEffect(() => {
    setItems(rows);
  }, [rows]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = items.findIndex((m) => m.id === active.id);
    const newIndex = items.findIndex((m) => m.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const previous = items;
    const reordered = arrayMove(items, oldIndex, newIndex);
    setItems(reordered); // optimistic

    try {
      const res = await fetch("/api/members/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: reordered.map((m) => m.id) }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      showToast("success", "Pořadí členů uloženo.");
      router.refresh();
    } catch {
      setItems(previous); // rollback
      showToast("error", "Nepodařilo se uložit pořadí.");
    }
  }

  return { items, sensors, handleDragEnd };
}
