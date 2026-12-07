import "server-only";
import { createClient } from "@/lib/supabase/server";
import { unitCardTelematics } from "@/lib/telematics/unit-card-links";
import type { Driver, Trailer, TrailerPosition, Truck, TruckCameraStill, TruckPosition } from "@/types/database";
import { MOVING_MPH, PAIR_MAX_AGE_MIN } from "./trailer-pairing";

// The unit card's reads for one truck (the live map's `?truck=`), as the
// signed-in user (RLS) and bound to the active room. What the live view
// already carries (plate, unit, status, driver's name, fix, clock, the active
// load) is not read again; this adds only what the view has not, and only for
// the modules the reader may view: the truck's make, model and year (trucks),
// the driver's phone (drivers), the driver's open trailer assignment and that
// trailer and its last point (trailers), and, for a truck that is fresh and
// moving, the room's other moving trailers near it (trailers). Two round trips
// at most: the truck, the driver, the assignment, the truck's position and its
// camera still together, then the trailer and the two trailer-point reads. A
// still of another provider vehicle than the position's (the truck was linked
// to another vehicle since) is left out. A failed read throws (the page's
// error boundary), as the live map's other reads.

export type UnitTruck = Pick<Truck, "id" | "make" | "model" | "year" | "plate_state">;
export type UnitDriver = Pick<Driver, "id" | "first_name" | "last_name" | "phone">;
export type UnitTrailer = Pick<Trailer, "id" | "unit_number" | "plate_number" | "plate_state" | "equipment_type"> & { equipment_type_option: { label: string } | null };

export type UnitVitals = Pick<TruckPosition, "fuel_percent" | "fuel_at" | "engine_state" | "engine_at">;

/** The truck's last road camera still, without its link (no client can read that column: 0037). */
export type UnitStill = Pick<TruckCameraStill, "kind" | "taken_at" | "url_expires_at">;

/** A trailer's last point, as the card's pairing reads it. */
export type UnitTrailerPoint = Pick<TrailerPosition, "lat" | "lng" | "speed_mph" | "heading_deg" | "located_at" | "location_label">;
export type NearbyTrailer = UnitTrailerPoint & { trailer_id: string; unit_number: string };

/** The box the card looks for other trailers in: about 17 mi north-south and 19 mi east-west of the truck. */
export const NEARBY_LAT_DEG = 0.25;
export const NEARBY_LNG_DEG = 0.35;
export const NEARBY_LIMIT = 50;

const POINT_COLUMNS = "lat, lng, speed_mph, heading_deg, located_at, location_label";

export interface UnitCardExtras {
  /** Null without trucks:view (or a truck RLS hides). */
  truck: UnitTruck | null;
  /** Null without drivers:view, or without a driver. */
  driver: UnitDriver | null;
  /** Null without trailers:view, without a driver, or when the driver holds no trailer. */
  trailer: UnitTrailer | null;
  /** Null until the sync has written a position row for the truck. */
  vitals: UnitVitals | null;
  /** The truck's last road camera still (kind, time, link expiry); null until the sync has stored one, or when it is another vehicle's than the truck's position (a re-link). The picture itself comes from /live/still/<truck>. */
  still: UnitStill | null;
  /** The assigned trailer's last point (trailers:view); null without one. */
  trailerFix: UnitTrailerPoint | null;
  /** Live trailers of the room moving (MOVING_MPH or more) near the truck, points of the last PAIR_MAX_AGE_MIN minutes, newest first; empty unless the truck itself has a fresh moving position (trailers:view). */
  nearbyTrailers: NearbyTrailer[];
  /** Samsara's web app and the room's Video Library link; null unless the room's provider is Samsara (0052). */
  samsara: { webUrl: string; videoLibraryUrl: string | null } | null;
  /** Whether "Request new photo" can work: the connection is on and the truck is linked to a vehicle. */
  canRequestPhoto: boolean;
  /** The truck's open photo request (at most one: 0052's unique index), or null. */
  photoRequest: { requestedAt: string } | null;
}

/** Which of the card's extra reads the reader may make (hasModuleAccess at view). */
export type UnitCardAccess = { trucks: boolean; drivers: boolean; trailers: boolean };

const TRAILER_COLUMNS = "id, unit_number, plate_number, plate_state, equipment_type, equipment_type_option:fleet_options!trailers_equipment_type_option_fk(label)";

function check<T>(what: string, r: { data: T | null; error: { message: string } | null }): T | null {
  if (r.error) {
    console.error(`[live] unit card ${what} read failed:`, r.error.message);
    throw new Error(`unit card ${what} read failed`);
  }
  return r.data ?? null;
}

export async function getUnitCardExtras(organizationId: string, unit: { truckId: string; driverId: string | null }, can: UnitCardAccess): Promise<UnitCardExtras> {
  const db = await createClient();
  const none = Promise.resolve({ data: null, error: null });
  const [truck, driver, assignment, vitals, still, request, telematics] = await Promise.all([
    can.trucks ? db.from("trucks").select("id, make, model, year, plate_state").eq("organization_id", organizationId).eq("id", unit.truckId).maybeSingle() : none,
    can.drivers && unit.driverId ? db.from("drivers").select("id, first_name, last_name, phone").eq("organization_id", organizationId).eq("id", unit.driverId).maybeSingle() : none,
    // The driver's open trailer assignment (at most one: the periods do not overlap); RLS lets a trailers viewer read it.
    can.trailers && unit.driverId
      ? db
          .from("equipment_assignments")
          .select("trailer_id")
          .eq("organization_id", organizationId)
          .eq("driver_id", unit.driverId)
          .eq("asset_type", "trailer")
          .is("ended_at", null)
          .order("started_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(1)
          .maybeSingle()
      : none,
    db.from("truck_positions").select("fuel_percent, fuel_at, engine_state, engine_at, lat, lng, speed_mph, located_at, external_vehicle_id").eq("organization_id", organizationId).eq("truck_id", unit.truckId).maybeSingle(),
    db.from("truck_camera_stills").select("kind, taken_at, url_expires_at, external_vehicle_id").eq("organization_id", organizationId).eq("truck_id", unit.truckId).maybeSingle(),
    db.from("truck_photo_requests").select("requested_at").eq("organization_id", organizationId).eq("truck_id", unit.truckId).is("fulfilled_at", null).maybeSingle(),
    unitCardTelematics(organizationId, unit.truckId),
  ]);
  const openRequest = check("photo request", request) as { requested_at: string } | null;
  const trailerId = (check("assignment", assignment) as { trailer_id: string | null } | null)?.trailer_id ?? null;
  const position = check("vitals", vitals) as (UnitVitals & { lat: number | null; lng: number | null; speed_mph: number | null; located_at: string | null; external_vehicle_id: string | null }) | null;
  const stillRow = check("camera still", still) as (UnitStill & { external_vehicle_id: string | null }) | null;
  // A re-linked truck must not show the previous vehicle's picture: the still counts only when it is of the
  // position's vehicle. Without a position row there is nothing to compare, and the still shows.
  const ownStill = stillRow && (!position || stillRow.external_vehicle_id === position.external_vehicle_id) ? { kind: stillRow.kind, taken_at: stillRow.taken_at, url_expires_at: stillRow.url_expires_at } : null;
  const nowMs = Date.now();
  const cutoff = new Date(nowMs - PAIR_MAX_AGE_MIN * 60000).toISOString();
  // Only a fresh, moving truck can have a trailer "moving with" it; a parked one never looks.
  const truckMoves = !!position && position.lat !== null && position.lng !== null && Number(position.speed_mph) >= MOVING_MPH && position.located_at !== null && nowMs - Date.parse(position.located_at) <= PAIR_MAX_AGE_MIN * 60000;
  const [trailer, trailerFix, nearby] = await Promise.all([
    trailerId ? db.from("trailers").select(TRAILER_COLUMNS).eq("organization_id", organizationId).eq("id", trailerId).maybeSingle() : none,
    trailerId ? db.from("trailer_positions").select(POINT_COLUMNS).eq("organization_id", organizationId).eq("trailer_id", trailerId).maybeSingle() : none,
    can.trailers && truckMoves
      ? db
          .from("trailer_positions")
          .select(`trailer_id, ${POINT_COLUMNS}, trailers!inner(unit_number)`)
          .eq("organization_id", organizationId)
          .is("trailers.archived_at", null)
          .gte("lat", Number(position!.lat) - NEARBY_LAT_DEG)
          .lte("lat", Number(position!.lat) + NEARBY_LAT_DEG)
          .gte("lng", Number(position!.lng) - NEARBY_LNG_DEG)
          .lte("lng", Number(position!.lng) + NEARBY_LNG_DEG)
          .gte("located_at", cutoff)
          .gte("speed_mph", MOVING_MPH)
          .order("located_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(NEARBY_LIMIT)
      : none,
  ]);
  const rows = (check("nearby trailers", nearby) ?? []) as unknown as (UnitTrailerPoint & { trailer_id: string; trailers: { unit_number: string } | { unit_number: string }[] | null })[];
  const nearbyTrailers = rows.flatMap((r) => {
    const t = Array.isArray(r.trailers) ? r.trailers[0] : r.trailers;
    return t ? [{ trailer_id: r.trailer_id, unit_number: t.unit_number, lat: Number(r.lat), lng: Number(r.lng), speed_mph: r.speed_mph === null ? null : Number(r.speed_mph), heading_deg: r.heading_deg, located_at: r.located_at, location_label: r.location_label }] : [];
  });
  const point = check("trailer position", trailerFix) as UnitTrailerPoint | null;
  return {
    truck: check("truck", truck) as UnitTruck | null,
    driver: check("driver", driver) as UnitDriver | null,
    trailer: (check("trailer", trailer) as unknown as UnitTrailer | null) ?? null,
    still: ownStill,
    samsara: telematics.samsara,
    canRequestPhoto: telematics.canRequestPhoto,
    photoRequest: openRequest ? { requestedAt: openRequest.requested_at } : null,
    vitals: position ? { fuel_percent: position.fuel_percent, fuel_at: position.fuel_at, engine_state: position.engine_state, engine_at: position.engine_at } : null,
    trailerFix: point ? { ...point, lat: Number(point.lat), lng: Number(point.lng), speed_mph: point.speed_mph === null ? null : Number(point.speed_mph), heading_deg: point.heading_deg } : null,
    nearbyTrailers,
  };
}
