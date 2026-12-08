"use client";

import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { horizontalListSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { dndAccessibility } from "@/components/grid/dnd-accessibility";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { saveTablePrefs } from "@/lib/actions/table-prefs";
import { clampWidth, MAX_WIDTH, mergeVisibleOrder, MIN_WIDTH, moveKey } from "@/lib/grid/layout";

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
/** How long the arrow keys rest before the width is saved. */
const KEY_SAVE_DELAY = 400;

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

function HeaderCell({ c, width, onResize, onResizeEnd }: { c: LayoutColumn; width: (c: LayoutColumn, th: HTMLElement | null) => number; onResize: (c: LayoutColumn, th: HTMLElement, px: number) => number; onResizeEnd: (c: LayoutColumn, th: HTMLElement, px: number, onRevert: (width: number | undefined) => void) => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: c.key, disabled: c.pinned === true });
  const th = useRef<HTMLTableCellElement | null>(null);
  const drag = useRef<{ x: number; start: number; now: number } | null>(null);
  // The width the separator reports: the declared one until this cell is resized.
  const [now, setNow] = useState(c.width);
  const [seenWidth, setSeenWidth] = useState(c.width);
  if (seenWidth !== c.width) {
    setSeenWidth(c.width);
    setNow(c.width);
  }
  // The keyboard's width waiting to be saved (the arrows save once, after the presses stop).
  const keyed = useRef<{ th: HTMLElement; px: number } | null>(null);
  const keyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [waiting, setWaiting] = useState(false);
  const latest = useRef({ c, onResizeEnd });
  useEffect(() => {
    latest.current = { c, onResizeEnd };
  });
  const flushKeyed = () => {
    if (keyTimer.current !== null) clearTimeout(keyTimer.current);
    keyTimer.current = null;
    setWaiting(false);
    const k = keyed.current;
    keyed.current = null;
    if (k) latest.current.onResizeEnd(latest.current.c, k.th, k.px, setNow);
  };
  const flushRef = useRef(flushKeyed);
  useEffect(() => {
    flushRef.current = flushKeyed;
  });
  useEffect(() => () => flushRef.current(), []);
  // A reload, a closed tab or a typed address unloads the page without unmounting the header or blurring the handle,
  // so a waiting width is also sent when the page goes. Best effort only: the save is a server action fetch that the
  // browser may cut off while the page unloads, and a save queued behind another server action never leaves at all.
  // beforeunload comes while the old page still runs; pagehide is the last chance where beforeunload never comes.
  // Listened to only while a width waits: a beforeunload listener can keep the page out of the back-forward cache.
  useEffect(() => {
    if (!waiting) return;
    const leave = () => flushRef.current();
    window.addEventListener("beforeunload", leave);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("pagehide", leave);
    };
  }, [waiting]);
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
    setNow(d.now);
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && d.now !== d.start && th.current) onResizeEnd(c, th.current, d.now, setNow);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = onResize(c, th.current as HTMLElement, width(c, th.current) + (e.key === "ArrowRight" ? STEP : -STEP));
    setNow(next);
    keyed.current = { th: th.current as HTMLElement, px: next };
    setWaiting(true);
    if (keyTimer.current !== null) clearTimeout(keyTimer.current);
    keyTimer.current = setTimeout(flushKeyed, KEY_SAVE_DELAY);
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
      // The header's name is its text alone: a screen reader reads it with every cell of the column, and the grip and
      // the resize handle inside the cell keep their own names ("Drag Status", "Resize Status").
      aria-label={c.header}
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
        aria-valuenow={now}
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={MAX_WIDTH}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        onBlur={flushKeyed}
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
  // Saves still on their way: a refresh that lands meanwhile carries an older width and must not undo a later step.
  const pending = useRef(0);
  const dndId = useId();
  if (seen !== columns) {
    setSeen(columns);
    setCols(columns);
  }
  // Fresh saved widths from the server replace the ones being dragged (a ref may not change during render).
  useEffect(() => {
    if (pending.current === 0) live.current = { ...widths };
  }, [widths]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  const persist = (order: string[], nextWidths: Record<string, number>, revert: () => void) => {
    setFailed(false);
    pending.current += 1;
    startTransition(async () => {
      let ok = false;
      try {
        ok = (await saveTablePrefs(tableKey, { order, hidden, widths: nextWidths })).ok;
      } catch {
        ok = false;
      }
      pending.current -= 1;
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
  const resizeEnd = (c: LayoutColumn, th: HTMLElement, px: number, onRevert: (width: number | undefined) => void) => {
    const before = widths[c.key];
    persist(fullOrder, { ...widths, ...live.current, [c.key]: px }, () => {
      if (before === undefined) delete live.current[c.key];
      else live.current[c.key] = before;
      const col = th.closest("table")?.querySelectorAll("col")[(th as HTMLTableCellElement).cellIndex];
      if (col) (col as HTMLElement).style.width = before ?? c.width ? `${before ?? c.width}px` : "";
      onRevert(before ?? c.width);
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
        <DndContext id={dndId} accessibility={dndAccessibility((id) => cols.find((c) => c.key === id)?.header ?? "")} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={cols.map((c) => c.key)} strategy={horizontalListSortingStrategy}>
            {cols.map((c) => (
              <HeaderCell key={c.key} c={c} width={currentWidth} onResize={resize} onResizeEnd={resizeEnd} />
            ))}
          </SortableContext>
        </DndContext>
      </tr>
      {failed ? (
        <tr>
          <td colSpan={99} role="alert" className="px-[18px] py-2 text-sm font-normal text-bad">
            Could not save column settings.{" "}
            <button type="button" className="text-muted hover:text-text" onClick={() => setFailed(false)}>
              Dismiss
            </button>
          </td>
        </tr>
      ) : null}
    </thead>
  );
}
