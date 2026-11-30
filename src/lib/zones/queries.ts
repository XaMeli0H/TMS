import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import type { FleetPickOption } from "@/lib/fleet/options";
import type { Place } from "@/types/database";
import { toMapZone, type MapZone } from "./model";

// The room's zones (places with a kind), read as the signed-in user; every
// read names the active room.

type ZoneRow = Pick<Place, "id" | "name" | "zone_kind" | "lat" | "lng" | "geofence_radius_m">;

async function zoneRows(organizationId: string, yardsOnly: boolean): Promise<ZoneRow[]> {
  const supabase = await createClient();
  return readAll<ZoneRow>((from, to) => {
    let q = supabase
      .from("places")
      .select("id, name, zone_kind, lat, lng, geofence_radius_m")
      .eq("organization_id", organizationId)
      .not("zone_kind", "is", null)
      .is("archived_at", null)
      .not("lat", "is", null);
    if (yardsOnly) q = q.eq("zone_kind", "yard");
    return q.order("name").order("id").range(from, to) as unknown as PromiseLike<{ data: ZoneRow[] | null; error: { message: string } | null }>;
  });
}

/** Live zones of the room with coordinates, by name then id. */
export async function roomZones(organizationId: string): Promise<MapZone[]> {
  try {
    return (await zoneRows(organizationId, false)).map(toMapZone).filter((z): z is MapZone => z !== null);
  } catch (e) {
    // Like the live page's other reads: logged, then a plain error (the page shows its error screen).
    console.error("[live] zones read failed:", e instanceof Error ? e.message : e);
    throw new Error("zones read failed");
  }
}

/**
 * The room's live yards as picker options, by name then id. Read once per request (React's cache):
 * the /trailers page's Home yard filter and its trailer dialog share the read.
 */
export const roomYardOptions = cache(async (organizationId: string): Promise<FleetPickOption[]> => {
  return (await zoneRows(organizationId, true)).map((p) => ({ id: p.id, label: p.name, archived: false }));
});
