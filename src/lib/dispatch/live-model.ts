// The live map's model (spec 10а.5): the risk list, the KPIs and the truck
// markers. Pure: the clock is a parameter, every text comes from trip.ts.
// Expect nulls everywhere: a truck without a fix, a driver without a clock, a
// stop without coordinates.
//
// Two sources, each for one thing (fix wave W3, final review B-I1):
//   * a load's rating (list, KPIs, marker tone) comes from loadEstimates() —
//     the load's truck's fix and the load's driver's clock, the same inputs as
//     the card and the loads grid;
//   * the map's trucks (markers, free trucks) come from live_truck_list.

import { formatMiles } from "@/lib/format/distance";
import { currentStopIndex } from "@/lib/loads/status-machine";
import type { DriverHos, LiveTruckRow, LoadListRow, LoadStopView, TruckPosition } from "@/types/database";
import { isLatLng, type DistanceSource, type LatLng } from "./distance";
import { isFreeTruck, STALE_POSITION_MIN, type Risk, type StopEstimate } from "./eta";
import { estimateStopInput, loadEstimates, stopPlace } from "./load-estimate";
import { bufferLabel, tripProgress, type TripTone } from "./trip";
import { truckNameLong } from "./truck-label";
import { relativeAge, shortPlace, truckState, type TruckState } from "./truck-view";

export { estimateStopInput };
export type { TruckState };

/** The risk groups, then "queued": loads waiting behind their truck's load (no estimate of their own, fix wave C-1). */
export type RiskGroupKey = Risk | "queued";

export interface LiveItem {
  loadId: string;
  loadNumber: string;
  /** "Groveport, OH to Portland, OR". */
  lane: string;
  /** "2611-0184 · Marcus Hill · 1041", or "… · at shipper" while parked. */
  sub: string;
  /** "912 mi", "96 mi to pickup", "At pickup", "At delivery · 412 mi to El Paso, TX" (at the stop, stops ahead), "No live data"; empty for a queued load (no miles). */
  milesText: string;
  buffer: ReturnType<typeof bufferLabel>;
  /** 0..1 of the trip from the first stop to the last. */
  progress: number;
  /** Null for a load without a current stop (no stops, or every stop departed). */
  estimate: StopEstimate | null;
  truckId: string | null;
}

/** The map's layers (`?layer=`): trucks on active loads, free trucks, every truck of the room. */
export type LiveLayer = "loads" | "free" | "all";

/**
 * The layer a page opens on when the URL names none: Loads while the room has
 * active loads, else All trucks — an empty Loads layer shows a bare map, which
 * read as "no trucks" to the owner on a room that had not entered loads yet (2026-11-16).
 */
export function defaultLiveLayer(activeLoads: number): LiveLayer {
  return activeLoads > 0 ? "loads" : "all";
}

/** `?layer=`: "loads", "free" and "all" name their layers; anything else is the default. */
export function liveLayerOf(v: string | undefined, fallback: LiveLayer): LiveLayer {
  return v === "loads" || v === "free" || v === "all" ? v : fallback;
}

/** The markers a layer draws: its own, or every marker on the All trucks layer. */
export function markersOn<M extends Pick<MapMarker, "layer">>(markers: readonly M[], layer: LiveLayer): M[] {
  return layer === "all" ? [...markers] : markers.filter((m) => m.layer === layer);
}

export interface MapMarker {
  truckId: string;
  unit: string;
  /** The truck's plate, or null: the marker is named by it (truck-label.ts). */
  plate: string | null;
  lat: number;
  lng: number;
  headingDeg: number | null;
  /** The reported speed_mph, never derived from two fixes. */
  speedMph: number | null;
  tone: TripTone;
  /**
   * The narrowest layer the marker belongs to: "loads" (a truck on an active
   * load), "free" (a free truck) or "all" (any other truck: drawn on the All
   * trucks layer only). The All trucks layer draws every marker (markersOn).
   */
  layer: LiveLayer;
  loadId: string | null;
  /** The marker's title: "P1041TM · unit 1041 · 64 mph · I-80 W" ("1041 · …" without a plate), "· 42 min old" when stale. */
  label: string;
  stale: boolean;
  /** The truck's state from its fix (truckState): tones a truck marker on the truck layers. */
  state: TruckState;
  /** A truck marker's hover text: plate and unit, driver, location label, the fix's age ("P1041TM · unit 1041 · Marcus Hill · I-80 W · 5 min ago"). */
  hover: string;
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
  /** The free trucks (spec 10а.5), by unit number: the side panel's list on the Free trucks layer. */
  freeTrucks: TruckListItem[];
  /** Every truck live_truck_list returns (any status, driver or load), by unit number: the side panel's list on the All trucks layer. */
  allTrucks: TruckListItem[];
}

/** A row of the side panel's truck lists (Free trucks, All trucks). */
export interface TruckListItem {
  truckId: string;
  unit: string;
  /** The truck's plate, or null: the row is named by it, the unit number after it. */
  plate: string | null;
  driverName: string | null;
  /** The position's label ("I-39 N"), or null. */
  location: string | null;
  /** The fix's time (ISO), or null without a usable fix (then there is no marker to centre on). */
  locatedAt: string | null;
  /** Moving, stopped or offline (no fix, or a stale one): the list's group. */
  state: TruckState;
  /** The location trimmed to "City, ST" when it ends in one (shortPlace), or null. */
  place: string | null;
  /** The fix's age as of the model's clock ("5 min ago"), or null without a fix. */
  ago: string | null;
  /** The fix's coordinates, or null without a usable fix. */
  lat: number | null;
  lng: number | null;
}

/** What the truck layers show of a truck: its state, short place and the fix's age, as of `now`. */
function truckView(t: LiveTruckRow, now: Date, tz: string) {
  const fix = fixOf(t);
  const age = fix ? ageMin(fix.located_at, now) : null;
  const location = fix ? t.location_label : null;
  return {
    fix,
    location,
    state: truckState(age, t.speed_mph === null ? null : Number(t.speed_mph)),
    place: shortPlace(location),
    ago: fix && age !== null ? relativeAge(age, fix.located_at, now, tz) : null,
  };
}

const listItem = (now: Date, tz: string) => (t: LiveTruckRow): TruckListItem => {
  const v = truckView(t, now, tz);
  return { truckId: t.truck_id, unit: t.unit_number, plate: t.plate_number ?? null, driverName: t.driver_name, location: v.location, locatedAt: v.fix?.located_at ?? null, state: v.state, place: v.place, ago: v.ago, lat: v.fix?.lat ?? null, lng: v.fix?.lng ?? null };
};
const byUnit = (a: TruckListItem, b: TruckListItem) => a.unit.localeCompare(b.unit, "en", { numeric: true }) || (a.truckId < b.truckId ? -1 : 1);

const GROUPS: { key: RiskGroupKey; label: string }[] = [
  { key: "late", label: "Late" },
  { key: "at_risk", label: "At risk" },
  { key: "on_time", label: "On time" },
  { key: "unknown", label: "No live data" },
  { key: "queued", label: "Queued" },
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

/** Stops grouped by load, each in sequence order. */
export function stopsByLoad(stops: readonly LoadStopView[]): Record<string, LoadStopView[]> {
  const out: Record<string, LoadStopView[]> = {};
  for (const s of stops) (out[s.load_id] ??= []).push(s);
  for (const list of Object.values(out)) list.sort((a, b) => a.sequence - b.sequence);
  return out;
}

function markerLabel(name: string, speedMph: number | null, where: string | null, staleAge: number | null): string {
  return [name, speedMph === null ? null : `${Math.round(Number(speedMph))} mph`, where, staleAge === null ? null : `${staleAge} min old`].filter(Boolean).join(" · ");
}

type Sorted = LiveItem & { windowEndMs: number };

/**
 * `positions` are truck_positions rows of the loads' trucks, `clocks`
 * driver_hos rows of the loads' drivers (the same reads as the card and the
 * grid); `trucks` (live_truck_list) only places the markers and counts the
 * free trucks.
 */
export function buildLiveModel(i: {
  now: Date;
  loads: LoadListRow[];
  stops: LoadStopView[];
  trucks: LiveTruckRow[];
  positions: readonly TruckPosition[];
  clocks: readonly DriverHos[];
  linehaulWeekCents: number;
  /** The reader's display zone (an event time): the day of a fix older than a week ("Nov 3"). */
  tz?: string;
  /** Miles to each load's current stop (default: the straight line × 1.2). */
  distance?: DistanceSource;
}): LiveModel {
  const { now } = i;
  const tz = i.tz ?? "UTC";
  const byLoad = stopsByLoad(i.stops);
  const trucks = new Map(i.trucks.map((t) => [t.truck_id, t]));
  const estimates = loadEstimates({ loads: i.loads, stops: i.stops, positions: i.positions, clocks: i.clocks, now, distance: i.distance });

  const items: Sorted[] = i.loads.map((l) => {
    const stops = byLoad[l.id] ?? [];
    const at = stops.length ? (currentStopIndex(stops) ?? stops.length) : 0;
    const current = stops[at] ?? null;
    const estimate = estimates.get(l.id) ?? null;

    let milesText = "No live data";
    const atText = current?.stop_type === "pickup" ? "At pickup" : "At delivery";
    const next = estimate?.state === "estimated" || estimate?.state === "arrived" ? estimate.next : undefined;
    // A truck at its current stop with stops ahead: the next leg, never "0 mi" (fix wave 1115, item 1).
    if (next) milesText = `${atText} · ${formatMiles(next.miles)} mi to ${next.place}`;
    else if (estimate?.state === "estimated") milesText = `${formatMiles(estimate.milesLeft)} mi${current?.stop_type === "pickup" ? " to pickup" : ""}`;
    else if (estimate?.state === "arrived") milesText = atText;
    else if (estimate?.state === "queued") milesText = "";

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

  const risk = (x: Sorted): RiskGroupKey => (x.estimate?.state === "queued" ? "queued" : (x.estimate?.risk ?? "unknown"));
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
  })).filter((g) => (g.key !== "unknown" && g.key !== "queued") || g.items.length > 0);

  // One marker per positioned truck: on an active load (its risk's tone), free
  // (idle) or any other truck (idle, drawn on the All trucks layer only).
  // Several active loads on one truck: never a queued one (the rule of the
  // list and the card, queuedBehind; fix round 1 of stream R), then the one
  // the view names as the truck's active load, then any other; ties: the lower load number.
  const itemByTruck = new Map<string, Sorted>();
  const rank = (x: Sorted) => (x.estimate?.state === "queued" ? 2 : trucks.get(x.truckId as string)?.active_load_id === x.loadId ? 0 : 1);
  for (const x of items) {
    if (!x.truckId) continue;
    const prev = itemByTruck.get(x.truckId);
    // Equal ranks: the lower load number, so the choice never depends on the input order (fix round 2).
    if (!prev || rank(x) < rank(prev) || (rank(x) === rank(prev) && x.loadNumber.localeCompare(prev.loadNumber, "en", { numeric: true }) < 0)) itemByTruck.set(x.truckId, x);
  }
  const markers: MapMarker[] = [];
  let dataAt: string | null = null;
  for (const t of i.trucks) {
    const fix = fixOf(t);
    if (!fix) continue;
    if (dataAt === null || Date.parse(fix.located_at) > Date.parse(dataAt)) dataAt = fix.located_at;
    const item = itemByTruck.get(t.truck_id);
    const age = ageMin(fix.located_at, now);
    const stale = age > STALE_POSITION_MIN;
    const view = truckView(t, now, tz);
    markers.push({
      truckId: t.truck_id,
      unit: t.unit_number,
      plate: t.plate_number ?? null,
      lat: fix.lat,
      lng: fix.lng,
      headingDeg: t.heading_deg,
      speedMph: t.speed_mph === null ? null : Number(t.speed_mph),
      tone: item ? item.buffer.tone : "idle",
      layer: item ? "loads" : isFreeTruck(t) ? "free" : "all",
      loadId: item ? item.loadId : null,
      label: markerLabel(truckNameLong({ plate: t.plate_number, unit: t.unit_number }), t.speed_mph, t.location_label, stale ? age : null),
      stale,
      state: view.state,
      hover: [truckNameLong({ plate: t.plate_number, unit: t.unit_number }), t.driver_name, view.location, view.ago].filter(Boolean).join(" · "),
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
    freeTrucks: i.trucks.filter(isFreeTruck).map(listItem(now, tz)).sort(byUnit),
    allTrucks: i.trucks.map(listItem(now, tz)).sort(byUnit),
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
 * The route of the selected load on the map: from its truck's marker, except
 * for a load queued behind its truck's load (stream P, P-4) — it has no
 * estimate, so no line from the truck; its own stops are drawn as for a load
 * without a position. Null without a selection.
 */
export function selectedRoute(selected: Pick<LiveItem, "truckId" | "estimate"> | null, stops: readonly LoadStopView[], markers: readonly Pick<MapMarker, "truckId" | "lat" | "lng">[]): RouteLines | null {
  if (!selected) return null;
  const queued = selected.estimate?.state === "queued";
  const truck = !queued && selected.truckId ? markers.find((m) => m.truckId === selected.truckId) : undefined;
  return routeLines(stops, truck ? { lat: truck.lat, lng: truck.lng } : null);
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
 * that stop's zone (`roomTz` when the place has none) and its name
 * ("Memphis, TN": the strip says which stop its numbers are about). When the card is open
 * for that load its estimate (the load's own driver's hours) is used, so the
 * strip and the card's ETA line never disagree; else the list's. Null
 * without a selection or a current stop.
 */
export function selectedTrip(
  item: LiveItem | null,
  stops: readonly LoadStopView[],
  cardEstimate: StopEstimate | null | undefined,
  roomTz: string,
): { estimate: StopEstimate; stopTz: string; stopName: string } | null {
  if (!item) return null;
  const at = currentStopIndex(stops);
  if (at === null) return null;
  const estimate = cardEstimate ?? item.estimate;
  return estimate ? { estimate, stopTz: stops[at].place_timezone || roomTz, stopName: stopPlace(stops[at]) } : null;
}
