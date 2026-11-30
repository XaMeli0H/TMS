// Pure: which trucks stand in a zone, and how that reads on the map.
import type { MapMarker, TruckListItem } from "@/lib/dispatch/live-model";
import { zoneAt, zoneLine, type MapZone } from "./model";

/** The zone of each truck that is inside one (trucks outside every zone are left out). */
export function truckZones(trucks: readonly Pick<TruckListItem, "truckId" | "lat" | "lng">[], zones: readonly MapZone[]): Record<string, MapZone> {
  const out: Record<string, MapZone> = {};
  for (const t of trucks) {
    const z = t.lat === null || t.lng === null ? null : zoneAt({ lat: t.lat, lng: t.lng }, zones);
    if (z) out[t.truckId] = z;
  }
  return out;
}

/** A marker of a truck in a zone carries the zone line; any other marker is returned as it was. */
export function markersWithZones(markers: readonly MapMarker[], byTruck: Readonly<Record<string, MapZone>>): MapMarker[] {
  return markers.map((m) => {
    const z = byTruck[m.truckId];
    if (!z) return m;
    const line = ` · ${zoneLine(z)}`;
    return { ...m, label: m.label + line, hover: m.hover + line };
  });
}
