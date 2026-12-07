"use client";

import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { horizontalListSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { dndAccessibility } from "@/components/grid/dnd-accessibility";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { saveTablePrefs } from "@/lib/actions/table-prefs";
import { clampWidth, mergeVisibleOrder, moveKey } from "@/lib/grid/layout";

export interface LayoutColumn {
  key: string;
  header: string;
  align?: "right";
  pinned?: boolean;
  /** Set when the column sorts: the link the header would follow. */
  sortHref?: string;
  sorted: "asc" | "desc" | null;
  /** The saved or declared width, when there is one. */
  width?: number;
}

const STEP = 16;

/** The grip of a header cell. Space, arrows, Space moves the column by keyboard. */
function Grip({ label, setRef, attributes, listeners }: { label: string; setRef: (el: HTMLElement | null) => void; attributes: object; listeners: object | undefined }) {
  return (
    <button
      type="button"
      ref={setRef}
      {...attributes}
      {...listeners}
      aria-label={`Drag ${label}`}
      className="shrink-0 cursor-grab touch-none rounded-small p-0.5 text-muted hover:bg-hover hover:text-text active:cursor-grabbing"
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
  );
}

function HeaderCell({ c, width, onResize, onResizeEnd }: { c: LayoutColumn; width: (c: LayoutColumn, th: HTMLElement | null) => number; onResize: (c: LayoutColumn, th: HTMLElement, px: number) => number; onResizeEnd: (c: LayoutColumn, px: number) => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: c.key, disabled: c.pinned === true });
  const th = useRef<HTMLTableCellElement | null>(null);
  const drag = useRef<{ x: number; start: number; now: number } | null>(null);
  const sorted = c.sorted;
  const right = c.align === "right";

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!th.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const start = width(c, th.current);
    drag.current = { x: e.clientX, start, now: start };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !th.current) return;
    d.now = onResize(c, th.current, d.start + e.clientX - d.x);
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && d.now !== d.start) onResizeEnd(c, d.now);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = onResize(c, th.current as HTMLElement, width(c, th.current) + (e.key === "ArrowRight" ? STEP : -STEP));
    onResizeEnd(c, next);
  };

  const label = (
    <span className="truncate">{c.header}</span>
  );
  return (
    <th
      ref={(el) => {
        th.current = el;
        setNodeRef(el);
      }}
      scope="col"
      aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none"}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cx(
        "relative overflow-hidden whitespace-nowrap border-b border-line px-2 py-[7px] text-secondary font-medium text-muted first:pl-[18px] last:pr-[18px]",
        right ? "text-right" : "text-left",
        isDragging && "z-10 bg-raised opacity-80",
      )}
    >
      <span className={cx("flex max-w-full items-center gap-1", right && "flex-row-reverse")}>
        {c.pinned ? null : <Grip label={c.header} setRef={setActivatorNodeRef} attributes={attributes} listeners={listeners} />}
        {c.sortHref ? (
          <Link href={c.sortHref} scroll={false} className={cx("inline-flex min-w-0 items-center gap-1 rounded-small hover:text-text", sorted && "text-text")}>
            {label}
            {sorted ? <Icon name="chevron-down" className={cx("size-3", sorted === "asc" && "rotate-180")} /> : null}
          </Link>
        ) : (
          label
        )}
      </span>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${c.header}`}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        className="absolute inset-y-0 right-0 w-1.5 cursor-col-resize touch-none hover:bg-line focus-visible:bg-line"
      />
    </th>
  );
}

/**
 * The header row while the board is being edited: each cell can be dragged to a new place (its grip) and resized
 * (its right edge, by pointer or ArrowLeft / ArrowRight). A change is saved once, as the same prefs the Columns
 * menu saves, and the page refreshes. Sort links still work: a drag needs 4px of movement.
 */
export function LayoutHeader({ tableKey, columns, fullOrder, hidden, widths, lead }: { tableKey: string; columns: LayoutColumn[]; fullOrder: string[]; hidden: string[]; widths: Record<string, number>; lead?: ReactNode }) {
  const router = useRouter();
  const [cols, setCols] = useState(columns);
  const [seen, setSeen] = useState(columns);
  const [failed, setFailed] = useState(false);
  const [, startTransition] = useTransition();
  const live = useRef<Record<string, number>>({ ...widths });
  if (seen !== columns) {
    setSeen(columns);
    setCols(columns);
  }
  // Fresh saved widths from the server replace the ones being dragged (a ref may not change during render).
  useEffect(() => {
    live.current = { ...widths };
  }, [widths]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  const persist = (order: string[], nextWidths: Record<string, number>, revert: () => void) => {
    setFailed(false);
    startTransition(async () => {
      let ok = false;
      try {
        ok = (await saveTablePrefs(tableKey, { order, hidden, widths: nextWidths })).ok;
      } catch {
        ok = false;
      }
      if (ok) router.refresh();
      else {
        revert();
        setFailed(true);
      }
    });
  };

  const currentWidth = (c: LayoutColumn, th: HTMLElement | null) => live.current[c.key] ?? c.width ?? (th?.offsetWidth || 120);
  // The width shows at once on the table's <col>; nothing is saved until the drag ends.
  const resize = (c: LayoutColumn, th: HTMLElement, px: number) => {
    const w = clampWidth(px);
    live.current[c.key] = w;
    const col = th.closest("table")?.querySelectorAll("col")[(th as HTMLTableCellElement).cellIndex];
    if (col) (col as HTMLElement).style.width = `${w}px`;
    return w;
  };
  const resizeEnd = (c: LayoutColumn, px: number) => {
    const before = widths[c.key];
    persist(fullOrder, { ...widths, ...live.current, [c.key]: px }, () => {
      if (before === undefined) delete live.current[c.key];
      else live.current[c.key] = before;
    });
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const target = cols.find((c) => c.key === over.id);
    if (!target || target.pinned) return;
    const visible = moveKey(cols.map((c) => c.key), String(active.id), String(over.id));
    const before = cols;
    setCols(visible.map((k) => cols.find((c) => c.key === k)!));
    persist(mergeVisibleOrder(fullOrder, visible), { ...widths, ...live.current }, () => setCols(before));
  };

  return (
    <thead>
      <tr>
        {lead ? (
          <th scope="col" className="border-b border-line py-[7px] pl-[18px] text-left">
            {lead}
          </th>
        ) : null}
        <DndContext accessibility={dndAccessibility()} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={cols.map((c) => c.key)} strategy={horizontalListSortingStrategy}>
            {cols.map((c) => (
              <HeaderCell key={c.key} c={c} width={currentWidth} onResize={resize} onResizeEnd={resizeEnd} />
            ))}
          </SortableContext>
        </DndContext>
        {failed ? (
          <th role="alert" className="sr-only">
            Could not save column settings.
          </th>
        ) : null}
      </tr>
    </thead>
  );
}
