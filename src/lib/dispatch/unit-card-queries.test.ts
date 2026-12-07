// The unit card's own reads: bound to the room, only for the modules the
// reader may view, two round trips at most, a failed read throws.
/** `order`: each `.order(column, { ascending })` call, the direction as given (undefined when left out). */
type Call = { table: string; eq: [string, unknown][]; select?: string; at: number; ranged?: boolean; order: [string, boolean | undefined][]; filters: [string, string, unknown][]; limit?: number; single?: boolean };
const calls: Call[] = [];
let round = 0;
let failTable: string | null = null;
let data: Record<string, unknown> = {};

function builder(table: string) {
  const call: Call = { table, eq: [], at: round, order: [], filters: [] };
  calls.push(call);
  const b: Record<string, unknown> = {};
  b.maybeSingle = () => {
    call.single = true;
    return b;
  };
  b.limit = (n: number) => {
    call.limit = n;
    return b;
  };
  b.is = (c: string, v: unknown) => {
    call.filters.push(["is", c, v]);
    return b;
  };
  b.order = (c: string, o?: { ascending?: boolean }) => {
    call.order.push([c, o?.ascending]);
    return b;
  };
  for (const m of ["gte", "lte"])
    b[m] = (c: string, v: unknown) => {
      call.ranged = true;
      call.filters.push([m, c, v]);
      return b;
    };
  b.select = (cols: string) => {
    call.select = cols;
    return b;
  };
  b.eq = (c: string, v: unknown) => {
    call.eq.push([c, v]);
    return b;
  };
  b.then = (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) => {
    round += 1;
    return Promise.resolve(table === failTable ? { data: null, error: { message: "boom" } } : { data: data[call.ranged ? `${table}:nearby` : table] ?? null, error: null }).then(ok, bad);
  };
  return b;
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (t: string) => builder(t) }) }));
const telematics = vi.fn(async () => ({ samsara: { webUrl: "https://cloud.samsara.com", videoLibraryUrl: null }, canRequestPhoto: true }));
vi.mock("@/lib/telematics/unit-card-links", () => ({ unitCardTelematics: (...a: unknown[]) => telematics(...(a as [])) }));

import { getUnitCardExtras } from "./unit-card-queries";

const ROOM = "11111111-1111-4111-8111-111111111111";
const ALL = { trucks: true, drivers: true, trailers: true };
const TELEMATICS = { samsara: { webUrl: "https://cloud.samsara.com", videoLibraryUrl: null }, canRequestPhoto: true, photoRequest: null };
const truck = { id: "T1", make: "Freightliner", model: "Cascadia", year: 2022, plate_state: "IL" };
const driver = { id: "D1", first_name: "Marcus", last_name: "Hill", phone: "(312) 555-0101" };
const vitals = { fuel_percent: 62, fuel_at: "2026-11-16T19:55:00Z", engine_state: "idle", engine_at: "2026-11-16T19:40:00Z" };
const position = { ...vitals, lat: 41.5, lng: -88, speed_mph: 58, located_at: new Date(Date.now() - 60000).toISOString(), external_vehicle_id: "v1" };
const point = { lat: 41.52, lng: -88.08, speed_mph: 0, heading_deg: 90, located_at: "2026-11-16T19:55:00Z", location_label: "Joliet, IL" };
const nearbyRow = { trailer_id: "R2", ...point, trailers: { unit_number: "27845" } };
const nearby0 = { trailer_id: "R2", unit_number: "27845", ...point };
/** The still as the card gets it; the stored row also names the provider vehicle it came from. */
const still = { kind: "trip_end", taken_at: "2026-11-29T10:00:00Z", url_expires_at: "2026-11-29T20:00:00Z" };
const stillRow = { ...still, external_vehicle_id: "v1" };
const trailer = { id: "R1", unit_number: "53012", plate_number: "TR53012", plate_state: "IL", equipment_type: "custom", equipment_type_option: { label: "Curtain side" } };

beforeEach(() => {
  calls.length = 0;
  round = 0;
  failTable = null;
  data = { trucks: truck, truck_positions: position, trailer_positions: point, "trailer_positions:nearby": [nearbyRow], drivers: driver, truck_trailer_hooks: { trailer_id: "R1" }, trailers: trailer, truck_camera_stills: stillRow };
});

describe("getUnitCardExtras", () => {
  it("reads the truck, the driver, the truck's open trailer hook and the trailer, each in the room", async () => {
    const r = await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL);
    expect(r).toEqual({
      truck,
      driver,
      trailer,
      vitals,
      still,
      trailerFix: point,
      nearbyTrailers: [{ trailer_id: "R2", unit_number: "27845", ...point }],
      samsara: { webUrl: "https://cloud.samsara.com", videoLibraryUrl: null },
      canRequestPhoto: true,
      photoRequest: null,
    });
    expect(calls.map((c) => c.table)).toEqual(["trucks", "drivers", "truck_trailer_hooks", "truck_positions", "truck_camera_stills", "truck_photo_requests", "trailers", "trailer_positions", "trailer_positions"]);
    expect(telematics).toHaveBeenCalledWith(ROOM, "T1");
    for (const c of calls) expect(c.eq).toContainEqual(["organization_id", ROOM]);
    const hook = calls.find((c) => c.table === "truck_trailer_hooks")!;
    expect(hook.select).toBe("trailer_id");
    // One row (the open hook), not a list.
    expect(hook.single).toBe(true);
    expect(hook.eq).toEqual([
      ["organization_id", ROOM],
      ["truck_id", "T1"],
    ]);
    // Only the open hook.
    expect(hook.filters).toEqual([["is", "ended_at", null]]);
    expect(calls.find((c) => c.table === "trailers")!.eq).toContainEqual(["id", "R1"]);
    // The room's own trailer type comes with the trailer (0032).
    expect(calls.find((c) => c.table === "trailers")!.select).toContain("equipment_type_option:fleet_options!trailers_equipment_type_option_fk(label)");
  });

  it("orders every read that can return more than one row, newest first with the id as tie-break; the single-row reads have no order", async () => {
    await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL);
    expect(calls.map((c) => [c.ranged ? `${c.table}:nearby` : c.table, c.order])).toEqual([
      ["trucks", []],
      ["drivers", []],
      [
        "truck_trailer_hooks",
        [],
      ],
      ["truck_positions", []],
      ["truck_camera_stills", []],
      ["truck_photo_requests", []],
      ["trailers", []],
      ["trailer_positions", []],
      [
        "trailer_positions:nearby",
        [
          ["located_at", false],
          ["id", false],
        ],
      ],
    ]);
  });

  it("reads the truck's vitals: its vitals columns, position and vehicle, in the room, for this truck", async () => {
    await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL);
    const c = calls.find((x) => x.table === "truck_positions")!;
    expect(c.select).toBe("fuel_percent, fuel_at, engine_state, engine_at, lat, lng, speed_mph, located_at, external_vehicle_id");
    expect(c.eq).toEqual([
      ["organization_id", ROOM],
      ["truck_id", "T1"],
    ]);
  });

  it("reads the truck's camera still and its vehicle without the link column, in the room, for this truck; none yet is null", async () => {
    await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL);
    const c = calls.find((x) => x.table === "truck_camera_stills")!;
    expect(c.select).toBe("kind, taken_at, url_expires_at, external_vehicle_id");
    expect(c.eq).toEqual([
      ["organization_id", ROOM],
      ["truck_id", "T1"],
    ]);
    data.truck_camera_stills = null;
    expect((await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL)).still).toBeNull();
  });

  it("a still of another vehicle than the truck's position (the truck was re-linked) is left out; the position's vehicle's still shows", async () => {
    data.truck_camera_stills = { ...stillRow, external_vehicle_id: "v0" };
    expect((await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL)).still).toBeNull();
    data.truck_camera_stills = stillRow;
    expect((await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL)).still).toEqual(still);
  });

  it("a truck without a position row shows its still as stored, whatever its vehicle", async () => {
    data.truck_positions = null;
    data.truck_camera_stills = { ...stillRow, external_vehicle_id: "v0" };
    expect((await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL)).still).toEqual(still);
  });

  it("reads the truck's open photo request in the room (0052); none is null", async () => {
    data.truck_photo_requests = { requested_at: "2026-12-06T15:00:00Z" };
    const r = await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL);
    expect(r.photoRequest).toEqual({ requestedAt: "2026-12-06T15:00:00Z" });
    const c = calls.find((x) => x.table === "truck_photo_requests")!;
    expect(c.select).toBe("requested_at");
    expect(c.eq).toEqual([
      ["organization_id", ROOM],
      ["truck_id", "T1"],
    ]);
    expect(c.filters).toEqual([["is", "fulfilled_at", null]]);
  });

  it("no position row yet: vitals null", async () => {
    data.truck_positions = null;
    expect((await getUnitCardExtras(ROOM, { truckId: "T1", driverId: null }, ALL)).vitals).toBeNull();
  });

  it("the first five reads go out together, the trailer reads after them (two round trips)", async () => {
    await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL);
    expect(calls.filter((c) => c.at === 0).map((c) => c.table)).toEqual(["trucks", "drivers", "truck_trailer_hooks", "truck_positions", "truck_camera_stills", "truck_photo_requests"]);
    expect(calls.find((c) => c.table === "trailers")!.at).toBeGreaterThan(0);
  });

  it("reads nothing a module the reader cannot view would need (the vitals need none)", async () => {
    const r = await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, { trucks: false, drivers: false, trailers: false });
    expect(r).toEqual({ truck: null, driver: null, trailer: null, vitals, still, trailerFix: null, nearbyTrailers: [], ...TELEMATICS });
    expect(calls.map((c) => c.table)).toEqual(["truck_positions", "truck_camera_stills", "truck_photo_requests"]);
  });

  it("a truck without a driver still gets its trailer from the hook", async () => {
    const r = await getUnitCardExtras(ROOM, { truckId: "T1", driverId: null }, ALL);
    expect(r).toEqual({ truck, driver: null, trailer, vitals, still, trailerFix: point, nearbyTrailers: [nearby0], ...TELEMATICS });
    expect(calls.map((c) => c.table)).toEqual(["trucks", "truck_trailer_hooks", "truck_positions", "truck_camera_stills", "truck_photo_requests", "trailers", "trailer_positions", "trailer_positions"]);
    const hook = calls.find((c) => c.table === "truck_trailer_hooks")!;
    expect(hook.eq).toEqual([
      ["organization_id", ROOM],
      ["truck_id", "T1"],
    ]);
    expect(hook.filters).toEqual([["is", "ended_at", null]]);
    expect(hook.single).toBe(true);
  });

  it("a truck without an open hook: no trailer read", async () => {
    data.truck_trailer_hooks = null;
    const r = await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL);
    expect(r.trailer).toBeNull();
    expect(calls.map((c) => c.table)).not.toContain("trailers");
  });

  it("without trailers access there is no hook read and the trailer is null", async () => {
    const r = await getUnitCardExtras(ROOM, { truckId: "T1", driverId: null }, { ...ALL, trailers: false });
    expect(r.trailer).toBeNull();
    expect(calls.map((c) => c.table)).not.toContain("truck_trailer_hooks");
    expect(calls.map((c) => c.table)).not.toContain("trailers");
  });

  it("reads the assigned trailer's point and the nearby points, each in the room", async () => {
    await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL);
    const [mine, near] = calls.filter((c) => c.table === "trailer_positions");
    expect(mine.select).toBe("lat, lng, speed_mph, heading_deg, located_at, location_label");
    expect(near.select).toBe("trailer_id, lat, lng, speed_mph, heading_deg, located_at, location_label, trailers!inner(unit_number)");
    expect(mine.eq).toEqual([
      ["organization_id", ROOM],
      ["trailer_id", "R1"],
    ]);
    expect(near.eq).toContainEqual(["organization_id", ROOM]);
    expect(near.ranged).toBe(true);
    expect(near.order).toEqual([
      ["located_at", false],
      ["id", false],
    ]);
    expect(near.limit).toBe(50);
    const f = (m: string, c: string) => near.filters.find((x) => x[0] === m && x[1] === c)?.[2];
    expect(near.filters).toContainEqual(["is", "trailers.archived_at", null]);
    expect(f("gte", "lat")).toBeCloseTo(41.25, 6);
    expect(f("lte", "lat")).toBeCloseTo(41.75, 6);
    expect(f("gte", "lng")).toBeCloseTo(-88.35, 6);
    expect(f("lte", "lng")).toBeCloseTo(-87.65, 6);
    expect(f("gte", "speed_mph")).toBe(10);
    const cutoff = Date.parse(f("gte", "located_at") as string);
    expect(Math.abs(Date.now() - 120 * 60000 - cutoff)).toBeLessThan(5000);
    expect(near.select).toContain("trailers!inner(unit_number)");
  });

  it("a parked truck, a stale one: no nearby read", async () => {
    data.truck_positions = { ...position, speed_mph: 9 };
    await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL);
    data.truck_positions = { ...position, located_at: new Date(Date.now() - 121 * 60000).toISOString() };
    await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL);
    expect(calls.filter((c) => c.table === "trailer_positions" && c.ranged)).toHaveLength(0);
  });

  it("a truck without a position: no nearby read", async () => {
    data.truck_positions = null;
    const r = await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL);
    expect(r.nearbyTrailers).toEqual([]);
    expect(calls.filter((c) => c.table === "trailer_positions" && c.ranged)).toHaveLength(0);
  });

  it("without trailers:view neither trailer point is read", async () => {
    await getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, { ...ALL, trailers: false });
    expect(calls.map((c) => c.table)).not.toContain("trailer_positions");
  });

  it("throws on a failed read", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    failTable = "drivers";
    await expect(getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL)).rejects.toThrow("unit card driver read failed");
    failTable = "truck_positions";
    await expect(getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL)).rejects.toThrow("unit card vitals read failed");
    failTable = "truck_trailer_hooks";
    await expect(getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL)).rejects.toThrow("unit card hook read failed");
    failTable = "trailers";
    await expect(getUnitCardExtras(ROOM, { truckId: "T1", driverId: "D1" }, ALL)).rejects.toThrow("unit card trailer read failed");
    log.mockRestore();
  });
});
