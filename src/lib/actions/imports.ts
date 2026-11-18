"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { assertModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { roomChanged } from "@/lib/auth/room";
import { recordAuditEvent } from "@/lib/audit/log";
import {
  claimImportApply,
  claimImportUndo,
  createImportRun,
  finishImportApply,
  finishImportUndo,
  getImportRun,
  markImportPreviewed,
  signImportUpload,
  sweepOldImportFiles,
} from "@/lib/documents/imports";
import { todayIn } from "@/lib/format/datetime";
import type { FormState } from "@/lib/masterdata/form";
import type { CellEdits } from "@/lib/imports/match";
import { applyHistoryPlan, historyChoosesAny, planHistoryTable, undoHistoryRun } from "@/lib/imports/history-service";
import { importModule, importSectionsFor, isImportSection, isMasterSection, SECTION_PATHS, type ImportSection } from "@/lib/imports/sections";
import { applyPlan, choosesAny, loadRunTable, planTable, undoRun } from "@/lib/imports/service";
import { APPLY_STALL_MINUTES, runUndo } from "@/lib/imports/undo";
import { importObjectPath, planImportUpload } from "@/lib/imports/upload";
import { countOutcomes, historyPreviewView, previewView, WRITTEN_OUTCOMES, type PreviewView } from "@/lib/imports/view";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import type { ImportResultCounts, ImportResultRow, ImportRun, ImportUndoResult } from "@/types/database";

// Import (Phase 12): upload, preview, apply and undo of master data. Every
// action starts with assertModule(<section>, "edit") and the room check. The
// section is an argument: the section the person names for an upload (the
// wizard passes one of the sections they may import; the file's own section
// is checked again once it is read), the run's section for apply and undo.
//
// An upload is the browser's PUT to a URL the server signs (the documents'
// pattern: no file passes through an action, the size limit is the bucket's):
//   1. startImportUpload: checks the name and size, opens the run
//      (import_runs, service key) and signs the upload URL.
//   2. previewImport: reads the stored file, finds its section (marker,
//      headers, or the person's choice), compares it with a fresh read of the
//      room's records and returns the plan. Writes nothing but the run's
//      section and row count.
//   3. applyImport: reads the stored file again and compares it again (the
//      browser's labels are not trusted), claims the run once, writes the
//      chosen rows through insertRecord / updateRecord (snapshots first) and
//      records "import.applied".
//   4. undoImport (History): within 30 days, archives what the run created
//      and puts back what it filled or updated, unless changed since;
//      records "import.undone".
// Failures are readable states; only the guards throw.

/**
 * The run's one audit row: entity "<section>_import" (audit_required_rights,
 * migration 0018: the section's module at edit), the run's id. Throws
 * ActionError("audit_failed") when it cannot be written.
 */
async function auditRun(organizationId: string, sec: ImportSection, runId: string, action: string, payload: Record<string, unknown>): Promise<void> {
  await recordAuditEvent({
    organizationId,
    entityType:
      sec === "trucks" ? "truck_import" : sec === "trailers" ? "trailer_import" : sec === "drivers" ? "driver_import" : sec === "customers" ? "customer_import" : sec === "loads" ? "load_import" : "place_import",
    entityId: runId,
    action,
    payload,
  });
}

/** At most this many record ids go into the run's audit row (the payload limit); the run itself keeps every one. */
const AUDIT_IDS = 300;

/** The pages an applied or undone run changes: the section's list (for the load history, /loads without its tab). */
function revalidateSection(sec: ImportSection): void {
  revalidatePath(sec === "loads" ? "/loads" : SECTION_PATHS[sec]);
  revalidatePath("/import/runs");
}

const text = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** `edits` posted as JSON: `${row}:${field}` → text; anything malformed is no edits. At most 500, each at most 2,000 characters. */
function postedEdits(form: FormData): CellEdits {
  try {
    const raw = JSON.parse(text(form, "edits") || "{}") as unknown;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw).slice(0, 500)) if (/^\d{1,7}:[a-z_0-9]{1,40}$/.test(k) && typeof v === "string") out[k] = v.slice(0, 2000);
    return out;
  } catch {
    return {};
  }
}

/** Chosen row numbers posted as JSON. */
function postedRows(form: FormData): Set<number> {
  try {
    const raw = JSON.parse(text(form, "rows") || "[]") as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((n): n is number => Number.isInteger(n) && n > 0 && n < 10_000_000).slice(0, 10_000) : []);
  } catch {
    return new Set();
  }
}

/** The run of the room that this person uploaded and that is still open for preview or apply. */
async function ownRun(organizationId: string, userId: string, runId: string, statuses: readonly string[]): Promise<ImportRun | null> {
  if (!isUuid(runId)) return null;
  const run = await getImportRun(organizationId, runId.toLowerCase());
  return run && run.created_by === userId && statuses.includes(run.status) ? run : null;
}

export type StartImportState = FormState & { ticket?: { runId: string; signedUrl: string; contentType: string } };

/** Step 1: `name` and `size` of the chosen file, and the room. Opens the run and signs its upload URL. */
export async function startImportUpload(gate: string, form: FormData): Promise<StartImportState> {
  const s = await assertModule(importModule(gate), "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const plan = planImportUpload({ name: form.get("name"), size: form.get("size") });
  if (!plan.ok) return { fieldErrors: { file: plan.code } };
  const organizationId = s.organization.id;
  await sweepOldImportFiles(organizationId);

  const runId = randomUUID();
  const path = importObjectPath(organizationId, runId, plan.objectName);
  const opened = await createImportRun(organizationId, { id: runId, path, name: plan.name, kind: plan.kind, size: plan.size, userId: s.userId, userName: s.profile.full_name });
  if (!opened) return { error: "save_failed" };
  const signed = await signImportUpload(organizationId, runId, path);
  if (!signed) return { error: "save_failed" };
  return { ticket: { runId, signedUrl: signed.signedUrl, contentType: plan.contentType } };
}

export type PreviewState = {
  error?: string;
  /** The file's section could not be told: the person picks one of `options`. */
  needsSection?: { runId: string; fileName: string; headers: string[]; options: ImportSection[] };
  preview?: PreviewView;
};

/** Step 2: `run_id`, optional `section` (the person's choice) and `edits` (JSON). Reads, compares, returns the plan. */
export async function previewImport(gate: string, form: FormData): Promise<PreviewState> {
  const s = await assertModule(importModule(gate), "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const organizationId = s.organization.id;
  const run = await ownRun(organizationId, s.userId, text(form, "run_id"), ["uploaded", "previewed"]);
  if (!run) return { error: "import_run_gone" };
  const posted = text(form, "section");
  const choice = isImportSection(posted) && hasModuleAccess(s, posted, "edit") ? posted : null;

  const ctx = { supabase: await createClient(), organizationId };
  try {
    const loaded = await loadRunTable(ctx, run, choice);
    if (!loaded.ok) {
      if (loaded.code !== "import_section_unknown") return { error: loaded.code };
      return { needsSection: { runId: run.id, fileName: run.file_name, headers: loaded.headers ?? [], options: importSectionsFor(s) } };
    }
    const section = loaded.table.section;
    if (!hasModuleAccess(s, section, "edit")) return { error: "import_section_forbidden" };
    const table = loaded.table;
    // The load history only adds closed loads (history.ts); the master data is matched and filled (match.ts).
    const preview = isMasterSection(table.section)
      ? previewView((await planTable(ctx, { ...table, section: table.section }, todayIn(s.timezone), postedEdits(form))).plan, table, run)
      : historyPreviewView(await planHistoryTable(organizationId, table, todayIn(s.timezone), s.timezone, postedEdits(form)), table, run);
    if (!(await markImportPreviewed(organizationId, run.id, section, table.rows.length))) return { error: "import_run_gone" };
    return { preview };
  } catch (e) {
    console.error("[imports] preview failed:", e instanceof Error ? e.message : e);
    return { error: "save_failed" };
  }
}

export type ApplyState = { error?: string; result?: { counts: ImportResultCounts; rows: ImportResultRow[]; section: ImportSection } };

/**
 * Step 3: `run_id`, `rows` (chosen row numbers, JSON) and `edits` (JSON).
 * Writes the chosen rows. A choice that writes nothing (no row ticked, or
 * only rows that are already there) is refused before the run is claimed:
 * "import_nothing_chosen", the run stays open and History shows nothing.
 */
export async function applyImport(section: string, form: FormData): Promise<ApplyState> {
  const s = await assertModule(importModule(section), "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const organizationId = s.organization.id;
  const sec = importModule(section);
  const run = await ownRun(organizationId, s.userId, text(form, "run_id"), ["previewed"]);
  if (!run || run.section !== sec) return { error: "import_run_gone" };

  const ctx = { supabase: await createClient(), organizationId };
  let rows: ImportResultRow[];
  try {
    const loaded = await loadRunTable(ctx, run, sec);
    if (!loaded.ok) return { error: loaded.code };
    const table = loaded.table;
    if (table.section !== sec) return { error: "import_run_gone" };
    const chosen = postedRows(form);
    if (isMasterSection(table.section)) {
      const { plan, records } = await planTable(ctx, { ...table, section: table.section }, todayIn(s.timezone), postedEdits(form));
      if (!choosesAny(plan, chosen)) return { error: "import_nothing_chosen" };
      if (!(await claimImportApply(organizationId, run.id, sec))) return { error: "import_already_applied" };
      rows = await applyPlan(ctx, table.section, run.id, plan, records, chosen);
    } else {
      const plan = await planHistoryTable(organizationId, table, todayIn(s.timezone), s.timezone, postedEdits(form));
      if (!historyChoosesAny(plan, chosen)) return { error: "import_nothing_chosen" };
      if (!(await claimImportApply(organizationId, run.id, sec))) return { error: "import_already_applied" };
      rows = await applyHistoryPlan(organizationId, s.userId, run.id, plan, chosen);
    }
  } catch (e) {
    console.error("[imports] apply failed:", e instanceof Error ? e.message : e);
    return { error: "save_failed" };
  }
  const counts = countOutcomes(rows);
  // applying → applied with the result; a run an undo took as stalled meanwhile keeps its undo.
  if (!(await finishImportApply(organizationId, run.id, counts, rows))) return { error: "import_run_gone", result: { counts, rows, section: sec } };
  revalidateSection(sec);

  const written = rows.filter((r) => r.record_id && WRITTEN_OUTCOMES.includes(r.outcome));
  try {
    await auditRun(organizationId, sec, run.id, "import.applied", {
      section: sec,
      file_name: run.file_name,
      counts,
      record_ids: written.slice(0, AUDIT_IDS).map((r) => r.record_id),
      more_records: Math.max(0, written.length - AUDIT_IDS),
    });
  } catch {
    return { error: "audit_failed", result: { counts, rows, section: sec } };
  }
  return { result: { counts, rows, section: sec } };
}

export type UndoState = FormState & { done?: ImportUndoResult; alreadyUndone?: boolean };

/** The run was undone meanwhile: History's row is stale and refreshes. */
function alreadyUndone(): UndoState {
  revalidatePath("/import/runs");
  return { error: "import_already_undone", alreadyUndone: true };
}

/**
 * History's Undo: `run_id` and the room. Within 30 days of the apply, once.
 * A run undone meanwhile (another tab, another person) is
 * "import_already_undone", and the page refreshes to show it.
 */
export async function undoImport(section: string, _prev: UndoState, form: FormData): Promise<UndoState> {
  const s = await assertModule(importModule(section), "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const organizationId = s.organization.id;
  const sec = importModule(section);
  const runId = text(form, "run_id").toLowerCase();
  const run = isUuid(runId) ? await getImportRun(organizationId, runId) : null;
  if (!run || run.section !== sec) return { error: "import_run_gone" };
  const at = new Date();
  const state = runUndo(run, at);
  if (state === "undone") return alreadyUndone();
  // An apply still writing (0031): undo waits until it is applied, or stalled for APPLY_STALL_MINUTES.
  if (state === "applying") return { error: "import_still_applying" };
  if (state === "closed") return { error: "import_undo_closed" };
  if (state !== "open") return { error: "import_run_gone" };
  if (!(await claimImportUndo(organizationId, run, s.userId, new Date(at.getTime() - APPLY_STALL_MINUTES * 60_000)))) {
    // Lost the claim: another undo took it first.
    const now = await getImportRun(organizationId, run.id);
    return now?.status === "undone" ? alreadyUndone() : { error: "import_run_gone" };
  }

  const ctx = { supabase: await createClient(), organizationId };
  let done: ImportUndoResult;
  try {
    done = isMasterSection(sec) ? await undoRun(ctx, { ...run, section: sec }) : await undoHistoryRun(organizationId, s.userId, run.id);
  } catch (e) {
    console.error("[imports] undo failed:", e instanceof Error ? e.message : e);
    done = { restored: 0, archived: 0, changed_since: [], failed: ["the rest of this upload"], in_use: [] };
  }
  // Who undid it, as History names them ("Undone by Ana Ruiz · …"): the name at the time, as created_by_name.
  done = { ...done, by_name: s.profile.full_name.slice(0, 200) };
  await finishImportUndo(organizationId, run.id, done);
  revalidateSection(sec);
  try {
    await auditRun(organizationId, sec, run.id, "import.undone", {
      section: sec,
      restored: done.restored,
      archived: done.archived,
      changed_since: done.changed_since.length,
      in_use: done.in_use?.length ?? 0,
      failed: done.failed.length,
    });
  } catch {
    return { error: "audit_failed", done };
  }
  return { done };
}
