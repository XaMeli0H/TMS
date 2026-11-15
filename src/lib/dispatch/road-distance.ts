// Road miles for the estimates without making the estimate async. The server
// query layer runs the pure estimate once with a recording DistanceSource to
// learn exactly which (position → current stop) pairs estimateStop measures
// (only usable, fresh fixes and stops with coordinates ever reach it), looks
// those pairs up once (apple-distance.ts), then runs the estimate again with
// roadDistanceSource: road miles where known, the straight line otherwise.
// Pure.

import { straightLineDistance, type DistanceSource, type LatLng } from "./distance";

export type DistancePair = { from: LatLng; to: LatLng };

const keyOf = (a: LatLng, b: LatLng) => `${a.lat},${a.lng}>${b.lat},${b.lng}`;

/** A source that answers the straight line and remembers every distinct pair it was asked for. */
export function recordingDistance(): { source: DistanceSource; pairs: DistancePair[] } {
  const seen = new Set<string>();
  const pairs: DistancePair[] = [];
  return {
    pairs,
    source: {
      miles(a, b) {
        const k = keyOf(a, b);
        if (!seen.has(k)) {
          seen.add(k);
          pairs.push({ from: { lat: a.lat, lng: a.lng }, to: { lat: b.lat, lng: b.lng } });
        }
        return straightLineDistance.miles(a, b);
      },
    },
  };
}

/**
 * Road miles for `pairs[k]` when `miles[k]` is a finite, non-negative number;
 * the straight line for that pair otherwise and for any pair not listed.
 */
export function roadDistanceSource(pairs: readonly DistancePair[], miles: readonly (number | null)[]): DistanceSource {
  const road = new Map<string, number>();
  pairs.forEach((p, k) => {
    const m = miles[k];
    if (typeof m === "number" && Number.isFinite(m) && m >= 0) road.set(keyOf(p.from, p.to), m);
  });
  return { miles: (a, b) => road.get(keyOf(a, b)) ?? straightLineDistance.miles(a, b) };
}

/**
 * The DistanceSource for one batch of estimates: `run` builds them (pure,
 * synchronous) with the source it is given; `lookup` resolves the recorded
 * pairs. Undefined (the plain straight line) when no pair needs a distance
 * or nothing came back.
 */
export async function roadDistanceFor(
  run: (d: DistanceSource) => unknown,
  lookup: (pairs: DistancePair[]) => Promise<(number | null)[]>,
): Promise<DistanceSource | undefined> {
  const rec = recordingDistance();
  run(rec.source);
  if (rec.pairs.length === 0) return undefined;
  let miles: (number | null)[];
  try {
    miles = await lookup(rec.pairs);
  } catch {
    return undefined;
  }
  return miles.some((m) => m !== null) ? roadDistanceSource(rec.pairs, miles) : undefined;
}
