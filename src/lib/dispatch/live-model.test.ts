import type { DriverHos, LiveTruckRow, LoadListRow, LoadStopView, TruckPosition } from "@/types/database";
import { estimateStop } from "./eta";
import { buildLiveModel, markersOn, routeLines, schematicLayout, selectedRoute, selectedTrip, type LiveItem, type LiveModel, type MapMarker } from "./live-model";

/**
 * buildLiveModel with the truck_positions and driver_hos rows these fixtures
 * imply: each view row's fix is its truck's position, its hours are those of
 * the truck's holder (view.driver_id) — what the database would hold.
 */
function model(i: Omit<Parameters<typeof buildLiveModel>[0], "positions" | "clocks">): LiveModel {
  const positions = i.trucks
    .filter((t) => t.lat !== null && t.lng !== null && t.located_at !== null)
    .map((t) => ({ truck_id: t.truck_id, lat: t.lat, lng: t.lng, located_at: t.located_at }) as TruckPosition);
  const clocks = i.trucks
    .filter((t) => t.driver_id !== null && t.hos_captured_at !== null)
    .map((t) => ({ driver_id: t.driver_id, drive_remaining_min: t.drive_remaining_min, captured_at: t.hos_captured_at }) as DriverHos);
  return buildLiveModel({ ...i, positions, clocks });
}

const NOW = new Date("2026-11-16T15:00:00Z");
const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();

// The truck sits one degree of latitude south of the delivery: the driving
// minutes come from the ETA module itself, so each fixture's buffer is exact.
const STOP_PT = { lat: 41, lng: -90 };
const TRUCK_PT = { lat: 40, lng: -90 };
const D = (() => {
  const e = estimateStop({ now: NOW, position: { ...TRUCK_PT, located_at: at(0) }, driveRemainingMin: 660, stop: { ...STOP_PT, appointment_start: at(5000), appointment_end: null, arrived_at: null } });
  if (e.state !== "estimated") throw new Error("fixture");
  return e.drivingMin;
})();
/** The window end that gives `buffer` minutes for a truck at TRUCK_PT with a full clock. */
const endFor = (buffer: number) => at(D + buffer);

function load(n: number, o: Partial<LoadListRow> = {}): LoadListRow {
  return {
    id: `L${n}`,
    organization_id: "room",
    load_number: `2611-00${n}`,
    status: "en_route_to_receiver",
    customer_name: "TQL",
    driver_id: `D${n}`,
    driver_name: `Driver ${n}`,
    truck_id: `T${n}`,
    truck_unit: `10${n}`,
    first_pickup_city: "Groveport",
    first_pickup_state: "OH",
    first_pickup_place_name: "DC",
    last_delivery_city: "Portland",
    last_delivery_state: "OR",
    last_delivery_place_name: "Store",
    linehaul_cents: 100_000,
    ...o,
  } as LoadListRow;
}

function stop(loadId: string, sequence: number, o: Partial<LoadStopView> = {}): LoadStopView {
  return {
    id: `${loadId}-S${sequence}`,
    organization_id: "room",
    load_id: loadId,
    sequence,
    stop_type: sequence === 1 ? "pickup" : "delivery",
    place_id: "p",
    appointment_start: at(-600),
    appointment_end: null,
    arrived_at: null,
    departed_at: null,
    reference: null,
    notes: null,
    fcfs: false,
    created_at: at(-9000),
    updated_at: at(-9000),
    place_name: "Place",
    place_city: "City",
    place_state: "IL",
    place_timezone: "America/Chicago",
    place_lat: STOP_PT.lat,
    place_lng: STOP_PT.lng,
    place_is_banned: false,
    ...o,
  };
}

/** A departed pickup south of the truck, then the current delivery with its window closing at `end`. */
const trip = (loadId: string, end: string, current: Partial<LoadStopView> = {}): LoadStopView[] => [
  stop(loadId, 1, { stop_type: "pickup", place_lat: 39, place_lng: -90, arrived_at: at(-300), departed_at: at(-240) }),
  stop(loadId, 2, { stop_type: "delivery", appointment_start: at(-600), appointment_end: end, ...current }),
];

function truck(n: number, o: Partial<LiveTruckRow> = {}): LiveTruckRow {
  return {
    truck_id: `T${n}`,
    organization_id: "room",
    unit_number: `10${n}`,
    plate_number: null,
    truck_status: "active",
    driver_id: `D${n}`,
    driver_name: `Driver ${n}`,
    active_load_id: `L${n}`,
    is_free: false,
    lat: TRUCK_PT.lat,
    lng: TRUCK_PT.lng,
    heading_deg: 0,
    speed_mph: 61,
    located_at: at(0),
    location_label: "I-39 N",
    duty_status: "driving",
    drive_remaining_min: 660,
    shift_remaining_min: 700,
    cycle_remaining_min: 2400,
    hos_captured_at: at(-2),
    co_driver_id: null,
    co_driver_name: null,
    ...o,
  };
}

const free = (n: number, o: Partial<LiveTruckRow> = {}) => truck(n, { active_load_id: null, is_free: true, speed_mph: 0, lat: 35, lng: -97, ...o });

/** 1 late, 3 at risk (−20, +26, +45, given out of order), 2 on time, 1 without position, 2 free trucks. */
function fixture(): LiveModel {
  const buffers: [number, number][] = [
    [2, 45],
    [3, -20],
    [4, 26],
    [5, 120],
    [6, 200],
  ];
  const loads = [load(1), ...buffers.map(([n]) => load(n)), load(7)];
  const stops = [
    ...trip("L1", at(-30)), // window closed, no arrival: late
    ...buffers.flatMap(([n, b]) => trip(`L${n}`, endFor(b))),
    ...trip("L7", endFor(300)),
  ];
  const trucks = [truck(1), ...buffers.map(([n]) => truck(n)), truck(7, { lat: null, lng: null, located_at: null, location_label: null, speed_mph: null, heading_deg: null }), free(8), free(9)];
  return model({ now: NOW, loads, stops, trucks, linehaulWeekCents: 24_884_800 });
}

describe("buildLiveModel", () => {
  it("groups by risk in the mockup's order and counts the KPIs", () => {
    const m = fixture();
    expect(m.kpis).toEqual({ active: 7, late: 1, atRisk: 3, freeTrucks: 2, linehaulWeekCents: 24_884_800 });
    expect(m.groups.map((g) => g.key)).toEqual(["late", "at_risk", "on_time", "unknown"]);
    expect(m.groups.map((g) => g.label)).toEqual(["Late", "At risk", "On time", "No live data"]);
    const atRisk = m.groups.find((g) => g.key === "at_risk")!.items;
    expect(atRisk.map((i) => (i.estimate?.state === "estimated" ? i.estimate.bufferMin : null))).toEqual([-20, 26, 45]);
    expect(atRisk.map((i) => i.buffer.text)).toEqual(["−0h 20m", "+0h 26m", "+0h 45m"]);
    expect(m.groups.find((g) => g.key === "late")!.items.map((i) => i.loadId)).toEqual(["L1"]);
    expect(m.groups.find((g) => g.key === "on_time")!.items.map((i) => i.loadId)).toEqual(["L5", "L6"]);
    expect(m.groups.find((g) => g.key === "unknown")!.items.map((i) => i.loadId)).toEqual(["L7"]);
  });

  it("omits the No live data group when empty", () => {
    const m = model({ now: NOW, loads: [load(2)], stops: trip("L2", endFor(120)), trucks: [truck(2)], linehaulWeekCents: 0 });
    expect(m.groups.map((g) => g.key)).toEqual(["late", "at_risk", "on_time"]);
    expect(m.groups.map((g) => g.items.length)).toEqual([0, 0, 1]);
  });

  it("puts a truck with a position but a driver without a clock in a group, flagged as assumed", () => {
    const m = model({ now: NOW, loads: [load(2)], stops: trip("L2", endFor(120)), trucks: [truck(2, { drive_remaining_min: null, duty_status: null })], linehaulWeekCents: 0 });
    const item = m.groups.find((g) => g.key === "on_time")!.items[0];
    expect(item.estimate).toMatchObject({ state: "estimated", clockKnown: false });
    expect(item.buffer.uncertain).toBe(true);
  });

  it("marks markers of trucks on active loads with the risk tone and free trucks idle on the free layer", () => {
    const m = fixture();
    const byUnit = Object.fromEntries(m.markers.map((k) => [k.unit, k]));
    expect(byUnit["101"]).toMatchObject({ tone: "bad", layer: "loads", loadId: "L1", stale: false });
    expect(byUnit["103"]).toMatchObject({ tone: "warn", layer: "loads", loadId: "L3" });
    expect(byUnit["105"]).toMatchObject({ tone: "ok", layer: "loads", loadId: "L5", speedMph: 61, lat: 40, lng: -90 });
    expect(byUnit["108"]).toMatchObject({ tone: "idle", layer: "free", loadId: null });
    expect(byUnit["109"]).toMatchObject({ tone: "idle", layer: "free", loadId: null });
    // The truck without a position has no marker.
    expect(byUnit["107"]).toBeUndefined();
    expect(m.markers).toHaveLength(8);
    expect(byUnit["105"].label).toBe("105 · 61 mph · I-39 N");
  });

  // ── beyond the brief ──
  it("nulls: no truck, no stops, a stop without coordinates, the truck's driver is not the load's", () => {
    const loads = [load(1, { truck_id: null, truck_unit: null }), load(2), load(3), load(4)];
    const stops = [...trip("L1", endFor(120)), ...trip("L3", endFor(120), { place_lat: null, place_lng: null }), ...trip("L4", endFor(120))];
    const trucks = [truck(2), truck(3), truck(4, { driver_id: "someone else", drive_remaining_min: 10 })];
    const m = model({ now: NOW, loads, stops, trucks, linehaulWeekCents: 0 });
    const unknown = m.groups.find((g) => g.key === "unknown")!.items;
    const byId = Object.fromEntries(m.groups.flatMap((g) => g.items).map((i) => [i.loadId, i]));
    expect(byId.L1.estimate).toMatchObject({ state: "no_position", risk: "unknown" });
    expect(byId.L1.truckId).toBeNull();
    expect(byId.L1.sub).toBe("2611-001 · Driver 1");
    expect(byId.L2.estimate).toBeNull();
    expect(byId.L2.buffer).toEqual({ text: "No live data", tone: "idle", uncertain: false });
    expect(byId.L2.milesText).toBe("No live data");
    expect(byId.L3.estimate).toMatchObject({ state: "no_coordinates" });
    // The hours belong to another driver: the clock is unknown for this load.
    expect(byId.L4.estimate).toMatchObject({ state: "estimated", clockKnown: false });
    // A load without stops has no window: it comes last.
    expect(unknown.map((i) => i.loadId)).toEqual(["L1", "L3", "L2"]);
    expect(m.kpis.active).toBe(4);
  });

  it("texts: lane, sub while parked, miles to pickup, progress", () => {
    const parked = load(1, { status: "at_shipper" });
    const toPickup = load(2, { status: "en_route_to_shipper" });
    const stops = [
      stop("L1", 1, { stop_type: "pickup", appointment_end: endFor(120), arrived_at: at(-10) }),
      stop("L1", 2, { stop_type: "delivery", appointment_end: endFor(2000), place_lat: 45, place_lng: -90 }),
      stop("L2", 1, { stop_type: "pickup", appointment_end: endFor(120) }),
      stop("L2", 2, { stop_type: "delivery", appointment_end: endFor(2000), place_lat: 45, place_lng: -90 }),
    ];
    const m = model({ now: NOW, loads: [parked, toPickup], stops, trucks: [truck(1), truck(2)], linehaulWeekCents: 0 });
    const byId = Object.fromEntries(m.groups.flatMap((g) => g.items).map((i) => [i.loadId, i]));
    expect(byId.L1.lane).toBe("Groveport, OH to Portland, OR");
    expect(byId.L1.sub).toBe("2611-001 · Driver 1 · at shipper");
    // At the pickup with the delivery ahead: the next leg, not "0 mi" (fix wave 1115, item 1).
    expect(byId.L1.milesText).toMatch(/^At pickup · \d[\d,]*(\.\d)? mi to City, IL$/);
    expect(byId.L1.buffer.text).toBe("At stop");
    expect(byId.L2.sub).toBe("2611-002 · Driver 2 · 102");
    expect(byId.L2.milesText).toMatch(/^\d+(\.\d)? mi to pickup$/);
    expect(byId.L2.progress).toBe(0);
    const lane = model({ now: NOW, loads: [load(3, { first_pickup_city: null, first_pickup_state: null, last_delivery_city: null, last_delivery_place_name: null })], stops: [], trucks: [], linehaulWeekCents: 0 });
    expect(lane.groups.flatMap((g) => g.items)[0].lane).toBe("DC to —");
  });

  it("sorting ties: equal buffers by load number; late by window end, earliest first", () => {
    const loads = [load(4), load(3), load(2), load(1)];
    const stops = [...trip("L4", endFor(120)), ...trip("L3", endFor(120)), ...trip("L2", at(-10)), ...trip("L1", at(-90))];
    const m = model({ now: NOW, loads, stops, trucks: [truck(1), truck(2), truck(3), truck(4)], linehaulWeekCents: 0 });
    expect(m.groups.find((g) => g.key === "on_time")!.items.map((i) => i.loadId)).toEqual(["L3", "L4"]);
    expect(m.groups.find((g) => g.key === "late")!.items.map((i) => i.loadId)).toEqual(["L1", "L2"]);
  });

  it("free trucks: only active trucks with a driver and no load; stale fixes say their age; dataAt is the newest fix", () => {
    const trucks = [
      free(1, { located_at: at(-42) }),
      free(2, { driver_id: null, is_free: false, located_at: at(-50) }),
      free(3, { truck_status: "needs_repair", is_free: false, located_at: at(-50) }),
      free(4, { lat: 0, lng: 0, located_at: at(-50) }),
      free(5, { located_at: at(-3) }),
    ];
    const m = model({ now: NOW, loads: [], stops: [], trucks, linehaulWeekCents: 0 });
    expect(m.kpis.freeTrucks).toBe(3);
    const shown = markersOn(m.markers, "free");
    expect(shown.map((k) => k.unit)).toEqual(["101", "105"]);
    expect(shown[0]).toMatchObject({ stale: true, label: "101 · 0 mph · I-39 N · 42 min old" });
    expect(shown[1].stale).toBe(false);
    // Neither free nor on a load: on the All trucks layer only (the 0,0 fix has no marker anywhere).
    expect(markersOn(m.markers, "loads")).toEqual([]);
    expect(m.markers.filter((k) => k.layer === "all").map((k) => k.unit)).toEqual(["102", "103"]);
    expect(m.dataAt).toBe(at(-3));
    expect(m.groups.map((g) => g.items.length)).toEqual([0, 0, 0]);
    expect(model({ now: NOW, loads: [], stops: [], trucks: [], linehaulWeekCents: 0 }).dataAt).toBeNull();
  });

  it("all trucks layer: every positioned truck gets a marker, loads keep their tone, the rest are idle; loads and free layers unchanged", () => {
    const m = fixture();
    const loadsBefore = markersOn(m.markers, "loads").map((k) => k.unit);
    const freeBefore = markersOn(m.markers, "free").map((k) => k.unit);
    // A Samsara truck: positioned, no driver, no load, any status.
    const bare = truck(11, { driver_id: null, driver_name: null, active_load_id: null, truck_status: "inactive", hos_captured_at: null, location_label: "Gary, IN" });
    const unfixed = truck(12, { driver_id: null, driver_name: null, active_load_id: null, lat: null, lng: null, located_at: null });
    const loads = [load(1), load(2), load(3), load(4), load(5), load(6), load(7)];
    const n = model({
      now: NOW,
      loads,
      stops: [...trip("L1", at(-30)), ...[2, 3, 4, 5, 6].flatMap((k) => trip(`L${k}`, endFor(k === 3 ? -20 : 120))), ...trip("L7", endFor(300))],
      trucks: [truck(1), truck(2), truck(3), truck(4), truck(5), truck(6), truck(7, { lat: null, lng: null, located_at: null }), free(8), free(9), bare, unfixed],
      linehaulWeekCents: 0,
    });
    const byUnit = Object.fromEntries(n.markers.map((k) => [k.unit, k]));
    expect(byUnit["1011"]).toMatchObject({ tone: "idle", layer: "all", loadId: null, label: "1011 · 61 mph · Gary, IN" });
    expect(byUnit["1012"]).toBeUndefined();
    expect(byUnit["101"]).toMatchObject({ tone: "bad", layer: "loads" });
    expect(markersOn(n.markers, "all").map((k) => k.unit).sort()).toEqual(["101", "1011", "102", "103", "104", "105", "106", "108", "109"]);
    // The narrower layers never draw the bare truck.
    expect(markersOn(n.markers, "loads").map((k) => k.unit)).toEqual(loadsBefore);
    expect(markersOn(n.markers, "free").map((k) => k.unit)).toEqual(freeBefore);
    expect(n.kpis.freeTrucks).toBe(2);
    // The list: every truck, by unit; one without a fix is listed with no location.
    expect(n.allTrucks.map((t) => t.unit)).toEqual(["101", "102", "103", "104", "105", "106", "107", "108", "109", "1011", "1012"]);
    expect(n.allTrucks.find((t) => t.unit === "1011")).toEqual({ truckId: "T11", unit: "1011", plate: null, driverName: null, location: "Gary, IN", locatedAt: at(0), state: "moving", place: "Gary, IN", ago: "now", lat: expect.any(Number), lng: expect.any(Number) });
    expect(n.allTrucks.find((t) => t.unit === "1012")).toMatchObject({ location: null, locatedAt: null });
    expect(model({ now: NOW, loads: [], stops: [], trucks: [], linehaulWeekCents: 0 }).allTrucks).toEqual([]);
  });

  it("free trucks for the side panel (fix wave C-4): unit, driver, location and fix time, by unit; none is an empty list", () => {
    const trucks = [free(12, { located_at: at(-3), location_label: "Joliet, IL" }), free(9, { driver_name: null, location_label: null }), free(3, { lat: null, lng: null, located_at: null }), truck(4)];
    const m = model({ now: NOW, loads: [], stops: [], trucks, linehaulWeekCents: 0 });
    expect(m.freeTrucks).toEqual([
      { truckId: "T3", unit: "103", plate: null, driverName: "Driver 3", location: null, locatedAt: null, state: "offline", place: null, ago: null, lat: null, lng: null },
      { truckId: "T9", unit: "109", plate: null, driverName: null, location: null, locatedAt: at(0), state: "stopped", place: null, ago: "now", lat: 35, lng: -97 },
      { truckId: "T12", unit: "1012", plate: null, driverName: "Driver 12", location: "Joliet, IL", locatedAt: at(-3), state: "stopped", place: "Joliet, IL", ago: "3 min ago", lat: 35, lng: -97 },
    ]);
    expect(m.freeTrucks).toHaveLength(m.kpis.freeTrucks);
    expect(model({ now: NOW, loads: [], stops: [], trucks: [truck(4)], linehaulWeekCents: 0 }).freeTrucks).toEqual([]);
  });

  it("names a truck by its plate (the unit number after it), and by its unit number without one", () => {
    const trucks = [free(12, { plate_number: "P1012TM", located_at: at(-3), location_label: "Joliet, IL" }), free(9, { location_label: null })];
    const m = model({ now: NOW, loads: [], stops: [], trucks, linehaulWeekCents: 0 });
    const plated = m.markers.find((k) => k.truckId === "T12")!;
    expect(plated).toMatchObject({ unit: "1012", plate: "P1012TM" });
    expect(plated.label.startsWith("P1012TM · unit 1012")).toBe(true);
    expect(plated.hover.startsWith("P1012TM · unit 1012 · Driver 12")).toBe(true);
    expect(m.markers.find((k) => k.truckId === "T9")!.label.startsWith("109")).toBe(true);
    expect(m.freeTrucks.find((t) => t.truckId === "T12")).toMatchObject({ unit: "1012", plate: "P1012TM" });
  });

  it("a stale position on a load: the marker says its age and the estimate is stale", () => {
    const m = model({ now: NOW, loads: [load(2)], stops: trip("L2", endFor(120)), trucks: [truck(2, { located_at: at(-42), speed_mph: null, location_label: null })], linehaulWeekCents: 0 });
    expect(m.markers[0]).toMatchObject({ stale: true, tone: "idle", label: "102 · 42 min old" });
    expect(m.groups.find((g) => g.key === "unknown")!.items[0].estimate).toMatchObject({ state: "stale_position", ageMin: 42 });
  });
});

const visitedGRV = stop("L", 1, { place_lat: 39.8784, place_lng: -82.8838, arrived_at: at(-300), departed_at: at(-240) });
const currentPDX = stop("L", 2, { place_lat: 45.5152, place_lng: -122.6784 });

describe("routeLines", () => {
  it("brief cases", () => {
    expect(routeLines([visitedGRV, currentPDX], { lat: 41, lng: -104 })).toEqual({
      travelled: [
        [-82.8838, 39.8784],
        [-104, 41],
      ],
      remaining: [
        [-104, 41],
        [-122.6784, 45.5152],
      ],
      destination: [-122.6784, 45.5152],
    });
    expect(routeLines([visitedGRV, { ...currentPDX, place_lat: null, place_lng: null }], null)).toEqual({ travelled: [[-82.8838, 39.8784]], remaining: [], destination: null });
  });

  it("degenerate cases: no stops, one stop, no position before the first stop, all stops visited", () => {
    expect(routeLines([], null)).toEqual({ travelled: [], remaining: [], destination: null });
    expect(routeLines([], { lat: 41, lng: -104 })).toEqual({ travelled: [[-104, 41]], remaining: [], destination: null });
    expect(routeLines([currentPDX], null)).toEqual({ travelled: [], remaining: [[-122.6784, 45.5152]], destination: [-122.6784, 45.5152] });
    // Without a position the remaining line starts at the last visited stop.
    expect(routeLines([visitedGRV, currentPDX], null).remaining).toEqual([
      [-82.8838, 39.8784],
      [-122.6784, 45.5152],
    ]);
    const done = routeLines([visitedGRV, { ...currentPDX, departed_at: at(-1) }], { lat: 45.5, lng: -122.6 });
    expect(done.remaining).toEqual([]);
    expect(done.travelled).toHaveLength(3);
    // A position off the globe is no position.
    expect(routeLines([currentPDX], { lat: Number.NaN, lng: 0 }).travelled).toEqual([]);
  });
});

// Stream P, P-4: a load queued behind its truck's load has no estimate, so no line from the truck.
describe("selectedRoute", () => {
  const marker = { truckId: "T1", lat: 41, lng: -104 } as MapMarker;
  const item = (estimate: LiveItem["estimate"]) => ({ loadId: "L", truckId: "T1", estimate }) as LiveItem;
  const queued: LiveItem["estimate"] = { state: "queued", risk: "unknown", afterLoadId: "L0", afterLoadNumber: "2611-00016" };

  it("draws the line from the truck's marker for the truck's own load", () => {
    expect(selectedRoute(item(null), [visitedGRV, currentPDX], [marker])).toEqual(routeLines([visitedGRV, currentPDX], { lat: 41, lng: -104 }));
  });

  it("a queued load: its own stops only, no line from the truck", () => {
    const r = selectedRoute(item(queued), [currentPDX], [marker])!;
    expect(r).toEqual({ travelled: [], remaining: [[-122.6784, 45.5152]], destination: [-122.6784, 45.5152] });
    expect(r.remaining).not.toContainEqual([-104, 41]);
    expect(r.travelled).not.toContainEqual([-104, 41]);
  });

  it("nothing without a selection; no truck line without a marker", () => {
    expect(selectedRoute(null, [currentPDX], [marker])).toBeNull();
    expect(selectedRoute(item(null), [currentPDX], [])).toEqual(routeLines([currentPDX], null));
  });
});

describe("schematicLayout", () => {
  it("fits the bounding box (brief)", () => {
    expect(schematicLayout([{ lat: 40, lng: -100 }, { lat: 50, lng: -80 }], { width: 200, height: 100 }, 0)).toEqual([
      { x: 0, y: 100 },
      { x: 200, y: 0 },
    ]);
  });

  it("keeps the aspect and centres; one point or equal points sit in the middle; no points, no output", () => {
    expect(schematicLayout([{ lat: 40, lng: -100 }, { lat: 50, lng: -90 }], { width: 200, height: 100 }, 0)).toEqual([
      { x: 50, y: 100 },
      { x: 150, y: 0 },
    ]);
    expect(schematicLayout([{ lat: 40, lng: -100 }], { width: 200, height: 100 })).toEqual([{ x: 100, y: 50 }]);
    expect(schematicLayout([{ lat: 40, lng: -100 }, { lat: 40, lng: -100 }], { width: 200, height: 100 }, 10)).toEqual([
      { x: 100, y: 50 },
      { x: 100, y: 50 },
    ]);
    expect(schematicLayout([], { width: 200, height: 100 })).toEqual([]);
    // A line along one meridian: x centred, y spread over the padded height.
    expect(schematicLayout([{ lat: 30, lng: -90 }, { lat: 40, lng: -90 }], { width: 200, height: 100 }, 10)).toEqual([
      { x: 100, y: 90 },
      { x: 100, y: 10 },
    ]);
  });
});

// ── Fix round 1 ──
describe("an active load without a current stop (minor 4)", () => {
  it("reads No live data whether it has no stops or every stop departed", () => {
    const stops = [
      stop("L1", 1, { stop_type: "pickup", arrived_at: at(-300), departed_at: at(-240) }),
      stop("L1", 2, { stop_type: "delivery", arrived_at: at(-60), departed_at: at(-30) }),
    ];
    const m = model({ now: NOW, loads: [load(1, { status: "at_receiver" }), load(2)], stops, trucks: [truck(1), truck(2)], linehaulWeekCents: 0 });
    const items = m.groups.find((g) => g.key === "unknown")!.items;
    expect(items.map((i) => [i.loadId, i.buffer.text, i.milesText, i.estimate])).toEqual([
      ["L1", "No live data", "No live data", null],
      ["L2", "No live data", "No live data", null],
    ]);
  });
});

describe("selectedTrip (minor 3: the strip and the card show one estimate)", () => {
  const stops = trip("L2", endFor(120));
  const m = model({ now: NOW, loads: [load(2)], stops, trucks: [truck(2, { driver_id: "other driver" })], linehaulWeekCents: 0 });
  const item = m.groups.flatMap((g) => g.items)[0];
  const card = estimateStop({ now: NOW, position: { ...TRUCK_PT, located_at: at(0) }, driveRemainingMin: 30, stop: { ...STOP_PT, appointment_start: at(-600), appointment_end: endFor(120), arrived_at: null } });

  it("uses the card's estimate when the card is open for the selected load", () => {
    expect(item.estimate).toMatchObject({ clockKnown: false });
    expect(selectedTrip(item, stops, card, "America/New_York")).toEqual({ estimate: card, stopTz: "America/Chicago", stopName: "City, IL" });
  });

  it("falls back to the list's estimate without a card estimate; nothing without a selection or a current stop", () => {
    expect(selectedTrip(item, stops, null, "America/New_York")).toEqual({ estimate: item.estimate, stopTz: "America/Chicago", stopName: "City, IL" });
    expect(selectedTrip(item, stops.map((s) => ({ ...s, place_timezone: "" })), undefined, "America/New_York")!.stopTz).toBe("America/New_York");
    expect(selectedTrip(null, stops, card, "America/Chicago")).toBeNull();
    expect(selectedTrip(item, stops.map((s) => ({ ...s, departed_at: at(-1) })), card, "America/Chicago")).toBeNull();
  });

  it("truck state for the lists and markers: moving from 3 mph on a fresh fix, stopped below or without speed, offline stale or without fix", () => {
    const trucks = [
      truck(1, { active_load_id: null, speed_mph: 3, location_label: "1200 W Jefferson St, Joliet, IL, 60431" }),
      truck(2, { active_load_id: null, speed_mph: 2.9 }),
      truck(3, { active_load_id: null, speed_mph: null, located_at: at(-30) }),
      truck(4, { active_load_id: null, speed_mph: 60, located_at: at(-31) }),
      truck(5, { active_load_id: null, lat: null, lng: null, located_at: null }),
      truck(6, { active_load_id: null, speed_mph: 50, located_at: "2026-10-01T12:00:00Z" }),
    ];
    const m = model({ now: NOW, loads: [], stops: [], trucks, linehaulWeekCents: 0, tz: "America/Chicago" });
    expect(m.allTrucks.map((t) => [t.unit, t.state, t.place, t.ago])).toEqual([
      ["101", "moving", "Joliet, IL", "now"],
      ["102", "stopped", "I-39 N", "now"],
      ["103", "stopped", "I-39 N", "30 min ago"],
      ["104", "offline", "I-39 N", "31 min ago"],
      ["105", "offline", null, null],
      ["106", "offline", "I-39 N", "Oct 1"],
    ]);
    // A stale fix keeps its marker, toned offline; the hover names unit, driver, the full label and the age.
    const byUnit = Object.fromEntries(m.markers.map((k) => [k.unit, k]));
    expect(byUnit["104"]).toMatchObject({ state: "offline", stale: true, hover: "104 · Driver 4 · I-39 N · 31 min ago" });
    expect(byUnit["101"]).toMatchObject({ state: "moving", hover: "101 · Driver 1 · 1200 W Jefferson St, Joliet, IL, 60431 · now" });
    expect(byUnit["105"]).toBeUndefined();
  });
});

describe("the layer a page opens on", () => {
  it("is Loads while there are active loads, All trucks without any", async () => {
    const { defaultLiveLayer, liveLayerOf } = await import("./live-model");
    expect(defaultLiveLayer(3)).toBe("loads");
    expect(defaultLiveLayer(0)).toBe("all");
    expect(liveLayerOf(undefined, "all")).toBe("all");
    expect(liveLayerOf("loads", "all")).toBe("loads");
    expect(liveLayerOf("free", "loads")).toBe("free");
    expect(liveLayerOf("sideways", "loads")).toBe("loads");
  });
});
