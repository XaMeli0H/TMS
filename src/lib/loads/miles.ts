// Miles of a load, estimated from the coordinates of its places (spec 10а.2
// and 5.8): great circle × 1.2, shown as an estimate. The distance itself has
// one source, src/lib/dispatch/distance.ts; this file only sums legs.
import { greatCircleMiles, isLatLng, ROAD_FACTOR } from "@/lib/dispatch/distance";

export type Coord = { lat: number | null; lng: number | null };
export type MilesEstimate = { miles: number } | { miles: null; missing: number[] };

const round1 = (mi: number) => Math.round(mi * 10) / 10;

/** The loads table's limit on loaded_mi and empty_mi: an estimate above it is unknown (the user types the miles). */
export const MAX_ESTIMATED_MI = 10000;

/**
 * Loaded miles over the stops in order: legs summed, × 1.2, rounded to 0.1 once.
 * Unknown when a stop lacks usable coordinates (their indexes), when there
 * are fewer than two stops (no leg: not "0 miles", QA ops OPS-7) or when the
 * estimate is above MAX_ESTIMATED_MI (`missing` empty in both).
 */
export function estimateLoadedMiles(stops: readonly Coord[]): MilesEstimate {
  const missing = stops.flatMap((s, i) => (isLatLng(s) ? [] : [i]));
  if (missing.length) return { miles: null, missing };
  if (stops.length < 2) return { miles: null, missing: [] };
  let total = 0;
  for (let i = 1; i < stops.length; i++) total += greatCircleMiles(stops[i - 1] as { lat: number; lng: number }, stops[i] as { lat: number; lng: number });
  const miles = round1(total * ROAD_FACTOR);
  return miles > MAX_ESTIMATED_MI ? { miles: null, missing: [] } : { miles };
}

/** Empty miles from where the truck is (or last dropped) to the first pickup; null when either side lacks usable coordinates or the estimate is above MAX_ESTIMATED_MI. */
export function estimateEmptyMiles(from: Coord | null, firstPickup: Coord): number | null {
  if (from === null || !isLatLng(from) || !isLatLng(firstPickup)) return null;
  const miles = round1(greatCircleMiles(from, firstPickup) * ROAD_FACTOR);
  return miles > MAX_ESTIMATED_MI ? null : miles;
}

/** One leg's straight estimate: great circle × ROAD_FACTOR, rounded to 0.1 (the fallback when Apple has no road answer). */
export function straightLegMiles(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  return round1(greatCircleMiles(a, b) * ROAD_FACTOR);
}
