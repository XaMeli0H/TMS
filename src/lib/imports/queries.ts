import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { ImportRun } from "@/types/database";
import type { ImportSection } from "./sections";

// Reads of the Import History screen (Phase 12) through the user's client:
// RLS shows a run only to members with the edit right of its section; every
// read is bound to the active room as well, and paged with an explicit order.

/** Runs per page of History. */
export const RUNS_PAGE = 50;

export type RunListRow = Pick<
  ImportRun,
  "id" | "section" | "status" | "file_name" | "file_removed_at" | "row_count" | "created_by_name" | "applied_at" | "result_counts" | "undone_at" | "undo_result" | "created_at"
>;

/** Applied (and undone) runs of the room in `sections`, newest first: page `page` (from 1) and the total. */
export async function listImportRuns(organizationId: string, sections: readonly ImportSection[], page: number): Promise<{ rows: RunListRow[]; total: number }> {
  if (sections.length === 0) return { rows: [], total: 0 };
  const supabase = await createClient();
  const from = (Math.max(1, page) - 1) * RUNS_PAGE;
  const { data, error, count } = await supabase
    .from("import_runs")
    .select("id, section, status, file_name, file_removed_at, row_count, created_by_name, applied_at, result_counts, undone_at, undo_result, created_at", { count: "exact" })
    .eq("organization_id", organizationId)
    .in("section", sections as ImportSection[])
    .in("status", ["applied", "undone"])
    .order("created_at", { ascending: false })
    .order("id")
    .range(from, from + RUNS_PAGE - 1);
  if (error) throw new Error(`[imports] history read failed: ${error.code} ${error.message}`);
  return { rows: (data ?? []) as RunListRow[], total: count ?? 0 };
}

/** One run of the room, as RLS shows it to this user (null when not visible). */
export async function getVisibleRun(organizationId: string, runId: string): Promise<Pick<ImportRun, "id" | "section" | "file_path" | "file_name" | "file_removed_at"> | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("import_runs").select("id, section, file_path, file_name, file_removed_at").eq("organization_id", organizationId).eq("id", runId).maybeSingle();
  if (error) console.error("[imports] run read failed:", error.code, error.message);
  return (data as Pick<ImportRun, "id" | "section" | "file_path" | "file_name" | "file_removed_at"> | null) ?? null;
}
