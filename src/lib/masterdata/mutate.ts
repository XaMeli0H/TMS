import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ActionError } from "@/lib/actions/action-error";
import { recordAuditEvent } from "@/lib/audit/log";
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

type PgError = { code?: string; message: string };

function failed(t: EntityTable, error: PgError, what: string): MutationResult {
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
export async function insertRecord(c: MutationCtx, t: EntityTable, values: Record<string, unknown>): Promise<MutationResult> {
  const { data, error } = await c.supabase
    .from(t.table)
    .insert({ ...values, organization_id: c.organizationId })
    .select("id, updated_at")
    .single();
  if (error || !data) return failed(t, error ?? { message: "no row returned" }, "insert");
  return audited(c, t, data as { id: string; updated_at: string }, "create", {});
}

/**
 * Optimistic locking: `expectedUpdatedAt` is the raw updated_at the form was
 * opened with. A different current value, or a guarded update that touches no
 * row (someone saved in between), is `stale_record`. Only changed fields are
 * written; nothing changed means no write and no audit. Audit "update" { changes }.
 */
export async function updateRecord(c: MutationCtx, t: EntityTable, id: string, expectedUpdatedAt: string, values: Record<string, unknown>): Promise<MutationResult> {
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
  return audited(c, t, data[0] as { id: string; updated_at: string }, "update", { changes });
}

/**
 * Archives or restores. A record already in that state is left alone (no audit).
 * Restoring can hit a unique key that a live record took meanwhile: the field error comes back.
 */
export async function setArchived(c: MutationCtx, t: EntityTable, id: string, archived: boolean): Promise<MutationResult> {
  const read = await readRow(c, t, id);
  if ("fail" in read) return read.fail;
  if ((read.row.archived_at !== null) === archived) return { ok: true, id };

  const { data, error } = await c.supabase
    .from(t.table)
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq("id", id)
    .eq("organization_id", c.organizationId)
    .select("id, updated_at");
  if (error) return failed(t, error, archived ? "archive" : "restore");
  if (!data || data.length !== 1) return { ok: false, state: { error: "not_found" } };
  return audited(c, t, data[0] as { id: string; updated_at: string }, archived ? "archive" : "restore", {});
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
