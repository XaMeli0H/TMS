// Road legs from Apple's directions (automobile), for a load's planned miles
// and its route map. Server only; never throws to the caller.
//
// Apple facts (developer.apple.com, documentation JSON, checked 2026-12-01):
//   * GET /v1/directions?origin=lat,lng&destination=lat,lng&transportType=
//     Automobile answers { routes: [{ distanceMeters, durationSeconds,
//     stepIndexes }], steps: [{ stepPathIndex, distanceMeters }],
//     stepPaths: [[{ latitude, longitude }]] }; steps and stepPaths are shared
//     by all routes, and consecutive step paths repeat their joining point.
import "server-only";
import type { LatLng } from "@/lib/dispatch/distance";
import { appleCall, type AppleCallOptions } from "./apple-client";
import { plausibleMiles } from "./apple-distance";
import { LINE_MAX_POINTS } from "./limits";

import type { RoadLeg } from "./limits";
export { LINE_MAX_POINTS } from "./limits";
export type { RoadLeg } from "./limits";

/** At most `max` points, evenly picked; the first and the last kept, the order kept. Pure. */
export function simplifyLine(points: [number, number][], max: number): [number, number][] {
  if (points.length <= max) return points.slice();
  if (max < 2) return [points[0], points[points.length - 1]];
  const out: [number, number][] = [];
  for (let i = 0; i < max; i++) out.push(points[Math.round((i * (points.length - 1)) / (max - 1))]);
  return out;
}

const fixed = (p: LatLng) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;

/** The first route's points: its steps' paths in order, joining points not repeated. */
function routeLine(body: { steps?: unknown; stepPaths?: unknown }, stepIndexes: unknown): [number, number][] {
  if (!Array.isArray(stepIndexes) || !Array.isArray(body.steps) || !Array.isArray(body.stepPaths)) return [];
  const out: [number, number][] = [];
  for (const si of stepIndexes) {
    const step = typeof si === "number" ? (body.steps[si] as { stepPathIndex?: unknown } | undefined) : undefined;
    const path = typeof step?.stepPathIndex === "number" ? body.stepPaths[step.stepPathIndex] : null;
    if (!Array.isArray(path)) continue;
    for (const pt of path) {
      const lat = (pt as { latitude?: unknown })?.latitude;
      const lng = (pt as { longitude?: unknown })?.longitude;
      if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const last = out[out.length - 1];
      if (last && last[0] === lat && last[1] === lng) continue;
      out.push([lat, lng]);
    }
  }
  return out;
}

/**
 * Apple's answer for one leg: the road leg; "none" when Apple answered with no
 * usable route (no route, implausible miles), which may be cached; null when
 * Apple is off or failing (429, timeout, budget), which must not be cached.
 */
export async function roadLegAnswer(from: LatLng, to: LatLng, o: AppleCallOptions = {}): Promise<RoadLeg | "none" | null> {
  const r = await appleCall("/v1/directions", { origin: fixed(from), destination: fixed(to), transportType: "Automobile" }, o);
  if (!r.ok) return null;
  if (!r.body || typeof r.body !== "object") return null;
  const body = r.body as { routes?: unknown; steps?: unknown; stepPaths?: unknown };
  if (!Array.isArray(body.routes)) return null;
  const route = body.routes[0] as { distanceMeters?: unknown; stepIndexes?: unknown } | undefined;
  if (!route) return "none";
  const miles = plausibleMiles(route.distanceMeters, from, to);
  if (miles === null) return "none";
  const line = routeLine(body, route.stepIndexes);
  return {
    miles: Math.round(miles * 10) / 10,
    line: simplifyLine(line.length >= 2 ? line : [[from.lat, from.lng], [to.lat, to.lng]], LINE_MAX_POINTS),
  };
}

/** Road miles (0.1 mi) and the line between two points, or null (Apple off or failing, no route, implausible miles). */
export async function roadLeg(from: LatLng, to: LatLng, o: AppleCallOptions = {}): Promise<RoadLeg | null> {
  const a = await roadLegAnswer(from, to, o);
  return a === "none" ? null : a;
}
