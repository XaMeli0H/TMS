import "server-only";
import { getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { ColumnDef, ColumnPrefs } from "./types";

// Per-user column preferences (order, hidden, widths), stored in user_table_prefs.columns.

const MAX_KEYS = 100;
const MAX_KEY_LENGTH = 64;
export const MIN_WIDTH = 40;
export const MAX_WIDTH = 1000;
const TABLE_KEY_RE = /^[a-z][a-z0-9_-]{0,39}$/;

export function isTableKey(v: unknown): v is string {
  return typeof v === "string" && TABLE_KEY_RE.test(v);
}

function keyList(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > MAX_KEYS) return null;
  if (!v.every((k) => typeof k === "string" && k.length > 0 && k.length <= MAX_KEY_LENGTH)) return null;
  return v;
}

/** Validates untrusted prefs (a posted body or a stored value); null when anything is off. */
export function parseColumnPrefs(v: unknown): ColumnPrefs | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const order = keyList(o.order);
  const hidden = keyList(o.hidden);
  const rawWidths = o.widths;
  if (!order || !hidden || typeof rawWidths !== "object" || rawWidths === null || Array.isArray(rawWidths)) return null;
  const entries = Object.entries(rawWidths);
  if (entries.length > MAX_KEYS) return null;
  const widths: Record<string, number> = {};
  for (const [k, w] of entries) {
    if (k === "__proto__" || k.length === 0 || k.length > MAX_KEY_LENGTH) return null;
    if (typeof w !== "number" || !Number.isFinite(w) || w < MIN_WIDTH || w > MAX_WIDTH) return null;
    widths[k] = Math.round(w);
  }
  return { order: [...order], hidden: [...hidden], widths };
}

/** All columns in the user's order with their widths applied; unknown keys ignored, new columns appended. */
export function orderColumns<Row>(columns: ColumnDef<Row>[], prefs: ColumnPrefs | null): ColumnDef<Row>[] {
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const ordered: ColumnDef<Row>[] = [];
  for (const k of prefs?.order ?? []) {
    const c = byKey.get(k);
    if (c) {
      ordered.push(c);
      byKey.delete(k);
    }
  }
  for (const c of columns) if (byKey.has(c.key)) ordered.push(c);
  // A pinned column keeps the front whatever the saved order says.
  const front = [...ordered.filter((c) => c.pinned), ...ordered.filter((c) => !c.pinned)];
  return front.map((c) => {
    const w = prefs?.widths[c.key];
    return w ? { ...c, width: w } : c;
  });
}

/** Is the column hidden for these prefs? Never for a non-hideable column. */
export function isHidden<Row>(c: ColumnDef<Row>, prefs: ColumnPrefs | null): boolean {
  if (c.hideable === false) return false;
  if (!prefs) return c.defaultHidden === true;
  if (prefs.hidden.includes(c.key)) return true;
  return !prefs.order.includes(c.key) && c.defaultHidden === true;
}

/** The visible columns, in order. */
export function applyColumnPrefs<Row>(columns: ColumnDef<Row>[], prefs: ColumnPrefs | null): ColumnDef<Row>[] {
  return orderColumns(columns, prefs).filter((c) => !isHidden(c, prefs));
}

/** The user's saved prefs for a table in the active room; null without a room, a row or a valid value. */
export async function loadTablePrefs(tableKey: string): Promise<ColumnPrefs | null> {
  if (!isTableKey(tableKey)) return null;
  const s = await getSessionContext();
  if (!s?.organization) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("user_table_prefs")
    .select("columns")
    .eq("user_id", s.userId)
    .eq("organization_id", s.organization.id)
    .eq("table_key", tableKey)
    .maybeSingle();
  if (error) {
    console.error("[grid] prefs load failed:", error.message);
    return null;
  }
  return data ? parseColumnPrefs(data.columns) : null;
}
