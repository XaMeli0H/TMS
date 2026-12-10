"use client";

import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { dndAccessibility } from "@/components/grid/dnd-accessibility";
import { errorCode } from "@/lib/actions/action-error";
import { placeBoardUnit } from "@/lib/actions/fleet-board";
import { errorMessage } from "@/lib/errors/messages";

/**
 * The board's body as a sortable list. The rows stay server-rendered (a record by row id); this layer only reorders
 * them on screen at once and tells the server where the truck was dropped. Each row's handle is a RowDragHandle.
 * Pointer and keyboard (Space, arrows, Space) both work.
 *
 * The rows come as a record, not as children found by their React key: the server sends a row that shares a prop
 * with an earlier row (the tag list in each row's tag picker) as a lazy node, and Children.toArray gives a lazy node
 * an index key, so such rows were lost.
 */
export function SortableRows({ ids, rows, roomId, labels }: { ids: string[]; /** Each row's <tr> by the row id. */ rows: Record<string, ReactNode>; roomId: string; /** Row id to unit number, for the screen-reader text. */ labels: Record<string, string> }) {
  const dndId = useId();
  const router = useRouter();
  const [order, setOrder] = useState(ids);
  const [seen, setSeen] = useState(ids);
  const [error, setError] = useState<string | null>(null);
  // The server's order changed (after the refresh): take it.
  if (seen.join("|") !== ids.join("|")) {
    setSeen(ids);
    setOrder(ids);
  }
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  const onDragEnd = async ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = order.indexOf(String(active.id));
    const to = order.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    const before = order;
    setOrder(arrayMove(order, from, to));
    setError(null);
    try {
      await placeBoardUnit(roomId, String(active.id), String(over.id), to > from);
    } catch (e) {
      setOrder(before);
      const code = errorCode(e);
      // The truck or its target is gone or no longer in this room: the screen is stale, so say so and reload it.
      setError(code === "not_found" || code === "invalid_input" ? "The board changed and was reloaded." : errorMessage(code));
      router.refresh();
      return;
    }
    router.refresh();
  };

  return (
    <DndContext id={dndId} accessibility={dndAccessibility((id) => labels[String(id)] ?? "")} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={order} strategy={verticalListSortingStrategy}>
        <tbody>
          {order.map((id) => (
            <Fragment key={id}>{rows[id] ?? null}</Fragment>
          ))}
          {error ? (
            <tr>
              <td colSpan={99} role="alert" className="px-[18px] py-2 text-sm text-bad">
                {error}{" "}
                <button type="button" className="text-muted hover:text-text" onClick={() => setError(null)}>
                  Dismiss
                </button>
              </td>
            </tr>
          ) : null}
        </tbody>
      </SortableContext>
    </DndContext>
  );
}

/** The grip in a row's first cell. The whole row (its closest tr) moves with it; the button starts the drag. */
export function RowDragHandle({ id, label }: { id: string; label: string }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  const row = useRef<HTMLTableRowElement | null>(null);
  const buttonRef = (el: HTMLButtonElement | null) => {
    setActivatorNodeRef(el);
    row.current = el?.closest("tr") ?? null;
    setNodeRef(row.current);
  };
  useEffect(() => {
    const tr = row.current;
    if (!tr) return;
    tr.style.transform = CSS.Transform.toString(transform) ?? "";
    tr.style.transition = transition ?? "";
    tr.style.opacity = isDragging ? "0.7" : "";
    tr.style.position = isDragging ? "relative" : "";
    tr.style.zIndex = isDragging ? "10" : "";
  }, [transform, transition, isDragging]);

  return (
    <button
      type="button"
      ref={buttonRef}
      {...attributes}
      {...listeners}
      aria-label={`Drag ${label}`}
      onClick={(e) => e.stopPropagation()}
      className="inline-flex h-7 min-w-7 cursor-grab touch-none items-center justify-center rounded-sm px-1.5 max-md:size-11 text-muted hover:bg-hover hover:text-text active:cursor-grabbing"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
        <circle cx="9" cy="6" r="1.6" />
        <circle cx="15" cy="6" r="1.6" />
        <circle cx="9" cy="12" r="1.6" />
        <circle cx="15" cy="12" r="1.6" />
        <circle cx="9" cy="18" r="1.6" />
        <circle cx="15" cy="18" r="1.6" />
      </svg>
    </button>
  );
}
