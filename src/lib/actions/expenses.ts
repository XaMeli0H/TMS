"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertModule } from "@/lib/auth/guards";
import { roomChanged } from "@/lib/auth/room";
import { safeNextPath } from "@/lib/auth/safe-next";
import { recordAuditEvent } from "@/lib/audit/log";
import { EXPENSE_CODE_FIELD, expenseErrorCode } from "@/lib/expenses/db-errors";
import { parseExpense, type ExpenseFields } from "@/lib/expenses/form";
import { EXPENSES_PATH } from "@/lib/expenses/model";
import { todayIn } from "@/lib/format/datetime";
import { isIsoInstant } from "@/lib/loads/status-machine";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";

// Writes of truck expenses (Phase 11). The rules live in the database too
// (migration 0016: the table's checks, the same-room foreign keys, the guard
// trigger: an archived expense is closed, the day is not after today in the
// room's zone); these actions guard (accounting edit), read the form with
// the room's today, write with the session's room (never a posted one),
// check how many rows an update touched, map the stable codes
// (src/lib/expenses/db-errors.ts) and audit (audit_required_rights in
// migration 0001). The audit row holds the kind, day, truck and amount.
//
// Every failure is a readable state, never a throw, except the guards'
// refusals: a database error through expenseErrorCode (unknown →
// "save_failed", logged); a failed audit after a successful write →
// "audit_failed" (the change stands).

const EXPENSE = "unit_expense";

const revalidate = () => {
  revalidatePath(EXPENSES_PATH);
  revalidatePath("/trucks");
  revalidatePath("/reports");
};

type DbError = { code?: string; message: string; details?: string | null };

const FORM_FIELDS = ["kind", "occurred_on", "truck_id", "driver_id", "amount", "gallons", "state", "vendor", "odometer_mi", "notes", "load_number"] as const;

/** A database failure as the form's state: a field error when the code belongs to a field of the form, else the form's error. */
function dbFailure(error: DbError, values: Record<string, string>, what: string): FormState {
  const code = expenseErrorCode(error);
  if (code === null) {
    console.error(`[expenses] ${what} failed:`, error.code, error.message);
    return { error: "save_failed", values };
  }
  const field = EXPENSE_CODE_FIELD[code];
  return field !== undefined && (FORM_FIELDS as readonly string[]).includes(field) ? { fieldErrors: { [field]: code }, values } : { error: code, values };
}

/** One writer, so src/lib/audit/mapping.test.ts resolves each (type, action) pair exactly. */
async function auditExpense(organizationId: string, id: string, action: "create" | "update" | "archive", payload: Record<string, unknown>): Promise<string | null> {
  try {
    await recordAuditEvent({ organizationId, entityType: EXPENSE, entityId: id, action, payload });
    return null;
  } catch (e) {
    console.error(`[expenses] ${EXPENSE} ${id}: ${action} done but not audited:`, e instanceof Error ? e.message : e);
    return "audit_failed";
  }
}

/** Where a successful save returns: the posted `returnTo` when it is the Expenses tab, else the tab. */
function back(returnTo: unknown): string {
  const to = safeNextPath(returnTo, EXPENSES_PATH);
  return to === EXPENSES_PATH || to.startsWith(`${EXPENSES_PATH}?`) ? to : EXPENSES_PATH;
}

type Before = ExpenseFields & { id: string; load_id: string | null; archived_at: string | null; updated_at: string };

/**
 * Add (no `id`) or edit (`id`, `updated_at`) an expense of a truck. Amount in
 * dollars, gallons with up to three decimals, the load by its number. On
 * success, back to the list (`returnTo`).
 */
export async function saveExpense(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const organizationId = s.organization.id;
  const parsed = parseExpense(form, todayIn(s.timezone));
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };
  const { fields, loadNumber } = parsed.value;
  const supabase = await createClient();

  let loadId: string | null = null;
  if (loadNumber !== null) {
    const found = await supabase.rpc("expense_load_lookup", { p_org: organizationId, p_load_number: loadNumber });
    if (found.error) return dbFailure(found.error, values, "find load");
    if (!isUuid(found.data)) return { fieldErrors: { load_number: "expense_load_not_found" }, values };
    loadId = found.data.toLowerCase();
  }
  const row = { ...fields, load_id: loadId };
  const posted = form.get("id");

  if (posted === null || posted === "") {
    const { data, error } = await supabase
      .from("unit_expenses")
      .insert({ organization_id: organizationId, ...row })
      .select("id, updated_at")
      .single();
    if (error) return dbFailure(error, values, "create expense");
    const made = data as { id: string; updated_at: string };
    const failed = await auditExpense(organizationId, made.id, "create", { kind: row.kind, occurred_on: row.occurred_on, truck_id: row.truck_id, amount_cents: row.amount_cents });
    revalidate();
    if (failed) return { error: failed, values, saved: { id: made.id, updatedAt: made.updated_at } };
    redirect(back(form.get("returnTo")));
  }

  const id = form.get("id");
  const updatedAt = form.get("updated_at");
  if (!isUuid(id) || !isIsoInstant(updatedAt)) return { error: "invalid_input", values };
  const was = await supabase
    .from("unit_expenses")
    .select("id, kind, occurred_on, truck_id, driver_id, load_id, amount_cents, gallons, state, vendor, odometer_mi, notes, archived_at, updated_at")
    .eq("organization_id", organizationId)
    .eq("id", id.toLowerCase())
    .maybeSingle();
  if (was.error) return dbFailure(was.error, values, "read expense");
  const before = was.data as Before | null;
  if (!before || before.archived_at !== null) return { error: "not_found", values };
  if (before.updated_at !== updatedAt) return { error: "stale_record", values };
  const { data, error } = await supabase
    .from("unit_expenses")
    .update(row)
    .eq("organization_id", organizationId)
    .eq("id", before.id)
    .eq("updated_at", updatedAt)
    .is("archived_at", null)
    .select("id, updated_at");
  if (error) return dbFailure(error, values, "update expense");
  if ((data ?? []).length !== 1) return { error: "stale_record", values };
  const from: Record<string, unknown> = {};
  const to: Record<string, unknown> = {};
  for (const k of Object.keys(row) as (keyof typeof row)[]) {
    const a = before[k] ?? null;
    const b = row[k] ?? null;
    // Numbers may come back as "125.500": equal by value is unchanged.
    const same = a === null || b === null ? a === b : String(a) === String(b) || (typeof b === "number" && Number(a) === b);
    if (!same) [from[k], to[k]] = [a, b];
  }
  let failed: string | null = null;
  if (Object.keys(to).length > 0) failed = await auditExpense(organizationId, before.id, "update", { truck_id: row.truck_id, before: from, after: to });
  revalidate();
  if (failed) return { error: failed, values, saved: { id: before.id, updatedAt: (data as { updated_at: string }[])[0].updated_at } };
  redirect(back(form.get("returnTo")));
}

/** Archives an expense (`id`, `updated_at`): it leaves the list, the totals and every report. */
export async function archiveExpense(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const id = form.get("id");
  const updatedAt = form.get("updated_at");
  if (!isUuid(id) || !isIsoInstant(updatedAt)) return { error: "invalid_input" };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const was = await supabase
    .from("unit_expenses")
    .select("id, kind, occurred_on, truck_id, amount_cents, archived_at, updated_at")
    .eq("organization_id", organizationId)
    .eq("id", id.toLowerCase())
    .maybeSingle();
  if (was.error) return dbFailure(was.error, {}, "read expense");
  const e = was.data as { id: string; kind: string; occurred_on: string; truck_id: string; amount_cents: number; archived_at: string | null; updated_at: string } | null;
  if (!e || e.archived_at !== null) return { error: "not_found" };
  if (e.updated_at !== updatedAt) return { error: "stale_record" };
  const { data, error } = await supabase
    .from("unit_expenses")
    .update({ archived_at: new Date().toISOString() })
    .eq("organization_id", organizationId)
    .eq("id", e.id)
    .eq("updated_at", updatedAt)
    .is("archived_at", null)
    .select("id");
  if (error) return dbFailure(error, {}, "archive expense");
  if ((data ?? []).length !== 1) return { error: "stale_record" };
  const failed = await auditExpense(organizationId, e.id, "archive", { kind: e.kind, occurred_on: e.occurred_on, truck_id: e.truck_id, amount_cents: e.amount_cents });
  revalidate();
  return failed ? { error: failed } : {};
}
