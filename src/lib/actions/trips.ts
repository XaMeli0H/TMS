"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { tripPanelHref } from "@/lib/loads/urls";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertModule } from "@/lib/auth/guards";
import { roomChanged } from "@/lib/auth/room";
import { recordAuditEvent } from "@/lib/audit/log";
import { isIsoInstant } from "@/lib/loads/status-machine";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import { moveInOrder, splitTotal, withNewStops } from "@/lib/trips/plan";
import { getTrip, type TripDetail } from "@/lib/trips/queries";
import { auditTripCrew, recalcTrip, takeOutOfTrip, tripErrorCode } from "@/lib/trips/recalc";

// Writes of trips (0046). The rules live in the database (create_trip,
// add_to_trip, leave_trip, save_trip_plan, assign_trip_crew, under the trip's
// lock); these actions guard, read the form, compute the shared order's miles
// (recalc.ts) and audit: trip/<action> on the trip, load/assign on each load
// whose crew a trip changed. A failed audit after a write is "audit_failed";
// the write stands.

const MIN_LOADS = 2;
const MAX_LOADS = 5;
/** A trip total: up to 5 loads of 10000 mi each, one decimal. */
const TRIP_MAX_MI = 50_000;

const revalidate = () => revalidatePath("/loads");

/** `trip_id` and `updated_at` of a trip form, or null. */
function tripTarget(form: FormData): { id: string; updatedAt: string } | null {
  const id = form.get("trip_id");
  const updatedAt = form.get("updated_at");
  if (!isUuid(id) || !isIsoInstant(updatedAt)) return null;
  return { id: id.toLowerCase(), updatedAt };
}

/** A miles field of a trip form: null when empty, the number, or "invalid". */
function milesField(form: FormData, name: string): number | null | "invalid" {
  const raw = form.get(name);
  const v = typeof raw === "string" ? raw.trim().replace(/,/g, "") : "";
  if (v === "") return null;
  if (!/^\d{1,5}(\.\d)?$/.test(v)) return "invalid";
  const n = Number(v);
  return n <= TRIP_MAX_MI ? n : "invalid";
}

/** One audit row; false when it failed (logged). */
async function audit(organizationId: string, entityType: "trip" | "load", entityId: string, action: string, payload: Record<string, unknown>): Promise<boolean> {
  try {
    await recordAuditEvent({ organizationId, entityType, entityId, action, payload });
    return true;
  } catch (e) {
    console.error(`[trips] ${entityType} ${entityId}: ${action} saved but not audited:`, e instanceof Error ? e.message : e);
    return false;
  }
}

/** The trip as the form saw it: the detail, or a form error. */
async function readTrip(supabase: SupabaseClient, organizationId: string, t: { id: string; updatedAt: string }, values: Record<string, string>): Promise<TripDetail | FormState> {
  let detail: TripDetail | null;
  try {
    detail = await getTrip(organizationId, t.id, supabase);
  } catch {
    return { error: "save_failed", values };
  }
  if (!detail) return { error: "not_found", values };
  if (detail.trip.updated_at !== t.updatedAt) return { error: "stale_record", values };
  return detail;
}
const isDetail = (x: TripDetail | FormState): x is TripDetail => "trip" in x;

/** Combines 2 to 5 open loads with the same crew (or none) in a new trip (field `ids`, repeated). */
export async function combineLoadsInTrip(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const raw = form.getAll("ids");
  if (!raw.every((x) => isUuid(x))) return { error: "invalid_input", values };
  const ids = [...new Set(raw.map((x) => (x as string).toLowerCase()))];
  if (ids.length < MIN_LOADS || ids.length > MAX_LOADS) return { error: "trip_size", values };
  const organizationId = s.organization.id;
  const supabase = await createClient();

  const { data, error } = await supabase.rpc("create_trip", { p_org: organizationId, p_load_ids: ids });
  if (error) return { error: tripErrorCode(error, "create trip"), values };
  const r = data as { trip_id: string; trip_number: string; assigned?: string[] };
  const assigned = Array.isArray(r.assigned) ? r.assigned : [];
  // The trip stands with its default order even when the miles fail; the next change recomputes them.
  const plan = await recalcTrip(supabase, organizationId, r.trip_id);
  if ("error" in plan) console.error(`[trips] trip ${r.trip_id}: created, miles not computed:`, plan.error);
  const created = await audit(organizationId, "trip", r.trip_id, "create", { load_ids: ids, trip_number: r.trip_number });
  const crew = await auditTripCrew(supabase, organizationId, r.trip_id, assigned);
  const ok = created && crew;
  revalidate();
  if (!ok) return { error: "audit_failed", values };
  redirect(tripPanelHref(r.trip_id));
}

/** Moves stop `stop_id` one place up (`delta` -1) or down (1) in the trip's shared order. */
export async function moveTripStop(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = tripTarget(form);
  const stopId = form.get("stop_id");
  const delta = form.get("delta");
  if (!t || !isUuid(stopId) || (delta !== "-1" && delta !== "1")) return { error: "invalid_input", values };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const detail = await readTrip(supabase, organizationId, t, values);
  if (!isDetail(detail)) return detail;
  const order = moveInOrder(detail.stops, withNewStops(detail.order, detail.stops), stopId.toLowerCase(), delta === "-1" ? -1 : 1);
  if (!order) return { error: "trip_order_invalid", values };
  const saved = await recalcTrip(supabase, organizationId, t.id, { order, detail });
  if ("error" in saved) return { error: saved.error, values };
  revalidate();
  if (!(await audit(organizationId, "trip", t.id, "reorder", { stop_id: stopId.toLowerCase(), delta: Number(delta), order }))) return { error: "audit_failed", values, saved: { id: t.id, updatedAt: saved.updatedAt } };
  return { saved: { id: t.id, updatedAt: saved.updatedAt } };
}

/** Adds open load `load_id` (same crew or none) to the trip; its stops go to the end of the order. */
export async function addLoadToTrip(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = tripTarget(form);
  const loadId = form.get("load_id");
  if (!t) return { error: "invalid_input", values };
  if (!isUuid(loadId)) return { fieldErrors: { load_id: "required" }, values };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_to_trip", { p_org: organizationId, p_trip_id: t.id, p_load_id: loadId.toLowerCase(), p_expected_updated_at: t.updatedAt });
  if (error) return { error: tripErrorCode(error, "add to trip"), values };
  const saved = await recalcTrip(supabase, organizationId, t.id);
  if ("error" in saved) console.error(`[trips] trip ${t.id}: load added, miles not computed:`, saved.error);
  revalidate();
  if (!(await audit(organizationId, "trip", t.id, "add_load", { load_id: loadId.toLowerCase() }))) return { error: "audit_failed", values };
  redirect(tripPanelHref(t.id));
}

/** Takes load `load_id` out of the trip; with one load left the trip ends. */
export async function removeLoadFromTrip(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = tripTarget(form);
  const loadId = form.get("load_id");
  if (!t || !isUuid(loadId)) return { error: "invalid_input", values };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const out = await takeOutOfTrip(supabase, organizationId, t.id, loadId.toLowerCase(), t.updatedAt);
  if ("error" in out) return { error: out.error, values };
  revalidate();
  let ok = await audit(organizationId, "trip", t.id, "remove_load", { load_id: loadId.toLowerCase() });
  if (out.ended) ok = (await audit(organizationId, "trip", t.id, "end", { load_ids: [loadId.toLowerCase(), ...out.remaining] })) && ok;
  if (!ok) return { error: "audit_failed", values };
  redirect(out.ended ? "/loads" : tripPanelHref(t.id));
}

/**
 * The dispatcher's trip totals (`loaded_mi`, `empty_mi`), split among the loads
 * in the computed shares' proportion; both empty recomputes them. Refused
 * while a load of the trip is frozen (trip_miles_frozen).
 */
export async function setTripMiles(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = tripTarget(form);
  if (!t) return { error: "invalid_input", values };
  const loaded = milesField(form, "loaded_mi");
  const empty = milesField(form, "empty_mi");
  if (loaded === "invalid" || empty === "invalid") {
    const fieldErrors: Record<string, string> = {};
    if (loaded === "invalid") fieldErrors.loaded_mi = "invalid";
    if (empty === "invalid") fieldErrors.empty_mi = "invalid";
    return { fieldErrors, values };
  }
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const detail = await readTrip(supabase, organizationId, t, values);
  if (!isDetail(detail)) return detail;
  if (detail.loads.some((l) => l.frozen)) return { error: "trip_miles_frozen", values };
  const saved = await recalcTrip(supabase, organizationId, t.id, { detail, typed: { loaded_mi: loaded, empty_mi: empty } });
  if ("error" in saved) return { error: saved.error, values };
  revalidate();
  if (!(await audit(organizationId, "trip", t.id, "miles", { loaded_mi: loaded, empty_mi: empty }))) return { error: "audit_failed", values, saved: { id: t.id, updatedAt: saved.updatedAt } };
  return { saved: { id: t.id, updatedAt: saved.updatedAt } };
}

/**
 * The trip's actual miles (`actual_loaded_mi`, `actual_empty_mi`), split by the
 * loads' planned shares and written to each load as manual (the odometer never
 * overwrites them); both empty returns the loads to the odometer.
 */
export async function setTripActualMiles(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = tripTarget(form);
  if (!t) return { error: "invalid_input", values };
  const loaded = milesField(form, "actual_loaded_mi");
  const empty = milesField(form, "actual_empty_mi");
  if (loaded === "invalid" || empty === "invalid") {
    const fieldErrors: Record<string, string> = {};
    if (loaded === "invalid") fieldErrors.actual_loaded_mi = "invalid";
    if (empty === "invalid") fieldErrors.actual_empty_mi = "invalid";
    return { fieldErrors, values };
  }
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const detail = await readTrip(supabase, organizationId, t, values);
  if (!isDetail(detail)) return detail;
  const manual = loaded !== null || empty !== null;
  const share = (total: number | null, key: "loaded_mi" | "empty_mi") =>
    total === null ? new Map<string, number>() : splitTotal(total, new Map(detail.loads.map((l) => [l.id, l[key] ?? 0])));
  const loadedShare = share(loaded, "loaded_mi");
  const emptyShare = share(empty, "empty_mi");
  const patches = detail.loads.map((l) => ({ id: l.id, updatedAt: l.updated_at, patch: { actual_loaded_mi: loadedShare.get(l.id) ?? null, actual_empty_mi: emptyShare.get(l.id) ?? null, actual_mi_manual: manual } }));
  for (const p of patches) {
    const { data, error } = await supabase.from("loads").update(p.patch).eq("organization_id", organizationId).eq("id", p.id).eq("updated_at", p.updatedAt).select("id");
    if (error) return { error: tripErrorCode(error, "trip actual miles"), values };
    if (!Array.isArray(data) || data.length !== 1) return { error: "stale_record", values };
  }
  revalidate();
  if (!(await audit(organizationId, "trip", t.id, "actual_miles", { actual_loaded_mi: loaded, actual_empty_mi: empty, loads: patches.map((p) => ({ load_id: p.id, ...p.patch })) }))) return { error: "audit_failed", values };
  redirect(tripPanelHref(t.id));
}
