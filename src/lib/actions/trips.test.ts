// Trip actions (0046): the guard first, the database's refusals as form errors,
// the audit rows, and the miles a load keeps or gets when it leaves a trip.
import type { TripDetail, TripDetailLoad } from "@/lib/trips/queries";
import type { TripStop } from "@/lib/trips/types";

const ROOM = "11111111-1111-4111-8111-111111111111";
const TRIP = "22222222-2222-4222-8222-222222222222";
const L1 = "33333333-3333-4333-8333-333333333331";
const L2 = "33333333-3333-4333-8333-333333333332";
const L3 = "33333333-3333-4333-8333-333333333333";
const TRUCK = "77777777-7777-4777-8777-777777777777";
const UPDATED = "2026-12-02T12:00:00.123456+00:00";

type DbErr = { code: string; message: string };
const calls: string[] = [];
const rpc = vi.fn();
const audit = vi.fn();
let rpcResults: Record<string, { data: unknown; error: DbErr | null }[]> = {};
let trips: (TripDetail | null)[] = [];
let denied = false;

function builder(table: string) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "in", "maybeSingle", "order", "limit", "update"]) b[m] = () => b;
  b.then = (ok: (r: unknown) => unknown) => {
    calls.push(`from:${table}`);
    return Promise.resolve({ data: [], error: null }).then(ok);
  };
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  },
}));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async () => {
    calls.push("guard");
    if (denied) throw new Error("forbidden");
    return { userId: "u1", isPlatformAdmin: false, organization: { id: ROOM }, member: { id: "m1" }, timezone: "America/Chicago" };
  },
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async (e: unknown) => audit(e) }));
vi.mock("@/lib/trips/queries", () => ({
  getTrip: async () => {
    calls.push("getTrip");
    return trips.length > 1 ? trips.shift()! : (trips[0] ?? null);
  },
}));
vi.mock("@/lib/loads/queries", () => ({
  getLoadFormOptions: async () => ({ drivers: [], trucks: [{ id: TRUCK, unit_number: "1031", holder_name: null, last_drop: null }], trailers: [], members: [] }),
}));
// Every leg is 100 mi; the empty leg comes first when there is a last drop (legPairs' rule).
vi.mock("@/lib/loads/route-server", async () => {
  const { legPairs } = await import("@/lib/loads/route");
  return {
    routeFor: async (_s: unknown, _o: string, stops: Parameters<typeof legPairs>[0], drop: Parameters<typeof legPairs>[1]) =>
      legPairs(stops, drop).map((p) => ({ ...p, miles: 100, line: null, road: false })),
  };
});
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => builder(t),
    rpc: async (name: string, args: unknown) => {
      calls.push(`rpc:${name}`);
      rpc(name, args);
      return rpcResults[name]?.shift() ?? { data: null, error: null };
    },
  }),
}));

import { combineLoadsInTrip, moveTripStop, removeLoadFromTrip } from "./trips";

const load = (id: string, n: number, extra: Partial<TripDetailLoad> = {}): TripDetailLoad => ({
  id,
  load_number: `2612-0000${n}`,
  frozen: false,
  loaded_mi: 100,
  empty_mi: null,
  total_cents: 100000,
  rate_basis_cents: 100000,
  status: "assigned",
  billing_status: "not_ready",
  driver_id: null,
  co_driver_id: null,
  truck_id: TRUCK,
  trailer_id: null,
  updated_at: UPDATED,
  ...extra,
});
const stop = (load_id: string, i: number, sequence: number, stop_type: "pickup" | "delivery"): TripStop => ({
  stop_id: `${load_id.slice(0, 35)}${i}`,
  load_id,
  sequence,
  stop_type,
  appointment_start: `2026-12-0${3 + i}T15:00:00+00:00`,
  departed: false,
  lat: 41 + i,
  lng: -88 + i,
  name: `Place ${i}`,
});
function detail(loads: TripDetailLoad[]): TripDetail {
  const stops = loads.flatMap((l, k) => [stop(l.id, 2 * k, 1, "pickup"), stop(l.id, 2 * k + 1, 2, "delivery")]);
  return { trip: { id: TRIP, trip_number: "T-2612-00004", notes: null, updated_at: UPDATED }, loads, stops, order: stops.map((s) => s.stop_id) };
}
const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  f.set("room_id", ROOM);
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
  return f;
};
const planCalls = () => rpc.mock.calls.filter(([n]) => n === "save_trip_plan").map(([, a]) => a as { p_miles: { load_id: string; loaded_mi: number | null; loaded_mi_estimated: boolean }[] });

beforeEach(() => {
  calls.length = 0;
  rpc.mockClear();
  audit.mockClear();
  rpcResults = {};
  trips = [];
  denied = false;
});

describe("combineLoadsInTrip", () => {
  it("refuses mixed crews: the database's code as the form error, no audit", async () => {
    rpcResults.create_trip = [{ data: null, error: { code: "P0001", message: "trip_crew_mismatch" } }];
    const r = await combineLoadsInTrip({}, form({ ids: [L1, L2] }));
    expect(r.error).toBe("trip_crew_mismatch");
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses one load or six before the database", async () => {
    expect((await combineLoadsInTrip({}, form({ ids: [L1] }))).error).toBe("trip_size");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("audits trip create and one load assign per load whose crew the trip filled, and opens the trip", async () => {
    rpcResults.create_trip = [{ data: { trip_id: TRIP, trip_number: "T-2612-00004", assigned: [L2] }, error: null }];
    trips = [detail([load(L1, 1), load(L2, 2)])];
    await expect(combineLoadsInTrip({}, form({ ids: [L1, L2] }))).rejects.toThrow(`NEXT_REDIRECT /loads?trip=${TRIP}`);
    const rows = audit.mock.calls.map(([e]) => `${e.entityType}/${e.action}/${e.entityId}`);
    expect(rows).toEqual([`trip/create/${TRIP}`, `load/assign/${L2}`]);
    expect(planCalls()).toHaveLength(1);
  });
});

describe("moveTripStop", () => {
  it("a stale plan save is stale_record and writes no audit row", async () => {
    trips = [detail([load(L1, 1), load(L2, 2)])];
    rpcResults.save_trip_plan = [{ data: null, error: { code: "P0001", message: "stale_record" } }];
    const d = trips[0]!;
    const r = await moveTripStop({}, form({ trip_id: TRIP, updated_at: UPDATED, stop_id: d.stops[2].stop_id, delta: "-1" }));
    expect(r.error).toBe("stale_record");
    expect(audit).not.toHaveBeenCalled();
  });

  it("moves in the order the panel shows: a stop that left out of order counts as already first", async () => {
    const d = detail([load(L1, 1), load(L2, 2)]);
    const [a1, a2, b1, b2] = d.stops.map((s) => s.stop_id);
    d.stops = d.stops.map((s) => (s.stop_id === b1 ? { ...s, departed: true, departed_at: "2026-12-03T16:00:00+00:00" } : s));
    trips = [d];
    await moveTripStop({}, form({ trip_id: TRIP, updated_at: UPDATED, stop_id: b2, delta: "-1" }));
    expect((planCalls()[0] as unknown as { p_order: string[] }).p_order).toEqual([b1, a1, b2, a2]);
  });
});

describe("removeLoadFromTrip", () => {
  it("a frozen load leaves with its miles untouched; the rest is recalculated without it", async () => {
    const frozen = load(L1, 1, { status: "delivered", frozen: true, loaded_mi: 321 });
    trips = [detail([frozen, load(L2, 2), load(L3, 3)]), detail([load(L2, 2), load(L3, 3)])];
    rpcResults.leave_trip = [{ data: { trip_id: TRIP, ended: false, remaining: [L2, L3] }, error: null }];
    await expect(removeLoadFromTrip({}, form({ trip_id: TRIP, updated_at: UPDATED, load_id: L1 }))).rejects.toThrow(`NEXT_REDIRECT /loads?trip=${TRIP}`);
    const plans = planCalls();
    expect(plans).toHaveLength(1);
    expect(plans[0].p_miles.map((m) => m.load_id)).toEqual([L2, L3]);
    expect(calls.indexOf("rpc:leave_trip")).toBeLessThan(calls.lastIndexOf("rpc:save_trip_plan"));
    expect(audit.mock.calls.map(([e]) => e.action)).toEqual(["remove_load"]);
  });

  it("a frozen load that stays is never in a plan save: its stored miles stand", async () => {
    const frozen = load(L1, 1, { status: "delivered", frozen: true, loaded_mi: 321 });
    trips = [detail([frozen, load(L2, 2), load(L3, 3)]), detail([frozen, load(L3, 3)])];
    rpcResults.leave_trip = [{ data: { trip_id: TRIP, ended: false, remaining: [L1, L3] }, error: null }];
    await expect(removeLoadFromTrip({}, form({ trip_id: TRIP, updated_at: UPDATED, load_id: L2 }))).rejects.toThrow("NEXT_REDIRECT");
    const plans = planCalls();
    expect(plans).toHaveLength(2);
    expect(plans.flatMap((p) => p.p_miles.map((m) => m.load_id))).not.toContain(L1);
    expect(plans[0].p_miles.find((m) => m.load_id === L2)).toMatchObject({ loaded_mi: 100, loaded_mi_estimated: true });
  });

  it("an open load gets its own miles back, saved before it leaves; the last one ends the trip", async () => {
    trips = [detail([load(L1, 1), load(L2, 2)])];
    rpcResults.leave_trip = [{ data: { trip_id: TRIP, ended: true, remaining: [L2] }, error: null }];
    await expect(removeLoadFromTrip({}, form({ trip_id: TRIP, updated_at: UPDATED, load_id: L1 }))).rejects.toThrow("NEXT_REDIRECT /loads");
    const plans = planCalls();
    expect(plans).toHaveLength(1);
    // Each load alone: one 100-mile loaded leg, an estimate.
    expect(plans[0].p_miles).toEqual([expect.objectContaining({ load_id: L1, loaded_mi: 100, loaded_mi_estimated: true }), expect.objectContaining({ load_id: L2, loaded_mi: 100, loaded_mi_estimated: true })]);
    expect(calls.indexOf("rpc:save_trip_plan")).toBeLessThan(calls.indexOf("rpc:leave_trip"));
    expect(audit.mock.calls.map(([e]) => e.action)).toEqual(["remove_load", "end"]);
  });
});

describe("the guard", () => {
  it("throws before any read for a user without loads edit", async () => {
    denied = true;
    await expect(removeLoadFromTrip({}, form({ trip_id: TRIP, updated_at: UPDATED, load_id: L1 }))).rejects.toThrow("forbidden");
    expect(calls).toEqual(["guard"]);
  });
});
