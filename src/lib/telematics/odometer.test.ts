// Actual miles filled from the truck's odometer (spec 2026-12-01, decision 359):
// fake admin, fake driver; no Samsara call.
import type { TelematicsDriver, OdometerReading } from "./types";
import { boundTo, fakeAdmin } from "./testing/fake-admin";
import { fillActualMiles, fillRecentActualMiles } from "./odometer";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const NOW = Date.parse("2026-11-21T12:00:00Z");
const r = (at: string, miles: number, source: "obd" | "gps" = "obd"): OdometerReading => ({ at, miles, source });

// The previous load leaves its delivery at 11-19 20:00 (odometer 1000); this
// load's pickup: arrived 11-20 08:00 (1100), left 09:00 (1100); delivery
// arrived 17:00 (1600). Loaded 500, empty 100.
const READINGS = [r("2026-11-19T20:00:00Z", 1000), r("2026-11-20T08:00:00Z", 1100), r("2026-11-20T09:00:00Z", 1100), r("2026-11-20T17:00:00Z", 1600)];

function load(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    organization_id: ORG,
    truck_id: "t1",
    loaded_mi: 500,
    empty_mi: 100,
    delivered_at: "2026-11-20T18:00:00Z",
    cancelled_at: null,
    archived_at: null,
    actual_loaded_mi: null,
    actual_empty_mi: null,
    actual_mi_manual: false,
    actual_mi_checked_at: null,
    ...extra,
  };
}
const stop = (load_id: string, sequence: number, stop_type: string, arrived_at: string | null, departed_at: string | null) => ({ organization_id: ORG, load_id, sequence, stop_type, arrived_at, departed_at });

function world(loads: Record<string, unknown>[]) {
  return fakeAdmin({
    updatable: ["loads"],
    tables: {
      // The previous load is already complete, so the sweep leaves it alone.
      loads: [load("prev", { delivered_at: "2026-11-19T20:10:00Z", actual_loaded_mi: 600, actual_empty_mi: 50 }), ...loads],
      trucks: [
        { id: "t1", organization_id: ORG, external_vehicle_id: "v1" },
        { id: "t1", organization_id: OTHER, external_vehicle_id: "other" },
      ],
      load_stops: [
        stop("prev", 1, "pickup", "2026-11-19T06:00:00Z", "2026-11-19T07:00:00Z"),
        stop("prev", 2, "delivery", "2026-11-19T19:00:00Z", "2026-11-19T20:00:00Z"),
        ...["L1", "L2", "L3", "L4"].flatMap((id) => [stop(id, 1, "pickup", "2026-11-20T08:00:00Z", "2026-11-20T09:00:00Z"), stop(id, 2, "delivery", "2026-11-20T17:00:00Z", "2026-11-20T17:40:00Z")]),
      ],
      telematics_connections: [{ organization_id: ORG, provider: "samsara", config: {} }],
    },
  });
}

function driver(readings: OdometerReading[] | Error) {
  const getOdometerHistory = vi.fn<(o: { vehicleId: string; start: string; end: string }) => Promise<OdometerReading[]>>(async () => {
    if (readings instanceof Error) throw readings;
    return readings;
  });
  return { d: { getOdometerHistory } as unknown as TelematicsDriver, getOdometerHistory };
}

describe("fillActualMiles", () => {
  it("fills loaded and empty from the odometer, bound to the room, and asks for the truck's vehicle", async () => {
    const L1 = load("L1");
    const db = world([L1]);
    const { d, getOdometerHistory } = driver(READINGS);
    expect(await fillActualMiles(db.client, ORG, "L1", { driver: d, now: () => NOW })).toBe("filled");
    expect(L1).toMatchObject({ actual_loaded_mi: 500, actual_empty_mi: 100, actual_mi_checked_at: "2026-11-21T12:00:00.000Z" });
    expect(getOdometerHistory.mock.calls[0][0].vehicleId).toBe("v1");
    for (const q of db.queries) expect(boundTo(q, ORG)).toBe(true);
  });

  it("writes only found values", async () => {
    const L1 = load("L1", { actual_empty_mi: null });
    const db = world([L1]);
    // Nothing near the previous delivery's departure: the empty leg is unknown.
    const { d } = driver(READINGS.slice(1));
    expect(await fillActualMiles(db.client, ORG, "L1", { driver: d, now: () => NOW })).toBe("filled");
    const patch = db.queries.find((q) => q.ops.some((o) => o.name === "update"))!.ops.find((o) => o.name === "update")!.args[0] as Record<string, unknown>;
    expect(Object.keys(patch).sort()).toEqual(["actual_loaded_mi", "actual_mi_checked_at"]);
    expect(L1).toMatchObject({ actual_loaded_mi: 500, actual_empty_mi: null });
  });

  it("stamps checked_at on failure", async () => {
    const L1 = load("L1");
    const db = world([L1]);
    const { d } = driver(new Error("samsara down"));
    expect(await fillActualMiles(db.client, ORG, "L1", { driver: d, now: () => NOW })).toBe("failed");
    expect(L1).toMatchObject({ actual_loaded_mi: null, actual_empty_mi: null, actual_mi_checked_at: "2026-11-21T12:00:00.000Z" });
  });

  it("skips a manual load and never asks the odometer", async () => {
    const L1 = load("L1", { actual_mi_manual: true, actual_loaded_mi: 480 });
    const db = world([L1]);
    const { d, getOdometerHistory } = driver(READINGS);
    expect(await fillActualMiles(db.client, ORG, "L1", { driver: d, now: () => NOW })).toBe("skipped");
    expect(getOdometerHistory).not.toHaveBeenCalled();
    expect(L1).toMatchObject({ actual_loaded_mi: 480, actual_mi_checked_at: null });
  });

  it("skips a load without a truck, and a truck without a vehicle id, stamping the check", async () => {
    const L1 = load("L1", { truck_id: null });
    const db = world([L1]);
    const { d, getOdometerHistory } = driver(READINGS);
    expect(await fillActualMiles(db.client, ORG, "L1", { driver: d, now: () => NOW })).toBe("skipped");
    expect(L1.actual_mi_checked_at).toBe("2026-11-21T12:00:00.000Z");
    const L2 = load("L2", { truck_id: "t9" });
    const db2 = world([L2]);
    expect(await fillActualMiles(db2.client, ORG, "L2", { driver: d, now: () => NOW })).toBe("skipped");
    expect(getOdometerHistory).not.toHaveBeenCalled();
  });

  it("without a previous delivery the empty value stays unknown", async () => {
    const L1 = load("L1");
    const { d } = driver(READINGS);
    const solo = fakeAdmin({
      updatable: ["loads"],
      tables: {
        loads: [L1],
        trucks: [{ id: "t1", organization_id: ORG, external_vehicle_id: "v1" }],
        load_stops: [stop("L1", 1, "pickup", "2026-11-20T08:00:00Z", "2026-11-20T09:00:00Z"), stop("L1", 2, "delivery", "2026-11-20T17:00:00Z", null)],
        telematics_connections: [{ organization_id: ORG, provider: "samsara", config: {} }],
      },
    });
    expect(await fillActualMiles(solo.client, ORG, "L1", { driver: d, now: () => NOW })).toBe("filled");
    expect(L1).toMatchObject({ actual_loaded_mi: 500, actual_empty_mi: null });
  });
});

describe("fillRecentActualMiles", () => {
  it("sweep skips manual, recently checked, complete and old loads", async () => {
    const L1 = load("L1"); // due
    const L2 = load("L2", { actual_mi_manual: true }); // manual
    const L3 = load("L3", { actual_mi_checked_at: "2026-11-21T09:00:00Z" }); // checked 3 h ago
    const L4 = load("L4", { delivered_at: "2026-11-10T18:00:00Z" }); // delivered 11 days ago
    const db = world([L1, L2, L3, L4]);
    const { d, getOdometerHistory } = driver(READINGS);
    expect(await fillRecentActualMiles(db.client, [OTHER, ORG], { driver: d, now: () => NOW })).toBe(1);
    expect(getOdometerHistory).toHaveBeenCalledTimes(1);
    expect(L1.actual_loaded_mi).toBe(500);
    expect(L2.actual_loaded_mi).toBeNull();
    // A load checked more than 6 hours ago is due again.
    L3.actual_mi_checked_at = "2026-11-21T05:00:00Z";
    expect(await fillRecentActualMiles(db.client, [OTHER, ORG], { driver: d, now: () => NOW })).toBe(1);
    expect(L3.actual_loaded_mi).toBe(500);
    for (const q of db.queries) expect(boundTo(q, ORG) || boundTo(q, OTHER)).toBe(true);
  });

  it("retries only within a day of the delivery, and never an archived load (final review 2, 3)", async () => {
    // Delivered 11-20 18:00; checked 11-21 05:00 (over 6 h ago, but within the day after delivery): due.
    const L1 = load("L1", { actual_mi_checked_at: "2026-11-21T05:00:00Z" });
    // Checked 11-21 04:00 for a load delivered 11-19 20:00: a day past the delivery, not asked again.
    const L2 = load("L2", { delivered_at: "2026-11-19T20:30:00Z", actual_mi_checked_at: "2026-11-21T04:00:00Z" });
    const L3 = load("L3", { archived_at: "2026-11-21T01:00:00Z" });
    const db = world([L1, L2, L3]);
    const { d, getOdometerHistory } = driver(READINGS);
    expect(await fillRecentActualMiles(db.client, [ORG], { driver: d, now: () => NOW })).toBe(1);
    expect(getOdometerHistory).toHaveBeenCalledTimes(1);
    expect(L1.actual_loaded_mi).toBe(500);
    expect([L2.actual_loaded_mi, L3.actual_loaded_mi]).toEqual([null, null]);
  });
});

// 0046: a trip's loads share one truck run. Pickups T1 (arrived 08:00 at 1100, left 09:00)
// and T2 (10:00–11:00, 1150); deliveries T1 (15:00–15:30) and T2 (arrived 17:00, 1600).
// The chain: loaded 1100 → 1600 = 500, empty 1000 → 1100 = 100; planned T1 300/100, T2 200/0.
describe("fillActualMiles in a trip (0046)", () => {
  const TRIP = "33333333-3333-4333-8333-333333333333";
  const TRIP_READINGS = [...READINGS.slice(0, 3), r("2026-11-20T11:00:00Z", 1150), r("2026-11-20T17:00:00Z", 1600)];
  function tripWorld(t1: Record<string, unknown>, t2: Record<string, unknown>) {
    return fakeAdmin({
      updatable: ["loads"],
      tables: {
        loads: [load("prev", { delivered_at: "2026-11-19T20:10:00Z", actual_loaded_mi: 600, actual_empty_mi: 50 }), t1, t2],
        trucks: [{ id: "t1", organization_id: ORG, external_vehicle_id: "v1" }],
        load_stops: [
          stop("prev", 1, "pickup", "2026-11-19T06:00:00Z", "2026-11-19T07:00:00Z"),
          stop("prev", 2, "delivery", "2026-11-19T19:00:00Z", "2026-11-19T20:00:00Z"),
          stop("T1", 1, "pickup", "2026-11-20T08:00:00Z", "2026-11-20T09:00:00Z"),
          stop("T2", 1, "pickup", "2026-11-20T10:00:00Z", "2026-11-20T11:00:00Z"),
          stop("T1", 2, "delivery", "2026-11-20T15:00:00Z", "2026-11-20T15:30:00Z"),
          stop("T2", 2, "delivery", "2026-11-20T17:00:00Z", t2.delivered_at ? "2026-11-20T17:40:00Z" : null),
        ],
        telematics_connections: [{ organization_id: ORG, provider: "samsara", config: {} }],
      },
    });
  }
  const t1 = (extra: Record<string, unknown> = {}) => load("T1", { trip_id: TRIP, loaded_mi: 300, empty_mi: 100, delivered_at: "2026-11-20T15:20:00Z", ...extra });
  const t2 = (extra: Record<string, unknown> = {}) => load("T2", { trip_id: TRIP, loaded_mi: 200, empty_mi: 0, delivered_at: "2026-11-20T17:30:00Z", ...extra });

  it("a trip load delivered while another is open reads no odometer and stamps the check", async () => {
    const T1 = t1();
    const T2 = t2({ delivered_at: null });
    const db = tripWorld(T1, T2);
    const { d, getOdometerHistory } = driver(TRIP_READINGS);
    expect(await fillActualMiles(db.client, ORG, "T1", { driver: d, now: () => NOW })).toBe("skipped");
    expect(getOdometerHistory).not.toHaveBeenCalled();
    expect(T1).toMatchObject({ actual_loaded_mi: null, actual_mi_checked_at: "2026-11-21T12:00:00.000Z" });
  });

  it("the last delivery reads the chain once and splits it in the planned shares", async () => {
    const T1 = t1();
    const T2 = t2();
    const db = tripWorld(T1, T2);
    const { d, getOdometerHistory } = driver(TRIP_READINGS);
    expect(await fillActualMiles(db.client, ORG, "T2", { driver: d, now: () => NOW })).toBe("filled");
    expect(getOdometerHistory).toHaveBeenCalledTimes(1);
    expect(T1).toMatchObject({ actual_loaded_mi: 300, actual_empty_mi: 100 });
    expect(T2).toMatchObject({ actual_loaded_mi: 200, actual_empty_mi: 0 });
    for (const q of db.queries) expect(boundTo(q, ORG)).toBe(true);
  });

  it("loads driven by different trucks read no odometer", async () => {
    const T1 = t1();
    const T2 = t2({ truck_id: "t2" });
    const db = tripWorld(T1, T2);
    const { d, getOdometerHistory } = driver(TRIP_READINGS);
    expect(await fillActualMiles(db.client, ORG, "T1", { driver: d, now: () => NOW })).toBe("skipped");
    expect(getOdometerHistory).not.toHaveBeenCalled();
    expect(T1).toMatchObject({ actual_loaded_mi: null, actual_mi_checked_at: "2026-11-21T12:00:00.000Z" });
    expect(T2).toMatchObject({ actual_loaded_mi: null, actual_mi_checked_at: "2026-11-21T12:00:00.000Z" });
  });

  it("a typed load keeps its value and only the others get their share", async () => {
    const T1 = t1({ actual_mi_manual: true, actual_loaded_mi: 280, actual_empty_mi: 90 });
    const T2 = t2();
    const db = tripWorld(T1, T2);
    const { d } = driver(TRIP_READINGS);
    // The typed load delivered last does not stop the others' fill.
    expect(await fillActualMiles(db.client, ORG, "T1", { driver: d, now: () => NOW })).toBe("filled");
    expect(T1).toMatchObject({ actual_loaded_mi: 280, actual_empty_mi: 90, actual_mi_checked_at: null });
    expect(T2).toMatchObject({ actual_loaded_mi: 200, actual_empty_mi: 0 });
  });
});
