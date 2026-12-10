"use client";

import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useDndContext, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type MouseEvent, type ReactNode } from "react";
import { dndAccessibility } from "@/components/grid/dnd-accessibility";
import { Button } from "@/components/ui/button";
import { saveTablePrefs, saveTableSettings } from "@/lib/actions/table-prefs";
import { arrangeSections, toggleKey } from "@/lib/cards/sections";
import { moveKey } from "@/lib/grid/layout";
import type { ColumnPrefs } from "@/lib/grid/types";

// Heading contract: a block's node renders its heading as an h3 inside a section (as DetailSection does).
// Clicking that heading toggles the block. A block whose node renders no h3 is hidden by the wrapper.
type Block = { key: string; title: string; node: ReactNode };

const HEADING = "m-0 mb-1.5 text-label font-normal uppercase tracking-[.07em] text-muted";
const ICON_BUTTON = "rounded-small p-0.5 text-muted hover:bg-hover hover:text-text";
// An icon-only control is at least 44x44 on a phone (docs/mobile.md): the button grows to max-md:size-11 and
// centres its icon. The block wrapper reserves room for the chevron in the heading row.
const PHONE_TARGET = "max-md:grid max-md:size-11 max-md:place-items-center";
const ROW_BUTTON = `${ICON_BUTTON} ${PHONE_TARGET}`;
const CHEVRON_BUTTON = `${ICON_BUTTON} ${PHONE_TARGET}`;

function Chevron({ open }: { open: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={`size-3.5 transition-transform ${open ? "" : "-rotate-90"}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function Eye({ off }: { off: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
      {off ? <path d="m4 4 16 16" /> : null}
    </svg>
  );
}

function LayoutRow({ block, hidden, onToggle }: { block: Block; hidden: boolean; onToggle: () => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: block.key });
  return (
    <li
      ref={setNodeRef}
      data-section-row={block.key}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-1.5 rounded-small border border-line px-1.5 py-1 ${isDragging ? "relative z-10 bg-raised opacity-80" : "bg-panel"}`}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        data-drag-handle={block.key}
        aria-label={`Drag ${block.title}`}
        className={`cursor-grab touch-none active:cursor-grabbing ${ROW_BUTTON}`}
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
      <span className={`min-w-0 flex-1 truncate ${hidden ? "text-muted line-through" : "text-text"}`}>{block.title}</span>
      {block.node == null ? <span className="text-label text-muted">(empty here)</span> : null}
      <button type="button" aria-label={`${hidden ? "Show" : "Hide"} ${block.title}`} onClick={onToggle} className={ROW_BUTTON}>
        <Eye off={hidden} />
      </button>
    </li>
  );
}

// While a row is dragged, Escape only cancels the drag. The card's panel closes on Escape from a document
// listener added at mount, so it runs before the one dnd-kit adds at drag start; this window capture listener
// runs first and marks the key as handled, which the panel's listener respects. The drag state comes from
// dnd-kit itself, so leaving layout mode mid-drag cannot leave it stuck.
function EscapeGuard() {
  const dragActive = useDndContext().active != null;
  useEffect(() => {
    if (!dragActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dragActive]);
  return null;
}

function LayoutActions({ pending, onDone, onReset }: { pending: boolean; onDone: () => void; onReset: () => void }) {
  const dragActive = useDndContext().active != null;
  const busy = pending || dragActive;
  return (
    <div className="flex gap-2">
      <Button variant="primary" size="sm" onClick={onDone} disabled={busy}>
        Done
      </Button>
      <Button size="sm" onClick={onReset} disabled={busy}>
        Reset
      </Button>
    </div>
  );
}

/**
 * The sections of a side card, in this person's arrangement (spec: card sections per person). Normal mode:
 * hidden sections are left out, and a section collapses by its heading or chevron (saved at once, in the
 * background). Layout mode ("Customize"): a list of titles to drag (mouse or keyboard) and show or hide.
 */
export function CardSections({ cardKey, blocks, prefs, collapsed }: { cardKey: string; blocks: Block[]; prefs: ColumnPrefs | null; collapsed: string[] }) {
  const router = useRouter();
  const [applied, setApplied] = useState(prefs);
  const [shownPrefs, setShownPrefs] = useState(prefs);
  const [folded, setFolded] = useState(collapsed);
  const [shownCollapsed, setShownCollapsed] = useState(collapsed);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<{ order: string[]; hidden: string[] }>({ order: [], hidden: [] });
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();

  // Props changed (after the refresh, or another navigation): take the server's truth.
  if (shownPrefs !== prefs) {
    setShownPrefs(prefs);
    setApplied(prefs);
  }
  if (shownCollapsed !== collapsed) {
    setShownCollapsed(collapsed);
    setFolded(collapsed);
  }

  const arranged = arrangeSections(blocks, applied);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  const toggleFold = (key: string) => {
    const next = toggleKey(folded, key);
    setFolded(next);
    // A personal view preference: a failed save leaves the section as clicked, with no alert.
    saveTableSettings(cardKey, { collapsed: next }).catch(() => {});
  };
  // Only an h3 inside this block's own DOM toggles it. Content rendered through a React portal elsewhere in the
  // page bubbles the click here through React but is outside this DOM subtree, so it does not toggle.
  const onHeadingClick = (key: string) => (e: MouseEvent<HTMLElement>) => {
    const h = (e.target as Element).closest("h3");
    if (h && e.currentTarget.contains(h)) toggleFold(key);
  };

  const startEditing = () => {
    setDraft({ order: arranged.map((a) => a.block.key), hidden: arranged.filter((a) => a.hidden).map((a) => a.block.key) });
    setFailed(false);
    setEditing(true);
  };
  const save = (prefsToSave: ColumnPrefs) => {
    setFailed(false);
    startTransition(async () => {
      let ok = false;
      try {
        ok = (await saveTablePrefs(cardKey, prefsToSave)).ok;
      } catch {
        ok = false;
      }
      if (ok) {
        setApplied(prefsToSave.order.length === 0 && prefsToSave.hidden.length === 0 ? null : prefsToSave);
        setEditing(false);
        router.refresh();
      } else setFailed(true);
    });
  };
  const done = () => save({ order: draft.order, hidden: draft.hidden, widths: {} });
  const reset = () => save({ order: [], hidden: [], widths: {} });

  const keepFocus = (id: string) => document.querySelector<HTMLElement>(`[data-drag-handle="${id}"]`)?.focus();
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    keepFocus(String(active.id));
    if (!over || active.id === over.id) return;
    setDraft((d) => ({ ...d, order: moveKey(d.order, String(active.id), String(over.id)) }));
  };

  if (editing) {
    const byKey = new Map(blocks.map((b) => [b.key, b]));
    const rows = draft.order.map((k) => byKey.get(k)).filter((b): b is Block => b !== undefined);
    return (
      <div className="flex flex-col gap-2">
        <DndContext
          accessibility={dndAccessibility((id) => byKey.get(String(id))?.title ?? "")}
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragMove={({ active }) => keepFocus(String(active.id))}
          onDragEnd={onDragEnd}
          onDragCancel={({ active }) => keepFocus(String(active.id))}
        >
          <EscapeGuard />
          <SortableContext items={draft.order} strategy={verticalListSortingStrategy}>
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {rows.map((b) => (
                <LayoutRow key={b.key} block={b} hidden={draft.hidden.includes(b.key)} onToggle={() => setDraft((d) => ({ ...d, hidden: toggleKey(d.hidden, b.key) }))} />
              ))}
            </ul>
          </SortableContext>
          {failed ? (
            <p role="alert" className="m-0 text-bad">
              Could not save the layout
            </p>
          ) : null}
          <LayoutActions pending={pending} onDone={done} onReset={reset} />
        </DndContext>
      </div>
    );
  }

  return (
    <>
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" onClick={startEditing}>
          Customize
        </Button>
      </div>
      {arranged.map(({ block, hidden }) => {
        if (hidden || block.node == null) return null;
        const open = !folded.includes(block.key);
        return (
          // A column with the panel's gap, for blocks of several sections; a block whose section renders
          // nothing (no rights, no rows) has no heading and is hidden, chevron and all.
          <div key={block.key} className="relative flex flex-col gap-[13px] [&:not(:has(h3))]:hidden [&_h3]:cursor-pointer max-md:[&_section>h3]:min-h-11 max-md:[&_section>h3]:content-center max-md:[&_section>h3]:pr-11" onClick={onHeadingClick(block.key)}>
            {open ? (
              block.node
            ) : (
              <section>
                <h3 className={HEADING}>{block.title}</h3>
              </section>
            )}
            <button
              type="button"
              aria-expanded={open}
              aria-label={`${open ? "Collapse" : "Expand"} ${block.title}`}
              onClick={(e) => {
                e.stopPropagation();
                toggleFold(block.key);
              }}
              className={`absolute right-0 top-0 ${CHEVRON_BUTTON}`}
            >
              <Chevron open={open} />
            </button>
          </div>
        );
      })}
    </>
  );
}
