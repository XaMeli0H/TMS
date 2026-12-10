"use client";

import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { dndAccessibility } from "@/components/grid/dnd-accessibility";
import { Menu, MENU_ITEM } from "@/components/shell/menu";
import { Checkbox } from "@/components/ui/checkbox";
import { saveTablePrefs } from "@/lib/actions/table-prefs";
import { moveKey } from "@/lib/grid/layout";
import type { ColumnPrefs } from "@/lib/grid/types";

export interface ColumnChoice {
  key: string;
  header: string;
  hideable: boolean;
  pinned?: boolean;
  visible: boolean;
}

function ColumnItem({ c, onToggle }: { c: ColumnChoice; onToggle: () => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: c.key, disabled: c.pinned === true });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={`flex items-center gap-1 px-1.5 py-0.5 ${isDragging ? "relative z-10 bg-raised opacity-80" : ""}`}>
      <Checkbox label={c.header} checked={c.visible} disabled={!c.hideable} onChange={onToggle} className="min-w-0 flex-1 truncate" />
      {c.pinned ? null : (
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          data-drag-handle={c.key}
          aria-label={`Drag ${c.header}`}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex cursor-grab touch-none items-center justify-center rounded-small p-0.5 max-md:size-11 text-muted hover:bg-hover hover:text-text active:cursor-grabbing"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-3" fill="currentColor">
            <circle cx="9" cy="6" r="1.8" />
            <circle cx="15" cy="6" r="1.8" />
            <circle cx="9" cy="12" r="1.8" />
            <circle cx="15" cy="12" r="1.8" />
            <circle cx="9" cy="18" r="1.8" />
            <circle cx="15" cy="18" r="1.8" />
          </svg>
        </button>
      )}
    </li>
  );
}

/** Visibility, order and reset for one table. Changes show at once and are saved in the background. */
export function GridColumnsMenu({ tableKey, columns, defaults, widths }: { tableKey: string; columns: ColumnChoice[]; defaults: ColumnChoice[]; widths: Record<string, number> }) {
  const router = useRouter();
  const [items, setItems] = useState(columns);
  const [shown, setShown] = useState(columns);
  const [failed, setFailed] = useState(false);
  const [, startTransition] = useTransition();

  // Props changed (after the refresh, or another navigation): take the server's truth.
  if (shown !== columns) {
    setShown(columns);
    setItems(columns);
  }

  const save = (next: ColumnChoice[], prefs: ColumnPrefs) => {
    const before = items;
    setItems(next);
    setFailed(false);
    startTransition(async () => {
      let ok = false;
      try {
        ok = (await saveTablePrefs(tableKey, prefs)).ok;
      } catch {
        ok = false;
      }
      if (ok) router.refresh();
      else {
        setItems(before);
        setFailed(true);
      }
    });
  };
  const prefsOf = (list: ColumnChoice[]): ColumnPrefs => ({ order: list.map((c) => c.key), hidden: list.filter((c) => !c.visible).map((c) => c.key), widths });

  const toggle = (key: string) => {
    const next = items.map((c) => (c.key === key && c.hideable ? { ...c, visible: !c.visible } : c));
    save(next, prefsOf(next));
  };
  const dndId = useId();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  // The menu's own arrow keys move focus too: keep it on the grip while one is dragged.
  const keepFocus = (id: string) => document.querySelector<HTMLElement>(`[data-drag-handle="${id}"]`)?.focus();
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    keepFocus(String(active.id));
    if (!over || active.id === over.id) return;
    const target = items.find((c) => c.key === over.id);
    if (!target || target.pinned) return;
    const keys = moveKey(items.map((c) => c.key), String(active.id), String(over.id));
    const next = keys.map((k) => items.find((c) => c.key === k)!);
    save(next, prefsOf(next));
  };
  const reset = () => {
    // Empty prefs: the declared order, and each column's own default visibility.
    save(defaults, { order: [], hidden: [], widths: {} });
  };

  return (
    <Menu label="Columns" placement="down" align="end" triggerClassName="rounded-small px-1 text-muted hover:text-text" trigger={<span>Columns</span>}>
      <DndContext id={dndId} accessibility={dndAccessibility((id) => items.find((c) => c.key === id)?.header ?? "")} sensors={sensors} collisionDetection={closestCenter} onDragMove={({ active }) => keepFocus(String(active.id))} onDragEnd={onDragEnd}>
        <SortableContext items={items.map((c) => c.key)} strategy={verticalListSortingStrategy}>
          <ul className="m-0 flex list-none flex-col gap-px p-0">
            {items.map((c) => (
              <ColumnItem key={c.key} c={c} onToggle={() => toggle(c.key)} />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      <button type="button" onClick={(e) => { e.stopPropagation(); reset(); }} className={MENU_ITEM}>
        Reset to default
      </button>
      {failed ? <p role="alert" className="m-0 px-2.5 py-1 text-bad">Could not save column settings.</p> : null}
    </Menu>
  );
}
