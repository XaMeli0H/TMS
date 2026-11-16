import "server-only";
import { randomUUID } from "node:crypto";
import { errorMessage } from "@/lib/errors/messages";
import { insertRecord, setArchived, updateRecord, type MutationCtx, type WriteOptions } from "@/lib/masterdata/mutate";
import type { FormState } from "@/lib/masterdata/form";
import { downloadImportFile, readSnapshots, saveSnapshots, type SnapshotRow } from "@/lib/documents/imports";
import type { ImportResultRow, ImportRun, ImportUndoResult } from "@/types/database";
import { SECTION_DEFS } from "./fields";
import { conflictText, planImport, type CellEdits, type Plan, type PlannedRow, type StoredRecord } from "./match";
import { readRecordStates, readSectionRecords } from "./records";
import type { ImportSection } from "./sections";
import { buildTable, MAX_FILE_BYTES, type ImportTable } from "./table";
import { planUndo, type UndoStep } from "./undo";
import { labelText } from "./view";
import { readImportFile } from "./workbook";

// The work of Import (Phase 12) behind the actions' guards
// (src/lib/actions/imports.ts): read the stored file, compare it with a fresh
// read of the room's records, write the chosen rows through the forms' own
// write path (insertRecord / updateRecord: the user's client, RLS, the
// records' audit rows marked with the import), and undo. Each function takes
// the action's MutationCtx (the session's room).

export type Loaded = { ok: true; table: ImportTable } | { ok: false; code: string; headers?: string[] };

/** The run's stored file as the section's table; `choice` is the person's section for a file without a marker. */
export async function loadRunTable(ctx: MutationCtx, run: ImportRun, choice: ImportSection | null): Promise<Loaded> {
  const bytes = await downloadImportFile(ctx.organizationId, run, MAX_FILE_BYTES);
  if (!bytes) return { ok: false, code: "import_file_missing" };
  const read = await readImportFile(run.file_kind, bytes);
  if (!read.ok) return { ok: false, code: read.code };
  const built = buildTable(read.grid, choice);
  if (!built.ok) return { ok: false, code: built.code, headers: built.headers };
  return { ok: true, table: built.table };
}

/** The plan of `table` against a fresh read of the room's records. */
export async function planTable(ctx: MutationCtx, table: ImportTable, today: string, edits: CellEdits): Promise<{ plan: Plan; records: Map<string, StoredRecord> }> {
  const records = await readSectionRecords(ctx, table.section);
  return { plan: planImport(table, records, today, edits), records: new Map(records.map((r) => [r.id, r])) };
}

/** A failed write as the reason a result row shows: the form's message, or each field's. */
function failureText(section: ImportSection, state: FormState): string {
  if (state.error) return errorMessage(state.error);
  const fields = Object.entries(state.fieldErrors ?? {});
  if (fields.length === 0) return errorMessage("save_failed");
  const def = SECTION_DEFS[section];
  return fields.map(([k, c]) => `${def.fields.find((f) => f.key === k)?.label ?? k}: ${errorMessage(c)}`).join(" ");
}

/** Rows written per snapshot batch: the batch's "before" rows are saved, then its records are written, then the outcomes. */
const BATCH = 100;

const WRITABLE = new Set(["new", "fill", "update"]);

/**
 * Writes the chosen rows of `plan` (row numbers in `chosen`) and returns a
 * result for every row of the file. Rows not chosen, already there, in
 * conflict or with errors are skipped with their reason. A failed row never
 * stops the others. `runId` marks every audit row of a record ("source":
 * "import").
 */
export async function applyPlan(ctx: MutationCtx, section: ImportSection, runId: string, plan: Plan, records: ReadonlyMap<string, StoredRecord>, chosen: ReadonlySet<number>): Promise<ImportResultRow[]> {
  const def = SECTION_DEFS[section];
  const results = new Map<number, ImportResultRow>();
  const skip = (r: PlannedRow, reason: string) => results.set(r.rowNumber, { row: r.rowNumber, outcome: "skipped", record: r.record, record_id: r.recordId, reason });

  const toWrite: PlannedRow[] = [];
  for (const r of plan.rows) {
    if (!chosen.has(r.rowNumber)) skip(r, "Not chosen");
    else if (r.label === "conflict") skip(r, r.conflict ? conflictText(r.conflict) : "Conflict");
    else if (r.label === "error") skip(r, r.errors.map((e) => `${def.fields.find((f) => f.key === e.field)?.label ?? e.field}: ${errorMessage(e.code)}`).join(" "));
    else if (r.label === "same") skip(r, "Already there");
    else if (!WRITABLE.has(r.label) || !r.values) skip(r, "Nothing to write");
    else if (r.label !== "new" && !(r.recordId && records.has(r.recordId))) {
      // No "before" to keep, so no write (undo could not put it back).
      results.set(r.rowNumber, { row: r.rowNumber, outcome: "failed", record: r.record, record_id: r.recordId, reason: errorMessage("save_failed") });
    } else toWrite.push(r);
  }

  const audit = { source: "import", import_run_id: runId };
  for (let i = 0; i < toWrite.length; i += BATCH) {
    const batch = toWrite.slice(i, i + BATCH);
    const snaps: SnapshotRow[] = batch.map((r) => {
      const before = r.label === "new" || !r.recordId ? null : snapshotOf(def.formKeys, records.get(r.recordId));
      return {
        id: randomUUID(),
        organization_id: ctx.organizationId,
        run_id: runId,
        row_number: r.rowNumber,
        record_id: r.label === "new" ? null : r.recordId,
        action: r.label === "new" ? "created" : r.label === "fill" ? "filled" : "updated",
        before,
        changed_fields: r.label === "new" ? [] : r.changed,
        state: "pending",
        after_updated_at: null,
        undo_state: null,
        undone_at: null,
      };
    });
    // A row whose "before" is gone (read failure) is not written.
    await saveSnapshots(ctx.organizationId, snaps);

    for (const [k, r] of batch.entries()) {
      const snap = snaps[k];
      let written: { id: string; updatedAt: string } | null = null;
      const opts: WriteOptions = { audit, written: (w) => (written = w) };
      let result;
      try {
        result =
          r.label === "new"
            ? await insertRecord(ctx, def.table, r.values!, opts)
            : await updateRecord(ctx, def.table, r.recordId!, r.expectedUpdatedAt!, r.values!, opts);
      } catch (e) {
        console.error(`[imports] row ${r.rowNumber} of run ${runId} threw:`, e instanceof Error ? e.message : e);
        result = { ok: false as const, state: { error: "save_failed" } };
      }
      const w = written as { id: string; updatedAt: string } | null;
      if (w) {
        snap.state = "written";
        snap.record_id = w.id;
        snap.after_updated_at = w.updatedAt;
      } else {
        snap.state = "failed";
      }
      const outcome = r.label === "new" ? "created" : r.label === "fill" ? "filled" : "updated";
      if (w) {
        // Written; an audit failure is said, the record stands (and undo still knows it).
        results.set(r.rowNumber, { row: r.rowNumber, outcome, record: r.record, record_id: w.id, reason: result.ok ? labelText(r) : errorMessage("audit_failed") });
      } else if (result.ok) {
        // updateRecord found nothing to change (the record already had the values).
        snap.state = "failed";
        results.set(r.rowNumber, { row: r.rowNumber, outcome: "skipped", record: r.record, record_id: r.recordId, reason: "Already there" });
      } else {
        const reason = result.state.error === "stale_record" ? "Someone changed this record meanwhile. Upload the file again." : failureText(section, result.state);
        results.set(r.rowNumber, { row: r.rowNumber, outcome: "failed", record: r.record, record_id: r.recordId, reason });
      }
    }
    await saveSnapshots(ctx.organizationId, snaps);
  }
  return plan.rows.map((r) => results.get(r.rowNumber)!);
}

/** The stored record's form columns, id and version: what undo puts back. */
function snapshotOf(keys: readonly string[], row: StoredRecord | undefined): Record<string, unknown> | null {
  if (!row) return null;
  return { id: row.id, updated_at: row.updated_at, ...Object.fromEntries(keys.map((k) => [k, row[k] ?? null])) };
}

/**
 * Undoes run `run`: archives the records it created and gives the filled and
 * updated ones their changed fields back, through the forms' write path;
 * records changed since are left as they are and named.
 */
export async function undoRun(ctx: MutationCtx, run: ImportRun & { section: ImportSection }): Promise<ImportUndoResult> {
  const def = SECTION_DEFS[run.section];
  const snaps = await readSnapshots(ctx.organizationId, run.id);
  const ids = [...new Set(snaps.filter((s) => s.record_id).map((s) => s.record_id!))];
  const states = await readRecordStates(ctx, run.section, ids);
  const steps = planUndo(snaps, new Map(states.map((s) => [s.id, s])));
  const names = new Map(run.result_rows.filter((r) => r.record_id).map((r) => [r.record_id!, r.record]));
  const result: ImportUndoResult = { restored: 0, archived: 0, changed_since: [], failed: [] };
  const byId = new Map(snaps.map((s) => [s.id, s]));
  const audit = { source: "import_undo", import_run_id: run.id };
  const now = new Date().toISOString();

  const touched: SnapshotRow[] = [];
  for (const step of steps) {
    const snap = byId.get(step.snapshot)!;
    const name = names.get(step.recordId) ?? step.recordId;
    const done = await undoStep(ctx, def.table, step, audit);
    if (done === "changed_since") result.changed_since.push(name);
    else if (done === "failed") result.failed.push(name);
    else if (done === "archived") result.archived++;
    else if (done === "restored") result.restored++;
    if (done !== "nothing") touched.push({ ...snap, undo_state: done, undone_at: now });
  }
  await saveSnapshots(ctx.organizationId, touched);
  return result;
}

async function undoStep(ctx: MutationCtx, table: (typeof SECTION_DEFS)[ImportSection]["table"], step: UndoStep, audit: Record<string, unknown>): Promise<"archived" | "restored" | "changed_since" | "failed" | "nothing"> {
  if (step.kind === "changed_since" || step.kind === "nothing") return step.kind;
  try {
    if (step.kind === "archive") {
      const r = await setArchived(ctx, table, step.recordId, true, { audit });
      return r.ok || r.state.error === "audit_failed" ? "archived" : "failed";
    }
    const r = await updateRecord(ctx, table, step.recordId, step.expectedUpdatedAt, step.values, { audit });
    if (r.ok || r.state.error === "audit_failed") return "restored";
    return r.state.error === "stale_record" ? "changed_since" : "failed";
  } catch (e) {
    console.error(`[imports] undo of ${step.recordId} threw:`, e instanceof Error ? e.message : e);
    return "failed";
  }
}
