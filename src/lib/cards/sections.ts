import type { ReactNode } from "react";
import type { ColumnPrefs } from "@/lib/grid/types";

// Pure: the card section arrangement (the client CardSections and the server cards import it).

/** user_table_prefs keys of the three side cards. */
export const CARD_KEYS = { truck: "card-truck", trailer: "card-trailer", driver: "card-driver" } as const;

/** One section of a side card: a stable key, the title shown in layout mode, and its content. */
export type CardBlock = { key: string; title: string; node: ReactNode };

/** The blocks in the saved order (unknown keys dropped, new blocks appended) with their hidden flag. */
export function arrangeSections<T extends { key: string }>(blocks: T[], prefs: ColumnPrefs | null): { block: T; hidden: boolean }[] {
  const byKey = new Map(blocks.map((b) => [b.key, b]));
  const ordered: T[] = [];
  for (const k of prefs?.order ?? []) {
    const b = byKey.get(k);
    if (b) {
      ordered.push(b);
      byKey.delete(k);
    }
  }
  for (const b of blocks) if (byKey.has(b.key)) ordered.push(b);
  const hidden = new Set(prefs?.hidden ?? []);
  return ordered.map((block) => ({ block, hidden: hidden.has(block.key) }));
}

/** The list without the key when it is there, else with it appended. */
export function toggleKey(list: string[], key: string): string[] {
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}
