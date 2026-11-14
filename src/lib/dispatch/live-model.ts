// The live map's model (spec 10а.5): the risk list, the KPIs and the truck
// markers, built from the room's active loads, their stops and the
// live_truck_list view. Pure: the clock is a parameter, every ETA comes from
// estimateStop(), every text from trip.ts. Expect nulls everywhere: a truck
// without a fix, a driver without a clock, a stop without coordinates.

import { formatMiles } from "@/lib/format/distance";
import { currentStopIndex } from "@/lib/loads/status-machine";
import type { LiveTruckRow, LoadListRow, LoadStopView } from "@/types/database";
import { isLatLng, type LatLng } from "./distance";
import { estimateStop, isFreeTruck, STALE_POSITION_MIN, type Risk, type StopEstimate } from "./eta";
import { bufferLabel, tripProgress, type TripTone } from "./trip";

export type RiskGroupKey = Risk;

export interface LiveItem {
  loadId: string;
  loadNumber: string;
  /** "Groveport, OH to Portland, OR". */
  lane: string;
  /** "2611-0184 · Marcus Hill · 1041", or "… · at shipper" while parked. */
  sub: string;
  /** "912 mi", "96 mi to pickup", "At pickup", "No live data". */
  milesText: string;
  buffer: ReturnType<typeof bufferLabel>;
  /** 0..1 of the trip from the first stop to the last. */
  progress: number;
  /** Null for a load without a current stop (no stops, or every stop departed). */
  estimate: StopEstimate | null;
  truckId: string | null;
}

export interface MapMarker {
  truckId: string;
  unit: string;
  lat: number;
  lng: number;
  headingDeg: number | null;
  /** The reported speed_mph, never derived from two fixes. */
  speedMph: number | null;
  tone: TripTone;
  layer: "loads" | "free";
  loadId: string | null;
  /** The marker's title: "1041 · 64 mph · I-80 W", "· 42 min old" when stale. */
  label: string;
  stale: boolean;
}

/** [lng, lat] pairs, as GeoJSON and MapLibre take them. */
export interface RouteLines {
  travelled: [number, number][];
  remaining: [number, number][];
  destination: [number, number] | null;
}

export interface LiveModel {
  kpis: { active: number; late: number; atRisk: number; freeTrucks: number; linehaulWeekCents: number };
  groups: { key: RiskGroupKey; label: string; items: LiveItem[] }[];
  markers: MapMarker[];
  /** The newest fix of the room (ISO), or null without any. */
  dataAt: string | null;
}

const GROUPS: { key: RiskGroupKey; label: string }[] = [
  { key: "late", label: "Late" },
  { key: "at_risk", label: "At risk" },
  { key: "on_time", label: "On time" },
  { key: "unknown", label: "No live data" },
];

const MINUTE_MS = 60_000;
/** An active load without a current stop (no stops, or every stop departed): nothing to estimate. */
const NO_CURRENT_STOP = { text: "No live data", tone: "idle", uncertain: false } as const satisfies ReturnType<typeof bufferLabel>;
const PARKED: Partial<Record<LoadListRow["status"], string>> = { at_shipper: "at shipper", at_receiver: "at receiver" };

const place = (city: string | null, state: string | null, name: string | null) => (city ? [city, state].filter(Boolean).join(", ") : name);

/** A usable fix: real coordinates, not the 0,0 of a device without a GPS lock. */
function fixOf(t: LiveTruckRow): (LatLng & { located_at: string }) | null {
  if (t.lat === null || t.lng === null || t.located_at === null) return null;
  const p = { lat: Number(t.lat), lng: Number(t.lng) };
  if (!isLatLng(p) || (p.lat === 0 && p.lng === 0) || Number.isNaN(Date.parse(t.located_at))) return null;
  return { ...p, located_at: t.located_at };
}

const ageMin = (locatedAt: string, now: Date) => Math.max(0, Math.floor((now.getTime() - Date.parse(locatedAt)) / MINUTE_MS));

const stopPoint = (s: LoadStopView): LatLng | null => {
  const p = { lat: s.place_lat === null ? null : Number(s.place_lat), lng: s.place_lng === null ? null : Number(s.place_lng) };
  return isLatLng(p) ? p : null;
};

/** The ETA input's stop: the current stop's place and window (spec 10а.4). */
export function estimateStopInput(s: LoadStopView) {
  return {
    lat: s.place_lat === null ? null : Number(s.place_lat),
    lng: s.place_lng === null ? null : Number(s.place_lng),
    appointment_start: s.appointment_start,
    appointment_end: s.appointment_end,
    arrived_at: s.arrived_at,
  };
}

/** Stops grouped by load, each in sequence order. */
export function stopsByLoad(stops: readonly LoadStopView[]): Record<string, LoadStopView[]> {
  const out: Record<string, LoadStopView[]> = {};
  for (const s of stops) (out[s.load_id] ??= []).push(s);
  for (const list of Object.values(out)) list.sort((a, b) => a.sequence - b.sequence);
  return out;
}

function markerLabel(unit: string, speedMph: number | null, where: string | null, staleAge: number | null): string {
  return [unit, speedMph === null ? null : `${Math.round(Number(speedMph))} mph`, where, staleAge === null ? null : `${staleAge} min old`].filter(Boolean).join(" · ");
}

type Sorted = LiveItem & { windowEndMs: number };

export function buildLiveModel(i: { now: Date; loads: LoadListRow[]; stops: LoadStopView[]; trucks: LiveTruckRow[]; linehaulWeekCents: number }): LiveModel {
  const { now } = i;
  const byLoad = stopsByLoad(i.stops);
  const trucks = new Map(i.trucks.map((t) => [t.truck_id, t]));

  const items: Sorted[] = i.loads.map((l) => {
    const stops = byLoad[l.id] ?? [];
    const truck = l.truck_id ? (trucks.get(l.truck_id) ?? null) : null;
    const fix = truck ? fixOf(truck) : null;
    // The view carries the hours of the truck's assigned driver; they count only when he is the load's driver.
    const clock = truck && truck.driver_id !== null && truck.driver_id === l.driver_id ? truck.drive_remaining_min : null;
    const at = stops.length ? (currentStopIndex(stops) ?? stops.length) : 0;
    const current = stops[at] ?? null;
    const estimate = current ? estimateStop({ now, position: fix, driveRemainingMin: clock, stop: estimateStopInput(current) }) : null;

    let milesText = "No live data";
    if (estimate?.state === "estimated") milesText = `${formatMiles(estimate.milesLeft)} mi${current?.stop_type === "pickup" ? " to pickup" : ""}`;
    else if (estimate?.state === "arrived") milesText = current?.stop_type === "pickup" ? "At pickup" : "At delivery";

    const from = place(l.first_pickup_city, l.first_pickup_state, l.first_pickup_place_name) ?? "—";
    const to = place(l.last_delivery_city, l.last_delivery_state, l.last_delivery_place_name) ?? "—";
    const windowEnd = current ? Date.parse(current.appointment_end ?? current.appointment_start) : Number.POSITIVE_INFINITY;

    return {
      loadId: l.id,
      loadNumber: l.load_number,
      lane: `${from} to ${to}`,
      sub: [l.load_number, l.driver_name, PARKED[l.status] ?? l.truck_unit].filter(Boolean).join(" · "),
      milesText,
      buffer: estimate ? bufferLabel(estimate) : NO_CURRENT_STOP,
      progress: tripProgress(stops.map(stopPoint), at, estimate?.state === "estimated" ? estimate.milesLeft : null),
      estimate,
      truckId: l.truck_id,
      windowEndMs: Number.isNaN(windowEnd) ? Number.POSITIVE_INFINITY : windowEnd,
    };
  });

  const risk = (x: Sorted): Risk => x.estimate?.risk ?? "unknown";
  const byNumber = (a: Sorted, b: Sorted) => (a.loadNumber < b.loadNumber ? -1 : a.loadNumber > b.loadNumber ? 1 : a.loadId < b.loadId ? -1 : 1);
  // Late: the window that closed first leads. Elsewhere the smallest buffer
  // leads; items without one (at stop, no data) follow by window end.
  const order = (key: RiskGroupKey) => (a: Sorted, b: Sorted) => {
    if (key !== "late") {
      const ba = a.estimate?.state === "estimated" ? a.estimate.bufferMin : null;
      const bb = b.estimate?.state === "estimated" ? b.estimate.bufferMin : null;
      if (ba !== null && bb !== null && ba !== bb) return ba - bb;
      if (ba !== null && bb === null) return -1;
      if (ba === null && bb !== null) return 1;
    }
    if (a.windowEndMs !== b.windowEndMs) return a.windowEndMs < b.windowEndMs ? -1 : 1;
    return byNumber(a, b);
  };
  const groups = GROUPS.map((g) => ({
    key: g.key,
    label: g.label,
    items: items
      .filter((x) => risk(x) === g.key)
      .sort(order(g.key))
      .map((x) => {
        const { windowEndMs, ...item } = x;
        void windowEndMs;
        return item;
      }),
  })).filter((g) => g.key !== "unknown" || g.items.length > 0);

  // One marker per positioned truck: on an active load (its risk's tone) or free (idle).
  const itemByTruck = new Map<string, Sorted>();
  for (const x of items) {
    if (!x.truckId) continue;
    const t = trucks.get(x.truckId);
    const prev = itemByTruck.get(x.truckId);
    // Two active loads on one truck: the one the view names as the truck's active load.
    if (!prev || (t && t.active_load_id === x.loadId)) itemByTruck.set(x.truckId, x);
  }
  const markers: MapMarker[] = [];
  let dataAt: string | null = null;
  for (const t of i.trucks) {
    const fix = fixOf(t);
    if (!fix) continue;
    if (dataAt === null || Date.parse(fix.located_at) > Date.parse(dataAt)) dataAt = fix.located_at;
    const item = itemByTruck.get(t.truck_id);
    if (!item && !isFreeTruck(t)) continue;
    const age = ageMin(fix.located_at, now);
    const stale = age > STALE_POSITION_MIN;
    markers.push({
      truckId: t.truck_id,
      unit: t.unit_number,
      lat: fix.lat,
      lng: fix.lng,
      headingDeg: t.heading_deg,
      speedMph: t.speed_mph === null ? null : Number(t.speed_mph),
      tone: item ? item.buffer.tone : "idle",
      layer: item ? "loads" : "free",
      loadId: item ? item.loadId : null,
      label: markerLabel(t.unit_number, t.speed_mph, t.location_label, stale ? age : null),
      stale,
    });
  }

  const all = groups.flatMap((g) => g.items);
  return {
    kpis: {
      active: i.loads.length,
      late: all.filter((x) => x.estimate?.risk === "late").length,
      atRisk: all.filter((x) => x.estimate?.risk === "at_risk").length,
      freeTrucks: i.trucks.filter(isFreeTruck).length,
      linehaulWeekCents: i.linehaulWeekCents,
    },
    groups,
    markers,
    dataAt,
  };
}

const pair = (p: LatLng): [number, number] => [p.lng, p.lat];

/**
 * The selected load's route: visited stops (departed) and the truck's
 * position drawn solid; the position (or, without one, the last visited
 * stop) through the current and later stops dashed; the last stop is the
 * destination. Stops without coordinates are skipped. Crossing the
 * antimeridian is out of scope (US lanes).
 */
export function routeLines(stops: readonly LoadStopView[], position: LatLng | null): RouteLines {
  const fix = position && isLatLng(position) ? position : null;
  const visited = stops.filter((s) => s.departed_at !== null).map(stopPoint).filter((p): p is LatLng => p !== null);
  const ahead = stops.filter((s) => s.departed_at === null).map(stopPoint).filter((p): p is LatLng => p !== null);
  const travelled = [...visited, ...(fix ? [fix] : [])].map(pair);
  const anchor = fix ?? visited.at(-1) ?? null;
  const remaining = ahead.length ? [...(anchor ? [anchor] : []), ...ahead].map(pair) : [];
  const last = stops.at(-1);
  const dest = last ? stopPoint(last) : null;
  return { travelled, remaining, destination: dest ? pair(dest) : null };
}

/**
 * Screen positions for the schematic map (no tiles): an equirectangular fit
 * of the points' bounding box into `box` less `pad`, aspect kept, centred;
 * north up. One point, or points all equal, sit in the middle.
 */
export function schematicLayout(points: readonly LatLng[], box: { width: number; height: number }, pad = 24): { x: number; y: number }[] {
  if (points.length === 0) return [];
  const lngs = points.map((p) => p.lng);
  const lats = points.map((p) => p.lat);
  const [minLng, maxLng, minLat, maxLat] = [Math.min(...lngs), Math.max(...lngs), Math.min(...lats), Math.max(...lats)];
  const w = Math.max(0, box.width - 2 * pad);
  const h = Math.max(0, box.height - 2 * pad);
  const dLng = maxLng - minLng;
  const dLat = maxLat - minLat;
  const scales = [dLng > 0 ? w / dLng : Number.POSITIVE_INFINITY, dLat > 0 ? h / dLat : Number.POSITIVE_INFINITY];
  const k = Math.min(...scales);
  if (!Number.isFinite(k)) return points.map(() => ({ x: box.width / 2, y: box.height / 2 }));
  const ox = (box.width - dLng * k) / 2;
  const oy = (box.height - dLat * k) / 2;
  return points.map((p) => ({ x: ox + (p.lng - minLng) * k, y: oy + (maxLat - p.lat) * k }));
}

/**
 * The trip strip of the selected load: the estimate at its current stop in
 * that stop's zone (`roomTz` when the place has none). When the card is open
 * for that load its estimate (the load's own driver's hours) is used, so the
 * strip and the card's ETA line never disagree; else the list's. Null
 * without a selection or a current stop.
 */
export function selectedTrip(
  item: LiveItem | null,
  stops: readonly LoadStopView[],
  cardEstimate: StopEstimate | null | undefined,
  roomTz: string,
): { estimate: StopEstimate; stopTz: string } | null {
  if (!item) return null;
  const at = currentStopIndex(stops);
  if (at === null) return null;
  const estimate = cardEstimate ?? item.estimate;
  return estimate ? { estimate, stopTz: stops[at].place_timezone || roomTz } : null;
}
