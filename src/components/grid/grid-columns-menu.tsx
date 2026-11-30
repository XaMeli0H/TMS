"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Menu, MENU_ITEM } from "@/components/shell/menu";
import { Checkbox } from "@/components/ui/checkbox";
import { Icon } from "@/components/ui/icon";
import { saveTablePrefs } from "@/lib/actions/table-prefs";
import type { ColumnPrefs } from "@/lib/grid/types";

export interface ColumnChoice {
  key: string;
  header: string;
  hideable: boolean;
  pinned?: boolean;
  visible: boolean;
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
  const move = (i: number, by: -1 | 1) => {
    const j = i + by;
    if (j < 0 || j >= items.length || items[i].pinned || items[j].pinned) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    save(next, prefsOf(next));
  };
  const reset = () => {
    // Empty prefs: the declared order, and each column's own default visibility.
    save(defaults, { order: [], hidden: [], widths: {} });
  };

  return (
    <Menu label="Columns" placement="down" align="end" triggerClassName="rounded-small px-1 text-muted hover:text-text" trigger={<span>Columns</span>}>
      <ul className="m-0 flex list-none flex-col gap-px p-0">
        {items.map((c, i) => (
          <li key={c.key} className="flex items-center gap-1 px-1.5 py-0.5">
            <Checkbox label={c.header} checked={c.visible} disabled={!c.hideable} onChange={() => toggle(c.key)} className="min-w-0 flex-1 truncate" />
            <button type="button" aria-label={`Move ${c.header} up`} disabled={i === 0 || c.pinned || items[i - 1].pinned} onClick={(e) => { e.stopPropagation(); move(i, -1); }} className="rounded-small p-0.5 text-muted hover:bg-hover hover:text-text">
              <Icon name="chevron-down" className="size-3 rotate-180" />
            </button>
            <button type="button" aria-label={`Move ${c.header} down`} disabled={i === items.length - 1 || c.pinned} onClick={(e) => { e.stopPropagation(); move(i, 1); }} className="rounded-small p-0.5 text-muted hover:bg-hover hover:text-text">
              <Icon name="chevron-down" className="size-3" />
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={(e) => { e.stopPropagation(); reset(); }} className={MENU_ITEM}>
        Reset to default
      </button>
      {failed ? <p role="alert" className="m-0 px-2.5 py-1 text-bad">Could not save column settings.</p> : null}
    </Menu>
  );
}
