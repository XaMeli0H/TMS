// Pure (no I/O, safe for server and client): the zone kinds of a place, the
// zone shape (MapZone), its geometry (distance, ring, north point), the "which
// zone holds this point" rule and the text a zone puts on a marker.
import { EARTH_RADIUS_MI, greatCircleMiles, type LatLng } from "@/lib/dispatch/distance";
import type { Place } from "@/types/database";

export const ZONE_KINDS = [
  { value: "yard", label: "Yard" },
  { value: "shop", label: "Shop" },
  { value: "restricted", label: "Restricted" },
] as const satisfies readonly { value: string; label: string }[];

export type ZoneKind = (typeof ZONE_KINDS)[number]["value"];

export function isZoneKind(v: unknown): v is ZoneKind {
  return ZONE_KINDS.some((k) => k.value === v);
}

/** "Yard", "Shop", "Restricted"; no kind reads "None"; an unknown value is shown as it is. */
export function zoneKindText(v: string | null): string {
  if (v === null) return "None";
  return ZONE_KINDS.find((k) => k.value === v)?.label ?? v;
}

export interface MapZone {
  id: string;
  name: string;
  kind: ZoneKind;
  lat: number;
  lng: number;
  radiusM: number;
}

/** A place as a zone; null without a kind or coordinates. Numeric columns may arrive as strings. */
export function toMapZone(p: Pick<Place, "id" | "name" | "zone_kind" | "lat" | "lng" | "geofence_radius_m">): MapZone | null {
  if (!isZoneKind(p.zone_kind) || p.lat == null || p.lng == null) return null;
  const lat = Number(p.lat);
  const lng = Number(p.lng);
  const radiusM = Number(p.geofence_radius_m);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(radiusM)) return null;
  return { id: p.id, name: p.name, kind: p.zone_kind, lat, lng, radiusM };
}

export const METERS_PER_MILE = 1609.344;

/** Metres between two points: the same sphere as the rest of the app's distances. */
export function distanceM(a: LatLng, b: LatLng): number {
  return greatCircleMiles(a, b) * METERS_PER_MILE;
}

const EARTH_RADIUS_M = EARTH_RADIUS_MI * METERS_PER_MILE;
// The edge counts as inside; 0.5 m absorbs the 6-decimal rounding of zoneNorth/zoneRing points.
const EDGE_TOLERANCE_M = 0.5;
const deg = (r: number) => (r * 180) / Math.PI;
const rad = (d: number) => (d * Math.PI) / 180;
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

function destination(z: Pick<MapZone, "lat" | "lng" | "radiusM">, bearing: number): LatLng {
  const d = z.radiusM / EARTH_RADIUS_M;
  const lat1 = rad(z.lat);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(bearing));
  const lng2 = rad(z.lng) + Math.atan2(Math.sin(bearing) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: round6(deg(lat2)), lng: round6(deg(lng2)) };
}

/** The zones' order where one must win (zoneAt) or come first (the map's names): restricted first, then the smaller radius, then name, then id. */
export function compareZones(a: Pick<MapZone, "id" | "name" | "kind" | "radiusM">, b: Pick<MapZone, "id" | "name" | "kind" | "radiusM">): number {
  return Number(b.kind === "restricted") - Number(a.kind === "restricted") || a.radiusM - b.radiusM || a.name.localeCompare(b.name, "en-US") || a.id.localeCompare(b.id);
}

/** The zone that holds `point`: the first of those that do in the compareZones order. */
export function zoneAt(point: LatLng | null, zones: readonly MapZone[]): MapZone | null {
  if (!point) return null;
  const inside = zones.filter((z) => distanceM(z, point) <= z.radiusM + EDGE_TOLERANCE_M);
  inside.sort(compareZones);
  return inside[0] ?? null;
}

/** A closed ring (steps + 1 points, first = last) of [lng, lat] around the zone. */
export function zoneRing(z: Pick<MapZone, "lat" | "lng" | "radiusM">, steps = 64): [number, number][] {
  if (!Number.isInteger(steps) || steps < 3) throw new RangeError(`zoneRing needs at least 3 steps, got ${steps}`);
  const ring: [number, number][] = [];
  for (let i = 0; i < steps; i++) {
    const p = destination(z, (2 * Math.PI * i) / steps);
    ring.push([p.lng, p.lat]);
  }
  ring.push([...ring[0]] as [number, number]);
  return ring;
}

/** The circle's northernmost point. */
export function zoneNorth(z: Pick<MapZone, "lat" | "lng" | "radiusM">): LatLng {
  return destination(z, 0);
}

/** The line a marker's label and hover carry for a truck in the zone. */
export function zoneLine(z: Pick<MapZone, "name" | "kind">): string {
  return z.kind === "restricted" ? `In restricted zone: ${z.name}` : `In ${z.name}`;
}
