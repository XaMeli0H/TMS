"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

interface Selection {
  ids: string[];
  set: (ids: string[]) => void;
}

const SelectionContext = createContext<Selection | null>(null);

/**
 * Row selection of one grid page (dispatchers Task 6): the checked row ids, kept
 * to the rows on screen (a new page or filter drops the ones that left).
 * `onSelectionChange` is for client callers; a server page reads the ids
 * through useGridSelection in its bar.
 */
export function GridSelection({ rowIds, onSelectionChange, children }: { rowIds: string[]; onSelectionChange?: (ids: string[]) => void; children: ReactNode }) {
  const [ids, setIds] = useState<string[]>([]);
  const notify = useRef(onSelectionChange);
  useEffect(() => {
    notify.current = onSelectionChange;
  });
  const set = useCallback((next: string[]) => {
    setIds(next);
    notify.current?.(next);
  }, []);
  const key = rowIds.join(",");
  useEffect(() => {
    const onPage = new Set(key.split(","));
    setIds((cur) => {
      const kept = cur.filter((id) => onPage.has(id));
      if (kept.length === cur.length) return cur;
      notify.current?.(kept);
      return kept;
    });
  }, [key]);
  const value = useMemo(() => ({ ids, set }), [ids, set]);
  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

/** The checked ids in page order, and a way to clear them (after a bulk action). */
export function useGridSelection(): { ids: string[]; clear: () => void } {
  const s = useContext(SelectionContext);
  return { ids: s?.ids ?? [], clear: () => s?.set([]) };
}

const BOX = "size-3.5 flex-none cursor-pointer accent-[var(--btn-bg)] max-md:size-5";

export function RowCheck({ id, label, order }: { id: string; label: string; order: string[] }) {
  const s = useContext(SelectionContext);
  const on = !!s?.ids.includes(id);
  return (
    <input
      type="checkbox"
      aria-label={`Select ${label}`}
      className={BOX}
      checked={on}
      onChange={(e) => s?.set(order.filter((x) => (x === id ? e.target.checked : s.ids.includes(x))))}
    />
  );
}

export function PageCheck({ ids }: { ids: string[] }) {
  const s = useContext(SelectionContext);
  const count = s?.ids.length ?? 0;
  const all = ids.length > 0 && count === ids.length;
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = count > 0 && !all;
  });
  return <input ref={ref} type="checkbox" aria-label="Select all on this page" className={BOX} checked={all} onChange={() => s?.set(all ? [] : ids)} />;
}

/** The bulk actions line: shown only while rows are checked. */
export function SelectionBar({ children }: { children: ReactNode }) {
  const { ids, clear } = useGridSelection();
  if (ids.length === 0) return null;
  return (
    <div role="toolbar" aria-label="Selected rows" className="flex items-center gap-3 border-b border-line bg-sel px-[18px] py-2">
      <span className="font-semibold">{`${ids.length} selected`}</span>
      {children}
      <Button type="button" variant="ghost" onClick={clear}>
        Clear
      </Button>
    </div>
  );
}
