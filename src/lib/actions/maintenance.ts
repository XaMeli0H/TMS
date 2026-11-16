"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertModule } from "@/lib/auth/guards";
import { roomChanged } from "@/lib/auth/room";
import { safeNextPath } from "@/lib/auth/safe-next";
import { recordAuditEvent } from "@/lib/audit/log";
import { todayIn } from "@/lib/format/datetime";
import { isIsoInstant } from "@/lib/loads/status-machine";
import { MAINTENANCE_CODE_FIELD, maintenanceErrorCode } from "@/lib/maintenance/db-errors";
import { parseCompletion, parseRepairFields, parseUnitKey, type RepairFields } from "@/lib/maintenance/form";
import { MAINTENANCE_PATH } from "@/lib/maintenance/screen";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import type { AssetType, RepairStatus } from "@/types/database";

// Writes of the maintenance module (Phase 8). The rules live in the database
// (migration 0013: the table's checks and guard, and repair_order_advance,
// repair_order_step_back, repair_order_cancel, which check maintenance:edit
// in the room themselves); these actions guard, read the form, write with the
// session's room (never a posted one), map the stable codes
// (src/lib/maintenance/db-errors.ts) and audit (entity "repair_order",
// audit_required_rights in migration 0001).
//
// Every failure is a readable state, never a throw, except the guards'
// refusals: a database error through maintenanceErrorCode (unknown →
// "save_failed", logged); a failed audit after a successful write →
// "audit_failed" (the change stands).

const ENTITY = "repair_order";

const revalidate = () => {
  revalidatePath(MAINTENANCE_PATH);
  revalidatePath("/trucks");
  revalidatePath("/trailers");
  revalidatePath("/loads");
};

const text = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
};

type DbError = { code?: string; message: string; details?: string | null };

/** A database failure as the form's state: a field error when the code belongs to a field of the form, else the form's error. */
function dbFailure(error: DbError, values: Record<string, string>, what: string, fields: readonly string[] = []): FormState {
  const code = maintenanceErrorCode(error);
  if (code === null) {
    console.error(`[maintenance] ${what} failed:`, error.code, error.message);
    return { error: "save_failed", values };
  }
  const shown = code === "no_next_step" ? "repair_no_next_step" : code;
  const field = MAINTENANCE_CODE_FIELD[code];
  return field !== undefined && fields.includes(field) ? { fieldErrors: { [field]: shown }, values } : { error: shown, values };
}

/** The audit row of a change that has already happened; on failure the change stands and the answer is audit_failed. */
async function audited(organizationId: string, id: string, action: "create" | "update" | "advance" | "step_back" | "cancel", payload: Record<string, unknown>): Promise<string | null> {
  try {
    await recordAuditEvent({ organizationId, entityType: ENTITY, entityId: id, action, payload });
    return null;
  } catch (e) {
    console.error(`[maintenance] repair order ${id}: ${action} done but not audited:`, e instanceof Error ? e.message : e);
    return "audit_failed";
  }
}

/** What the writes read of the stored repair order, in the session's room. */
type Head = { id: string; ro_number: string; unit_type: AssetType; status: RepairStatus; updated_at: string } & RepairFields;
async function head(organizationId: string, id: string): Promise<Head | null | "failed"> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("repair_order_list")
    .select(
      "id, ro_number, unit_type, status, updated_at, problem, kind, urgency, reported_by, reported_on, vendor, scheduled_on, odometer_mi, parts_cents, labor_cents, vendor_invoice_number, notes",
    )
    .eq("organization_id", organizationId)
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[maintenance] repair order read failed:", error.code, error.message);
    return "failed";
  }
  return (data as Head | null) ?? null;
}

/** `id` (a uuid) and `updated_at` (an ISO instant) of a form on one repair order, or null. */
function target(form: FormData): { id: string; updatedAt: string } | null {
  const id = form.get("id");
  const updatedAt = form.get("updated_at");
  if (!isUuid(id) || !isIsoInstant(updatedAt)) return null;
  return { id: id.toLowerCase(), updatedAt };
}

/** The screen with the repair order's card open, keeping the list state of `returnTo` (a /maintenance link). */
function cardHref(returnTo: unknown, id: string): string {
  const back = new URL(safeNextPath(returnTo, MAINTENANCE_PATH), "https://tms.internal");
  const u = back.pathname === MAINTENANCE_PATH ? back : new URL(MAINTENANCE_PATH, "https://tms.internal");
  for (const k of ["new", "edit", "for", "id"]) u.searchParams.delete(k);
  u.searchParams.set("id", id);
  return `${u.pathname}?${u.searchParams.toString()}`;
}

const FORM_FIELDS = ["unit", "problem", "kind", "urgency", "reported_by", "reported_on", "vendor", "scheduled_on", "odometer_mi", "parts", "labor", "vendor_invoice_number", "notes"];

/**
 * Create (no `id`; `unit` "truck:<id>" or "trailer:<id>") or edit (`id` and
 * the row's `updated_at`) a repair order. A new one is reported; its number
 * comes from the database. An edit never changes the unit or the state. On
 * success, to the screen with the repair order's card open.
 */
export async function saveRepairOrder(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("maintenance", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const organizationId = s.organization.id;
  const today = todayIn(s.timezone);
  const supabase = await createClient();
  const posted = form.get("id");

  if (posted === null || posted === "") {
    const unit = parseUnitKey(text(form, "unit"));
    const parsed = parseRepairFields(form, { unitType: unit?.type ?? "truck", status: "reported", today });
    const fieldErrors = parsed.ok ? {} : { ...parsed.fieldErrors };
    if (!unit) fieldErrors.unit = "unit_required";
    if (!parsed.ok || !unit) return { fieldErrors, values };
    const { data, error } = await supabase
      .from("repair_orders")
      .insert({
        organization_id: organizationId,
        unit_type: unit.type,
        truck_id: unit.type === "truck" ? unit.id : null,
        trailer_id: unit.type === "trailer" ? unit.id : null,
        ...parsed.value,
      })
      .select("id, ro_number, updated_at")
      .single();
    if (error) {
      // The unit is not a truck or trailer of this room (a composite foreign key).
      if (error.code === "23503") return { fieldErrors: { unit: "unit_required" }, values };
      return dbFailure(error, values, "create repair order", FORM_FIELDS);
    }
    const row = data as { id: string; ro_number: string; updated_at: string };
    const failed = await audited(organizationId, row.id, "create", { ro_number: row.ro_number, unit_type: unit.type, unit_id: unit.id, ...parsed.value });
    revalidate();
    if (failed) return { error: failed, values, saved: { id: row.id, updatedAt: row.updated_at } };
    redirect(cardHref(form.get("returnTo"), row.id));
  }

  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const was = await head(organizationId, t.id);
  if (was === "failed") return { error: "save_failed", values };
  if (!was) return { error: "not_found", values };
  if (was.updated_at !== t.updatedAt) return { error: "stale_record", values };
  if (was.status === "cancelled") return { error: "repair_closed", values };
  const parsed = parseRepairFields(form, { unitType: was.unit_type, status: was.status, today });
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };
  const v = parsed.value;

  // Optimistic: the row as the form saw it; nothing updated means someone saved in between.
  const { data, error } = await supabase
    .from("repair_orders")
    .update(v)
    .eq("organization_id", organizationId)
    .eq("id", t.id)
    .eq("updated_at", t.updatedAt)
    .select("id, updated_at");
  if (error) return dbFailure(error, values, "update repair order", FORM_FIELDS);
  if ((data ?? []).length !== 1) return { error: "stale_record", values };

  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const k of Object.keys(v) as (keyof RepairFields)[]) {
    const from = was[k] === undefined ? null : was[k];
    if (String(from) !== String(v[k])) [before[k], after[k]] = [from, v[k]];
  }
  let failed: string | null = null;
  if (Object.keys(after).length > 0) failed = await audited(organizationId, t.id, "update", { ro_number: was.ro_number, before, after });
  revalidate();
  if (failed) return { error: failed, values, saved: { id: t.id, updatedAt: (data as { updated_at: string }[])[0].updated_at } };
  redirect(cardHref(form.get("returnTo"), t.id));
}

/**
 * The next step (fields `id`, `updated_at`; to complete, `completed_on`
 * "YYYY-MM-DD", `parts` and `labor` in dollars). Field errors land on
 * `completed_on`, `parts`, `labor`.
 */
export async function advanceRepairOrder(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("maintenance", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const organizationId = s.organization.id;
  const was = await head(organizationId, t.id);
  if (was === "failed") return { error: "save_failed", values };
  if (!was) return { error: "not_found", values };

  let completion: { completed_on: string; parts_cents: number; labor_cents: number } | null = null;
  if (was.status === "in_service") {
    const parsed = parseCompletion(form, { today: todayIn(s.timezone), reportedOn: was.reported_on });
    if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };
    completion = parsed.value;
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("repair_order_advance", {
    p_org: organizationId,
    p_id: t.id,
    p_expected_updated_at: t.updatedAt,
    p_completed_on: completion?.completed_on ?? null,
    p_parts_cents: completion?.parts_cents ?? null,
    p_labor_cents: completion?.labor_cents ?? null,
  });
  if (error) return dbFailure(error, values, "advance repair order", ["completed_on", "parts", "labor"]);
  const failed = await audited(organizationId, t.id, "advance", { ro_number: was.ro_number, from: was.status, ...(completion ?? {}) });
  revalidate();
  return failed ? { error: failed, values } : {};
}

/** One step back (fields `id`, `updated_at`, `note`, required, at most 500 characters). Field errors land on `note`. */
export async function stepBackRepairOrder(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("maintenance", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const note = text(form, "note");
  const organizationId = s.organization.id;
  const was = await head(organizationId, t.id);
  if (was === "failed") return { error: "save_failed", values };
  if (!was) return { error: "not_found", values };
  const supabase = await createClient();
  const { error } = await supabase.rpc("repair_order_step_back", { p_org: organizationId, p_id: t.id, p_expected_updated_at: t.updatedAt, p_note: note });
  if (error) return dbFailure(error, values, "step back repair order", ["note"]);
  const failed = await audited(organizationId, t.id, "step_back", { ro_number: was.ro_number, from: was.status, note });
  revalidate();
  return failed ? { error: failed, values } : {};
}

/** Cancel (fields `id`, `updated_at`, optional `note`). Field errors land on `note`. */
export async function cancelRepairOrder(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("maintenance", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const note = text(form, "note");
  const organizationId = s.organization.id;
  const was = await head(organizationId, t.id);
  if (was === "failed") return { error: "save_failed", values };
  if (!was) return { error: "not_found", values };
  const supabase = await createClient();
  const { error } = await supabase.rpc("repair_order_cancel", { p_org: organizationId, p_id: t.id, p_expected_updated_at: t.updatedAt, p_note: note === "" ? null : note });
  if (error) return dbFailure(error, values, "cancel repair order", ["note"]);
  const failed = await audited(organizationId, t.id, "cancel", { ro_number: was.ro_number, from: was.status, note: note === "" ? null : note });
  revalidate();
  return failed ? { error: failed, values } : {};
}
