"use server";

import { ActionError } from "@/lib/actions/action-error";
import { requireSession } from "@/lib/auth/guards";
import { isTableKey, parseCollapsed, parseColumnPrefs, parseTableSettings, type TableSettings } from "@/lib/grid/prefs";
import { parsePageSize } from "@/lib/grid/query";
import type { ColumnPrefs } from "@/lib/grid/types";
import { createClient } from "@/lib/supabase/server";

/**
 * Saves the caller's column order, visibility and widths for one table in the
 * active room. A personal preference: guarded by requireSession and not audited
 * (AGENTS.md). With no active room there is nowhere to keep it: a no-op that reports ok.
 * A database failure is logged and reported as `{ ok: false }` for the UI to show.
 */
export async function saveTablePrefs(tableKey: string, prefs: ColumnPrefs): Promise<{ ok: boolean }> {
  const s = await requireSession();
  const parsed = parseColumnPrefs(prefs);
  if (!isTableKey(tableKey) || !parsed) throw new ActionError("invalid_input");
  if (!s.organization) return { ok: true };

  const supabase = await createClient();
  const where = { user_id: s.userId, organization_id: s.organization.id, table_key: tableKey };
  // Not upsert: the column grants allow updating only table_key and columns.
  for (let attempt = 0; attempt < 2; attempt++) {
    const upd = await supabase.from("user_table_prefs").update({ columns: parsed }).match(where).select("id");
    if (upd.error) {
      console.error("[grid] prefs update failed:", upd.error.message);
      return { ok: false };
    }
    if (upd.data && upd.data.length > 0) return { ok: true };
    const ins = await supabase.from("user_table_prefs").insert({ ...where, columns: parsed });
    if (!ins.error) return { ok: true };
    console.error("[grid] prefs insert failed:", ins.error.message);
    // 23505: another request inserted the row first; update it on the next pass.
    if (ins.error.code !== "23505") return { ok: false };
  }
  return { ok: false };
}

/**
 * Saves the caller's page size and collapsed card sections for one table in the
 * active room (spec 2026-12-01, B3), merged into the row's stored settings. A
 * personal preference: requireSession, no audit. Without a row it inserts one
 * with no column prefs (`columns: []`, read as "no prefs").
 */
export async function saveTableSettings(tableKey: string, patch: Partial<TableSettings>): Promise<{ ok: boolean }> {
  const s = await requireSession();
  if (!isTableKey(tableKey) || typeof patch !== "object" || patch === null) throw new ActionError("invalid_input");
  if (patch.pageSize !== undefined && parsePageSize(patch.pageSize) !== patch.pageSize) throw new ActionError("invalid_input");
  const collapsed = patch.collapsed === undefined ? undefined : parseCollapsed(patch.collapsed);
  if (collapsed === null) throw new ActionError("invalid_input");
  if (!s.organization) return { ok: true };

  const supabase = await createClient();
  const where = { user_id: s.userId, organization_id: s.organization.id, table_key: tableKey };
  for (let attempt = 0; attempt < 2; attempt++) {
    const cur = await supabase.from("user_table_prefs").select("settings").match(where).maybeSingle();
    if (cur.error) {
      console.error("[grid] settings read failed:", cur.error.message);
      return { ok: false };
    }
    const next = { ...parseTableSettings(cur.data?.settings), ...(patch.pageSize !== undefined ? { pageSize: patch.pageSize } : {}), ...(collapsed !== undefined ? { collapsed } : {}) };
    if (cur.data) {
      const upd = await supabase.from("user_table_prefs").update({ settings: next }).match(where).select("id");
      if (upd.error) {
        console.error("[grid] settings update failed:", upd.error.message);
        return { ok: false };
      }
      if (upd.data && upd.data.length > 0) return { ok: true };
      continue;
    }
    const ins = await supabase.from("user_table_prefs").insert({ ...where, columns: [], settings: next });
    if (!ins.error) return { ok: true };
    console.error("[grid] settings insert failed:", ins.error.message);
    if (ins.error.code !== "23505") return { ok: false };
  }
  return { ok: false };
}
