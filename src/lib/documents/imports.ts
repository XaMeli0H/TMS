import "server-only";
import { isImportPathFor } from "@/lib/imports/upload";
import type { ImportSection, MasterSection } from "@/lib/imports/sections";
import { FILE_DAYS } from "@/lib/imports/undo";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ImportResultCounts, ImportResultRow, ImportRun, ImportUndoResult } from "@/types/database";

// The service-key side of Import (Phase 12): the journal (import_runs), the
// snapshots undo needs (import_row_snapshots) and the uploaded file (bucket
// "imports"). No client may write any of it, and snapshots and files are
// never readable by clients (migration 0018). Every function here runs after
// the calling action's own guard (src/lib/actions/imports.ts), takes the
// session's room and works only on rows and objects of that room: each query
// filters organization_id, each object name is checked against the room and
// the run. The service client never leaves this file. Allowed to import
// createAdminClient by AGENTS.md (src/lib/documents/).

/** How long a signed URL to the uploaded file is valid (a minute, as the load documents). */
const VIEW_URL_SECONDS = 60;

const log = (what: string, e: { message?: string } | null | undefined) => console.error(`[imports] ${what} failed:`, e?.message ?? "unknown");

/** The run `runId` of the room, or null (missing, another room's, or a failed read: logged). */
export async function getImportRun(organizationId: string, runId: string): Promise<ImportRun | null> {
  const { data, error } = await createAdminClient().from("import_runs").select("*").eq("organization_id", organizationId).eq("id", runId).maybeSingle();
  if (error) log("read run", error);
  return (data as ImportRun | null) ?? null;
}

/** Opens a run for an upload that is about to happen; false when the row could not be written. */
export async function createImportRun(
  organizationId: string,
  run: { id: string; path: string; name: string; kind: "xlsx" | "csv"; size: number; userId: string; userName: string },
): Promise<boolean> {
  if (!isImportPathFor(run.path, organizationId, run.id)) return false;
  const { error } = await createAdminClient()
    .from("import_runs")
    .insert({
      id: run.id,
      organization_id: organizationId,
      file_name: run.name,
      file_path: run.path,
      file_kind: run.kind,
      file_size_bytes: run.size,
      created_by: run.userId,
      created_by_name: run.userName.slice(0, 200),
    });
  if (error) log("create run", error);
  return !error;
}

/** A one-time upload URL for the run's object, or null. */
export async function signImportUpload(organizationId: string, runId: string, path: string): Promise<{ signedUrl: string } | null> {
  if (!isImportPathFor(path, organizationId, runId)) return null;
  const { data, error } = await createAdminClient().storage.from("imports").createSignedUploadUrl(path);
  if (error || !data) {
    log("sign upload", error);
    return null;
  }
  return { signedUrl: data.signedUrl };
}

/** The bytes of the run's uploaded file, or null when it is missing (never uploaded, removed) or over `maxBytes`. */
export async function downloadImportFile(organizationId: string, run: Pick<ImportRun, "id" | "file_path" | "file_removed_at">, maxBytes: number): Promise<Uint8Array | null> {
  if (run.file_removed_at !== null || !isImportPathFor(run.file_path, organizationId, run.id)) return null;
  const { data, error } = await createAdminClient().storage.from("imports").download(run.file_path);
  if (error || !data) {
    log("download", error);
    return null;
  }
  if (data.size > maxBytes) return null;
  return new Uint8Array(await data.arrayBuffer());
}

/** A signed URL (a minute) to the run's uploaded file, or null. */
export async function signImportFile(organizationId: string, run: Pick<ImportRun, "id" | "file_path" | "file_removed_at" | "file_name">): Promise<string | null> {
  if (run.file_removed_at !== null || !isImportPathFor(run.file_path, organizationId, run.id)) return null;
  const { data, error } = await createAdminClient().storage.from("imports").createSignedUrl(run.file_path, VIEW_URL_SECONDS, { download: run.file_name });
  if (error || !data) {
    log("sign file", error);
    return null;
  }
  return data.signedUrl;
}

/** Records what the preview found: the section and the number of rows. False when the run is no longer open for a preview. */
export async function markImportPreviewed(organizationId: string, runId: string, section: ImportSection, rowCount: number): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from("import_runs")
    .update({ section, status: "previewed", row_count: rowCount })
    .eq("organization_id", organizationId)
    .eq("id", runId)
    .in("status", ["uploaded", "previewed"])
    .select("id");
  if (error) log("mark previewed", error);
  return !error && (data ?? []).length === 1;
}

/**
 * Claims a previewed run for its one apply: status applying (0031) until
 * finishImportApply; false when another apply took it first. Undo waits for
 * the apply to finish, or for it to stall (src/lib/imports/undo.ts).
 */
export async function claimImportApply(organizationId: string, runId: string, section: ImportSection): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from("import_runs")
    .update({ status: "applying", apply_started_at: new Date().toISOString() })
    .eq("organization_id", organizationId)
    .eq("id", runId)
    .eq("section", section)
    .eq("status", "previewed")
    .select("id");
  if (error) log("claim apply", error);
  return !error && (data ?? []).length === 1;
}

/**
 * The apply's last step: applying → applied, with the result per row and in
 * total. False when the run is no longer applying (an undo took it as stalled
 * meanwhile) or the write failed.
 */
export async function finishImportApply(organizationId: string, runId: string, counts: ImportResultCounts, rows: ImportResultRow[]): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from("import_runs")
    .update({ status: "applied", applied_at: new Date().toISOString(), result_counts: counts, result_rows: rows })
    .eq("organization_id", organizationId)
    .eq("id", runId)
    .eq("status", "applying")
    .select("id");
  if (error) log("finish apply", error);
  return !error && (data ?? []).length === 1;
}

/**
 * Claims a run for its one undo (status undone); false when another undo took
 * it first or it is not undoable. An applied run is claimed as it is; a run
 * still applying only once it has stalled (`stalledBefore`: its
 * apply_started_at must be earlier), taking its claim time as applied_at.
 * The history import's batches lock the run row (0031), so this claim waits
 * for a batch in flight, and a later batch finds the run undone.
 */
export async function claimImportUndo(organizationId: string, run: Pick<ImportRun, "id" | "status" | "apply_started_at">, userId: string, stalledBefore: Date): Promise<boolean> {
  const now = new Date().toISOString();
  const admin = createAdminClient();
  const { data, error } =
    run.status === "applying" && run.apply_started_at
      ? await admin
          .from("import_runs")
          .update({ status: "undone", applied_at: run.apply_started_at, undone_at: now, undone_by: userId })
          .eq("organization_id", organizationId)
          .eq("id", run.id)
          .eq("status", "applying")
          .lt("apply_started_at", stalledBefore.toISOString())
          .select("id")
      : await admin.from("import_runs").update({ status: "undone", undone_at: now, undone_by: userId }).eq("organization_id", organizationId).eq("id", run.id).eq("status", "applied").select("id");
  if (error) log("claim undo", error);
  return !error && (data ?? []).length === 1;
}

export async function finishImportUndo(organizationId: string, runId: string, result: ImportUndoResult): Promise<void> {
  const { error } = await createAdminClient().from("import_runs").update({ undo_result: result }).eq("organization_id", organizationId).eq("id", runId);
  if (error) log("finish undo", error);
}

// ── Records in use (undo, FL-11) ──

/** The tables that use a record of each section and the column that names it. */
type UseTable = "equipment_assignments" | "truck_trailer_hooks" | "loads" | "load_stops";
const USES: Record<MasterSection, { table: UseTable; column: string }[]> = {
  trucks: [
    { table: "equipment_assignments", column: "truck_id" },
    { table: "truck_trailer_hooks", column: "truck_id" },
    { table: "loads", column: "truck_id" },
  ],
  trailers: [
    { table: "equipment_assignments", column: "trailer_id" },
    { table: "truck_trailer_hooks", column: "trailer_id" },
    { table: "loads", column: "trailer_id" },
  ],
  drivers: [
    { table: "equipment_assignments", column: "driver_id" },
    { table: "loads", column: "driver_id" },
  ],
  customers: [{ table: "loads", column: "customer_id" }],
  places: [{ table: "load_stops", column: "place_id" }],
};

/** One page of the rows of `table` in the room that name one of `ids` in `column` and are in use (open assignment, open hook, live load, any stop). */
function usesPage(organizationId: string, table: UseTable, column: string, ids: string[], from: number) {
  const admin = createAdminClient();
  const select = `id, ${column}`;
  if (table === "equipment_assignments")
    return admin.from("equipment_assignments").select(select).eq("organization_id", organizationId).in(column, ids).is("ended_at", null).order("id").range(from, from + 999);
  if (table === "truck_trailer_hooks") return admin.from("truck_trailer_hooks").select(select).eq("organization_id", organizationId).in(column, ids).is("ended_at", null).order("id").range(from, from + 999);
  if (table === "loads") return admin.from("loads").select(select).eq("organization_id", organizationId).in(column, ids).is("archived_at", null).order("id").range(from, from + 999);
  return admin.from("load_stops").select(select).eq("organization_id", organizationId).in(column, ids).order("id").range(from, from + 999);
}

/**
 * Which of `ids` (records of `section` in the room) are in use now: an open
 * equipment assignment names the driver, truck or trailer, or an open trailer
 * hook names the truck or trailer (archiving would end it without asking), or a live load (any status) or a load's stop names
 * the record. Read with the service key, so a person
 * who cannot see loads still gets the right answer. Throws on a failed read:
 * an undo must not archive what it could not check.
 */
export async function readRecordsInUse(organizationId: string, section: MasterSection, ids: readonly string[]): Promise<Set<string>> {
  const used = new Set<string>();
  for (const use of USES[section]) {
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100).filter((id) => !used.has(id));
      if (chunk.length === 0) continue;
      for (let from = 0; ; from += 1000) {
        const { data, error } = await usesPage(organizationId, use.table, use.column, chunk, from);
        if (error) throw new Error(`[imports] read ${use.table} uses failed: ${error.message}`);
        const rows = (data ?? []) as unknown as Record<string, unknown>[];
        for (const r of rows) if (typeof r[use.column] === "string") used.add(r[use.column] as string);
        if (rows.length < 1000) break;
      }
    }
  }
  return used;
}

// ── Snapshots ──

export type SnapshotRow = {
  id: string;
  organization_id: string;
  run_id: string;
  row_number: number;
  record_id: string | null;
  action: "created" | "filled" | "updated";
  before: Record<string, unknown> | null;
  changed_fields: string[];
  state: "pending" | "written" | "failed";
  after_updated_at: string | null;
  undo_state: "restored" | "archived" | "changed_since" | "failed" | null;
  undone_at: string | null;
};

/**
 * Saves snapshots (insert or replace by id), each bound to the room: written
 * before the records they describe (state pending), and again after the
 * writes with the outcome. Throws on failure: an apply must not write a
 * record whose "before" was not kept.
 */
export async function saveSnapshots(organizationId: string, rows: SnapshotRow[]): Promise<void> {
  if (rows.length === 0) return;
  if (rows.some((r) => r.organization_id !== organizationId)) throw new Error("[imports] snapshot of another room");
  const { error } = await createAdminClient().from("import_row_snapshots").upsert(rows, { onConflict: "id" });
  if (error) throw new Error(`[imports] save snapshots failed: ${error.message}`);
}

/** Every snapshot of the run, in row order (paged). */
export async function readSnapshots(organizationId: string, runId: string): Promise<SnapshotRow[]> {
  const admin = createAdminClient();
  const out: SnapshotRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from("import_row_snapshots")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("run_id", runId)
      .order("row_number")
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(`[imports] read snapshots failed: ${error.message}`);
    const rows = (data ?? []) as SnapshotRow[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

// ── Files older than FILE_DAYS ──

/** How many old files one sweep removes at most. */
export const FILE_SWEEP_BATCH = 20;

/**
 * Removes the room's uploaded files older than FILE_DAYS (the design: 90
 * days), at most FILE_SWEEP_BATCH, and marks their runs. Run when the room
 * uploads again. Never throws; returns how many were removed.
 */
export async function sweepOldImportFiles(organizationId: string, now: Date = new Date()): Promise<number> {
  try {
    const admin = createAdminClient();
    const before = new Date(now.getTime() - FILE_DAYS * 86_400_000).toISOString();
    const { data, error } = await admin
      .from("import_runs")
      .select("id, file_path")
      .eq("organization_id", organizationId)
      .is("file_removed_at", null)
      .lt("created_at", before)
      .order("created_at")
      .limit(FILE_SWEEP_BATCH);
    if (error) {
      log("sweep read", error);
      return 0;
    }
    const runs = ((data ?? []) as { id: string; file_path: string }[]).filter((r) => isImportPathFor(r.file_path, organizationId, r.id));
    if (runs.length === 0) return 0;
    const removed = await admin.storage.from("imports").remove(runs.map((r) => r.file_path));
    if (removed.error) {
      log("sweep remove", removed.error);
      return 0;
    }
    const marked = await admin
      .from("import_runs")
      .update({ file_removed_at: now.toISOString() })
      .eq("organization_id", organizationId)
      .in(
        "id",
        runs.map((r) => r.id),
      );
    if (marked.error) log("sweep mark", marked.error);
    return runs.length;
  } catch (e) {
    log("sweep", e instanceof Error ? e : null);
    return 0;
  }
}
