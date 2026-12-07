import { ACTIVE_STATUSES } from "@/lib/loads/model";
import { boundTo, fakeAdmin } from "./testing/fake-admin";
import { loadSimWorld } from "./world";

const A = "00000000-0000-4000-8000-0000000000aa";
const B = "00000000-0000-4000-8000-0000000000bb";

type Row = Record<string, unknown>;

/** One room's rows; ids carry the room's letter, so rows of the other room are easy to spot. */
function room(org: string, p: string): Record<string, Row[]> {
  const load = (id: string, status: string, truck: string, driver: string, extra: Row = {}): Row => ({
    id: `${p}-${id}`,
    organization_id: org,
    status,
    truck_id: `${p}-${truck}`,
    driver_id: `${p}-${driver}`,
    archived_at: null,
    updated_at: "2026-11-14T12:00:00Z",
    loaded_mi: null,
    empty_mi: null,
    delivered_at: null,
    ...extra,
  });
  const stop = (id: string, loadId: string, sequence: number, stop_type: string, place: string, extra: Row = {}): Row => ({
    id: `${p}-${id}`,
    organization_id: org,
    load_id: `${p}-${loadId}`,
    sequence,
    stop_type,
    place_id: `${p}-${place}`,
    arrived_at: null,
    departed_at: null,
    ...extra,
  });
  return {
    trucks: [
      { id: `${p}-t2`, organization_id: org, unit_number: "102", vin: "1FUJGLDR5CLBP8834", archived_at: null },
      { id: `${p}-t1`, organization_id: org, unit_number: "101", vin: null, archived_at: null },
      { id: `${p}-t9`, organization_id: org, unit_number: "909", vin: null, archived_at: "2026-10-01T00:00:00Z" },
    ],
    drivers: [
      { id: `${p}-d1`, organization_id: org, driver_number: "D1", first_name: "Dana", last_name: "Reyes", archived_at: null },
      { id: `${p}-d2`, organization_id: org, driver_number: "D2", first_name: "Lee", last_name: "Park", archived_at: null },
      { id: `${p}-d9`, organization_id: org, driver_number: "D9", first_name: "Old", last_name: "Hand", archived_at: "2026-10-01T00:00:00Z" },
    ],
    equipment_assignments: [
      { id: `${p}-a1`, organization_id: org, driver_id: `${p}-d1`, asset_type: "truck", truck_id: `${p}-t1`, trailer_id: null, ended_at: null },
      // Ended: it gives d2 no truck.
      { id: `${p}-a2`, organization_id: org, driver_id: `${p}-d2`, asset_type: "truck", truck_id: `${p}-t2`, trailer_id: null, ended_at: "2026-11-01T00:00:00Z" },
    ],
    truck_trailer_hooks: [
      // Open, on a truck that has no driver: the trailer still has its truck.
      { id: `${p}-h1`, organization_id: org, truck_id: `${p}-t2`, trailer_id: `${p}-r1`, ended_at: null },
      // Ended: r2 is held by nobody.
      { id: `${p}-h2`, organization_id: org, truck_id: `${p}-t1`, trailer_id: `${p}-r2`, ended_at: "2026-11-01T00:00:00Z" },
      // Open, but an archived trailer: not in the world.
      { id: `${p}-h3`, organization_id: org, truck_id: `${p}-t1`, trailer_id: `${p}-r9`, ended_at: null },
    ],
    trailers: [
      { id: `${p}-r2`, organization_id: org, unit_number: "27722", status: "active", archived_at: null },
      { id: `${p}-r1`, organization_id: org, unit_number: "27721", status: "needs_repair", archived_at: null },
      { id: `${p}-r9`, organization_id: org, unit_number: "27799", status: "active", archived_at: "2026-10-01T00:00:00Z" },
    ],
    loads: [
      load("l1", "en_route_to_receiver", "t1", "d2"),
      load("l2", "booked", "t2", "d1"),
      load("l3", "delivered", "t1", "d1", { loaded_mi: 250.5, empty_mi: 20, delivered_at: "2026-11-10T18:00:00Z" }),
      load("l4", "delivered", "t1", "d1", { loaded_mi: 100, empty_mi: null, delivered_at: "2026-11-12T18:00:00Z" }),
      load("l5", "delivered", "t2", "d2", { loaded_mi: 80, empty_mi: 5, delivered_at: "2026-11-11T18:00:00Z" }),
      load("l6", "cancelled", "t2", "d2"),
      load("l7", "assigned", "t2", "d2", { archived_at: "2026-11-13T00:00:00Z" }),
      load("l8", "delivered", "t2", "d2", { loaded_mi: 999, empty_mi: 999, delivered_at: "2026-11-13T18:00:00Z", archived_at: "2026-11-13T19:00:00Z" }),
    ],
    load_stops: [
      stop("s12", "l1", 2, "delivery", "pl3"),
      stop("s11", "l1", 1, "pickup", "pl2", { appointment_start: "2026-11-14T07:30:00Z", arrived_at: "2026-11-14T08:00:00Z", departed_at: "2026-11-14T09:00:00Z" }),
      stop("s31", "l3", 1, "pickup", "pl1"),
      stop("s32", "l3", 2, "delivery", "pl2"),
      stop("s41", "l4", 1, "pickup", "pl2"),
      stop("s42", "l4", 2, "delivery", "pl4"),
      stop("s43", "l4", 3, "delivery", "pl1"),
      stop("s51", "l5", 1, "pickup", "pl1"),
      stop("s52", "l5", 2, "delivery", "pl3"),
    ],
    places: [
      { id: `${p}-pl1`, organization_id: org, lat: 41.8781, lng: -87.6298, city: "Chicago", state: "IL" },
      { id: `${p}-pl2`, organization_id: org, lat: 39.7684, lng: -86.1581, city: "Indianapolis", state: "IN" },
      { id: `${p}-pl3`, organization_id: org, lat: 39.9612, lng: -82.9988, city: "Columbus", state: "OH" },
      { id: `${p}-pl4`, organization_id: org, lat: null, lng: null, city: "Nowhere", state: "KS" },
    ],
    load_status_events: [
      { id: `${p}-e1`, organization_id: org, load_id: `${p}-l1`, field: "status", to_status: "en_route_to_shipper", occurred_at: "2026-11-14T06:00:00Z" },
      // A step back and forward again: the latest start counts.
      { id: `${p}-e2`, organization_id: org, load_id: `${p}-l1`, field: "status", to_status: "en_route_to_shipper", occurred_at: "2026-11-14T06:30:00Z" },
      { id: `${p}-e3`, organization_id: org, load_id: `${p}-l1`, field: "status", to_status: "en_route_to_receiver", occurred_at: "2026-11-14T09:00:00Z" },
      { id: `${p}-e4`, organization_id: org, load_id: `${p}-l1`, field: "billing_status", to_status: "not_ready", occurred_at: "2026-11-14T07:00:00Z" },
    ],
  };
}

function both(): Record<string, Row[]> {
  const a = room(A, "aa");
  const b = room(B, "bb");
  return Object.fromEntries(Object.keys(a).map((k) => [k, [...a[k], ...b[k]]]));
}

describe("loadSimWorld", () => {
  it("binds every read to the room and fills startedAt, lastDrops and odometerBaseMi", async () => {
    const d = fakeAdmin({ tables: both() });
    const world = await loadSimWorld(d.client, A);

    expect(d.queries.length).toBeGreaterThanOrEqual(6);
    for (const q of d.queries) {
      expect(boundTo(q, A), `${q.table} ${JSON.stringify(q.ops)}`).toBe(true);
      // Paged, with an explicit order.
      expect(q.ops.some((o) => o.name === "order"), q.table).toBe(true);
      expect(q.ops.some((o) => o.name === "range"), q.table).toBe(true);
    }
    expect(d.rpcs).toEqual([]);
    expect(JSON.stringify(world)).not.toContain("bb-");

    expect(world.trucks).toEqual([
      { id: "aa-t1", unit_number: "101", vin: null },
      { id: "aa-t2", unit_number: "102", vin: "1FUJGLDR5CLBP8834" },
    ]);
    expect(world.drivers).toEqual([
      { id: "aa-d1", driver_number: "D1", name: "Dana Reyes", truckId: "aa-t1" },
      { id: "aa-d2", driver_number: "D2", name: "Lee Park", truckId: null },
    ]);
    expect(world.loads).toEqual([
      {
        id: "aa-l1",
        truckId: "aa-t1",
        driverId: "aa-d2",
        status: "en_route_to_receiver",
        startedAt: "2026-11-14T06:30:00Z",
        firstPickupAt: "2026-11-14T07:30:00Z",
        // loaded_mi and empty_mi are both null: the load adds nothing on delivery, so its odometer share is capped at 0.
        odometerMi: 0,
        stops: [
          { lat: 39.7684, lng: -86.1581, label: "Indianapolis, IN", arrived_at: "2026-11-14T08:00:00Z", departed_at: "2026-11-14T09:00:00Z" },
          { lat: 39.9612, lng: -82.9988, label: "Columbus, OH", arrived_at: null, departed_at: null },
        ],
      },
    ]);
    // t1: l4 is the latest delivery; its last delivery stop is pl1. t2: l5 (l8 is archived).
    // Each with its place's city and state: the label of a truck parked there (R-2).
    expect(world.lastDrops).toEqual({ "aa-t1": { lat: 41.8781, lng: -87.6298, label: "Chicago, IL" }, "aa-t2": { lat: 39.9612, lng: -82.9988, label: "Columbus, OH" } });
    expect(world.odometerBaseMi).toEqual({ "aa-t1": 370.5, "aa-t2": 85 });
  });

  it("reads the room's live trailers and who holds each one (the open hook's truck, driver or not)", async () => {
    const d = fakeAdmin({ tables: both() });
    const world = await loadSimWorld(d.client, A);
    // r1 hangs on t2, which has no driver: still held by t2. r2's hook ended.
    expect(world.trailers).toEqual([
      { id: "aa-r1", unit_number: "27721", status: "needs_repair", holderTruckId: "aa-t2" },
      { id: "aa-r2", unit_number: "27722", status: "active", holderTruckId: null },
    ]);
    const q = d.queries.find((x) => x.table === "trailers")!;
    expect(boundTo(q, A)).toBe(true);
    expect(q.ops.some((o) => o.name === "is" && o.args[0] === "archived_at")).toBe(true);
    const hooks = d.queries.filter((x) => x.table === "truck_trailer_hooks");
    expect(hooks).toHaveLength(1);
    expect(boundTo(hooks[0], A)).toBe(true);
    expect(hooks[0].ops.some((o) => o.name === "is" && o.args[0] === "ended_at")).toBe(true);
    expect(hooks[0].ops.filter((o) => o.name === "order").map((o) => o.args[0])).toEqual(["id"]);
    expect(d.queries.some((x) => x.table === "equipment_assignments" && x.ops.some((o) => o.name === "eq" && o.args[1] === "trailer"))).toBe(false);
    expect(JSON.stringify(world)).not.toContain("bb-");
  });

  it("a trailer's holder truck is its open hook's truck", async () => {
    const t = room(A, "aa");
    // One open hook per truck: the truck's hook on the archived r9 goes first.
    t.truck_trailer_hooks = t.truck_trailer_hooks.filter((h) => h.id !== "aa-h3");
    t.truck_trailer_hooks.push({ id: "aa-h6", organization_id: A, truck_id: "aa-t1", trailer_id: "aa-r2", ended_at: null });
    const world = await loadSimWorld(fakeAdmin({ tables: t }).client, A);
    expect(world.trailers!.find((x) => x.id === "aa-r2")!.holderTruckId).toBe("aa-t1");
  });

  it("reads loads only in the active statuses, and stops by sequence", async () => {
    const d = fakeAdmin({ tables: both() });
    await loadSimWorld(d.client, A);
    const active = d.queries.find((q) => q.table === "loads" && q.ops.some((o) => o.name === "in" && o.args[0] === "status"));
    expect(active?.ops.find((o) => o.name === "in")?.args[1]).toEqual([...ACTIVE_STATUSES]);
    const stops = d.queries.filter((q) => q.table === "load_stops");
    for (const q of stops) expect(q.ops.filter((o) => o.name === "order").map((o) => o.args[0])).toEqual(["load_id", "sequence"]);
  });

  it("pages active loads by id (stable while statuses change) and orders them by the truck-load rule, never by updated_at (fix wave W3)", async () => {
    const t = room(A, "aa");
    t.trucks.push({ id: "aa-t3", organization_id: A, unit_number: "103", vin: null, archived_at: null });
    const row = (id: string, status: string, updated_at: string, extra: Row = {}): Row => ({
      id, organization_id: A, status, truck_id: "aa-t3", driver_id: "aa-d1", archived_at: null, updated_at, loaded_mi: null, empty_mi: null, delivered_at: null, ...extra,
    });
    t.loads.push(
      // Planned last (newest updated_at) with the earliest pickup: still after the load in transit.
      row("aa-l90", "assigned", "2026-11-14T14:00:00Z", { loaded_mi: 120.5, empty_mi: 30 }),
      row("aa-l91", "loaded", "2026-11-14T09:00:00Z"),
    );
    t.load_stops.push(
      { id: "aa-s901", organization_id: A, load_id: "aa-l90", sequence: 1, stop_type: "pickup", place_id: "aa-pl1", appointment_start: "2026-11-13T08:00:00Z", arrived_at: null, departed_at: null },
      { id: "aa-s911", organization_id: A, load_id: "aa-l91", sequence: 1, stop_type: "pickup", place_id: "aa-pl2", appointment_start: "2026-11-14T08:00:00Z", arrived_at: null, departed_at: null },
    );
    const d = fakeAdmin({ tables: t });
    const world = await loadSimWorld(d.client, A);
    const active = d.queries.find((q) => q.table === "loads" && q.ops.some((o) => o.name === "in" && o.args[0] === "status"))!;
    expect(active.ops.filter((o) => o.name === "order").map((o) => o.args)).toEqual([["id"]]);
    // In transit first (l1 picks up at 07:30, l91 at 08:00), then the planned l90.
    expect(world.loads.map((l) => `${l.id}:${l.status}`)).toEqual(["aa-l1:en_route_to_receiver", "aa-l91:loaded", "aa-l90:assigned"]);
    expect(world.loads.find((l) => l.id === "aa-l90")).toMatchObject({ firstPickupAt: "2026-11-13T08:00:00Z", odometerMi: 150.5 });
  });

  it("never reads the owner-rights views (they return nothing to the service role)", async () => {
    const d = fakeAdmin({ tables: both() });
    await loadSimWorld(d.client, A);
    expect(d.queries.map((q) => q.table).filter((t) => t.endsWith("_list"))).toEqual([]);
  });

  it("skips a delivered load's drop without coordinates, and a room with nothing yields an empty world", async () => {
    const t = room(A, "aa");
    t.load_stops = t.load_stops.filter((s) => s.id !== "aa-s43"); // l4's last delivery is now pl4 (no coordinates)
    const world = await loadSimWorld(fakeAdmin({ tables: t }).client, A);
    expect(world.lastDrops["aa-t1"]).toBeUndefined();

    const empty = Object.fromEntries(Object.keys(t).map((k) => [k, [] as Row[]]));
    expect(await loadSimWorld(fakeAdmin({ tables: empty }).client, A)).toEqual({ trucks: [], drivers: [], loads: [], lastDrops: {}, odometerBaseMi: {}, trailers: [] });
  });

  it("throws (no partial world) when a read fails", async () => {
    const t = room(A, "aa");
    delete (t as Record<string, unknown>).places;
    await expect(loadSimWorld(fakeAdmin({ tables: t }).client, A)).rejects.toThrow();
  });
});
