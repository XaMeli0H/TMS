import { errorMessage } from "@/lib/errors/messages";
import type { TruckMatch } from "./match";
import { clockRows, FUTURE_TOLERANCE_MS, matchClocks, positionRows, rotateRooms, syncErrorText } from "./sync-plan";
import { FUTURE_TOLERANCE_MS as SHARED_TOLERANCE_MS } from "./units";
import type { TelematicsErrorCode, TelematicsHosClock, TelematicsPosition } from "./types";

const NOW = new Date("2026-11-14T15:00:00Z");
const m: TruckMatch[] = [{ truckId: "t1", externalId: "v1", via: "unit_number" }];
const P = (o: Partial<TelematicsPosition>): TelematicsPosition => ({
  externalId: "v1",
  lat: 41.8781,
  lng: -87.6298,
  headingDeg: null,
  speedMph: 0,
  odometerMi: null,
  locatedAt: "2026-11-14T14:59:00Z",
  label: null,
  ...o,
});
const C = (externalDriverId: string, externalVehicleId: string | null): TelematicsHosClock => ({
  externalDriverId,
  driverName: "X",
  externalVehicleId,
  dutyStatus: "driving",
  driveRemainingMin: 600,
  shiftRemainingMin: 780,
  cycleRemainingMin: 3000,
  capturedAt: "2026-11-14T14:59:00.000Z",
});

describe("positionRows (brief)", () => {
  it("tolerates 4 minutes ahead and refuses more (Review Focus 3; fix round 1 ruling 3: the database keeps 5 as the backstop)", () => {
    expect(positionRows([P({ locatedAt: "2026-11-14T15:03:59.999Z" })], m, NOW).rows).toHaveLength(1);
    expect(positionRows([P({ locatedAt: "2026-11-14T15:04:00Z" })], m, NOW).rows).toHaveLength(1);
    expect(positionRows([P({ locatedAt: "2026-11-14T15:04:00.001Z" })], m, NOW)).toMatchObject({ rows: [], rejected: { future: 1 } });
    expect(positionRows([P({ locatedAt: "2026-11-14T15:05:00Z" })], m, NOW)).toMatchObject({ rows: [], rejected: { future: 1 } });
    expect(FUTURE_TOLERANCE_MS).toBe(240_000);
    expect(SHARED_TOLERANCE_MS).toBe(FUTURE_TOLERANCE_MS);
  });
  it("counts 0,0 and NaN as invalid", () => {
    expect(positionRows([P({ lat: 0, lng: 0 }), P({ lat: Number.NaN })], m, NOW).rejected.invalid).toBe(2);
  });
  it("drops a vehicle no truck matches (Review Focus 1)", () => {
    expect(positionRows([P({ externalId: "v-unknown" })], m, NOW)).toMatchObject({ rows: [], rejected: { unmatched: 1 } });
  });
  it("keeps one row per truck, the latest fix", () => {
    expect(positionRows([P({}), P({ locatedAt: "2026-11-14T14:58:00Z", lat: 40 })], m, NOW).rows).toEqual([
      expect.objectContaining({ truck_id: "t1", lat: 41.8781 }),
    ]);
  });
  it("keeps old fixes: the screen calls them stale", () => {
    expect(positionRows([P({ locatedAt: "2026-10-01T00:00:00Z" })], m, NOW).rows).toHaveLength(1);
  });
});

describe("positionRows: what the database accepts (ruling 2)", () => {
  const one = (o: Partial<TelematicsPosition>) => positionRows([P(o)], m, NOW);

  it("writes exactly the keys of the function's input, as JSON numbers and ISO instants", () => {
    const { rows } = one({ headingDeg: 90, speedMph: 54.56, odometerMi: 123456.78, label: "Joliet, IL", locatedAt: "2026-11-14T09:59:00-05:00" });
    expect(rows).toEqual([
      {
        truck_id: "t1",
        lat: 41.8781,
        lng: -87.6298,
        heading_deg: 90,
        speed_mph: 54.6,
        odometer_mi: 123456.8,
        located_at: "2026-11-14T14:59:00.000Z",
        location_label: "Joliet, IL",
        external_vehicle_id: "v1",
      },
    ]);
    expect(rows[0].located_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it("wraps and rounds the heading into a whole 0..359; drops a non-finite one", () => {
    expect(one({ headingDeg: 359.6 }).rows[0].heading_deg).toBe(0);
    expect(one({ headingDeg: -90 }).rows[0].heading_deg).toBe(270);
    expect(one({ headingDeg: 720.2 }).rows[0].heading_deg).toBe(0);
    expect(one({ headingDeg: 12.4 }).rows[0].heading_deg).toBe(12);
    expect(one({ headingDeg: Number.POSITIVE_INFINITY }).rows[0].heading_deg).toBeNull();
  });

  it("drops (nulls) a speed outside 0..150 and rounds to 0.1", () => {
    expect(one({ speedMph: 151 }).rows[0].speed_mph).toBeNull();
    expect(one({ speedMph: -3 }).rows[0].speed_mph).toBeNull();
    expect(one({ speedMph: Number.NaN }).rows[0].speed_mph).toBeNull();
    expect(one({ speedMph: 149.97 }).rows[0].speed_mph).toBe(150);
    expect(one({ speedMph: 150.04 }).rows[0].speed_mph).toBe(150);
  });

  it("drops (nulls) an odometer that is negative, non-finite or too large", () => {
    expect(one({ odometerMi: -1 }).rows[0].odometer_mi).toBeNull();
    expect(one({ odometerMi: Number.POSITIVE_INFINITY }).rows[0].odometer_mi).toBeNull();
    expect(one({ odometerMi: 1e10 }).rows[0].odometer_mi).toBeNull();
    expect(one({ odometerMi: 0 }).rows[0].odometer_mi).toBe(0);
  });

  it("cuts the label to 200 characters without splitting a character, and cleans what JSON in Postgres refuses", () => {
    const long = "é".repeat(150) + "🚚".repeat(100);
    const label = one({ label: long }).rows[0].location_label!;
    expect(Array.from(label)).toHaveLength(200);
    expect(label.isWellFormed()).toBe(true);
    expect(one({ label: "a\u0000b\nc" }).rows[0].location_label).toBe("a b c");
    expect(one({ label: "x\uD800y" }).rows[0].location_label).toBe("x�y");
    expect(one({ label: "   " }).rows[0].location_label).toBeNull();
  });

  it("strips format characters and line or paragraph separators from the label (fix round 1)", () => {
    expect(one({ label: "Main\u2028St\u2029Joliet" }).rows[0].location_label).toBe("Main St Joliet");
    expect(one({ label: "abc\u202Eevil\u202C" }).rows[0].location_label).toBe("abcevil");
    expect(one({ label: "\uFEFFJoliet\u200B, IL\u00AD" }).rows[0].location_label).toBe("Joliet, IL");
    expect(one({ label: "\u202E\u2028" }).rows[0].location_label).toBeNull();
  });

  it("refuses coordinates out of range, a bad or pre-2000 time and an unstorable vehicle id", () => {
    const bad = [
      P({ lat: 90.0001 }),
      P({ lng: -180.5 }),
      P({ lat: Number.POSITIVE_INFINITY }),
      P({ locatedAt: "soon" }),
      P({ locatedAt: "1999-12-31T23:59:59Z" }),
      // fix round 1: an instant must name its zone
      P({ locatedAt: "2026-11-14T14:59:00" }),
      P({ locatedAt: "2026-11-14" }),
      P({ locatedAt: "Sat, 14 Nov 2026 14:59:00 GMT" }),
    ];
    expect(positionRows(bad, m, NOW)).toEqual({ rows: [], rejected: { future: 0, invalid: 8, unmatched: 0 } });
    expect(positionRows([P({ locatedAt: "2026-11-14T09:59:00-0500" }), P({ locatedAt: "2026-11-14t14:59:00z" })], m, NOW).rejected.invalid).toBe(0);
    const longId: TruckMatch[] = [{ truckId: "t1", externalId: "v".repeat(65), via: "external_id" }];
    expect(positionRows([P({ externalId: "v".repeat(65) })], longId, NOW).rejected.invalid).toBe(1);
  });

  it("keeps latitude 0 with a non-zero longitude, and the edges of the range", () => {
    expect(one({ lat: 0, lng: 10 }).rows).toHaveLength(1);
    expect(one({ lat: -90, lng: 180 }).rows).toHaveLength(1);
  });

  it("one odd value never costs the other trucks their rows", () => {
    const two: TruckMatch[] = [...m, { truckId: "t2", externalId: "v2", via: "vin" }];
    const r = positionRows([P({ lat: 999 }), P({ externalId: "v2", headingDeg: 1e9, speedMph: 1e9, odometerMi: -5 })], two, NOW);
    expect(r.rows.map((x) => x.truck_id)).toEqual(["t2"]);
    expect(r.rejected).toEqual({ future: 0, invalid: 1, unmatched: 0 });
  });
});

describe("matchClocks (brief)", () => {
  it("matches by external driver id, else by the vehicle's truck and its open assignment", () => {
    expect(
      matchClocks(
        [C("sd1", null), C("sd2", "v1")],
        [
          { id: "d1", external_driver_id: "sd1" },
          { id: "d2", external_driver_id: null },
        ],
        new Map([["t1", "d2"]]),
        m,
      ).map((r) => r.driver_id),
    ).toEqual(["d1", "d2"]);
  });
  it("of a clock naming a driver and one inferred for him from a vehicle, keeps the one naming him (fix wave W3, follow-up 1)", () => {
    expect(matchClocks([C("sd1", null), C("sd1b", "v1")], [{ id: "d1", external_driver_id: "sd1" }], new Map([["t1", "d1"]]), m).map((r) => r.driver_id)).toEqual(["d1"]);
    // Both inferred, or both naming him: neither.
    expect(matchClocks([C("x1", "v1"), C("x2", "v1")], [{ id: "d1", external_driver_id: "sd1" }], new Map([["t1", "d1"]]), m)).toEqual([]);
    expect(matchClocks([C("sd1", null), C("sd1", "v1")], [{ id: "d1", external_driver_id: "sd1" }], new Map(), m)).toEqual([]);
  });
});

describe("clockRows: clamps and drops (ruling 2)", () => {
  const drivers = [{ id: "d1", external_driver_id: "sd1" }];
  const one = (o: Partial<TelematicsHosClock>) => clockRows([{ ...C("sd1", null), ...o }], drivers, new Map(), m, NOW);

  it("writes exactly the keys of the function's input", () => {
    expect(one({}).rows).toEqual([
      {
        driver_id: "d1",
        duty_status: "driving",
        drive_remaining_min: 600,
        shift_remaining_min: 780,
        cycle_remaining_min: 3000,
        captured_at: "2026-11-14T14:59:00.000Z",
      },
    ]);
  });

  it("floors minutes, clamps a negative to 0 and drops (nulls) more than two weeks or a non-finite value", () => {
    const r = one({ driveRemainingMin: 59.9, shiftRemainingMin: -4, cycleRemainingMin: 20161 }).rows[0];
    expect([r.drive_remaining_min, r.shift_remaining_min, r.cycle_remaining_min]).toEqual([59, 0, null]);
    expect(one({ driveRemainingMin: Number.NaN }).rows[0].drive_remaining_min).toBeNull();
    expect(one({ cycleRemainingMin: 20160 }).rows[0].cycle_remaining_min).toBe(20160);
  });

  it("reads an unknown duty status as unknown", () => {
    expect(one({ dutyStatus: "napping" as never }).rows[0].duty_status).toBe("unknown");
  });

  it("drops a clock with a bad, pre-2000 or future time, and counts it", () => {
    expect(one({ capturedAt: "x" })).toMatchObject({ rows: [], rejected: { invalid: 1 } });
    expect(one({ capturedAt: "1990-01-01T00:00:00Z" })).toMatchObject({ rows: [], rejected: { invalid: 1 } });
    expect(one({ capturedAt: "2026-11-14T15:04:00.001Z" })).toMatchObject({ rows: [], rejected: { future: 1 } });
    expect(one({ capturedAt: "2026-11-14T15:03:59.999Z" }).rows).toHaveLength(1);
    expect(one({ capturedAt: "2026-11-14T14:59:00" })).toMatchObject({ rows: [], rejected: { invalid: 1 } });
  });

  it("counts clocks of no known driver and clocks that collide", () => {
    const r = clockRows([C("nobody", null), C("sd1", null), C("x", "v1")], drivers, new Map([["t1", "d1"]]), m, NOW);
    // The clock naming d1 stays; the one inferred for him from v1 is dropped and counted.
    expect(r.rows.map((x) => x.driver_id)).toEqual(["d1"]);
    expect(r.rejected).toEqual({ future: 0, invalid: 0, unmatched: 1, ambiguous: 1 });
    const both = clockRows([C("sd1", null), C("sd1", null)], drivers, new Map(), m, NOW);
    expect(both).toMatchObject({ rows: [], rejected: { ambiguous: 2 } });
  });

  it("matches only drivers given (the caller passes the room's non-archived drivers)", () => {
    expect(clockRows([C("sd9", "v-other")], drivers, new Map([["t1", "d1"]]), m, NOW).rows).toEqual([]);
  });
});

describe("rotateRooms (port of KEPwise rotateTargets)", () => {
  it("puts each room first once every N minutes, and loses or repeats none", () => {
    const ids = ["c", "a", "b"];
    const firsts = new Set([0, 1, 2].map((min) => rotateRooms(ids, new Date(Date.UTC(2026, 10, 14, 10, min)))[0]));
    expect(firsts).toEqual(new Set(["a", "b", "c"]));
    expect([...rotateRooms(ids, new Date(Date.UTC(2026, 10, 14, 10, 7)))].sort()).toEqual(["a", "b", "c"]);
    expect(rotateRooms(["x"], NOW)).toEqual(["x"]);
    expect(rotateRooms([], NOW)).toEqual([]);
  });
  it("does not change its input", () => {
    const ids = ["b", "a"];
    rotateRooms(ids, NOW);
    expect(ids).toEqual(["b", "a"]);
  });
});

describe("syncErrorText", () => {
  it("is our own sentence for every code, never the generic fallback", () => {
    const codes: TelematicsErrorCode[] = ["auth", "licence", "rate_limited", "unavailable", "bad_response", "no_token", "internal"];
    const generic = errorMessage("no_such_code_at_all");
    for (const c of codes) {
      const t = syncErrorText(c);
      expect(t).not.toBe(generic);
      expect(t.length).toBeLessThanOrEqual(300);
      expect(t).not.toMatch(/[!\n]/);
      expect(t[0]).toBe(t[0].toUpperCase());
    }
    expect(syncErrorText("unavailable")).toBe("Samsara is not answering. The next sync will try again.");
    expect(syncErrorText("licence")).toMatch(/not licensed, or the token lacks access/);
    expect(errorMessage("telematics_cooldown")).toBe("Synced a moment ago. Try again in a few seconds.");
  });
});
