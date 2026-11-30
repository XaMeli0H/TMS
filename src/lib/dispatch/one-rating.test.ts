// Fix wave W3 (final review B-I1, B-I3): one load, one rating. The live list
// (and its KPIs and marker), the trip strip, the card and the loads grid (and
// its CSV) all rate a load from the same inputs: its truck's position and THE
// LOAD'S driver's clock — never the clock of whoever holds the truck on an
// equipment assignment — and a clock older than STALE_HOS_MIN is unknown
// everywhere ("assumed hours").
import { etaExtension } from "@/components/loads/eta-column";
import type { DriverHos, LiveTruckRow, LoadListRow, LoadStopView, TruckPosition } from "@/types/database";

const tables: Record<string, Record<string, unknown>[]> = {};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const filters: ((r: Record<string, unknown>) => boolean)[] = [];
      let range: [number, number] = [0, Number.MAX_SAFE_INTEGER];
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.order = () => b;
      b.eq = (c: string, v: unknown) => (filters.push((r) => r[c] === v), b);
      b.neq = (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b);
      b.is = (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b);
      b.in = (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), b);
      b.gte = (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b);
      b.lt = (c: string, v: string) => (filters.push((r) => String(r[c]) < v), b);
      b.range = (from: number, to: number) => ((range = [from, to]), b);
      b.then = (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) => {
        const rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r))).slice(range[0], range[1] + 1);
        return Promise.resolve({ data: rows, error: null }).then(ok, bad);
      };
      return b;
    },
  }),
}));

import { estimateStop, STALE_HOS_MIN } from "./eta";
import { selectedTrip } from "./live-model";
import { getLiveData, getLoadLiveInfo, gridEstimates } from "./live-queries";

const ORG = "11111111-1111-4111-8111-111111111111";
const TZ = "America/Chicago";
const NOW = new Date("2026-11-16T15:00:00Z");
const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();

const LOAD = {
  id: "L1",
  organization_id: ORG,
  load_number: "2611-00001",
  status: "en_route_to_receiver",
  driver_id: "D-LOAD",
  driver_name: "Load Driver",
  truck_id: "T1",
  truck_unit: "101",
  first_pickup_at: at(-600),
  first_pickup_city: "Joliet",
  first_pickup_state: "IL",
  last_delivery_city: "Madison",
  last_delivery_state: "WI",
  linehaul_cents: 100_000,
} as unknown as LoadListRow;

const stop = (sequence: number, o: Partial<LoadStopView>): LoadStopView =>
  ({
    id: `L1-S${sequence}`,
    organization_id: ORG,
    load_id: "L1",
    sequence,
    stop_type: sequence === 1 ? "pickup" : "delivery",
    appointment_start: at(-600),
    appointment_end: null,
    arrived_at: null,
    departed_at: null,
    place_timezone: TZ,
    place_lat: 41,
    place_lng: -90,
    ...o,
  }) as LoadStopView;

// The truck sits a degree south of the delivery; the window closes in 700 minutes.
const STOPS = [stop(1, { place_lat: 39, place_lng: -90, arrived_at: at(-300), departed_at: at(-240) }), stop(2, { appointment_end: at(700) })];
const POSITION = { id: "P1", organization_id: ORG, truck_id: "T1", lat: 40, lng: -90, located_at: at(-1), heading_deg: 0, speed_mph: 60, location_label: null } as unknown as TruckPosition;
const hos = (driver: string, driveMin: number, capturedAt: string) =>
  ({ id: `H-${driver}`, organization_id: ORG, driver_id: driver, duty_status: "driving", drive_remaining_min: driveMin, shift_remaining_min: 600, cycle_remaining_min: 3000, captured_at: capturedAt }) as unknown as DriverHos;
// The view: the truck is held (equipment assignment) by another driver, with a full clock.
const VIEW_ROW = {
  truck_id: "T1",
  organization_id: ORG,
  unit_number: "101",
  plate_number: null,
  truck_status: "active",
  driver_id: "D-HOLD",
  driver_name: "Holder",
  active_load_id: "L1",
  is_free: false,
  lat: 40,
  lng: -90,
  heading_deg: 0,
  speed_mph: 60,
  located_at: at(-1),
  location_label: null,
  duty_status: "driving",
  drive_remaining_min: 660,
  shift_remaining_min: 700,
  cycle_remaining_min: 3000,
  hos_captured_at: at(-2),
  co_driver_id: null,
  co_driver_name: null,
} satisfies LiveTruckRow;

function seed(clocks: DriverHos[], o: { positions?: TruckPosition[]; view?: LiveTruckRow[] } = {}) {
  tables.load_list = [LOAD as unknown as Record<string, unknown>];
  tables.load_stop_list = STOPS as unknown as Record<string, unknown>[];
  tables.live_truck_list = (o.view ?? [VIEW_ROW]) as unknown as Record<string, unknown>[];
  tables.truck_positions = (o.positions ?? [POSITION]) as unknown as Record<string, unknown>[];
  tables.driver_hos = clocks as unknown as Record<string, unknown>[];
}

/** Every screen's estimate of L1. */
async function everyScreen() {
  const live = await getLiveData(ORG, TZ, NOW);
  const item = live.groups.flatMap((g) => g.items).find((i) => i.loadId === "L1")!;
  const card = await getLoadLiveInfo(ORG, LOAD, STOPS, NOW);
  const grid = await gridEstimates(ORG, [LOAD], NOW, null);
  return {
    live,
    item,
    card,
    list: item.estimate,
    stripAlone: selectedTrip(item, STOPS, null, TZ)!.estimate,
    stripWithCard: selectedTrip(item, STOPS, card.estimate, TZ)!.estimate,
    cardEstimate: card.estimate,
    grid: grid.get("L1") ?? null,
    csv: etaExtension(grid).columns[0].csv!(LOAD),
  };
}

const expected = (driveRemainingMin: number | null) =>
  estimateStop({ now: NOW, position: { lat: 40, lng: -90, located_at: at(-1) }, driveRemainingMin, stop: { lat: 41, lng: -90, appointment_start: at(-600), appointment_end: at(700), arrived_at: null } });

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
});

describe("one load, one rating (B-I1)", () => {
  it("the truck held by another driver: list, KPIs, marker, strip, card, grid and CSV all use the load's driver's clock", async () => {
    seed([hos("D-LOAD", 30, at(-2)), hos("D-HOLD", 660, at(-2))]);
    const want = expected(30);
    expect(want).toMatchObject({ state: "estimated", breaks: 1, clockKnown: true, risk: "at_risk" });
    const s = await everyScreen();
    for (const e of [s.list, s.stripAlone, s.stripWithCard, s.cardEstimate, s.grid]) expect(e).toEqual(want);
    expect(s.csv).toBe(String((want as { bufferMin: number }).bufferMin));
    expect(s.live.kpis).toMatchObject({ atRisk: 1, late: 0 });
    expect(s.live.markers.find((m) => m.truckId === "T1")).toMatchObject({ tone: "warn", loadId: "L1" });
    expect(s.card.hos?.driver_id).toBe("D-LOAD");
  });

  it("the load's driver without a clock: every screen assumes a full clock, even though the holder has one", async () => {
    seed([hos("D-HOLD", 20, at(-2))]);
    const want = expected(null);
    expect(want).toMatchObject({ clockKnown: false });
    const s = await everyScreen();
    for (const e of [s.list, s.stripAlone, s.cardEstimate, s.grid]) expect(e).toEqual(want);
    expect(s.item.buffer.uncertain).toBe(true);
  });

  it("an archived truck (no longer in the view) is still rated from its stored fix on the list, as on the grid", async () => {
    seed([hos("D-LOAD", 30, at(-2))], { view: [] });
    const s = await everyScreen();
    expect(s.list).toEqual(expected(30));
    expect(s.grid).toEqual(s.list);
    expect(s.live.markers).toEqual([]);
  });
});

describe("old hours are not known hours (B-I3)", () => {
  it(`a clock exactly ${STALE_HOS_MIN} minutes old is still known; one millisecond older is unknown on every screen`, async () => {
    expect(STALE_HOS_MIN).toBe(30);
    const edge = new Date(NOW.getTime() - STALE_HOS_MIN * 60_000);
    seed([hos("D-LOAD", 30, edge.toISOString())]);
    let s = await everyScreen();
    for (const e of [s.list, s.stripAlone, s.cardEstimate, s.grid]) expect(e).toEqual(expected(30));

    seed([hos("D-LOAD", 30, new Date(edge.getTime() - 1).toISOString())]);
    s = await everyScreen();
    for (const e of [s.list, s.stripAlone, s.cardEstimate, s.grid]) expect(e).toEqual(expected(null));
    expect(s.item.buffer.uncertain).toBe(true);
    // The card still has the stored clock: the hours tiles show it with its age.
    expect(s.card.hos?.drive_remaining_min).toBe(30);
  });

  it("a clock from more than 5 minutes in the future is no clock either", async () => {
    seed([hos("D-LOAD", 30, at(6))]);
    const s = await everyScreen();
    expect(s.list).toEqual(expected(null));
    expect(s.grid).toEqual(expected(null));
  });
});

describe("after a provider change: the room's positions and hours are gone (B-I3)", () => {
  it("everything reads No live data until the next sync", async () => {
    seed([], { positions: [], view: [{ ...VIEW_ROW, lat: null, lng: null, located_at: null, heading_deg: null, speed_mph: null, duty_status: null, drive_remaining_min: null, shift_remaining_min: null, cycle_remaining_min: null, hos_captured_at: null }] });
    const s = await everyScreen();
    for (const e of [s.list, s.stripAlone, s.cardEstimate, s.grid]) expect(e).toMatchObject({ state: "no_position", risk: "unknown" });
    expect(s.item.buffer.text).toBe("No live data");
    expect(s.item.milesText).toBe("No live data");
    expect(s.live.markers).toEqual([]);
    expect(s.live.dataAt).toBeNull();
    expect(s.live.groups.map((g) => g.key)).toEqual(["late", "at_risk", "on_time", "unknown"]);
    expect(s.card.hos).toBeNull();
    expect(s.csv).toBe("");
  });
});

describe("a load queued behind its truck's load (fix wave C-1)", () => {
  // 2611-00019 is assigned to the truck that hauls L1 (in transit): every screen says it waits.
  const NEXT = { ...LOAD, id: "L2", load_number: "2611-00019", status: "assigned", first_pickup_at: at(300) } as unknown as LoadListRow;
  const NEXT_STOPS = [{ ...STOPS[1], id: "L2-S1", load_id: "L2", sequence: 1, stop_type: "pickup" }] as LoadStopView[];
  const QUEUED = { state: "queued", risk: "unknown", afterLoadId: "L1", afterLoadNumber: "2611-00001" };

  it("the list, the card and the grid (even with only that row shown) agree; it is counted nowhere; its CSV is empty", async () => {
    seed([hos("D-LOAD", 600, at(-2))]);
    tables.load_list.push(NEXT as unknown as Record<string, unknown>);
    tables.load_stop_list.push(...(NEXT_STOPS as unknown as Record<string, unknown>[]));
    const live = await getLiveData(ORG, TZ, NOW);
    const item = live.groups.flatMap((g) => g.items).find((i) => i.loadId === "L2")!;
    expect(item.estimate).toEqual(QUEUED);
    expect(live.groups.find((g) => g.key === "queued")!.items.map((i) => i.loadId)).toEqual(["L2"]);
    expect((await getLoadLiveInfo(ORG, NEXT, NEXT_STOPS, NOW)).estimate).toEqual(QUEUED);
    const grid = await gridEstimates(ORG, [NEXT], NOW, null);
    expect(grid.get("L2")).toEqual(QUEUED);
    expect(etaExtension(grid).columns[0].csv!(NEXT)).toBe("");
    // The load the truck hauls keeps its own estimate.
    expect((await getLoadLiveInfo(ORG, LOAD, STOPS, NOW)).estimate).toMatchObject({ state: "estimated" });
    // Fix wave 1115, item 2: the two are chained on the truck, so neither card warns about the other.
    expect((await getLoadLiveInfo(ORG, NEXT, NEXT_STOPS, NOW)).chained).toEqual(["L1"]);
    expect((await getLoadLiveInfo(ORG, LOAD, STOPS, NOW)).chained).toEqual(["L2"]);
  });
});
