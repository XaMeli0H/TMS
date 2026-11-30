import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ActionError } from "@/lib/actions/action-error";
import { recordAuditEvent } from "@/lib/audit/log";
import { ACTIVE_STATUSES } from "@/lib/loads/model";
import type { LoadStatus } from "@/types/database";
import { diffValues } from "./diff";
import type { FormState } from "./form";
import { fieldErrorFromPg } from "./pg-errors";
import type { EntityTable, MutationResult } from "./types";

export type { EntityTable, MutationResult } from "./types";

// Writes of master-data records through the user's client (RLS applies),
// each followed by its audit row. Callers have run assertModule(module, "edit").
// Results are FormState codes, never raw database text.

export interface MutationCtx {
  supabase: SupabaseClient;
  organizationId: string;
}

/**
 * Options of a write for callers other than the forms (Phase 12, Import):
 * `audit` adds keys to the audit row's payload (the source of the change),
 * `written` is told the row's id and new updated_at as soon as the row is
 * written, before its audit row (undo needs the version the write left).
 * The forms pass nothing: their writes and audit rows are unchanged.
 */
export interface WriteOptions {
  audit?: Record<string, unknown>;
  written?: (row: { id: string; updatedAt: string }) => void;
}

type PgError = { code?: string; message: string; details?: string | null };

/**
 * The refusals the database itself raises on a record: archive refusals (migration 0008,
 * refuse_archive_on_active_load; the load number is the detail) and a city place of imported
 * history, which clients neither restore nor edit (0031, imported_place_locked).
 */
const DB_ARCHIVE_CODES: readonly string[] = ["driver_on_active_load", "truck_on_active_load", "trailer_on_active_load", "imported_place_locked"];

/**
 * A unit's picked fleet option refused by guard_unit_fleet_options (0032): archived meanwhile, or
 * not of the field's kind. The detail names the field (equipment_type or ownership).
 */
const FLEET_OPTION_CODES: readonly string[] = ["fleet_option_archived", "fleet_option_wrong_kind"];
const FLEET_OPTION_FIELDS: readonly string[] = ["equipment_type", "ownership"];

/**
 * A trailer's home yard refused by trailers_home_place_check (0041, SQLSTATE 23514): not a live
 * yard of the room when set or changed (archived, or no longer a yard, after the action's check).
 */
const HOME_YARD_INVALID = "home_yard_invalid";

function failed(t: EntityTable, error: PgError, what: string): MutationResult {
  if (FLEET_OPTION_CODES.includes(error.message)) {
    const field = error.details && FLEET_OPTION_FIELDS.includes(error.details) ? error.details : null;
    console.error(`[masterdata] ${what} ${t.table} refused: ${error.message} (${error.details ?? "?"})`);
    return { ok: false, state: field ? { fieldErrors: { [field]: error.message } } : { error: error.message } };
  }
  if (error.code === "23514" && error.message === HOME_YARD_INVALID) {
    console.error(`[masterdata] ${what} ${t.table} refused: ${error.message}`);
    return { ok: false, state: { fieldErrors: { home_place_id: HOME_YARD_INVALID } } };
  }
  if (DB_ARCHIVE_CODES.includes(error.message)) {
    console.error(`[masterdata] ${what} ${t.table} refused: ${error.message} (load ${error.details ?? "?"})`);
    return { ok: false, state: { error: error.message } };
  }
  const f = fieldErrorFromPg(error, t.constraints);
  if (f) return { ok: false, state: { fieldErrors: { [f.field]: f.code } } };
  console.error(`[masterdata] ${what} ${t.table} failed:`, error.code, error.message);
  const code =
    error.code === "42501" ? "forbidden" : error.code === "23505" ? "conflict" : error.code === "23514" || error.code === "23503" || error.code?.startsWith("22") ? "invalid_input" : "save_failed";
  return { ok: false, state: { error: code } };
}

/**
 * Records the audit row of a write that has already happened. If that fails,
 * the write stands: the result says so ("audit_failed": saved but not
 * recorded) and carries the row's new updated_at, so the form can be saved
 * again without a conflict. Logged on the server, never swallowed.
 */
async function audited(c: MutationCtx, t: EntityTable, row: { id: string; updated_at: string }, action: string, payload: Record<string, unknown>): Promise<MutationResult> {
  try {
    await recordAuditEvent({ organizationId: c.organizationId, entityType: t.entityType, entityId: row.id, action, payload });
    return { ok: true, id: row.id };
  } catch (e) {
    console.error(`[masterdata] ${t.table} ${row.id}: ${action} saved but not audited:`, e instanceof Error ? e.message : e);
    return { ok: false, state: { error: "audit_failed", saved: { id: row.id, updatedAt: row.updated_at } } };
  }
}

/** The row of `id` in the session's room as RLS shows it, or a failed result. */
async function readRow(c: MutationCtx, t: EntityTable, id: string): Promise<{ row: Record<string, unknown> } | { fail: MutationResult }> {
  const { data, error } = await c.supabase.from(t.table).select("*").eq("id", id).eq("organization_id", c.organizationId).maybeSingle();
  if (error) return { fail: failed(t, error, "read") };
  if (!data) return { fail: { ok: false, state: { error: "not_found" } } };
  return { row: data as Record<string, unknown> };
}

/** Inserts into the session's room (an `organization_id` in `values` is overridden); audit "create". */
export async function insertRecord(c: MutationCtx, t: EntityTable, values: Record<string, unknown>, opts: WriteOptions = {}): Promise<MutationResult> {
  const { data, error } = await c.supabase
    .from(t.table)
    .insert({ ...values, organization_id: c.organizationId })
    .select("id, updated_at")
    .single();
  if (error || !data) return failed(t, error ?? { message: "no row returned" }, "insert");
  const row = data as { id: string; updated_at: string };
  opts.written?.({ id: row.id, updatedAt: row.updated_at });
  return audited(c, t, row, "create", { ...opts.audit });
}

/**
 * Optimistic locking: `expectedUpdatedAt` is the raw updated_at the form was
 * opened with. A different current value, or a guarded update that touches no
 * row (someone saved in between), is `stale_record`. Only changed fields are
 * written; nothing changed means no write and no audit. Audit "update" { changes }.
 */
export async function updateRecord(c: MutationCtx, t: EntityTable, id: string, expectedUpdatedAt: string, values: Record<string, unknown>, opts: WriteOptions = {}): Promise<MutationResult> {
  const read = await readRow(c, t, id);
  if ("fail" in read) return read.fail;
  const { row } = read;
  if (row.updated_at !== expectedUpdatedAt) return { ok: false, state: { error: "stale_record" } };

  const changes = diffValues(row, values);
  const keys = Object.keys(changes);
  if (keys.length === 0) return { ok: true, id };

  const patch = Object.fromEntries(keys.map((k) => [k, values[k] === "" ? null : values[k]]));
  const { data, error } = await c.supabase
    .from(t.table)
    .update(patch)
    .eq("id", id)
    .eq("organization_id", c.organizationId)
    .eq("updated_at", expectedUpdatedAt)
    .select("id, updated_at");
  if (error) return failed(t, error, "update");
  if (!data || data.length !== 1) return { ok: false, state: { error: "stale_record" } };
  const saved = data[0] as { id: string; updated_at: string };
  opts.written?.({ id: saved.id, updatedAt: saved.updated_at });
  return audited(c, t, saved, "update", { changes, ...opts.audit });
}

// ── Fix wave W2, item 3: crew on an active load is not archived ──
// Archiving a driver, truck or trailer ends its open equipment assignments
// (0005) and leaves any load that names it unable to take its next step. A
// load "needs its crew" until it is delivered or cancelled: booked counts as
// well as ACTIVE_STATUSES, since a booked load that names a driver or a unit
// has been planned with it. The read runs as the user (RLS applies) and is
// bound to the session's room; a user who cannot see loads is not stopped
// here, but the database refuses the archive for every client all the same
// (migration 0008, refuse_archive_on_active_load: the three codes, mapped in
// failed()). This pre-check gives the dialog its answer before any write.

/** Statuses of a load that still holds the crew it names: everything but delivered and cancelled. */
export const LOAD_STATUSES_HOLDING_CREW: readonly LoadStatus[] = ["booked", ...ACTIVE_STATUSES];

/** The loads column that names a record of each crew table, and the code of the refusal. */
const CREW: Record<string, { column: "driver_id" | "truck_id" | "trailer_id"; code: string }> = {
  drivers: { column: "driver_id", code: "driver_on_active_load" },
  trucks: { column: "truck_id", code: "truck_on_active_load" },
  trailers: { column: "trailer_id", code: "trailer_on_active_load" },
};

/**
 * The number of a live load of the session's room that names record `id` of
 * `t` as its driver, truck or trailer and is neither delivered nor cancelled
 * (the first by number); null when there is none or `t` is not a crew table.
 */
export async function activeLoadOf(c: MutationCtx, t: EntityTable, id: string): Promise<{ ok: true; loadNumber: string | null } | { ok: false; fail: MutationResult }> {
  const crew = CREW[t.table];
  if (!crew) return { ok: true, loadNumber: null };
  const { data, error } = await c.supabase
    .from("loads")
    .select("load_number")
    .eq("organization_id", c.organizationId)
    .eq(crew.column, id)
    .in("status", LOAD_STATUSES_HOLDING_CREW as LoadStatus[])
    .is("archived_at", null)
    .order("load_number")
    .limit(1);
  if (error) {
    console.error(`[masterdata] active load check of ${t.table} failed:`, error.code, error.message);
    return { ok: false, fail: { ok: false, state: { error: "save_failed" } } };
  }
  const row = (data ?? [])[0] as { load_number: string } | undefined;
  return { ok: true, loadNumber: row?.load_number ?? null };
}

/**
 * Archives or restores. A record already in that state is left alone (no audit).
 * Archiving a driver, truck or trailer that is on an active load is refused
 * (`<driver|truck|trailer>_on_active_load`) before anything is written.
 * Restoring can hit a unique key that a live record took meanwhile: the field error comes back.
 */
export async function setArchived(c: MutationCtx, t: EntityTable, id: string, archived: boolean, opts: WriteOptions = {}): Promise<MutationResult> {
  const read = await readRow(c, t, id);
  if ("fail" in read) return read.fail;
  if ((read.row.archived_at !== null) === archived) return { ok: true, id };
  if (archived && CREW[t.table]) {
    const busy = await activeLoadOf(c, t, id);
    if (!busy.ok) return busy.fail;
    if (busy.loadNumber !== null) return { ok: false, state: { error: CREW[t.table].code } };
  }

  const { data, error } = await c.supabase
    .from(t.table)
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq("id", id)
    .eq("organization_id", c.organizationId)
    .select("id, updated_at");
  if (error) return failed(t, error, archived ? "archive" : "restore");
  if (!data || data.length !== 1) return { ok: false, state: { error: "not_found" } };
  const saved = data[0] as { id: string; updated_at: string };
  opts.written?.({ id: saved.id, updatedAt: saved.updated_at });
  return audited(c, t, saved, archived ? "archive" : "restore", { ...opts.audit });
}

/**
 * The ActionError an archive/restore action throws for a failed result: the
 * form code, else the first field code; a duplicate on restore gets its own
 * sentence ("restore_duplicate"), since there is no field to show it next to.
 */
export function archiveError(state: FormState, archived: boolean): ActionError {
  const field = Object.values(state.fieldErrors ?? {})[0];
  if (!state.error && field === "duplicate" && !archived) return new ActionError("restore_duplicate");
  return new ActionError(state.error ?? field ?? "save_failed");
}
