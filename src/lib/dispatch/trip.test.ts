import { estimateStop, type EstimateInput } from "./eta";
import { bufferLabel, restLabel, tripProgress, tripStrip } from "./trip";
import type { DistanceSource } from "./distance";

const NOW = new Date("2026-11-16T15:00:00Z");
const fixed = (mi: number): DistanceSource => ({ miles: () => mi });
const GRV = { lat: 39.8784, lng: -82.8838 };
const PDX = { lat: 45.5152, lng: -122.6784 };
const pos = { lat: 41.8781, lng: -87.6298, located_at: "2026-11-16T14:55:00Z" };
const S = (end: string, o: Partial<EstimateInput["stop"]> = {}): EstimateInput["stop"] => ({
  lat: 39.7684,
  lng: -86.1581,
  appointment_start: "2026-11-16T13:00:00Z",
  appointment_end: end,
  arrived_at: null,
  ...o,
});

const W1 = estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) });
const W2 = estimateStop({ now: NOW, position: pos, driveRemainingMin: 300, stop: S("2026-11-17T12:30:00Z"), distance: fixed(600) });
const W3 = estimateStop({ now: NOW, position: pos, driveRemainingMin: null, stop: S("2026-11-17T03:00:00Z"), distance: fixed(600) });
const W4 = estimateStop({ now: NOW, position: { ...GRV, located_at: "2026-11-16T15:00:00Z" }, driveRemainingMin: 370, stop: { ...S("2026-11-20T03:00:00Z"), ...PDX } });
const LATE = estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-16T14:00:00Z"), distance: fixed(26) });
const ARRIVED = estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-16T14:00:00Z", { arrived_at: "2026-11-16T13:50:00Z" }) });
const NO_POS = estimateStop({ now: NOW, position: null, driveRemainingMin: null, stop: S("2026-11-17T03:00:00Z") });
const NO_POS_LATE = estimateStop({ now: NOW, position: null, driveRemainingMin: null, stop: S("2026-11-16T14:00:00Z") });
const NO_COORDS = estimateStop({ now: NOW, position: pos, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z", { lat: null, lng: null }) });
const STALE = estimateStop({ now: NOW, position: { ...pos, located_at: "2026-11-16T14:18:00Z" }, driveRemainingMin: 660, stop: S("2026-11-17T03:00:00Z") });

// Integration of fix wave W2: a dated time omits the year only in the current year, so the clock is
// frozen (the 2026 expectations would read "…/26" from 2027 on).
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-16T15:00:00Z") });
});
afterAll(() => {
  vi.useRealTimers();
});

describe("restLabel", () => {
  it("names the breaks", () => {
    expect(restLabel(0)).toBe("None");
    expect(restLabel(1)).toBe("One 10-hour break");
    expect(restLabel(4)).toBe("4 10-hour breaks");
  });
});

describe("tripStrip", () => {
  it("W4 in Portland's zone (brief)", () => {
    expect(tripStrip(W4, "America/Los_Angeles")).toEqual({
      target: "Left",
      left: "2,444 mi",
      driving: "44h 26m",
      rest: "4 10-hour breaks",
      etaLabel: "ETA · appointment closes Thu 11/19 7:00 PM",
      etaValue: "Thu 11/19 7:26 PM",
      tone: "warn",
      note: null,
    });
  });
  it("W3 says the clock was assumed", () => {
    expect(tripStrip(W3, "America/Chicago").note).toBe("Driver hours unknown, full clock assumed");
  });
  it("W1 on time, W2 one break", () => {
    expect(tripStrip(W1, "America/Chicago")).toEqual({
      target: "Left",
      left: "600 mi",
      driving: "10h 55m",
      rest: "None",
      etaLabel: "ETA · appointment closes Mon 11/16 9:00 PM",
      etaValue: "Mon 11/16 7:55 PM",
      tone: "ok",
      note: null,
    });
    expect(tripStrip(W2, "America/Chicago")).toMatchObject({ rest: "One 10-hour break", tone: "warn", etaValue: "Tue 11/17 5:55 AM" });
  });
  it("late: the appointment already closed", () => {
    expect(tripStrip(LATE, "America/Chicago")).toMatchObject({ tone: "bad", etaLabel: "ETA · appointment closed Mon 11/16 8:00 AM", etaValue: "Mon 11/16 9:29 AM" });
  });
  it("without an estimate: no numbers, the state in words", () => {
    expect(tripStrip(NO_POS, "America/Chicago")).toEqual({
      target: "Left",
      left: "—",
      driving: "—",
      rest: "—",
      etaLabel: "ETA · appointment closes Mon 11/16 9:00 PM",
      etaValue: null,
      tone: "idle",
      note: "No truck position yet",
    });
    expect(tripStrip(NO_POS_LATE, "America/Chicago")).toMatchObject({ tone: "bad", etaValue: null, etaLabel: "ETA · appointment closed Mon 11/16 8:00 AM" });
    expect(tripStrip(STALE, "America/Chicago")).toMatchObject({ etaValue: null, tone: "idle", note: "Position is 42 min old" });
    expect(tripStrip(NO_COORDS, "America/Chicago")).toMatchObject({ etaValue: null, tone: "idle", note: "This stop has no coordinates, so there is no ETA." });
    expect(tripStrip(ARRIVED, "America/Chicago")).toEqual({ target: "Left", left: "0 mi", driving: "—", rest: "—", etaLabel: "ETA", etaValue: null, tone: "ok", note: "At stop" });
  });
});

describe("tripStrip zone names (R-3)", () => {
  it("with { zone: true } every day-time carries its zone's name; without it none", () => {
    expect(tripStrip(W1, "America/Chicago", { zone: true })).toMatchObject({
      etaLabel: "ETA · appointment closes Mon 11/16 9:00 PM CST",
      etaValue: "Mon 11/16 7:55 PM CST",
    });
    expect(tripStrip(NO_POS, "America/Chicago", { zone: true }).etaLabel).toBe("ETA · appointment closes Mon 11/16 9:00 PM CST");
    expect(tripStrip(W1, "America/Chicago", { zone: false }).etaValue).toBe("Mon 11/16 7:55 PM");
    for (const e of [W1, LATE, NO_POS, ARRIVED]) expect(tripStrip(e, "America/Chicago").etaLabel).not.toMatch(/est\./);
  });
});

describe("bufferLabel", () => {
  it("signed buffer toned by risk", () => {
    expect(bufferLabel(W1)).toEqual({ text: "+1h 05m", tone: "ok", uncertain: false });
    expect(bufferLabel(W2)).toEqual({ text: "+0h 35m", tone: "warn", uncertain: false });
    expect(bufferLabel(W4)).toEqual({ text: "−0h 26m", tone: "warn", uncertain: false });
    expect(bufferLabel(LATE)).toMatchObject({ tone: "bad" });
    expect(bufferLabel(LATE)).toEqual({ text: "−1h 29m", tone: "bad", uncertain: false });
  });
  it("an assumed drive clock is carried as uncertain, it cannot be dropped", () => {
    expect(bufferLabel(W3)).toEqual({ text: "+1h 05m", tone: "ok", uncertain: true });
  });
  it("no live data, at stop", () => {
    expect(bufferLabel(NO_POS)).toEqual({ text: "No live data", tone: "idle", uncertain: false });
    expect(bufferLabel(STALE)).toEqual({ text: "No live data", tone: "idle", uncertain: false });
    expect(bufferLabel(NO_COORDS)).toEqual({ text: "No live data", tone: "idle", uncertain: false });
    expect(bufferLabel(ARRIVED)).toEqual({ text: "At stop", tone: "ok", uncertain: false });
  });
  it("late without data is still late", () => {
    expect(bufferLabel(NO_POS_LATE)).toEqual({ text: "Late · no live data", tone: "bad", uncertain: false });
  });
});

describe("tripProgress", () => {
  it("brief cases", () => {
    expect(tripProgress([GRV, PDX], 1, 912)).toBeCloseTo(0.6268, 3);
    expect(tripProgress([GRV, PDX], 0, 96)).toBe(0);
    expect(tripProgress([GRV, null], 1, 10)).toBe(0);
  });
  it("clamps to the current leg and to 0..1", () => {
    expect(tripProgress([GRV, PDX], 1, 0)).toBe(1);
    expect(tripProgress([GRV, PDX], 1, 99999)).toBe(0);
    expect(tripProgress([GRV, PDX], 2, null)).toBe(1); // every stop departed
  });
  it("without miles left: the progress at the stop just departed", () => {
    const MID = { lat: 41, lng: -100 };
    const total = 1;
    const p = tripProgress([GRV, MID, PDX], 2, null);
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThan(total);
    expect(tripProgress([GRV, MID, PDX], 1, null)).toBe(0);
  });
  it("multi-stop: legs from the first stop to the last", () => {
    const MID = { lat: 41, lng: -100 };
    const d = fixed(100);
    // 2 legs of 100 each; at the second leg with 50 left → (100 + 50) / 200
    expect(tripProgress([GRV, MID, PDX], 2, 50, d)).toBe(0.75);
    expect(tripProgress([GRV, MID, PDX], 1, 50, d)).toBe(0.25);
  });
  it("a current index that is not a whole number gives 0, never NaN", () => {
    for (const k of [0.5, 1.5, Number.NaN, Infinity, -Infinity]) expect(tripProgress([GRV, PDX], k, 10)).toBe(0);
  });
  it("degenerate trips give 0, never NaN", () => {
    expect(tripProgress([], 0, null)).toBe(0);
    expect(tripProgress([GRV], 0, 10)).toBe(0);
    expect(tripProgress([GRV, GRV], 1, 0)).toBe(0);
    expect(tripProgress([GRV, PDX], 1, Number.NaN)).toBe(0);
  });
});

describe("tripStrip with the reader's zone (personal time zone)", () => {
  it("the ETA follows etaTz; the appointment's close stays in the stop's zone", () => {
    const inStop = tripStrip(LATE, "America/Chicago");
    const forReader = tripStrip(LATE, "America/Chicago", { etaTz: "America/New_York" });
    expect(forReader.etaLabel).toBe(inStop.etaLabel);
    expect(forReader.etaLabel).toBe("ETA · appointment closed Mon 11/16 8:00 AM");
    expect(forReader.etaValue).toBe("Mon 11/16 10:29 AM");
    expect(tripStrip(LATE, "America/Chicago", { etaTz: "America/New_York", zone: true })).toMatchObject({ etaLabel: "ETA · appointment closed Mon 11/16 8:00 AM CST", etaValue: "Mon 11/16 10:29 AM EST" });
  });
});
