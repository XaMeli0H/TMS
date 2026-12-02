import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import type { BillingStatus, LoadStatus, LoadStopView } from "@/types/database";
import type { TripLoad, TripStop } from "./types";

// Reads of a trip (0046), as the signed-in user, bound to the active room.
// A failed read throws; the actions catch.

/** A trip load with what the actions need beside its miles and money. */
export interface TripDetailLoad extends TripLoad {
  status: LoadStatus;
  billing_status: BillingStatus;
  driver_id: string | null;
  co_driver_id: string | null;
  truck_id: string | null;
  trailer_id: string | null;
  /** false with a value: the dispatcher typed it (recalcTrip's keepTyped). */
  loaded_mi_estimated?: boolean;
  empty_mi_estimated?: boolean;
  updated_at: string;
}

export interface TripDetail {
  trip: { id: string; trip_number: string; notes: string | null; updated_at: string };
  loads: TripDetailLoad[];
  stops: TripStop[];
  /** The stored shared order (stop ids by position); may lack new stops or hold gone ones until the next save. */
  order: string[];
  /** For the trip panel: each stop as the load card reads it (place, window, zone), by stop id. */
  stopViews?: Record<string, LoadStopView>;
  /** For the trip panel: each load's customer name, by load id. */
  customers?: Record<string, string>;
}

/** A trip has at most 5 loads of at most 21 stops each; these limits only bound the reads. */
const MAX_LOADS = 10;
const MAX_STOPS = 200;

type DbError = { code?: string; message: string };
function fail(what: string, error: DbError): never {
  console.error(`[trips] ${what} failed:`, error.code, error.message);
  throw new Error(`${what} failed`);
}

/** Miles stay as stored once a load is delivered or cancelled, or its billing has started (as saveLoad's frozenOf). */
export const isFrozen = (l: { status: LoadStatus; billing_status: BillingStatus }) => l.status === "delivered" || l.status === "cancelled" || l.billing_status !== "not_ready";

/** Trip `tripId` of room `organizationId` (live), its live loads, their stops and the stored order; null when it is not there. */
export async function getTrip(organizationId: string, tripId: string, client?: SupabaseClient): Promise<TripDetail | null> {
  if (!isUuid(tripId)) return null;
  const supabase = client ?? (await createClient());
  const trip = await supabase.from("trips").select("id, trip_number, notes, updated_at").eq("organization_id", organizationId).eq("id", tripId).is("archived_at", null).maybeSingle();
  if (trip.error) fail("trip read", trip.error);
  if (!trip.data) return null;
  const loads = await supabase
    .from("load_list")
    .select("id, load_number, customer_name, status, billing_status, loaded_mi, empty_mi, loaded_mi_estimated, empty_mi_estimated, total_cents, rate_basis_cents, driver_id, co_driver_id, truck_id, trailer_id, updated_at")
    .eq("organization_id", organizationId)
    .eq("trip_id", tripId)
    .order("load_number")
    .limit(MAX_LOADS);
  if (loads.error) fail("trip loads read", loads.error);
  const rows = (loads.data ?? []) as (Omit<TripDetailLoad, "frozen"> & { customer_name?: string })[];
  const ids = rows.map((l) => l.id);
  const stops = ids.length
    ? await supabase.from("load_stop_list").select("*").eq("organization_id", organizationId).in("load_id", ids).order("load_id").order("sequence").limit(MAX_STOPS)
    : { data: [], error: null };
  if (stops.error) fail("trip stops read", stops.error);
  const order = await supabase.from("trip_stop_order").select("stop_id, position").eq("organization_id", organizationId).eq("trip_id", tripId).order("position").limit(MAX_STOPS);
  if (order.error) fail("trip order read", order.error);
  const views = (stops.data ?? []) as LoadStopView[];
  return {
    trip: trip.data as TripDetail["trip"],
    stopViews: Object.fromEntries(views.map((s) => [s.id, s])),
    customers: Object.fromEntries(rows.map((l) => [l.id, l.customer_name ?? ""])),
    loads: rows.map((row) => {
      const l = { ...row };
      delete l.customer_name;
      return { ...l, loaded_mi: l.loaded_mi === null ? null : Number(l.loaded_mi), empty_mi: l.empty_mi === null ? null : Number(l.empty_mi), frozen: isFrozen(l) };
    }),
    stops: views.map((s) => ({
      stop_id: s.id,
      load_id: s.load_id,
      sequence: s.sequence,
      stop_type: s.stop_type,
      appointment_start: s.appointment_start,
      departed: s.departed_at !== null,
      departed_at: s.departed_at,
      lat: s.place_lat,
      lng: s.place_lng,
      name: s.place_name,
    })),
    order: ((order.data ?? []) as { stop_id: string }[]).map((o) => o.stop_id),
  };
}

/** A load "Add load" may offer: open, in no trip, its crew the trip's or none. */
export interface TripCandidate {
  id: string;
  load_number: string;
  customer_name: string;
}

/**
 * The room's loads that may join trip `detail` (add_to_trip checks again):
 * not delivered or cancelled, in no trip, with no driver and truck or the
 * trip's (the crew of its open loads first, as add_to_trip picks it). The
 * newest 100 by load number.
 */
export async function getTripCandidates(organizationId: string, detail: TripDetail): Promise<TripCandidate[]> {
  if (detail.loads.length >= 5) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("load_list")
    .select("id, load_number, customer_name, driver_id, truck_id")
    .eq("organization_id", organizationId)
    .is("trip_id", null)
    .not("status", "in", "(delivered,cancelled)")
    .order("load_number", { ascending: false })
    .limit(100);
  if (error) fail("trip candidates read", error);
  const closed = (l: TripDetailLoad) => l.status === "delivered" || l.status === "cancelled";
  const crewOf = [...detail.loads].filter((l) => l.driver_id !== null || l.truck_id !== null).sort((a, b) => (closed(a) !== closed(b) ? (closed(a) ? 1 : -1) : a.updated_at < b.updated_at ? 1 : -1))[0];
  type Row = TripCandidate & { driver_id: string | null; truck_id: string | null };
  return ((data ?? []) as Row[])
    .filter((r) => (r.driver_id === null && r.truck_id === null) || !crewOf || (r.driver_id === crewOf.driver_id && r.truck_id === crewOf.truck_id))
    .map(({ id, load_number, customer_name }) => ({ id, load_number, customer_name }));
}
