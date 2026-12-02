import { estimateStop, isFreeTruck, type EstimateInput, type StopEstimate } from "./eta";
import { tripStrip } from "./trip";
import type { DistanceSource } from "./distance";

const NOW = new Date("2026-11-16T15:00:00Z");
const fixed = (mi: number): DistanceSource => ({ miles: () => mi });
const GRV = { lat: 39.8784, lng: -82.8838 };
const PDX = { lat: 45.5152, lng: -122.6784 };
const pos = { lat: 41.8781, lng: -87.6298, located_at: "2026-11-16T14:55:00Z" };
const S = (end: string | null, o: Partial<EstimateInput["stop"]> = {}): EstimateInput["stop"] => ({
  lat: 39.7684,
  lng: -86.1581,
  appointment_start: "2026-11-16T13:00:00Z",
  appointment_end: end,
  arrived_at: null,
  ...o,
});

describe("estimateStop — worked cases (brief, verbatim)", () => {
  it("W1: 600 mi, full clock → 655 min, no break, +65 on time", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) })).toEqual({
      state: "estimated",
      risk: "on_time",
      milesLeft: 600,
      drivingMin: 655,
      breaks: 0,
      eta: "2026-11-17T01:55:00.000Z",
      windowEnd: "2026-11-17T03:00:00.000Z",
      bufferMin: 65,
      clockKnown: true,
      positionAgeMin: 5,
    });
  });

  it("W2: 5h on the clock → one 10-hour break, +35 at risk", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 300, stop: S("2026-11-17T12:30:00Z"), distance: fixed(600) })).toMatchObject({
      breaks: 1,
      eta: "2026-11-17T11:55:00.000Z",
      bufferMin: 35,
      risk: "at_risk",
    });
  });

  it("W3: no clock known → 660 assumed, marked less certain", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: null, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) })).toMatchObject({
      breaks: 0,
      bufferMin: 65,
      clockKnown: false,
    });
  });

  it("W4: Groveport → Portland on real geometry, 4 breaks, −26 with the window open → at risk", () => {
    expect(
      estimateStop({ now: NOW, position: { ...GRV, located_at: "2026-11-16T15:00:00Z" }, driveRemainingMin: 370, stop: { ...S("2026-11-20T03:00:00Z"), ...PDX } }),
    ).toMatchObject({ milesLeft: 2443.6, drivingMin: 2666, breaks: 4, eta: "2026-11-20T03:26:00.000Z", bufferMin: -26, risk: "at_risk" });
  });
});

describe("estimateStop — boundaries", () => {
  it("driving time equal to the clock needs no break", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 655, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) })).toMatchObject({ breaks: 0 });
  });
  it("one minute of driving over the clock needs a break", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 654, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) })).toMatchObject({ breaks: 1 });
  });
  it("a clock of zero: a break before any driving", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 0, stop: S("2026-11-17T12:00:00Z"), distance: fixed(600) })).toMatchObject({ breaks: 1, bufferMin: 5 });
  });
  it("exactly 60 minutes of buffer is on time (60 is not under 60), 59 is at risk", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T02:55:00Z"), distance: fixed(600) })).toMatchObject({ bufferMin: 60, risk: "on_time" });
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T02:54:00Z"), distance: fixed(600) })).toMatchObject({ bufferMin: 59, risk: "at_risk" });
  });
  it("zero miles left: ETA is now, buffer is the time to the window end, no break even on a zero clock", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 0, stop: S("2026-11-16T16:00:00Z"), distance: fixed(0) })).toEqual({
      state: "estimated",
      risk: "on_time",
      milesLeft: 0,
      drivingMin: 0,
      breaks: 0,
      eta: "2026-11-16T15:00:00.000Z",
      windowEnd: "2026-11-16T16:00:00.000Z",
      bufferMin: 60,
      clockKnown: true,
      positionAgeMin: 5,
    });
  });
  it("a window that closes exactly now is late", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-16T15:00:00Z"), distance: fixed(0) })).toMatchObject({ risk: "late", bufferMin: 0 });
    expect(estimateStop({ now: NOW, position: null, driveRemainingMin: null, stop: S("2026-11-16T15:00:00Z") })).toMatchObject({ state: "no_position", risk: "late" });
  });
  it("a window that closes one minute from now is still open (at risk, not late)", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-16T15:01:00Z"), distance: fixed(0) })).toMatchObject({ risk: "at_risk", bufferMin: 1 });
  });
  it("seconds of now round the ETA up, never down (review round 1: only pessimistic rounding)", () => {
    expect(
      estimateStop({ now: new Date("2026-11-16T15:00:42Z"), position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) }),
    ).toMatchObject({ eta: "2026-11-17T01:56:00.000Z", bufferMin: 64 });
  });
  it("reviewer's probe: 15:00:59, 550.4 mi, window 02:00Z → 58 at risk, not 60 on time", () => {
    // 550.4 × 60 / 55 = 600.436 → 601 min; 15:00:59 + 601 min = 01:01:59 → 01:02; 02:00 − 01:02 = 58 (truth ≈ 58.6)
    expect(
      estimateStop({ now: new Date("2026-11-16T15:00:59Z"), position: pos, driveRemainingMin: 660, stop: S("2026-11-17T02:00:00Z"), distance: fixed(550.4) }),
    ).toMatchObject({ drivingMin: 601, eta: "2026-11-17T01:02:00.000Z", bufferMin: 58, risk: "at_risk" });
  });
  it("driving minutes round up: 26 mi is 28.36 min → 29", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(26) })).toMatchObject({ drivingMin: 29 });
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(55) })).toMatchObject({ drivingMin: 60 });
  });
  it("float noise does not add a minute: 35 × 55 / 60 mi is 35.00000000000001 min in floating point → 35", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed((35 * 55) / 60) })).toMatchObject({ drivingMin: 35 });
  });
  it("break boundaries at multiples of the 660-minute clock", () => {
    // miles = D × 55 / 60 gives exactly D minutes of driving
    const at = (clock: number, D: number) =>
      estimateStop({ now: NOW, position: pos, driveRemainingMin: clock, stop: S("2026-11-20T03:00:00Z"), distance: fixed((D * 55) / 60) });
    expect(at(300, 960)).toMatchObject({ drivingMin: 960, breaks: 1 });
    expect(at(300, 961)).toMatchObject({ drivingMin: 961, breaks: 2 });
    expect(at(0, 1980)).toMatchObject({ drivingMin: 1980, breaks: 3 });
    expect(at(0, 1981)).toMatchObject({ drivingMin: 1981, breaks: 4 });
    expect(at(0, 660)).toMatchObject({ drivingMin: 660, breaks: 1 });
    expect(at(0, 661)).toMatchObject({ drivingMin: 661, breaks: 2 });
    expect(at(660, 1320)).toMatchObject({ drivingMin: 1320, breaks: 1 });
    expect(at(660, 1321)).toMatchObject({ drivingMin: 1321, breaks: 2 });
  });
  it("without an appointment end the window ends at the appointment start", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S(null, { appointment_start: "2026-11-17T03:00:00Z" }), distance: fixed(600) })).toMatchObject({
      windowEnd: "2026-11-17T03:00:00.000Z",
      bufferMin: 65,
    });
  });
});

describe("estimateStop — late: window closed, no arrival, with or without data", () => {
  it("with a position", () => {
    // brief said −88 with 26 mi → 28 min; review round 1 rounds driving up: 29 min → ETA 15:29 → −89
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-16T14:00:00Z"), distance: fixed(26) })).toMatchObject({ risk: "late", drivingMin: 29, bufferMin: -89 });
  });
  it("without a position", () => {
    expect(estimateStop({ now: NOW, position: null, driveRemainingMin: null, stop: S("2026-11-16T14:00:00Z") })).toEqual({
      state: "no_position",
      risk: "late",
      windowEnd: "2026-11-16T14:00:00.000Z",
    });
  });
  it("without stop coordinates", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-16T14:00:00Z", { lat: null, lng: null }) })).toEqual({
      state: "no_coordinates",
      risk: "late",
      windowEnd: "2026-11-16T14:00:00.000Z",
    });
  });
  it("with a stale position", () => {
    expect(estimateStop({ now: NOW, position: { ...pos, located_at: "2026-11-16T13:00:00Z" }, driveRemainingMin: 660, stop: S("2026-11-16T14:00:00Z") })).toEqual({
      state: "stale_position",
      risk: "late",
      ageMin: 120,
      windowEnd: "2026-11-16T14:00:00.000Z",
    });
  });
  it("an arrival wins over a closed window", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-16T14:00:00Z", { arrived_at: "2026-11-16T13:50:00Z" }) })).toEqual({
      state: "arrived",
      risk: "on_time",
    });
  });
});

describe("estimateStop — an FCFS stop without a close time (group 3, point 5)", () => {
  it("is on time until the end of the opening's local day, not late from its opening", () => {
    // Opens 7:00 AM Chicago (13:00Z); without a close time the deadline is 11:59:59.999 PM local.
    const fcfs = S(null, { fcfs: true, timezone: "America/Chicago" });
    expect(estimateStop({ now: NOW, position: null, driveRemainingMin: null, stop: fcfs })).toEqual({
      state: "no_position",
      risk: "unknown",
      windowEnd: "2026-11-17T05:59:59.999Z",
    });
    expect(estimateStop({ now: NOW, position: null, driveRemainingMin: null, stop: S(null) })).toMatchObject({ risk: "late" });
  });
});

describe("estimateStop — explicit states", () => {
  it("stop without coordinates (both or either)", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z", { lat: null, lng: null }) })).toMatchObject({ state: "no_coordinates", risk: "unknown" });
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z", { lng: null }) })).toMatchObject({ state: "no_coordinates" });
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z", { lat: Number.NaN }) })).toMatchObject({ state: "no_coordinates" });
  });
  it("no position, window open → unknown", () => {
    expect(estimateStop({ now: NOW, position: null, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z") })).toEqual({
      state: "no_position",
      risk: "unknown",
      windowEnd: "2026-11-17T03:00:00.000Z",
    });
  });
  it("a position 31 minutes old is stale; exactly 30 is fresh", () => {
    expect(estimateStop({ now: NOW, position: { ...pos, located_at: "2026-11-16T14:29:00Z" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z") })).toMatchObject({
      state: "stale_position",
      ageMin: 31,
      risk: "unknown",
    });
    expect(estimateStop({ now: NOW, position: { ...pos, located_at: "2026-11-16T14:30:00Z" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) }).state).toBe("estimated");
  });
  it("positionAgeMin travels with the estimate", () => {
    expect(estimateStop({ now: NOW, position: { ...pos, located_at: "2026-11-16T14:31:00Z" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) })).toMatchObject({
      state: "estimated",
      positionAgeMin: 29,
    });
    expect(estimateStop({ now: NOW, position: { ...pos, located_at: "2026-11-16T14:30:00Z" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) })).toMatchObject({
      positionAgeMin: 30,
    });
  });
  it("a fix up to 5 minutes in the future counts as age 0; further ahead it is no usable position", () => {
    expect(estimateStop({ now: NOW, position: { ...pos, located_at: "2026-11-16T15:05:00Z" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) })).toMatchObject({
      state: "estimated",
      positionAgeMin: 0,
    });
    expect(estimateStop({ now: NOW, position: { ...pos, located_at: "2026-11-16T15:05:01Z" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) })).toEqual({
      state: "no_position",
      risk: "unknown",
      windowEnd: "2026-11-17T03:00:00.000Z",
    });
    // the brief's "future fix = age 0" case (15:20, 20 min ahead) is no usable position since review round 1
    expect(estimateStop({ now: NOW, position: { ...pos, located_at: "2026-11-16T15:20:00Z" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) }).state).toBe("no_position");
  });
  it("a fix at exactly 0,0 is a device without a GPS lock: no usable position", () => {
    expect(estimateStop({ now: NOW, position: { lat: 0, lng: 0, located_at: "2026-11-16T14:59:00Z" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) })).toEqual({
      state: "no_position",
      risk: "unknown",
      windowEnd: "2026-11-17T03:00:00.000Z",
    });
    expect(estimateStop({ now: NOW, position: { lat: 0, lng: 0, located_at: "2026-11-16T14:59:00Z" }, driveRemainingMin: 660, stop: S("2026-11-16T14:00:00Z") })).toMatchObject({ state: "no_position", risk: "late" });
    // only the exact pair: a real point on the equator or the prime meridian is fine
    expect(estimateStop({ now: NOW, position: { lat: 0, lng: 0.0001, located_at: "2026-11-16T14:59:00Z" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) }).state).toBe("estimated");
  });
  it("a fix far in the future (clock skew) is no usable position, not a fresh one", () => {
    expect(
      estimateStop({ now: NOW, position: { ...pos, located_at: "2026-11-16T16:00:00Z" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) }),
    ).toMatchObject({ state: "no_position" });
  });
  it("30 minutes and 59 seconds is still age 30 (floor), so fresh", () => {
    expect(
      estimateStop({ now: NOW, position: { ...pos, located_at: "2026-11-16T14:29:01Z" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) }).state,
    ).toBe("estimated");
  });
  it("a position without a readable time or with impossible coordinates is no position", () => {
    expect(estimateStop({ now: NOW, position: { ...pos, located_at: "not a time" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z") })).toMatchObject({ state: "no_position" });
    expect(estimateStop({ now: NOW, position: { ...pos, lat: Number.NaN }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z") })).toMatchObject({ state: "no_position" });
    expect(estimateStop({ now: NOW, position: { ...pos, lng: 200 }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z") })).toMatchObject({ state: "no_position" });
  });
  it("default distance is the straight line × 1.2", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z") })).toMatchObject({ milesLeft: 197.8, drivingMin: 216 });
  });
  it("a clock that is not a finite number counts as unknown; a negative one as zero", () => {
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: Number.NaN, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) })).toMatchObject({ breaks: 0, clockKnown: false });
    expect(estimateStop({ now: NOW, position: pos, driveRemainingMin: -5, stop: S("2026-11-17T12:00:00Z"), distance: fixed(600) })).toMatchObject({ breaks: 1, clockKnown: true });
  });
  it("refuses a broken distance source instead of returning a number", () => {
    expect(() => estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(Number.NaN) })).toThrow(RangeError);
    expect(() => estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(-1) })).toThrow(RangeError);
    expect(() => estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(Infinity) })).toThrow(RangeError);
  });
  it("refuses an invalid now or appointment", () => {
    expect(() => estimateStop({ now: new Date("x"), position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z") })).toThrow(RangeError);
    expect(() => estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("soon") })).toThrow(RangeError);
  });
});

describe("estimateStop — daylight saving (UTC arithmetic, zone only for display)", () => {
  // Integration of fix wave W2: the labels omit the year only in the current year; frozen in 2026.
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-16T15:00:00Z") });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("fall back 2026-11-01 in Chicago — 180 min of driving across the change", () => {
    const dst = estimateStop({
      now: new Date("2026-11-01T05:30:00Z"),
      position: { ...pos, located_at: "2026-11-01T05:30:00Z" },
      driveRemainingMin: 660,
      stop: S("2026-11-01T09:00:00Z"),
      distance: fixed(165),
    });
    expect(dst).toMatchObject({ eta: "2026-11-01T08:30:00.000Z", bufferMin: 30 });
    expect(tripStrip(dst, "America/Chicago").etaValue).toBe("Sun 11/1 2:30 AM");
  });
  it("spring forward 2026-03-08 in Chicago — 180 min of driving across the change", () => {
    // 00:30 CST (06:30Z) + 3 h = 09:30Z = 04:30 CDT: the wall clock shows 4 h, the truck drives 3.
    const dst = estimateStop({
      now: new Date("2026-03-08T06:30:00Z"),
      position: { ...pos, located_at: "2026-03-08T06:30:00Z" },
      driveRemainingMin: 660,
      stop: S("2026-03-08T10:00:00Z", { appointment_start: "2026-03-08T09:00:00Z" }),
      distance: fixed(165),
    });
    expect(dst).toMatchObject({ drivingMin: 180, eta: "2026-03-08T09:30:00.000Z", bufferMin: 30, risk: "at_risk" });
    expect(tripStrip(dst, "America/Chicago").etaValue).toBe("Sun 3/8 4:30 AM");
    expect(tripStrip(dst, "America/Chicago").etaLabel).toBe("ETA · appointment closes Sun 3/8 5:00 AM");
  });
});

describe("isFreeTruck (spec 10а.5)", () => {
  it("active, with a driver, without an active load", () => {
    expect(isFreeTruck({ truck_status: "active", driver_id: "d", active_load_id: null })).toBe(true);
    expect(isFreeTruck({ truck_status: "needs_repair", driver_id: "d", active_load_id: null })).toBe(false);
    expect(isFreeTruck({ truck_status: "active", driver_id: null, active_load_id: null })).toBe(false);
    expect(isFreeTruck({ truck_status: "active", driver_id: "d", active_load_id: "l" })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Property checks with a small deterministic generator (mulberry32).

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const MIN = 60_000;
const RUNS = 500;

type Case = { now: Date; miles: number; clock: number | null; windowEnd: Date };
function genCase(r: () => number, wholeMinutes: boolean): Case {
  const base = Date.UTC(2026, 0, 1) + Math.floor(r() * 365 * 24 * 60) * MIN;
  const now = new Date(wholeMinutes ? base : base + Math.floor(r() * 60_000));
  const clock = r() < 0.15 ? null : Math.floor(r() * 661); // 0 … 660 or unknown
  // A third of the cases sit on a break boundary: driving = clock + k·660 + {−1, 0, +1}
  // (miles = D × 55 / 60 gives exactly D minutes); the rest are random miles.
  let miles = Math.round(r() * 30000) / 10; // 0 … 3000 mi
  if (r() < 0.35) {
    const D = Math.max(0, (clock ?? 660) + Math.floor(r() * 5) * 660 + (Math.floor(r() * 3) - 1));
    miles = (D * 55) / 60;
  }
  const windowEnd = new Date(base + Math.floor((r() * 6000 - 600) * 1) * MIN + (wholeMinutes ? 0 : Math.floor(r() * 60) * 1000));
  return { now, miles, clock, windowEnd };
}
function run(c: Case, over: Partial<Case> = {}): Extract<StopEstimate, { state: "estimated" }> {
  const k = { ...c, ...over };
  const e = estimateStop({
    now: k.now,
    position: { lat: 41, lng: -87, located_at: k.now.toISOString() },
    driveRemainingMin: k.clock,
    stop: { lat: 39, lng: -86, appointment_start: k.windowEnd.toISOString(), appointment_end: null, arrived_at: null },
    distance: fixed(k.miles),
  });
  if (e.state !== "estimated") throw new Error(`expected an estimate, got ${e.state}`);
  return e;
}
const finite = (e: Extract<StopEstimate, { state: "estimated" }>) =>
  [e.milesLeft, e.drivingMin, e.breaks, e.bufferMin].every(Number.isFinite) && e.milesLeft >= 0 && e.drivingMin >= 0 && e.breaks >= 0;

describe("estimateStop — properties", () => {
  it("never NaN/Infinity/negative distance; ETA never earlier than now", () => {
    const r = rng(1);
    for (let i = 0; i < RUNS; i++) {
      const c = genCase(r, i % 2 === 0);
      const e = run(c);
      expect(finite(e)).toBe(true);
      expect(Date.parse(e.eta)).toBeGreaterThanOrEqual(c.now.getTime());
      expect(Date.parse(e.eta) % MIN).toBe(0);
    }
  });

  it("errs only on the pessimistic side: the buffer never exceeds the exact one", () => {
    const r = rng(8);
    for (let i = 0; i < RUNS; i++) {
      const c = genCase(r, false);
      const e = run(c);
      const exactMin = (c.miles * 60) / 55; // unrounded driving minutes
      expect(e.drivingMin).toBeGreaterThanOrEqual(exactMin - 1e-6);
      expect(e.drivingMin).toBeLessThan(exactMin + 1);
      const exactEta = c.now.getTime() + (exactMin + e.breaks * 600) * MIN;
      expect(Date.parse(e.eta)).toBeGreaterThanOrEqual(exactEta - 1);
      expect(e.bufferMin * MIN).toBeLessThanOrEqual(c.windowEnd.getTime() - exactEta + 1);
    }
  });

  it("more miles never yields an earlier ETA", () => {
    const r = rng(2);
    for (let i = 0; i < RUNS; i++) {
      const c = genCase(r, false);
      const more = c.miles + Math.round(r() * 5000) / 10;
      expect(Date.parse(run(c, { miles: more }).eta)).toBeGreaterThanOrEqual(Date.parse(run(c).eta));
    }
  });

  it("a smaller remaining drive clock never yields an earlier ETA", () => {
    const r = rng(3);
    for (let i = 0; i < RUNS; i++) {
      const c = genCase(r, false);
      const clock = Math.floor(r() * 661);
      const smaller = Math.floor(r() * (clock + 1));
      expect(Date.parse(run(c, { clock: smaller }).eta)).toBeGreaterThanOrEqual(Date.parse(run(c, { clock }).eta));
      // unknown clock = full clock: never later than any known clock
      expect(Date.parse(run(c, { clock: null }).eta)).toBeLessThanOrEqual(Date.parse(run(c, { clock }).eta));
    }
  });

  it("buffer plus ETA equals the window end (exact for whole-minute windows, floor otherwise)", () => {
    const r = rng(4);
    for (let i = 0; i < RUNS; i++) {
      const whole = i % 2 === 0;
      const c = genCase(r, whole);
      const e = run(c);
      const back = Date.parse(e.eta) + e.bufferMin * MIN;
      if (whole) expect(back).toBe(c.windowEnd.getTime());
      else {
        expect(back).toBeLessThanOrEqual(c.windowEnd.getTime());
        expect(back + MIN).toBeGreaterThan(c.windowEnd.getTime());
      }
      expect(e.windowEnd).toBe(c.windowEnd.toISOString());
    }
  });

  it("classification is monotonic in the buffer: a later window end never makes the risk worse", () => {
    const rank = { late: 0, at_risk: 1, on_time: 2 } as const;
    const r = rng(5);
    const seen = new Set<string>();
    let maxBreaks = 0;
    for (let i = 0; i < RUNS; i++) {
      const c = genCase(r, i % 2 === 0);
      const later = new Date(c.windowEnd.getTime() + Math.floor(r() * 600) * MIN);
      const a = run(c);
      const b = run(c, { windowEnd: later });
      seen.add(a.risk);
      maxBreaks = Math.max(maxBreaks, a.breaks);
      expect(b.bufferMin).toBeGreaterThanOrEqual(a.bufferMin);
      expect(rank[b.risk as keyof typeof rank]).toBeGreaterThanOrEqual(rank[a.risk as keyof typeof rank]);
      // and the rule itself
      if (c.windowEnd.getTime() <= c.now.getTime()) expect(a.risk).toBe("late");
      else expect(a.risk).toBe(a.bufferMin < 60 ? "at_risk" : "on_time");
      if (a.risk === "late") expect(a.bufferMin).toBeLessThanOrEqual(0);
    }
    // the generator is not vacuous: every class and multi-break trips occur
    expect([...seen].sort()).toEqual(["at_risk", "late", "on_time"]);
    expect(maxBreaks).toBeGreaterThanOrEqual(3);
  });

  it("breaks are exactly the 10-hour rests the 11-hour clock forces", () => {
    const r = rng(6);
    let boundary = 0;
    for (let i = 0; i < RUNS; i++) {
      const c = genCase(r, true);
      const e = run(c);
      const clock = c.clock ?? 660;
      // after `breaks` resets the driver can cover clock + breaks × 660, and one fewer would not do
      expect(clock + e.breaks * 660).toBeGreaterThanOrEqual(e.drivingMin);
      if (e.breaks > 0) expect(clock + (e.breaks - 1) * 660).toBeLessThan(e.drivingMin);
      expect(Date.parse(e.eta)).toBe(c.now.getTime() + (e.drivingMin + e.breaks * 600) * MIN);
      if (e.drivingMin > clock && (e.drivingMin - clock) % 660 === 0) boundary++;
    }
    // the generator really hits exact multiples, where floor(…)+1 and ceil(…) differ
    expect(boundary).toBeGreaterThan(10);
  });
});
