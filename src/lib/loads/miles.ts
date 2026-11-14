// Miles of a load, estimated from the coordinates of its places (spec 10а.2
// and 5.8): great circle × 1.2, shown as an estimate. The distance itself has
// one source, src/lib/dispatch/distance.ts; this file only sums legs.
import { greatCircleMiles, isLatLng, ROAD_FACTOR } from "@/lib/dispatch/distance";

export type Coord = { lat: number | null; lng: number | null };
export type MilesEstimate = { miles: number } | { miles: null; missing: number[] };

const round1 = (mi: number) => Math.round(mi * 10) / 10;

/** Loaded miles over the stops in order: legs summed, × 1.2, rounded to 0.1 once. Unknown when a stop lacks usable coordinates (their indexes). */
export function estimateLoadedMiles(stops: readonly Coord[]): MilesEstimate {
  const missing = stops.flatMap((s, i) => (isLatLng(s) ? [] : [i]));
  if (missing.length) return { miles: null, missing };
  let total = 0;
  for (let i = 1; i < stops.length; i++) total += greatCircleMiles(stops[i - 1] as { lat: number; lng: number }, stops[i] as { lat: number; lng: number });
  return { miles: round1(total * ROAD_FACTOR) };
}

/** Empty miles from where the truck is (or last dropped) to the first pickup; null when either side lacks usable coordinates. */
export function estimateEmptyMiles(from: Coord | null, firstPickup: Coord): number | null {
  if (from === null || !isLatLng(from) || !isLatLng(firstPickup)) return null;
  return round1(greatCircleMiles(from, firstPickup) * ROAD_FACTOR);
}
