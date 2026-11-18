import "server-only";
import type { HistoryLoad, HistoryRefs } from "@/lib/imports/history";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";

// The service-key side of Import › Loads (history) (migration 0031,
// docs/superpowers/specs/2026-11-18-import-load-history-design.md). Every
// function runs after the calling action's guard (assertModule("loads",
// "edit"), src/lib/actions/imports.ts), takes the session's room and the
// person, and works on that room only: each read filters organization_id,
// and the two database functions check the person's right and the run
// themselves. Allowed to import createAdminClient by AGENTS.md
// (src/lib/documents/).
//
// Why the service key: the file is matched against the room's customers,
// drivers, trucks and trailers, which a loads editor may not read by RLS
// (the load form shows them through owner-rights options for the same
// reason); and history is written by import_load_history, which no client
// may call, so the crew rules of client writes never judge the past.

/**
 * Rows per call of import_load_history (it takes up to 1,000): small enough for a small
 * database's statement timeout (production runs on a free-tier instance).
 */
export const HISTORY_BATCH = 200;

/** A batch refused by a deadlock or a statement timeout: nothing of it was written, so it is sent once more. */
export const RETRY_CODES: readonly string[] = ["40P01", "57014"];

/** The room's records a history file is matched against, archived ones included, and its live imported loads. */
export async function readHistoryRefs(organizationId: string): Promise<HistoryRefs> {
  const admin = createAdminClient();
  const [customers, drivers, trucks, trailers, imported] = await Promise.all([
    readAll<HistoryRefs["customers"][number]>((from, to) =>
      admin.from("customers").select("id, name, mc_number, archived_at").eq("organization_id", organizationId).order("id").range(from, to),
    ),
    readAll<HistoryRefs["drivers"][number]>((from, to) =>
      admin.from("drivers").select("id, driver_number, first_name, last_name, archived_at").eq("organization_id", organizationId).order("id").range(from, to),
    ),
    readAll<HistoryRefs["trucks"][number]>((from, to) => admin.from("trucks").select("id, unit_number, archived_at").eq("organization_id", organizationId).order("id").range(from, to)),
    readAll<HistoryRefs["trailers"][number]>((from, to) => admin.from("trailers").select("id, unit_number, archived_at").eq("organization_id", organizationId).order("id").range(from, to)),
    readAll<HistoryRefs["imported"][number]>((from, to) =>
      admin
        .from("loads")
        .select("legacy_load_number, load_number")
        .eq("organization_id", organizationId)
        .not("legacy_load_number", "is", null)
        .is("archived_at", null)
        .order("id")
        .range(from, to),
    ),
  ]);
  return { customers, drivers, trucks, trailers, imported };
}

/** What import_load_history answered for one row. */
export type HistoryWritten = { row: number; load_id: string; load_number: string } | { row: number; error: string };

/**
 * Writes `loads` as closed history of run `runId` (applied by `actorId`), in
 * batches. A batch the database refuses as a whole (the run or the right gone
 * meanwhile, a failed call) marks its rows failed with that code; the batches
 * written before it stand (undo finds them by the run).
 */
export async function writeHistory(organizationId: string, actorId: string, runId: string, loads: readonly HistoryLoad[]): Promise<HistoryWritten[]> {
  const admin = createAdminClient();
  const out: HistoryWritten[] = [];
  for (let i = 0; i < loads.length; i += HISTORY_BATCH) {
    const batch = loads.slice(i, i + HISTORY_BATCH);
    const call = () => admin.rpc("import_load_history", { p_org: organizationId, p_actor: actorId, p_run: runId, p_rows: batch });
    let { data, error } = await call();
    if (error && RETRY_CODES.includes(error.code ?? "")) {
      console.error("[imports] history batch retried:", error.code, error.message);
      ({ data, error } = await call());
    }
    if (error || !Array.isArray(data)) {
      console.error("[imports] history batch failed:", error?.code, error?.message);
      const code = error?.code === "42501" ? "forbidden" : error?.message === "import_run_gone" ? "import_run_gone" : "save_failed";
      out.push(...batch.map((l) => ({ row: l.row, error: code })));
      continue;
    }
    out.push(...(data as HistoryWritten[]));
  }
  return out;
}

export type HistoryUndone = { archived: number; in_use: string[]; changed_since: string[] };

/** Undoes run `runId`, which `actorId` has just claimed for undo. Throws on a failed call. */
export async function undoHistory(organizationId: string, actorId: string, runId: string): Promise<HistoryUndone> {
  const { data, error } = await createAdminClient().rpc("undo_load_history", { p_org: organizationId, p_actor: actorId, p_run: runId });
  if (error || !data || typeof data !== "object") throw new Error(`[imports] history undo failed: ${error?.code} ${error?.message}`);
  const d = data as Partial<HistoryUndone>;
  const names = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return { archived: Number(d.archived) || 0, in_use: names(d.in_use), changed_since: names(d.changed_since) };
}
