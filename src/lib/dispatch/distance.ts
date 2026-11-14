// Spec 5.8: the source of miles hides behind one interface. Phase 3 uses the
// straight line × 1.2; truck routing (PC*MILER, HERE…) can replace it later
// without touching the ETA.
//
// `greatCircleMiles`, `ROAD_FACTOR` and `EARTH_RADIUS_MI` belong to Phase 2
// (`src/lib/loads/miles.ts`), which is not built in this branch. They are
// defined here with the same names, values and formula (haversine, 3958.8 mi);
// when Phase 2 lands these become re-exports from there.

export type LatLng = { lat: number; lng: number };

export interface DistanceSource {
  /** Miles from `a` to `b`: finite and never negative. */
  miles(a: LatLng, b: LatLng): number;
}

export const ROAD_FACTOR = 1.2;
export const EARTH_RADIUS_MI = 3958.8;

/** True when `p` is a real point on the globe. */
export function isLatLng(p: { lat: unknown; lng: unknown }): p is LatLng {
  return (
    typeof p.lat === "number" &&
    typeof p.lng === "number" &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180
  );
}

function assertLatLng(p: LatLng): void {
  if (!isLatLng(p)) throw new RangeError(`Invalid coordinates: ${JSON.stringify(p)}`);
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle (haversine) miles between two points. */
export function greatCircleMiles(a: LatLng, b: LatLng): number {
  assertLatLng(a);
  assertLatLng(b);
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  // Rounding can push h a hair outside 0..1 near antipodes; asin would give NaN.
  return 2 * EARTH_RADIUS_MI * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

/** Straight line × 1.2 (spec 5.8, "my decision"): an estimate, not road miles. */
export const straightLineDistance: DistanceSource = {
  miles: (a, b) => greatCircleMiles(a, b) * ROAD_FACTOR,
};
