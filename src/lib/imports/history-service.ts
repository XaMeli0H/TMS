import "server-only";
import { readHistoryRefs, undoHistory, writeHistory } from "@/lib/documents/import-loads";
import type { ImportResultRow, ImportUndoResult } from "@/types/database";
import { historyCellMessage, planHistory, type HistoryPlan } from "./history";
import type { CellEdits } from "./match";
import type { ImportTable } from "./table";

// The work of Import › Loads (history) behind the actions' guards
// (src/lib/actions/imports.ts): plan a file against a fresh read of the
// room's records, write the chosen rows through import_load_history, undo
// through undo_load_history (migration 0031). Each function takes the
// session's room; writes also take the person, whom the database checks again.

/** The plan of a history `table` against the room's records now. */
export async function planHistoryTable(organizationId: string, table: ImportTable, today: string, tz: string, edits: CellEdits): Promise<HistoryPlan> {
  return planHistory(table, await readHistoryRefs(organizationId), today, tz, edits);
}

/** Whether a choice writes anything: at least one chosen row is New. */
export const historyChoosesAny = (plan: HistoryPlan, chosen: ReadonlySet<number>) => plan.rows.some((r) => r.label === "new" && chosen.has(r.rowNumber));

/** The sentence of a row the database refused. */
function refusal(code: string): string {
  if (code === "import_load_duplicate") return "This old load number is already in TMS.";
  if (code === "invalid_choice") return "A customer, driver, truck or trailer of this row is no longer in TMS. Upload the file again.";
  if (code === "import_run_gone") return "This upload is no longer open. Upload the file again.";
  if (code === "forbidden") return "You can no longer import loads.";
  return historyCellMessage("", code);
}

/**
 * Writes the chosen New rows of `plan` as run `runId` of `actorId` and returns
 * a result for every row of the file: conflicts and errors with their reason,
 * an unticked New row "not chosen", a written one "created" with our load
 * number, a refused one "failed" with the database's reason.
 */
export async function applyHistoryPlan(organizationId: string, actorId: string, runId: string, plan: HistoryPlan, chosen: ReadonlySet<number>): Promise<ImportResultRow[]> {
  const toWrite = plan.rows.filter((r) => r.label === "new" && r.values && chosen.has(r.rowNumber));
  const written = new Map((await writeHistory(organizationId, actorId, runId, toWrite.map((r) => r.values!))).map((w) => [w.row, w]));
  return plan.rows.map((r): ImportResultRow => {
    const base = { row: r.rowNumber, record: r.record, record_id: null };
    if (r.label === "conflict") return { ...base, outcome: "conflict", reason: r.conflict };
    if (r.label === "error") return { ...base, outcome: "error", reason: r.errors.map((e) => e.message).join(" ") };
    if (!chosen.has(r.rowNumber)) return { ...base, outcome: "not_chosen", reason: null };
    const w = written.get(r.rowNumber);
    if (w && "load_id" in w) return { ...base, outcome: "created", record_id: w.load_id, reason: `Load ${w.load_number}` };
    return { ...base, outcome: "failed", reason: refusal(w && "error" in w ? w.error : "save_failed") };
  });
}

/** Undoes history run `runId`, just claimed by `actorId`: the archived loads, and those left as they are by name. */
export async function undoHistoryRun(organizationId: string, actorId: string, runId: string): Promise<ImportUndoResult> {
  const u = await undoHistory(organizationId, actorId, runId);
  return { restored: 0, archived: u.archived, changed_since: u.changed_since, failed: [], in_use: u.in_use };
}
