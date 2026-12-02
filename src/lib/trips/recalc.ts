import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordAuditEvent } from "@/lib/audit/log";
import type { LatLng } from "@/lib/dispatch/distance";
import { loadErrorCode } from "@/lib/loads/db-errors";
import { getLoadFormOptions } from "@/lib/loads/queries";
import { plannedMiles, type PlannedLeg, type RouteStop } from "@/lib/loads/route";
import { routeFor } from "@/lib/loads/route-server";
import type { LoadNotice } from "@/lib/loads/urls";
import { legShares, orderProblem, splitTotal, withFrozen, withNewStops } from "./plan";
import { getTrip, type TripDetail } from "./queries";
import type { Miles, TripStop } from "./types";

// The trip's plan written under its lock (save_trip_plan, 0046): the shared
// order and each open load's miles share. Called by the trip actions and by
// the load actions on a trip load. Never throws: a failure is a code.

/** The codes save_trip_plan, add_to_trip, leave_trip and create_trip raise. */
const TRIP_CODES = new Set(["trip_size", "trip_load_closed", "trip_load_taken", "trip_crew_mismatch", "trip_order_invalid", "trip_miles_frozen"]);

/** A database error of a trip function → its stable code; anything else is logged and becomes save_failed. */
export function tripErrorCode(error: { code?: string; message: string }, what: string): string {
  if (error.code === "P0001" && TRIP_CODES.has(error.message)) return error.message;
  const load = loadErrorCode(error);
  if (load) return load;
  console.error(`[trips] ${what} failed:`, error.code, error.message);
  return "save_failed";
}

/** The truck's last drop before the trip, or null (trip_last_drop). */
async function lastDrop(supabase: SupabaseClient, organizationId: string, tripId: string): Promise<LatLng | null> {
  const { data, error } = await supabase.rpc("trip_last_drop", { p_org: organizationId, p_trip_id: tripId });
  if (error) {
    console.error("[trips] last drop read failed:", error.code, error.message);
    return null;
  }
  const d = data as { lat?: unknown; lng?: unknown } | null;
  return d && typeof d.lat === "number" && typeof d.lng === "number" ? { lat: d.lat, lng: d.lng } : null;
}

const chainStops = (ordered: readonly TripStop[]): RouteStop[] => ordered.map((s, i) => ({ lat: s.lat, lng: s.lng, stop_type: s.stop_type, sequence: i + 1, name: s.name }));

/**
 * The trip panel's map: the chain in the shared order, from the room's cached
 * legs only (viewing never asks Apple and never writes, as the load card);
 * the empty leg from the truck's last drop. A failed read draws no lines.
 */
export async function tripRoute(supabase: SupabaseClient, organizationId: string, detail: TripDetail): Promise<{ stops: RouteStop[]; legs: PlannedLeg[] }> {
  const byId = new Map(detail.stops.map((s) => [s.stop_id, s]));
  const stops = chainStops(withNewStops(detail.order, detail.stops).map((id) => byId.get(id)!));
  try {
    return { stops, legs: await routeFor(supabase, organizationId, stops, await lastDrop(supabase, organizationId, detail.trip.id), { ask: false, write: false }) };
  } catch (e) {
    console.error("[trips] route read failed:", e instanceof Error ? e.message : e);
    return { stops, legs: [] };
  }
}

export interface RecalcOptions {
  /** The new shared order (moveTripStop); default: the stored one with new stops placed (withNewStops). */
  order?: string[];
  /** The dispatcher's trip totals, split in the computed shares' proportion. */
  typed?: { loaded_mi?: number | null; empty_mi?: number | null };
  /** Keep each total the dispatcher typed (an open load's miles not estimated): a crew change only moves the empty leg. */
  keepTyped?: boolean;
  /** The trip's updated_at the form showed; default: the one just read. */
  expectedUpdatedAt?: string;
  /** Loads leaving the trip next: their standalone miles instead of a share. */
  leaving?: Map<string, Miles>;
  /** A detail already read. */
  detail?: TripDetail;
}

/**
 * Recomputes and saves trip `tripId`'s order and miles. Frozen loads keep
 * theirs (withFrozen); a typed total is refused while a load is frozen.
 * Returns the trip's new updated_at, or a code.
 */
export async function recalcTrip(supabase: SupabaseClient, organizationId: string, tripId: string, opts: RecalcOptions = {}): Promise<{ updatedAt: string } | { error: string }> {
  let detail: TripDetail | null;
  try {
    detail = opts.detail ?? (await getTrip(organizationId, tripId, supabase));
  } catch {
    return { error: "save_failed" };
  }
  if (!detail) return { error: "not_found" };
  if (opts.expectedUpdatedAt !== undefined && opts.expectedUpdatedAt !== detail.trip.updated_at) return { error: "stale_record" };
  const order = opts.order ?? withNewStops(detail.order, detail.stops);
  if (orderProblem(detail.stops, order)) return { error: "trip_order_invalid" };
  const typed = opts.typed;
  const hasTyped = typed !== undefined && (typed.loaded_mi != null || typed.empty_mi != null);
  if (hasTyped && detail.loads.some((l) => l.frozen)) return { error: "trip_miles_frozen" };

  const byId = new Map(detail.stops.map((s) => [s.stop_id, s]));
  const ordered = order.map((id) => byId.get(id)!);
  let miles: Map<string, Miles>;
  try {
    const stops = chainStops(ordered);
    const legs = await routeFor(supabase, organizationId, stops, await lastDrop(supabase, organizationId, tripId));
    // Every stop needs coordinates for a share (plannedMiles' rule for a load).
    const complete = plannedMiles(legs, stops).loaded_mi !== null;
    miles = legShares(ordered, complete ? legs.map((l) => ({ miles: l.miles, empty: l.empty })) : null);
  } catch (e) {
    console.error("[trips] route failed:", e instanceof Error ? e.message : e);
    return { error: "save_failed" };
  }
  for (const l of detail.loads) if (!miles.has(l.id)) miles.set(l.id, { loaded_mi: null, empty_mi: null });

  const estimated = { loaded_mi: true, empty_mi: true };
  if (hasTyped) {
    for (const key of ["loaded_mi", "empty_mi"] as const) {
      const total = typed![key];
      if (total == null) continue;
      const split = splitTotal(total, new Map([...miles].map(([id, m]) => [id, m[key] ?? 0])));
      for (const [id, v] of split) miles.set(id, { ...miles.get(id)!, [key]: v });
      estimated[key] = false;
    }
  } else {
    miles = withFrozen(miles, detail.loads);
    if (opts.keepTyped) {
      for (const key of ["loaded_mi", "empty_mi"] as const) {
        if (!detail.loads.some((l) => !l.frozen && l[key] !== null && l[`${key}_estimated`] === false)) continue;
        for (const l of detail.loads) miles.set(l.id, { ...miles.get(l.id)!, [key]: l[key] });
        estimated[key] = false;
      }
    }
  }

  const p_miles = detail.loads
    .filter((l) => !l.frozen)
    .map((l) => {
      const own = opts.leaving?.get(l.id);
      const m = own ?? miles.get(l.id)!;
      return {
        load_id: l.id,
        loaded_mi: m.loaded_mi,
        empty_mi: m.empty_mi,
        loaded_mi_estimated: m.loaded_mi !== null && (own ? true : estimated.loaded_mi),
        empty_mi_estimated: m.empty_mi !== null && (own ? true : estimated.empty_mi),
      };
    });
  const { data, error } = await supabase.rpc("save_trip_plan", {
    p_org: organizationId,
    p_trip_id: tripId,
    p_expected_updated_at: detail.trip.updated_at,
    p_order: order,
    p_miles,
  });
  if (error) return { error: tripErrorCode(error, "save trip plan") };
  return { updatedAt: data as string };
}

/**
 * The planned miles a load gets on its own (its stops, the empty leg from its
 * truck's last drop other than itself): what saveLoad computes for untouched fields.
 */
export async function standaloneMiles(supabase: SupabaseClient, organizationId: string, detail: TripDetail, loadId: string): Promise<Miles> {
  const load = detail.loads.find((l) => l.id === loadId);
  const stops: RouteStop[] = detail.stops
    .filter((s) => s.load_id === loadId)
    .sort((a, b) => a.sequence - b.sequence)
    .map((s, i) => ({ lat: s.lat, lng: s.lng, stop_type: s.stop_type, sequence: i + 1, name: s.name }));
  let drop: LatLng | null = null;
  if (load?.truck_id) drop = (await getLoadFormOptions(organizationId, loadId)).trucks.find((t) => t.id === load.truck_id)?.last_drop ?? null;
  return plannedMiles(await routeFor(supabase, organizationId, stops, drop), stops);
}

/**
 * Takes load `loadId` out of trip `tripId`: the loads that leave (it, and the
 * last one when the trip ends) get their standalone miles first, unless frozen,
 * in the same plan save; then leave_trip; then the rest is recalculated.
 */
export async function takeOutOfTrip(
  supabase: SupabaseClient,
  organizationId: string,
  tripId: string,
  loadId: string,
  expectedUpdatedAt?: string,
): Promise<{ ended: boolean; remaining: string[] } | { error: string }> {
  let detail: TripDetail | null;
  try {
    detail = await getTrip(organizationId, tripId, supabase);
  } catch {
    return { error: "save_failed" };
  }
  if (!detail) return { error: "not_found" };
  if (!detail.loads.some((l) => l.id === loadId)) return { error: "not_found" };
  if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== detail.trip.updated_at) return { error: "stale_record" };
  const ends = detail.loads.length <= 2;
  const leaving = new Map<string, Miles>();
  try {
    for (const l of detail.loads) if (!l.frozen && (l.id === loadId || ends)) leaving.set(l.id, await standaloneMiles(supabase, organizationId, detail, l.id));
  } catch (e) {
    console.error("[trips] standalone miles failed:", e instanceof Error ? e.message : e);
    return { error: "save_failed" };
  }
  if (leaving.size > 0) {
    const saved = await recalcTrip(supabase, organizationId, tripId, { detail, leaving });
    if ("error" in saved) return saved;
  }
  const { data, error } = await supabase.rpc("leave_trip", { p_org: organizationId, p_load_id: loadId });
  if (error) return { error: tripErrorCode(error, "leave trip") };
  const r = data as { ended?: boolean; remaining?: string[] };
  const remaining = Array.isArray(r?.remaining) ? r.remaining : [];
  if (!r?.ended) {
    const again = await recalcTrip(supabase, organizationId, tripId);
    if ("error" in again) console.error(`[trips] trip ${tripId}: load left, rest not recalculated:`, again.error);
  }
  return { ended: r?.ended === true, remaining };
}

type Crew = { driver_id: string | null; co_driver_id: string | null; truck_id: string | null; trailer_id: string | null };

/**
 * load/assign for each load whose crew a trip function changed, with the crew
 * it now has; false when a row was not written (logged).
 */
export async function auditTripCrew(supabase: SupabaseClient, organizationId: string, tripId: string, ids: readonly string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  const { data, error } = await supabase.from("load_list").select("id, driver_id, co_driver_id, truck_id, trailer_id").eq("organization_id", organizationId).in("id", [...ids]).order("id").limit(10);
  if (error) console.error("[trips] crew read failed:", error.code, error.message);
  const rows = new Map(((data as (Crew & { id: string })[] | null) ?? []).map((r) => [r.id, r]));
  let ok = true;
  for (const id of ids) {
    const r = rows.get(id);
    const crew = r ? { driver_id: r.driver_id, co_driver_id: r.co_driver_id, truck_id: r.truck_id, trailer_id: r.trailer_id } : {};
    try {
      await recordAuditEvent({ organizationId, entityType: "load", entityId: id, action: "assign", payload: { ...crew, trip_id: tripId } });
    } catch (e) {
      console.error(`[trips] load ${id}: assign saved but not audited:`, e instanceof Error ? e.message : e);
      ok = false;
    }
  }
  return ok;
}

/**
 * After a save or an assignment of a trip load: a new crew (`changed.crew`)
 * goes to the trip's other open loads (assign_trip_crew), each audited as
 * load/assign; a changed stop recalculates the miles, and so does a new crew
 * (the truck's last drop may differ) without touching typed totals. Never
 * throws: what failed comes back as the card's notice, undefined when all went well.
 */
export async function syncTripCrew(supabase: SupabaseClient, organizationId: string, tripId: string, crew: Crew, changed: { crew: boolean; stops: boolean }): Promise<LoadNotice | undefined> {
  let notice: LoadNotice | undefined;
  if (changed.crew) {
    const { data, error } = await supabase.rpc("assign_trip_crew", {
      p_org: organizationId,
      p_trip_id: tripId,
      p_driver_id: crew.driver_id,
      p_truck_id: crew.truck_id,
      p_trailer_id: crew.trailer_id,
      p_co_driver_id: crew.co_driver_id,
    });
    if (error) {
      console.error(`[trips] trip ${tripId}: crew not copied:`, tripErrorCode(error, "assign trip crew"));
      notice = "trip_crew_not_copied";
    } else await auditTripCrew(supabase, organizationId, tripId, Array.isArray(data) ? (data as string[]) : []);
  }
  if (!changed.crew && !changed.stops) return notice;
  const saved = await recalcTrip(supabase, organizationId, tripId, { keepTyped: !changed.stops });
  if ("error" in saved) {
    console.error(`[trips] trip ${tripId}: miles not recalculated:`, saved.error);
    notice ??= "trip_miles_not_updated";
  }
  return notice;
}
