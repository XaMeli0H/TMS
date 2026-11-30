"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { roomChanged } from "@/lib/auth/room";
import { safeNextPath } from "@/lib/auth/safe-next";
import { loadUpdatePayload } from "@/lib/audit/load-changes";
import { recordAuditEvent } from "@/lib/audit/log";
import { utcToZonedLocal, zonedTimeToUtc } from "@/lib/format/datetime";
import { billingResettable } from "@/lib/loads/billing";
import { accountingSwitchedOff } from "@/lib/loads/card";
import { loadErrorCode, loadFailure } from "@/lib/loads/db-errors";
import { parseLoadForm, rowIndexes } from "@/lib/loads/form";
import { estimateEmptyMiles, estimateLoadedMiles } from "@/lib/loads/miles";
import { BILLING_STATUSES, defaultEquipment, MAX_STOPS } from "@/lib/loads/model";
import { getLoadFormOptions, getPlacesById } from "@/lib/loads/queries";
import { isIsoInstant, parseTooFast, validateStopEdit } from "@/lib/loads/status-machine";
import type { LoadFormOptions, PlaceOption } from "@/lib/loads/types";
import { afterActionHref } from "@/lib/loads/urls";
import { validateCrew, type LoadInput } from "@/lib/loads/validate";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import type { BillingStatus, LoadStatus, PodState, StopType } from "@/types/database";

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

/**
 * Refreshes /loads, and /live when the action was posted from it (`returnTo`,
 * user input: only its path through safeNextPath, compared with the one other
 * page that shows loads), so an action taken on /live leaves a fresh /live.
 * No other path is ever revalidated (final review A, Minor 9).
 */
const revalidate = (returnTo: unknown) => {
  revalidatePath("/loads");
  const from = new URL(safeNextPath(returnTo, "/loads"), "https://tms.internal").pathname;
  if (from === "/live") revalidatePath("/live");
};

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
  /** The time zone of the current stop's place (the first stop not departed); null without one. */
  current_stop_tz: string | null;
};
const CURRENT = "id, status, billing_status, driver_id, truck_id, delivered_at, updated_at, current_stop_tz";
const currentLoad = (supabase: SupabaseClient, organizationId: string, id: string) =>
  readOne<Current>("load read", supabase.from("load_list").select(CURRENT).eq("organization_id", organizationId).eq("id", id).maybeSingle());

/** `id` and `updated_at` (an ISO instant with offset, as the row gave it) of a form on an existing load, or null when either is missing or malformed. */
function target(form: FormData): { id: string; updatedAt: string } | null {
  const id = form.get("id");
  const updatedAt = form.get("updated_at");
  if (!isUuid(id) || !isIsoInstant(updatedAt)) return null;
  return { id: id.toLowerCase(), updatedAt };
}

/**
 * A database error as the form state of a dialog with `dialogFields`
 * (loadFailure): a field error only on a field the dialog has, else the form's
 * error (fix round 1, F3). An unknown error is logged and becomes save_failed.
 */
function dbFailure(error: DbError, values: Record<string, string>, what: string, dialogFields: readonly string[], fieldOf?: (field: string) => string | null): FormState {
  if (loadErrorCode(error) === null) console.error(`[loads] ${what} failed:`, error.code, error.message);
  return loadFailure(error, values, dialogFields, fieldOf);
}

const NOTE_DIALOG = ["note"] as const;
const CREW_DIALOG = ["driver_id", "co_driver_id", "truck_id", "trailer_id"] as const;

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
    revalidate(values.returnTo);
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
  "customer_id", "customer_ref", "load_type", "dispatcher_member_id", "sales_rep_member_id", "driver_id", "co_driver_id", "truck_id", "trailer_id",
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
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const organizationId = s.organization.id;
  const rawId = form.get("id");
  const editing = rawId !== null && rawId !== "";
  const t = editing ? target(form) : null;
  if (editing && t === null) return { error: "invalid_input", values };
  const stopRows = rowIndexes(form, "stops", MAX_STOPS + 1);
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
        supabase.from("load_charges").select("id, kind, amount_cents, description").eq("organization_id", organizationId).eq("load_id", t.id).order("sequence").limit(100),
      );
      before = { load, stops: stops ?? [], charges: charges ?? [] };
    }
    // On an edit the truck's last drop leaves out this load, as the edit dialog's options do.
    if (v.empty_mi !== null && v.truck_id !== null) options = await getLoadFormOptions(organizationId, t?.id ?? null);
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

  // A stored window the form showed unchanged keeps its instant (fix round 1, ruling 6): the
  // posted local text of a stop whose place did not change equals the stored instant in that
  // place's zone, so converting it again could only move it (the repeated fall-back hour
  // reads back as the earlier instant). The zone is the server's own read of the place.
  if (before) {
    const stored = new Map(before.stops.map((st) => [st.id, st]));
    v.stops.forEach((st, i) => {
      const was = st.id === null ? undefined : stored.get(st.id);
      const tz = placeById.get(st.place_id)?.timezone;
      if (!was || was.place_id !== st.place_id || tz === undefined) return;
      const posted = (k: "start_local" | "end_local") => {
        const raw = form.get(`stops.${stopRows[i]}.${k}`);
        return typeof raw === "string" ? raw.trim() : "";
      };
      if (posted("start_local") === utcToZonedLocal(was.appointment_start, tz)) st.appointment_start = was.appointment_start;
      if (was.appointment_end !== null && posted("end_local") === utcToZonedLocal(was.appointment_end, tz)) st.appointment_end = was.appointment_end;
    });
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
    co_driver_id: v.co_driver_id,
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
  if (error) {
    const dialog = ["customer_id", ...LOAD_FIELDS, "stops", ...stopRows.flatMap((n) => [`stops.${n}.stop_type`, `stops.${n}.place_id`])];
    return dbFailure(error, values, "save", dialog, fieldOf);
  }
  const loadId = data as string;

  let failed: FormState | null;
  if (before) {
    // A save that changed nothing writes no audit row (A1, addition 2); the save itself stands.
    const payload = loadUpdatePayload(LOAD_FIELDS, { load: before.load as unknown as Record<string, unknown>, stops: before.stops, charges: before.charges }, { load, stops: v.stops, charges: v.charges });
    failed = payload === null ? null : await audited(supabase, organizationId, loadId, "update", payload, values);
  } else {
    const { data: row } = await supabase.from("load_list").select("load_number").eq("organization_id", organizationId).eq("id", loadId).maybeSingle();
    failed = await audited(supabase, organizationId, loadId, "create", { load_number: (row as { load_number?: string } | null)?.load_number ?? null }, values);
  }
  if (failed) return failed;
  revalidate(form.get("returnTo"));
  redirect(afterActionHref(form.get("returnTo"), loadId));
}

// ── Crew ───────────────────────────────────────────────────────────────────

/**
 * Set the driver, co-driver, truck and trailer (fields driver_id, co_driver_id, truck_id, trailer_id).
 * The dialog always posts co_driver_id, so an absent one is no co-driver (0042).
 * An empty truck or trailer takes the driver's current unit (defaultEquipment).
 */
export async function assignLoad(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const fields = { driver_id: uuidField(form, "driver_id"), co_driver_id: uuidField(form, "co_driver_id"), truck_id: uuidField(form, "truck_id"), trailer_id: uuidField(form, "trailer_id") };
  const bad = Object.entries(fields).filter(([, x]) => x === "invalid");
  if (bad.length > 0) return { fieldErrors: Object.fromEntries(bad.map(([k]) => [k, "invalid"])), values };
  const chosen = fields as { driver_id: string | null; co_driver_id: string | null; truck_id: string | null; trailer_id: string | null };
  const crewErrors = validateCrew({ driverId: chosen.driver_id, coDriverId: chosen.co_driver_id });
  if (Object.keys(crewErrors).length > 0) return { fieldErrors: crewErrors, values };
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
  // The crew before the call, read in the room. The database function is called on every
  // submit, so every refusal (driver_inactive, asset_archived, stale_record, …) comes back as
  // before; only the audit row depends on the read: when the function wrote the crew the load
  // already had at the posted version, nothing changed and no row is written (polish A, item 8,
  // fix round 1). A failed read or a read at another version keeps the audit row.
  let had: { driver_id: string | null; co_driver_id: string | null; truck_id: string | null; trailer_id: string | null; updated_at: string } | null = null;
  try {
    had = await readOne("load read", supabase.from("load_list").select("driver_id, co_driver_id, truck_id, trailer_id, updated_at").eq("organization_id", organizationId).eq("id", t.id).maybeSingle());
  } catch {
    had = null;
  }
  const unchanged = had !== null && had.updated_at === t.updatedAt && had.driver_id === chosen.driver_id && had.co_driver_id === chosen.co_driver_id && had.truck_id === units.truck_id && had.trailer_id === units.trailer_id;

  const { error } = await supabase.rpc("assign_load", {
    p_org: organizationId,
    p_load_id: t.id,
    p_expected_updated_at: t.updatedAt,
    p_driver_id: chosen.driver_id,
    p_co_driver_id: chosen.co_driver_id,
    p_truck_id: units.truck_id,
    p_trailer_id: units.trailer_id,
  });
  if (error) return dbFailure(error, values, "assign", CREW_DIALOG);
  // The crew before, when read at the posted version, lets the feed say what was removed (A1, addition 2).
  const before = had !== null && had.updated_at === t.updatedAt ? { before: { driver_id: had.driver_id, co_driver_id: had.co_driver_id, truck_id: had.truck_id, trailer_id: had.trailer_id } } : {};
  const failed = unchanged ? null : await audited(supabase, organizationId, t.id, "assign", { driver_id: chosen.driver_id, co_driver_id: chosen.co_driver_id, truck_id: units.truck_id, trailer_id: units.trailer_id, ...before }, values);
  if (failed) return failed;
  revalidate(form.get("returnTo"));
  redirect(afterActionHref(form.get("returnTo"), t.id));
}

// ── Status ─────────────────────────────────────────────────────────────────

const TIME_CODES = new Set(["time_in_future", "time_before_previous", "time_too_old"]);

/**
 * Take the next step. The step's time, from exactly one of:
 *  - `at`: an ISO instant with an offset (the dialog's untouched default);
 *  - `at_local` ("YYYY-MM-DDTHH:mm"): read in the time zone of the current
 *    stop's place, which the server reads itself (fix round 1, F4; the room's
 *    zone when there is no current stop). A posted `at_tz` is not used: when
 *    present it must equal that zone, else the form is refused (invalid_input),
 *    because the dialog then showed the time in another zone;
 *  - neither: now.
 * Both `at` and `at_local` → invalid_input (no silent precedence). A local
 * time the clocks skip is a field error (nonexistent_time). Field errors land
 * on `at_local` (time codes; time_before_previous with the limit the
 * database names as `values.at_limit`, an ISO instant); every other refusal,
 * a crew problem included, is the form's error: the dialog has no crew
 * fields (F3).
 */
export async function advanceLoad(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const isoRaw = form.get("at");
  const localRaw = form.get("at_local");
  const iso = typeof isoRaw === "string" ? isoRaw.trim() : "";
  const local = typeof localRaw === "string" ? localRaw.trim() : "";
  if (iso !== "" && local !== "") return { error: "invalid_input", values };
  if (iso !== "" && !isIsoInstant(iso)) return { fieldErrors: { at_local: "invalid" }, values };
  if (local !== "" && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return { fieldErrors: { at_local: "invalid" }, values };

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

  let at: string | null = iso === "" ? null : iso;
  if (local !== "") {
    const tz = cur.current_stop_tz ?? s.timezone;
    const posted = form.get("at_tz");
    if (typeof posted === "string" && posted !== "" && posted !== tz) return { error: "invalid_input", values };
    const utc = zonedTimeToUtc(local, tz);
    if (utc === null) return { fieldErrors: { at_local: zonedTimeToUtc(`${local.slice(0, 10)}T12:00`, tz) === null ? "invalid" : "nonexistent_time" }, values };
    at = utc;
  }

  // Decision 12: the person confirmed the time of a step the database found too fast.
  const confirmed = form.get("confirm_time") === "1";
  const { data, error } = await supabase.rpc("advance_load", { p_org: organizationId, p_load_id: t.id, p_expected_updated_at: t.updatedAt, p_at: at, p_confirmed: confirmed });
  if (error) {
    const code = loadErrorCode(error);
    if (code === "step_too_fast") {
      // Asked, not refused: the dialog says the minutes and miles (DETAIL) and offers now in the stop's zone.
      const tooFast = parseTooFast(error.details);
      return { fieldErrors: { at_local: code }, values: { ...values, too_fast: tooFast ? `${tooFast.minutes};${tooFast.miles};${tooFast.previous}` : "", at_zone: cur.current_stop_tz ?? s.timezone } };
    }
    if (code !== null && TIME_CODES.has(code)) {
      // time_before_previous names its limit (the reference, DETAIL): the dialog says it in the field's zone (A1-1).
      const limit = code === "time_before_previous" && isIsoInstant(error.details) ? error.details : null;
      return { fieldErrors: { at_local: code }, values: limit === null ? values : { ...values, at_limit: limit } };
    }
    return dbFailure(error, values, "advance", []);
  }
  const failed = await audited(supabase, organizationId, t.id, "advance", { from: cur.status, to: data as LoadStatus, note: null }, values);
  if (failed) return failed;
  revalidate(form.get("returnTo"));
  redirect(afterActionHref(form.get("returnTo"), t.id));
}

/**
 * The sentence of a billing_started refusal that came from the database after
 * the dialog offered the step back (billing moved meanwhile), by who is acting,
 * as backRefusalMessage words the static line (A1 fix round 1, ruling 2): the
 * room's Accounting off → the one switched-off sentence; someone who can reset
 * it (accounting edit, and the billing status as now stored has a move) →
 * "Reset billing to change it."; anyone else → "Ask accounting …". A failed
 * read of the billing status leaves the right alone to decide.
 */
async function billingStartedCode(supabase: SupabaseClient, s: Awaited<ReturnType<typeof assertModule>>, organizationId: string, loadId: string): Promise<string> {
  if (accountingSwitchedOff(s)) return "billing_switched_off_locked";
  if (!hasModuleAccess(s, "accounting", "edit")) return "billing_started";
  try {
    const row = await readOne<{ billing_status: BillingStatus }>("billing read", supabase.from("load_list").select("billing_status").eq("organization_id", organizationId).eq("id", loadId).maybeSingle());
    if (row && !billingResettable(row.billing_status)) return "billing_started";
    // Billed: the way back is voiding the invoice (Phase 5), not a billing move.
    if (row && row.billing_status === "billed") return "billing_started_void";
  } catch {
    // The right decides.
  }
  return "billing_started_can_reset";
}

/** Undo the last step, with a note (field `note`). */
export async function stepBackLoad(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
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
    const code = loadErrorCode(error);
    if (code === "note_required") return { fieldErrors: { note: "note_required" }, values };
    // The crew changed after the card offered the step back (a race): the refusal names the way out, as the card does.
    if (code === "driver_inactive" || code === "asset_archived") return { error: `back_${code}`, values };
    if (code === "billing_started") return { error: await billingStartedCode(supabase, s, organizationId, t.id), values };
    return dbFailure(error, values, "step back", NOTE_DIALOG);
  }
  const failed = await audited(supabase, organizationId, t.id, "step_back", { from: cur.status, to: data as LoadStatus, note: n.note }, values);
  if (failed) return failed;
  revalidate(form.get("returnTo"));
  redirect(afterActionHref(form.get("returnTo"), t.id));
}

/** Cancel a load before delivery, with a note (field `note`). */
export async function cancelLoad(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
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
    return dbFailure(error, values, "cancel", NOTE_DIALOG);
  }
  const failed = await audited(supabase, organizationId, t.id, "cancel", { from: cur.status, to: "cancelled", note: n.note }, values);
  if (failed) return failed;
  revalidate(form.get("returnTo"));
  redirect(afterActionHref(form.get("returnTo"), t.id));
}

// ── Billing ────────────────────────────────────────────────────────────────

const BILLING_VALUES: readonly string[] = BILLING_STATUSES.map((b) => b.value);

/**
 * Move the billing status by hand (fields `to`, `note`, `pod_override`).
 * Needs loads view and accounting edit (spec 10а.7); a correction backwards
 * needs a note. Billed and paid are the invoice's (invoice_required). A move to
 * ready_to_bill needs an accepted POD (pod_required) unless `pod_override` is
 * posted ("on" or "true"), and then a note, which the status event and the
 * audit row carry (Phase 5, item 1).
 */
export async function setLoadBillingStatus(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "view");
  if (roomChanged(s, form)) return { error: "room_changed" };
  if (!hasModuleAccess(s, "accounting", "edit")) throw new ActionError("forbidden");
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const to = form.get("to");
  if (typeof to !== "string" || !BILLING_VALUES.includes(to)) return { fieldErrors: { to: "invalid_choice" }, values };
  const n = noteField(form);
  if ("error" in n) return { fieldErrors: { note: n.error }, values };
  const override = form.get("pod_override");
  const podOverride = override === "on" || override === "true";
  const organizationId = s.organization.id;
  const supabase = await createClient();
  let cur: (Current & { pod_state: PodState }) | null;
  try {
    cur = await readOne<Current & { pod_state: PodState }>("load read", supabase.from("load_list").select(`${CURRENT}, pod_state`).eq("organization_id", organizationId).eq("id", t.id).maybeSingle());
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
    p_pod_override: podOverride,
  });
  if (error) {
    if (loadErrorCode(error) === "note_required") return { fieldErrors: { note: "note_required" }, values };
    return dbFailure(error, values, "billing status", ["note", "to"]);
  }
  // The override is recorded only when it was used: a move to ready_to_bill without an accepted POD.
  const overrode = to === "ready_to_bill" && cur.pod_state !== "accepted" && podOverride;
  const failed = await audited(supabase, organizationId, t.id, "billing_status", { from: cur.billing_status, to, note: n.note === "" ? null : n.note, ...(overrode ? { pod_override: true } : {}) }, values);
  if (failed) return failed;
  revalidate(form.get("returnTo"));
  redirect(afterActionHref(form.get("returnTo"), t.id));
}
