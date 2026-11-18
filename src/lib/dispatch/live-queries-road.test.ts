// Road miles in the server query layer: /live, the card and the loads grid
// look the measured pairs up once and use the road miles when present, the
// straight line per pair otherwise; with road estimates off or Apple not
// configured nothing is looked up and the estimates are exactly as before.
import type { LoadListRow, LoadStopView, TruckPosition } from "@/types/database";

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

const enabled = vi.fn(() => true);
const roadMiles = vi.fn();
vi.mock("@/lib/maps/apple-distance", () => ({ roadEtaEnabled: () => enabled(), roadMiles: (...a: unknown[]) => roadMiles(...a) }));

import { straightLineDistance } from "./distance";
import { getLiveData, getLoadLiveInfo, gridEstimates } from "./live-queries";

const ORG = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-11-16T15:00:00Z");
const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();

const load = (id: string, truck: string) =>
  ({ id, organization_id: ORG, load_number: `2611-${id}`, status: "en_route_to_receiver", driver_id: null, truck_id: truck, first_pickup_at: at(-600), linehaul_cents: 0 }) as unknown as LoadListRow;
const stop = (loadId: string, lat: number) =>
  ({ id: `${loadId}-S1`, organization_id: ORG, load_id: loadId, sequence: 1, stop_type: "delivery", appointment_start: at(900), appointment_end: null, arrived_at: null, departed_at: null, place_timezone: "America/Chicago", place_lat: lat, place_lng: -90 }) as unknown as LoadStopView;
const pos = (truck: string, locatedMin = -1) => ({ id: `P-${truck}`, organization_id: ORG, truck_id: truck, lat: 40, lng: -90, located_at: at(locatedMin) }) as unknown as TruckPosition;

const L1 = load("L1", "T1");
const L2 = load("L2", "T2");
const straight = (lat: number) => Math.round(straightLineDistance.miles({ lat: 40, lng: -90 }, { lat, lng: -90 }) * 10) / 10;

beforeEach(() => {
  enabled.mockReturnValue(true);
  roadMiles.mockReset();
  tables.load_list = [L1, L2] as unknown as Record<string, unknown>[];
  tables.load_stop_list = [stop("L1", 41), stop("L2", 42)] as unknown as Record<string, unknown>[];
  tables.truck_positions = [pos("T1"), pos("T2")] as unknown as Record<string, unknown>[];
  tables.driver_hos = [];
  tables.live_truck_list = [];
});

const miles = (e: unknown) => (e as { state: string; milesLeft?: number }).milesLeft;

describe("road miles in the query layer", () => {
  it("/live: one lookup for the measured pairs; road miles where present, the straight line per pair otherwise", async () => {
    roadMiles.mockResolvedValue([123.4, null]);
    const live = await getLiveData(ORG, "America/Chicago", NOW);
    expect(roadMiles).toHaveBeenCalledTimes(1);
    expect(roadMiles.mock.calls[0][0]).toEqual([
      { from: { lat: 40, lng: -90 }, to: { lat: 41, lng: -90 } },
      { from: { lat: 40, lng: -90 }, to: { lat: 42, lng: -90 } },
    ]);
    const by = Object.fromEntries(live.groups.flatMap((g) => g.items).map((i) => [i.loadId, i]));
    expect(miles(by.L1.estimate)).toBe(123.4);
    expect(by.L1.milesText).toBe("123 mi");
    expect(miles(by.L2.estimate)).toBe(straight(42));
  });

  it("the card and the grid use the same road miles", async () => {
    roadMiles.mockImplementation(async (pairs: unknown[]) => pairs.map(() => 77));
    const card = await getLoadLiveInfo(ORG, L1, [stop("L1", 41)], NOW);
    expect(miles(card.estimate)).toBe(77);
    const grid = await gridEstimates(ORG, [L1, L2], NOW, null);
    expect(miles(grid.get("L1"))).toBe(77);
    expect(miles(grid.get("L2"))).toBe(77);
  });

  it("looks up only pairs with a usable fix", async () => {
    tables.truck_positions = [pos("T1"), pos("T2", -45)] as unknown as Record<string, unknown>[];
    roadMiles.mockResolvedValue([50]);
    const grid = await gridEstimates(ORG, [L1, L2], NOW, null);
    expect(roadMiles.mock.calls[0][0]).toHaveLength(1);
    expect(miles(grid.get("L1"))).toBe(50);
    expect(grid.get("L2")?.state).toBe("stale_position");
  });

  it("no lookup when no estimate needs a distance", async () => {
    tables.truck_positions = [];
    await gridEstimates(ORG, [L1, L2], NOW, null);
    expect(roadMiles).not.toHaveBeenCalled();
  });

  it("with road estimates off or Apple not configured: no lookup, the straight line as before", async () => {
    enabled.mockReturnValue(false);
    const live = await getLiveData(ORG, "America/Chicago", NOW);
    expect(roadMiles).not.toHaveBeenCalled();
    expect(miles(live.groups.flatMap((g) => g.items).find((i) => i.loadId === "L1")!.estimate)).toBe(straight(41));
  });

  it("a failing lookup keeps the straight line and never fails the screen", async () => {
    roadMiles.mockRejectedValue(new Error("down"));
    const live = await getLiveData(ORG, "America/Chicago", NOW);
    expect(miles(live.groups.flatMap((g) => g.items).find((i) => i.loadId === "L1")!.estimate)).toBe(straight(41));
  });
});
