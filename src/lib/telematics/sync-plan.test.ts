import { errorMessage } from "@/lib/errors/messages";
import type { TruckMatch } from "./match";
import { clockRows, FUTURE_TOLERANCE_MS, matchClocks, positionRows, rotateRooms, stillRows, syncErrorText, trailerPositionRows, vitalRows } from "./sync-plan";
import { FUTURE_TOLERANCE_MS as SHARED_TOLERANCE_MS } from "./units";
import type { TrailerMatch } from "./trailer-match";
import type { TelematicsCameraStill, TelematicsErrorCode, TelematicsHosClock, TelematicsPosition, TelematicsTrailerPosition, TelematicsVitals } from "./types";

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

describe("vitalRows", () => {
  const V = (o: Partial<TelematicsVitals> = {}): TelematicsVitals => ({
    externalId: "v1",
    fuel: { percent: 61.6, at: "2026-11-14T14:58:00Z" },
    engine: { state: "idle", at: "2026-11-14T14:30:00+00:00" },
    ...o,
  });

  it("makes a row of both parts: fuel rounded to a whole percent, times as toISOString", () => {
    expect(vitalRows([V()], m, NOW)).toEqual({
      rows: [{ truck_id: "t1", fuel_percent: 62, fuel_at: "2026-11-14T14:58:00.000Z", engine_state: "idle", engine_at: "2026-11-14T14:30:00.000Z" }],
      rejected: { future: 0, invalid: 0, unmatched: 0 },
    });
    expect(vitalRows([V({ fuel: { percent: 0, at: "2026-11-14T14:58:00Z" }, engine: null })], m, NOW).rows).toEqual([
      { truck_id: "t1", fuel_percent: 0, fuel_at: "2026-11-14T14:58:00.000Z" },
    ]);
    expect(vitalRows([V({ fuel: { percent: 100, at: "2026-11-14T14:58:00Z" } })], m, NOW).rows[0].fuel_percent).toBe(100);
    expect(vitalRows([V({ fuel: null })], m, NOW).rows).toEqual([{ truck_id: "t1", engine_state: "idle", engine_at: "2026-11-14T14:30:00.000Z" }]);
  });

  it("drops an unmatched vehicle, and a vehicle id the database could not store", () => {
    expect(vitalRows([V({ externalId: "nope" })], m, NOW)).toEqual({ rows: [], rejected: { future: 0, invalid: 0, unmatched: 1 } });
    const long = "x".repeat(65);
    expect(vitalRows([V({ externalId: long })], [{ truckId: "t1", externalId: long, via: "unit_number" }], NOW)).toMatchObject({ rows: [], rejected: { invalid: 1 } });
  });

  it("drops fuel that is not finite or outside 0..100, and keeps the engine part", () => {
    for (const percent of [Number.NaN, Infinity, -0.6, 100.4, 250]) {
      const r = vitalRows([V({ fuel: { percent, at: "2026-11-14T14:58:00Z" } })], m, NOW);
      expect(r.rows).toEqual([{ truck_id: "t1", engine_state: "idle", engine_at: "2026-11-14T14:30:00.000Z" }]);
      expect(r.rejected.invalid).toBe(1);
    }
    // -0.4 is below 0, so it is dropped like -0.6; 99.9 is inside the range and rounds to 100.
    const neg = vitalRows([V({ fuel: { percent: -0.4, at: "2026-11-14T14:58:00Z" } })], m, NOW);
    expect(neg.rows).toEqual([{ truck_id: "t1", engine_state: "idle", engine_at: "2026-11-14T14:30:00.000Z" }]);
    expect(neg.rejected.invalid).toBe(1);
    expect(vitalRows([V({ fuel: { percent: 99.9, at: "2026-11-14T14:58:00Z" } })], m, NOW).rows[0].fuel_percent).toBe(100);
  });

  it("drops an engine state outside off, on and idle", () => {
    const r = vitalRows([V({ engine: { state: "standby" as never, at: "2026-11-14T14:30:00Z" } })], m, NOW);
    expect(r.rows[0]).not.toHaveProperty("engine_state");
    expect(r.rejected.invalid).toBe(1);
  });

  it("drops a part whose time is unreadable, zoneless or before 2000, the other part stays", () => {
    for (const at of ["garbage", "2026-11-14T14:58:00", "1999-12-31T23:59:59Z", ""]) {
      const fuelBad = vitalRows([V({ fuel: { percent: 50, at } })], m, NOW);
      expect(fuelBad.rows).toEqual([{ truck_id: "t1", engine_state: "idle", engine_at: "2026-11-14T14:30:00.000Z" }]);
      expect(fuelBad.rejected.invalid).toBe(1);
      const engineBad = vitalRows([V({ engine: { state: "on", at } })], m, NOW);
      expect(engineBad.rows[0]).not.toHaveProperty("engine_at");
      expect(engineBad.rows[0]).toHaveProperty("fuel_at");
      expect(engineBad.rejected.invalid).toBe(1);
    }
  });

  it("tolerates 4 minutes ahead and drops a part beyond it as future", () => {
    const edge = { percent: 50, at: "2026-11-14T15:04:00Z" };
    expect(vitalRows([V({ fuel: edge, engine: null })], m, NOW).rows).toHaveLength(1);
    const over = vitalRows([V({ fuel: { percent: 50, at: "2026-11-14T15:04:00.001Z" }, engine: null })], m, NOW);
    expect(over).toEqual({ rows: [], rejected: { future: 1, invalid: 0, unmatched: 0 } });
    const mixed = vitalRows([V({ engine: { state: "on", at: "2026-11-14T15:30:00Z" } })], m, NOW);
    expect(mixed.rows[0]).toHaveProperty("fuel_percent");
    expect(mixed.rows[0]).not.toHaveProperty("engine_state");
    expect(mixed.rejected.future).toBe(1);
  });

  it("drops a row with no part left", () => {
    expect(vitalRows([V({ fuel: null, engine: null })], m, NOW)).toEqual({ rows: [], rejected: { future: 0, invalid: 0, unmatched: 0 } });
  });

  it("keeps the latest of each part for one truck, the later entry on a tie", () => {
    const r = vitalRows(
      [
        V({ fuel: { percent: 30, at: "2026-11-14T14:50:00Z" }, engine: { state: "off", at: "2026-11-14T14:10:00Z" } }),
        V({ fuel: { percent: 40, at: "2026-11-14T14:40:00Z" }, engine: { state: "on", at: "2026-11-14T14:20:00Z" } }),
        V({ fuel: { percent: 35, at: "2026-11-14T14:50:00Z" }, engine: null }),
      ],
      m,
      NOW,
    );
    expect(r.rows).toEqual([
      { truck_id: "t1", fuel_percent: 35, fuel_at: "2026-11-14T14:50:00.000Z", engine_state: "on", engine_at: "2026-11-14T14:20:00.000Z" },
    ]);
  });
});

describe("trailerPositionRows", () => {
  const tm: TrailerMatch[] = [{ trailerId: "tr1", externalId: "s1" }];
  const TP = (o: Partial<TelematicsTrailerPosition> = {}): TelematicsTrailerPosition => ({
    externalId: "s1",
    name: "Trailer 27730",
    lat: 41.525,
    lng: -88.0817,
    headingDeg: 90.4,
    speedMph: 12.34,
    locatedAt: "2026-11-14T09:59:00-05:00",
    label: " Joliet, IL ",
    ...o,
  });
  const rows = (read: TelematicsTrailerPosition[]) => trailerPositionRows(read, tm, NOW);

  it("writes exactly the keys of the function's input", () => {
    expect(rows([TP()]).rows).toEqual([
      {
        trailer_id: "tr1",
        lat: 41.525,
        lng: -88.0817,
        heading_deg: 90,
        speed_mph: 12.3,
        located_at: "2026-11-14T14:59:00.000Z",
        location_label: "Joliet, IL",
        external_trailer_id: "s1",
      },
    ]);
  });

  it("counts an unlinked trailer as unmatched", () => {
    expect(rows([TP({ externalId: "s9" })])).toMatchObject({ rows: [], rejected: { unmatched: 1 } });
  });

  it("counts 0,0, NaN, out of range and an unreadable or zoneless time as invalid", () => {
    expect(rows([TP({ lat: 0, lng: 0 }), TP({ lat: Number.NaN }), TP({ lng: 181 }), TP({ locatedAt: "nope" }), TP({ locatedAt: "2026-11-14T14:59:00" })]).rejected.invalid).toBe(5);
  });

  it("tolerates 4 minutes ahead and refuses more", () => {
    expect(rows([TP({ locatedAt: "2026-11-14T15:04:00Z" })]).rows).toHaveLength(1);
    expect(rows([TP({ locatedAt: "2026-11-14T15:04:00.001Z" })])).toMatchObject({ rows: [], rejected: { future: 1 } });
  });

  it("keeps one row per trailer, the latest fix (an older duplicate loses, a tie goes to the later one)", () => {
    const out = rows([TP({ locatedAt: "2026-11-14T14:59:00Z", lat: 41 }), TP({ locatedAt: "2026-11-14T14:50:00Z", lat: 40 })]).rows;
    expect(out).toEqual([expect.objectContaining({ lat: 41 })]);
    expect(rows([TP({ lat: 41 }), TP({ lat: 42 })]).rows).toEqual([expect.objectContaining({ lat: 42 })]);
  });
});

describe("stillRows", () => {
  const S = (o: Partial<TelematicsCameraStill> = {}): TelematicsCameraStill => ({
    externalId: "v1",
    kind: "trip_end",
    takenAt: "2026-11-14T14:30:00Z",
    url: "https://example.invalid/still/1.jpg",
    urlExpiresAt: "2026-11-15T02:30:00Z",
    ...o,
  });
  const rows = (read: TelematicsCameraStill[]) => stillRows(read, m, NOW);
  const none = { future: 0, invalid: 0, unmatched: 0, expired: 0 };

  it("maps a still to the upsert's row", () => {
    expect(rows([S()])).toEqual({
      rows: [
        { truck_id: "t1", external_vehicle_id: "v1", kind: "trip_end", taken_at: "2026-11-14T14:30:00.000Z", url: "https://example.invalid/still/1.jpg", url_expires_at: "2026-11-15T02:30:00.000Z" },
      ],
      rejected: none,
    });
  });

  it("passes a realistic presigned link (over 1,000 characters, with %2F, = and &) unchanged", () => {
    const url =
      "https://s3.samsara.com/samsara-camera-media/281474977000001/still-1.jpg" +
      "?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAFAKEFAKEFAKE%2F20261114%2Fus-west-2%2Fs3%2Faws4_request" +
      `&X-Amz-Date=20261114T143000Z&X-Amz-Expires=43200&X-Amz-Security-Token=${"FwoGZXIvYXdzEFAKE%2Ftoken%3D".repeat(30)}` +
      `&X-Amz-SignedHeaders=host&X-Amz-Signature=${"0123456789abcdef".repeat(4)}`;
    expect(url.length).toBeGreaterThan(1000);
    expect(url.length).toBeLessThanOrEqual(4096);
    expect(rows([S({ url })])).toEqual({ rows: [expect.objectContaining({ url })], rejected: none });
    expect(rows([S({ url })]).rows[0].url).toBe(url);
  });

  it("accepts the simulator's link marker and nothing but https otherwise", () => {
    expect(rows([S({ url: "sim:camera-still" })]).rows).toHaveLength(1);
    for (const url of ["http://example.invalid/a.jpg", "sim:camera-still-2", "SIM:camera-still", "https://", "https://a b", "https://e.invalid/a\u0000b", "https://e.invalid/\ud800", "https://e.invalid/a\tb", "https://e.invalid/é", "file:///etc/passwd", "javascript:alert(1)", "", `https://e.invalid/${"a".repeat(4100)}`]) {
      expect(rows([S({ url })])).toEqual({ rows: [], rejected: { ...none, invalid: 1 } });
    }
  });

  it("counts an unmatched vehicle, an unreadable or future time, and an expired link", () => {
    expect(rows([S({ externalId: "zz" })])).toEqual({ rows: [], rejected: { ...none, unmatched: 1 } });
    expect(rows([S({ takenAt: "garbage" })]).rejected).toEqual({ ...none, invalid: 1 });
    expect(rows([S({ takenAt: "2026-11-14T14:30:00" })]).rejected).toEqual({ ...none, invalid: 1 });
    expect(rows([S({ urlExpiresAt: "nope" })]).rejected).toEqual({ ...none, invalid: 1 });
    expect(rows([S({ takenAt: new Date(NOW.getTime() + FUTURE_TOLERANCE_MS + 1000).toISOString(), urlExpiresAt: "2026-11-15T02:30:00Z" })])).toEqual({ rows: [], rejected: { ...none, future: 1 } });
    expect(rows([S({ takenAt: new Date(NOW.getTime() + FUTURE_TOLERANCE_MS - 1000).toISOString() })]).rows).toHaveLength(1);
    expect(rows([S({ urlExpiresAt: NOW.toISOString() })])).toEqual({ rows: [], rejected: { ...none, expired: 1 } });
    expect(rows([S({ urlExpiresAt: "2026-11-14T14:59:59Z" })]).rejected).toEqual({ ...none, expired: 1 });
    expect(rows([S({ urlExpiresAt: "2026-11-14T15:00:01Z" })]).rows).toHaveLength(1);
  });

  it("refuses what the database would refuse: an expiry not after the time taken, or over 31 days ahead, an odd kind", () => {
    expect(rows([S({ urlExpiresAt: "2026-11-14T14:30:00Z" })]).rejected).toEqual({ ...none, invalid: 1 });
    expect(rows([S({ urlExpiresAt: "2026-12-20T00:00:00Z" })]).rejected).toEqual({ ...none, invalid: 1 });
    expect(rows([S({ kind: "panic" as "trip_end" })]).rejected).toEqual({ ...none, invalid: 1 });
  });

  it("keeps the latest still of a truck (ties: the later one)", () => {
    const old = S({ kind: "trip_start", takenAt: "2026-11-14T10:00:00Z", url: "https://example.invalid/old.jpg" });
    expect(rows([S(), old]).rows).toEqual([expect.objectContaining({ kind: "trip_end", taken_at: "2026-11-14T14:30:00.000Z" })]);
    expect(rows([old, S()]).rows).toEqual([expect.objectContaining({ kind: "trip_end" })]);
    expect(rows([S({ url: "https://example.invalid/1.jpg" }), S({ url: "https://example.invalid/2.jpg" })]).rows).toEqual([expect.objectContaining({ url: "https://example.invalid/2.jpg" })]);
  });

  it("keeps a requested still (0052) like a trip still, and it wins when it is the latest", () => {
    const asked = S({ kind: "requested", takenAt: "2026-11-14T14:40:00Z", url: "https://example.invalid/asked.jpg" });
    expect(rows([S(), asked]).rows).toEqual([expect.objectContaining({ kind: "requested", taken_at: "2026-11-14T14:40:00.000Z" })]);
  });
});
