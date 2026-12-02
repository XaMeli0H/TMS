// A load's planned route: legs between its stops (and the empty leg from the
// last drop), each with road miles from Apple or a straight estimate, and the
// planned miles summed from them (spec 2026-12-01 addresses and route miles).
// Pure; the Apple calls and the route_legs cache live in route-server.ts.
import { isLatLng, type LatLng } from "@/lib/dispatch/distance";
import type { RoadLeg } from "@/lib/maps/limits";
import { MAX_ESTIMATED_MI, straightLegMiles } from "./miles";

export interface RouteStop {
  lat: number | null;
  lng: number | null;
  stop_type: "pickup" | "delivery";
  sequence: number;
  name: string;
}

export interface PlannedLeg {
  from: LatLng;
  to: LatLng;
  miles: number;
  /** [lat, lng] points of the road; null for a straight estimate. */
  line: [number, number][] | null;
  /** true: Apple's road miles; false: the straight estimate. */
  road: boolean;
  /** The leg from the last drop to the first pickup. */
  empty: boolean;
}

const point = (s: { lat: number | null; lng: number | null }): LatLng | null => (isLatLng(s) ? { lat: s.lat as number, lng: s.lng as number } : null);

const bySequence = (stops: readonly RouteStop[]) => [...stops].sort((a, b) => a.sequence - b.sequence);

/** The legs to plan: the empty leg first (last drop to the first pickup, when both are known), then consecutive stops that both have coordinates. */
export function legPairs(stops: readonly RouteStop[], lastDrop: LatLng | null): { from: LatLng; to: LatLng; empty: boolean }[] {
  const ordered = bySequence(stops);
  const out: { from: LatLng; to: LatLng; empty: boolean }[] = [];
  const pickup = ordered.find((s) => s.stop_type === "pickup");
  const first = pickup ? point(pickup) : null;
  if (lastDrop && isLatLng(lastDrop) && first) out.push({ from: { lat: lastDrop.lat, lng: lastDrop.lng }, to: first, empty: true });
  for (let i = 1; i < ordered.length; i++) {
    const from = point(ordered[i - 1]);
    const to = point(ordered[i]);
    if (from && to) out.push({ from, to, empty: false });
  }
  return out;
}

/** Each pair with Apple's road leg at the same index, or the straight estimate when there is none. */
export function plannedLegs(pairs: ReturnType<typeof legPairs>, road: readonly (RoadLeg | null)[]): PlannedLeg[] {
  return pairs.map((p, i) => {
    const r = road[i] ?? null;
    return r
      ? { from: p.from, to: p.to, miles: r.miles, line: r.line, road: true, empty: p.empty }
      : { from: p.from, to: p.to, miles: straightLegMiles(p.from, p.to), line: null, road: false, empty: p.empty };
  });
}

const total = (miles: readonly number[]): number | null => {
  const sum = Math.round(miles.reduce((a, b) => a + b, 0) * 10) / 10;
  return sum > MAX_ESTIMATED_MI ? null : sum;
};

/**
 * Planned loaded and empty miles. Loaded is null when a stop has no
 * coordinates or there are fewer than two stops; empty is null without an
 * empty leg. Each is rounded to 0.1 and unknown above MAX_ESTIMATED_MI.
 */
export function plannedMiles(legs: readonly PlannedLeg[], stops: readonly RouteStop[]): { loaded_mi: number | null; empty_mi: number | null } {
  const complete = stops.length >= 2 && stops.every((s) => isLatLng(s));
  const loaded = legs.filter((l) => !l.empty).map((l) => l.miles);
  const empty = legs.filter((l) => l.empty).map((l) => l.miles);
  return { loaded_mi: complete ? total(loaded) : null, empty_mi: empty.length ? total(empty) : null };
}

/** The posted stops as route stops: each place's coordinates and name from `places` (a place not found has none). */
export function routeStops(stops: readonly { stop_type: "pickup" | "delivery"; place_id: string }[], places: ReadonlyMap<string, { lat: number | null; lng: number | null; name: string }>): RouteStop[] {
  return stops.map((s, i) => {
    const p = places.get(s.place_id);
    return { lat: p?.lat ?? null, lng: p?.lng ?? null, stop_type: s.stop_type, sequence: i + 1, name: p?.name ?? "" };
  });
}
