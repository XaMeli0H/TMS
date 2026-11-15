"use server";

import { ActionError } from "@/lib/actions/action-error";
import { requireSession } from "@/lib/auth/guards";
import { isTableKey, parseColumnPrefs } from "@/lib/grid/prefs";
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
