"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { recordAuditEvent } from "@/lib/audit/log";
import { zonedTimeToUtc } from "@/lib/format/datetime";
import { loadErrorCode, loadErrorField } from "@/lib/loads/db-errors";
import { parseLoadForm, rowIndexes } from "@/lib/loads/form";
import { estimateEmptyMiles, estimateLoadedMiles } from "@/lib/loads/miles";
import { BILLING_STATUSES, defaultEquipment } from "@/lib/loads/model";
import { getLoadFormOptions, getPlacesById } from "@/lib/loads/queries";
import { ISO_INSTANT, validateStopEdit } from "@/lib/loads/status-machine";
import type { LoadFormOptions, PlaceOption } from "@/lib/loads/types";
import { afterActionHref } from "@/lib/loads/urls";
import type { LoadInput } from "@/lib/loads/validate";
import { diffValues } from "@/lib/masterdata/diff";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import type { BillingStatus, LoadStatus, StopType } from "@/types/database";

// Writes of loads. The rules live in the database (migration 0008, section 9:
// save_load, assign_load, advance_load, step_back_load, cancel_load,
// set_load_billing_status, and the guards that hold for every client route);
// these actions guard, read the form, call the function with the session's
// room (never a posted one), map its stable codes and audit.
//
// Every failure is a readable FormState: a database error through
// loadErrorCode (unknown → "save_failed", logged); a failed helper read →
// "save_failed"; a failed audit after a successful write → "audit_failed"
// with `saved` (the change stands; the form can be saved again). Only the
// guards throw (ActionError), and setLoadBillingStatus without accounting edit.

const ENTITY = "load";
const MAX_NOTE = 2000;

const revalidate = () => revalidatePath("/loads");

type DbError = { code?: string; message: string; details?: string | null };
class ReadFailed extends Error {}

/** A read bound to the room; a database error becomes ReadFailed (logged without row data). */
async function readOne<T>(what: string, q: PromiseLike<{ data: unknown; error: DbError | null }>): Promise<T | null> {
  const { data, error } = await q;
  if (error) {
    console.error(`[loads] ${what} failed:`, error.code, error.message);
    throw new ReadFailed(what);
  }
  return (data as T | null) ?? null;
}

/** The load row an action works on, read in the session's room. */
type Current = {
  id: string;
  status: LoadStatus;
  billing_status: BillingStatus;
  driver_id: string | null;
  truck_id: string | null;
  delivered_at: string | null;
  updated_at: string;
};
const CURRENT = "id, status, billing_status, driver_id, truck_id, delivered_at, updated_at";
const currentLoad = (supabase: SupabaseClient, organizationId: string, id: string) =>
  readOne<Current>("load read", supabase.from("load_list").select(CURRENT).eq("organization_id", organizationId).eq("id", id).maybeSingle());

/** `id` and `updated_at` of a form on an existing load, or null when either is missing or malformed. */
function target(form: FormData): { id: string; updatedAt: string } | null {
  const id = form.get("id");
  const updatedAt = form.get("updated_at");
  if (!isUuid(id) || typeof updatedAt !== "string" || updatedAt === "") return null;
  return { id: id.toLowerCase(), updatedAt };
}

/** A database error as the form state: a field error when the error names a field the form has, else the form's error. */
function dbFailure(error: DbError, values: Record<string, string>, what: string, fieldOf?: (field: string) => string | null): FormState {
  const code = loadErrorCode(error);
  if (code === null) {
    console.error(`[loads] ${what} failed:`, error.code, error.message);
    return { error: "save_failed", values };
  }
  const field = loadErrorField(error);
  const name = field === null ? null : fieldOf ? fieldOf(field) : field;
  return name ? { fieldErrors: { [name]: code }, values } : { error: code, values };
}

/**
 * Records the audit row of a write that has already happened. On failure the
 * write stands: the readable state "audit_failed" with the row's new
 * updated_at, so the form can be posted again (never a throw, never plain success).
 */
async function audited(
  supabase: SupabaseClient,
  organizationId: string,
  loadId: string,
  action: string,
  payload: Record<string, unknown>,
  values: Record<string, string>,
): Promise<FormState | null> {
  try {
    await recordAuditEvent({ organizationId, entityType: ENTITY, entityId: loadId, action, payload });
    return null;
  } catch (e) {
    console.error(`[loads] load ${loadId}: ${action} saved but not audited:`, e instanceof Error ? e.message : e);
    revalidate();
    const { data } = await supabase.from("load_list").select("updated_at").eq("organization_id", organizationId).eq("id", loadId).maybeSingle();
    const updatedAt = (data as { updated_at?: string } | null)?.updated_at;
    return updatedAt ? { error: "audit_failed", values, saved: { id: loadId, updatedAt } } : { error: "audit_failed", values };
  }
}

/** A uuid field: the value, null when empty, or "invalid". */
function uuidField(form: FormData, key: string): string | null | "invalid" {
  const v = form.get(key);
  if (v === null || (typeof v === "string" && v.trim() === "")) return null;
  return isUuid(typeof v === "string" ? v.trim() : v) ? (v as string).trim().toLowerCase() : "invalid";
}

/** The optional note of a status dialog: trimmed text, or a field error. */
function noteField(form: FormData): { note: string } | { error: string } {
  const v = form.get("note");
  const note = typeof v === "string" ? v.trim() : "";
  return note.length > MAX_NOTE ? { error: "too_long" } : { note };
}

// ── Create and edit ────────────────────────────────────────────────────────

/** The stop list of `id` as stored, for validateStopEdit and the audit. */
type StoredStop = { id: string; stop_type: StopType; place_id: string; arrived_at: string | null; departed_at: string | null; appointment_start: string; appointment_end: string | null; reference: string | null; notes: string | null };
type StoredCharge = { id: string; kind: string; amount_cents: number; description: string | null };
const LOAD_FIELDS = [
  "customer_id", "customer_ref", "load_type", "dispatcher_member_id", "sales_rep_member_id", "driver_id", "truck_id", "trailer_id",
  "commodity", "weight_lb", "loaded_mi", "empty_mi", "loaded_mi_estimated", "empty_mi_estimated", "notes",
] as const;

/**
 * Create (no `id`) or edit (`id` and the row's raw `updated_at`) a load with
 * its stops and charges. The dispatcher of a new load defaults to the
 * signer; *_mi_estimated is true when the miles equal the server's estimate
 * from the places' coordinates (empty miles from the truck's last drop).
 */
export async function saveLoad(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  const values = formValues(form);
  const organizationId = s.organization.id;
  const rawId = form.get("id");
  const editing = rawId !== null && rawId !== "";
  const t = editing ? target(form) : null;
  if (editing && t === null) return { error: "invalid_input", values };
  const stopRows = rowIndexes(form, "stops", 21);
  const postedPlaces = stopRows.map((n) => form.get(`stops.${n}.place_id`)).filter((v): v is string => typeof v === "string");

  let places: PlaceOption[];
  try {
    places = await getPlacesById(organizationId, postedPlaces.map((p) => p.trim()));
  } catch {
    return { error: "save_failed", values };
  }
  const placeById = new Map(places.map((p) => [p.id, p]));
  const parsed = parseLoadForm(form, { placeTimezones: Object.fromEntries(places.map((p) => [p.id, p.timezone])) });
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };
  const v: LoadInput = parsed.value;
  /** A stop key of the database (index in the posted order) → the posted input name. */
  const fieldOf = (field: string) => {
    const m = /^stops\.(\d+)\.(\w+)$/.exec(field);
    if (!m) return field;
    const posted = stopRows[Number(m[1])];
    return posted === undefined ? "stops" : `stops.${posted}.${m[2]}`;
  };

  const supabase = await createClient();
  let before: { load: Current & Record<string, unknown>; stops: StoredStop[]; charges: StoredCharge[] } | null = null;
  let options: LoadFormOptions | null = null;
  try {
    if (t) {
      const load = await readOne<Current & Record<string, unknown>>("load read", supabase.from("loads").select("*").eq("organization_id", organizationId).eq("id", t.id).is("archived_at", null).maybeSingle());
      if (!load) return { error: "not_found", values };
      if (load.updated_at !== t.updatedAt) return { error: "stale_record", values };
      const stops = await readOne<StoredStop[]>(
        "stops read",
        supabase.from("load_stops").select("id, stop_type, place_id, arrived_at, departed_at, appointment_start, appointment_end, reference, notes").eq("organization_id", organizationId).eq("load_id", t.id).order("sequence").limit(100),
      );
      const charges = await readOne<StoredCharge[]>(
        "charges read",
        supabase.from("load_charges").select("id, kind, amount_cents, description").eq("organization_id", organizationId).eq("load_id", t.id).order("created_at").order("id").limit(100),
      );
      before = { load, stops: stops ?? [], charges: charges ?? [] };
    }
    if (v.empty_mi !== null && v.truck_id !== null) options = await getLoadFormOptions(organizationId);
  } catch {
    return { error: "save_failed", values };
  }

  // The stop-lock rule, with every field error at once (save_load refuses the same, first error only).
  if (before) {
    const errors = validateStopEdit({ ...before.load, stops: before.stops }, v.stops);
    if (Object.keys(errors).length > 0) {
      return { fieldErrors: Object.fromEntries(Object.entries(errors).map(([k, c]) => [fieldOf(k), c])), values };
    }
  }

  // Estimates: the form fills the miles from coordinates; a typed value is not an estimate.
  const coords = v.stops.map((st) => placeById.get(st.place_id) ?? { lat: null, lng: null });
  const loadedEstimate = estimateLoadedMiles(coords).miles;
  const firstPickup = v.stops.findIndex((st) => st.stop_type === "pickup");
  const lastDrop = options?.trucks.find((x) => x.id === v.truck_id)?.last_drop ?? null;
  const emptyEstimate = firstPickup === -1 ? null : estimateEmptyMiles(lastDrop, coords[firstPickup]);
  const dispatcher = v.dispatcher_member_id ?? (before ? null : (s.member?.id ?? null));
  const load = {
    customer_id: v.customer_id,
    customer_ref: v.customer_ref,
    load_type: v.load_type,
    dispatcher_member_id: dispatcher,
    sales_rep_member_id: v.sales_rep_member_id,
    driver_id: v.driver_id,
    truck_id: v.truck_id,
    trailer_id: v.trailer_id,
    commodity: v.commodity,
    weight_lb: v.weight_lb,
    loaded_mi: v.loaded_mi,
    empty_mi: v.empty_mi,
    loaded_mi_estimated: v.loaded_mi !== null && loadedEstimate !== null && v.loaded_mi === loadedEstimate,
    empty_mi_estimated: v.empty_mi !== null && emptyEstimate !== null && v.empty_mi === emptyEstimate,
    notes: v.notes,
  };

  const { data, error } = await supabase.rpc("save_load", {
    p_org: organizationId,
    p_load_id: t?.id ?? null,
    p_expected_updated_at: t?.updatedAt ?? null,
    p_load: load,
    p_stops: v.stops,
    p_charges: v.charges,
  });
  if (error) return dbFailure(error, values, "save", fieldOf);
  const loadId = data as string;

  let failed: FormState | null;
  if (before) {
    const changes: Record<string, unknown> = diffValues(
      Object.fromEntries(LOAD_FIELDS.map((k) => [k, before.load[k] ?? null])),
      load,
    );
    const stopKey = (x: { id: string | null; stop_type: string; place_id: string; appointment_start: string; appointment_end: string | null; reference: string | null; notes: string | null }) =>
      [x.id, x.stop_type, x.place_id, Date.parse(x.appointment_start), x.appointment_end === null ? null : Date.parse(x.appointment_end), x.reference, x.notes];
    if (JSON.stringify(before.stops.map(stopKey)) !== JSON.stringify(v.stops.map(stopKey))) changes.stops = { from: before.stops.length, to: v.stops.length };
    const chargeKey = (x: { id: string | null; kind: string; amount_cents: number; description: string | null }) => [x.id, x.kind, x.amount_cents, x.description];
    if (JSON.stringify(before.charges.map(chargeKey)) !== JSON.stringify(v.charges.map(chargeKey))) {
      changes.charges = { from: before.charges.reduce((a, c) => a + c.amount_cents, 0), to: v.charges.reduce((a, c) => a + c.amount_cents, 0) };
    }
    failed = await audited(supabase, organizationId, loadId, "update", { changes }, values);
  } else {
    const { data: row } = await supabase.from("load_list").select("load_number").eq("organization_id", organizationId).eq("id", loadId).maybeSingle();
    failed = await audited(supabase, organizationId, loadId, "create", { load_number: (row as { load_number?: string } | null)?.load_number ?? null }, values);
  }
  if (failed) return failed;
  revalidate();
  redirect(afterActionHref(form.get("returnTo"), loadId));
}

// ── Crew ───────────────────────────────────────────────────────────────────

/**
 * Set the driver, truck and trailer (fields driver_id, truck_id, trailer_id).
 * An empty truck or trailer takes the driver's current unit (defaultEquipment).
 */
export async function assignLoad(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const fields = { driver_id: uuidField(form, "driver_id"), truck_id: uuidField(form, "truck_id"), trailer_id: uuidField(form, "trailer_id") };
  const bad = Object.entries(fields).filter(([, x]) => x === "invalid");
  if (bad.length > 0) return { fieldErrors: Object.fromEntries(bad.map(([k]) => [k, "invalid"])), values };
  const chosen = fields as { driver_id: string | null; truck_id: string | null; trailer_id: string | null };
  const organizationId = s.organization.id;

  let driverUnits: { truck_id: string | null; trailer_id: string | null } | null = null;
  if (chosen.driver_id !== null && (chosen.truck_id === null || chosen.trailer_id === null)) {
    try {
      driverUnits = (await getLoadFormOptions(organizationId)).drivers.find((d) => d.id === chosen.driver_id) ?? null;
    } catch {
      return { error: "save_failed", values };
    }
  }
  const units = defaultEquipment(driverUnits, { truck_id: chosen.truck_id, trailer_id: chosen.trailer_id });

  const supabase = await createClient();
  const { error } = await supabase.rpc("assign_load", {
    p_org: organizationId,
    p_load_id: t.id,
    p_expected_updated_at: t.updatedAt,
    p_driver_id: chosen.driver_id,
    p_truck_id: units.truck_id,
    p_trailer_id: units.trailer_id,
  });
  if (error) return dbFailure(error, values, "assign");
  const failed = await audited(supabase, organizationId, t.id, "assign", { driver_id: chosen.driver_id, truck_id: units.truck_id, trailer_id: units.trailer_id }, values);
  if (failed) return failed;
  revalidate();
  redirect(afterActionHref(form.get("returnTo"), t.id));
}

// ── Status ─────────────────────────────────────────────────────────────────

const TIME_CODES = new Set(["time_in_future", "time_before_previous"]);

/**
 * Take the next step. The time is `at` (an ISO instant with offset, the
 * dialog's untouched default), else `at_local` read in the zone `at_tz` (the
 * stop's place), else now. A local time the clocks skip is a field error.
 */
export async function advanceLoad(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };

  let at: string | null = null;
  const iso = form.get("at");
  const local = form.get("at_local");
  if (typeof iso === "string" && iso.trim() !== "") {
    if (!ISO_INSTANT.test(iso.trim()) || Number.isNaN(Date.parse(iso.trim()))) return { fieldErrors: { at_local: "invalid" }, values };
    at = iso.trim();
  } else if (typeof local === "string" && local.trim() !== "") {
    const tz = form.get("at_tz");
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local.trim()) || typeof tz !== "string") return { fieldErrors: { at_local: "invalid" }, values };
    let utc: string | null;
    try {
      utc = zonedTimeToUtc(local.trim(), tz);
    } catch {
      return { fieldErrors: { at_local: "invalid" }, values };
    }
    if (utc === null) {
      const day = (() => {
        try {
          return zonedTimeToUtc(`${local.trim().slice(0, 10)}T12:00`, tz);
        } catch {
          return null;
        }
      })();
      return { fieldErrors: { at_local: day === null ? "invalid" : "nonexistent_time" }, values };
    }
    at = utc;
  }

  const organizationId = s.organization.id;
  const supabase = await createClient();
  let cur: Current | null;
  try {
    cur = await currentLoad(supabase, organizationId, t.id);
  } catch {
    return { error: "save_failed", values };
  }
  if (!cur) return { error: "not_found", values };
  if (cur.updated_at !== t.updatedAt) return { error: "stale_record", values };

  const { data, error } = await supabase.rpc("advance_load", { p_org: organizationId, p_load_id: t.id, p_expected_updated_at: t.updatedAt, p_at: at });
  if (error) {
    const code = loadErrorCode(error);
    if (code !== null && TIME_CODES.has(code)) return { fieldErrors: { at_local: code }, values };
    return dbFailure(error, values, "advance");
  }
  const failed = await audited(supabase, organizationId, t.id, "advance", { from: cur.status, to: data as LoadStatus, note: null }, values);
  if (failed) return failed;
  revalidate();
  redirect(afterActionHref(form.get("returnTo"), t.id));
}

/** Undo the last step, with a note (field `note`). */
export async function stepBackLoad(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const n = noteField(form);
  if ("error" in n) return { fieldErrors: { note: n.error }, values };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  let cur: Current | null;
  try {
    cur = await currentLoad(supabase, organizationId, t.id);
  } catch {
    return { error: "save_failed", values };
  }
  if (!cur) return { error: "not_found", values };
  if (cur.updated_at !== t.updatedAt) return { error: "stale_record", values };

  const { data, error } = await supabase.rpc("step_back_load", { p_org: organizationId, p_load_id: t.id, p_expected_updated_at: t.updatedAt, p_note: n.note });
  if (error) {
    if (loadErrorCode(error) === "note_required") return { fieldErrors: { note: "note_required" }, values };
    return dbFailure(error, values, "step back");
  }
  const failed = await audited(supabase, organizationId, t.id, "step_back", { from: cur.status, to: data as LoadStatus, note: n.note }, values);
  if (failed) return failed;
  revalidate();
  redirect(afterActionHref(form.get("returnTo"), t.id));
}

/** Cancel a load before delivery, with a note (field `note`). */
export async function cancelLoad(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const n = noteField(form);
  if ("error" in n) return { fieldErrors: { note: n.error }, values };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  let cur: Current | null;
  try {
    cur = await currentLoad(supabase, organizationId, t.id);
  } catch {
    return { error: "save_failed", values };
  }
  if (!cur) return { error: "not_found", values };
  if (cur.updated_at !== t.updatedAt) return { error: "stale_record", values };

  const { error } = await supabase.rpc("cancel_load", { p_org: organizationId, p_load_id: t.id, p_expected_updated_at: t.updatedAt, p_note: n.note });
  if (error) {
    if (loadErrorCode(error) === "note_required") return { fieldErrors: { note: "note_required" }, values };
    return dbFailure(error, values, "cancel");
  }
  const failed = await audited(supabase, organizationId, t.id, "cancel", { from: cur.status, to: "cancelled", note: n.note }, values);
  if (failed) return failed;
  revalidate();
  redirect(afterActionHref(form.get("returnTo"), t.id));
}

// ── Billing ────────────────────────────────────────────────────────────────

const BILLING_VALUES: readonly string[] = BILLING_STATUSES.map((b) => b.value);

/**
 * Move the billing status (fields `to`, `note`). Needs loads view and
 * accounting edit (spec 10а.7); a correction backwards needs a note.
 */
export async function setLoadBillingStatus(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "view");
  if (!hasModuleAccess(s, "accounting", "edit")) throw new ActionError("forbidden");
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const to = form.get("to");
  if (typeof to !== "string" || !BILLING_VALUES.includes(to)) return { fieldErrors: { to: "invalid_choice" }, values };
  const n = noteField(form);
  if ("error" in n) return { fieldErrors: { note: n.error }, values };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  let cur: Current | null;
  try {
    cur = await currentLoad(supabase, organizationId, t.id);
  } catch {
    return { error: "save_failed", values };
  }
  if (!cur) return { error: "not_found", values };
  if (cur.updated_at !== t.updatedAt) return { error: "stale_record", values };

  const { error } = await supabase.rpc("set_load_billing_status", {
    p_org: organizationId,
    p_load_id: t.id,
    p_expected_updated_at: t.updatedAt,
    p_to: to,
    p_note: n.note === "" ? null : n.note,
  });
  if (error) {
    if (loadErrorCode(error) === "note_required") return { fieldErrors: { note: "note_required" }, values };
    return dbFailure(error, values, "billing status");
  }
  const failed = await audited(supabase, organizationId, t.id, "billing_status", { from: cur.billing_status, to, note: n.note === "" ? null : n.note }, values);
  if (failed) return failed;
  revalidate();
  redirect(afterActionHref(form.get("returnTo"), t.id));
}
