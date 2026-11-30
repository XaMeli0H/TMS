import "server-only";
import type { MutationCtx } from "@/lib/masterdata/mutate";
import { recordColumns, SECTION_DEFS } from "./fields";
import type { StoredRecord } from "./match";
import type { MasterSection } from "./sections";

// The reads of Import (Phase 12) through the user's client (RLS applies),
// always bound to the session's room and read in pages with an explicit
// order (growing tables). The table is the section's: one generic reader,
// listed in DYNAMIC_ALLOW of src/lib/qa/room-scope.test.ts with its own test
// (records.test.ts) proving the room filter.

/** Rows per page. */
export const PAGE = 1000;
/** A ceiling on what one import compares against (well above any carrier's fleet or customer list). */
export const MAX_RECORDS = 50_000;

/**
 * Every record of `section` in the room (archived ones too unless `liveOnly`),
 * with the form's columns and the pickers' option columns (0032), ordered by
 * the section's first column, then id.
 * Throws on a failed read (the action answers save_failed) or past MAX_RECORDS.
 */
export async function readSectionRecords(c: MutationCtx, section: MasterSection, opts: { liveOnly?: boolean } = {}): Promise<StoredRecord[]> {
  const def = SECTION_DEFS[section];
  const columns = ["id", "archived_at", "updated_at", ...recordColumns(def)].join(", ");
  const first = def.fields[0].key;
  const out: StoredRecord[] = [];
  for (let from = 0; from < MAX_RECORDS; from += PAGE) {
    let q = c.supabase.from(def.table.table).select(columns).eq("organization_id", c.organizationId);
    if (opts.liveOnly) q = q.is("archived_at", null);
    const { data, error } = await q.order(first).order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(`[imports] read ${def.table.table} failed: ${error.code} ${error.message}`);
    const rows = (data ?? []) as unknown as StoredRecord[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
  throw new Error(`[imports] ${def.table.table}: more than ${MAX_RECORDS} records`);
}

/** id, updated_at and archived_at of the records `ids` of `section` in the room (missing ones are left out). */
export async function readRecordStates(c: MutationCtx, section: MasterSection, ids: readonly string[]): Promise<{ id: string; updated_at: string; archived_at: string | null }[]> {
  const def = SECTION_DEFS[section];
  const out: { id: string; updated_at: string; archived_at: string | null }[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data, error } = await c.supabase.from(def.table.table).select("id, updated_at, archived_at").eq("organization_id", c.organizationId).in("id", chunk).order("id");
    if (error) throw new Error(`[imports] read ${def.table.table} states failed: ${error.code} ${error.message}`);
    out.push(...((data ?? []) as { id: string; updated_at: string; archived_at: string | null }[]));
  }
  return out;
}
