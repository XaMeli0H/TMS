import { barFace, barPx, MIN_BAR_PX } from "./bar-face";
import { inWeek, MIN_BAR_DAYS, placeOnWeek, tripSpan, weekPosition } from "./span";
import { plannerWeek } from "./week";

const B = plannerWeek("2026-11-16", "2026-11-18", "America/Chicago").boundaries;
const H = 3_600_000;
/** Chicago wall time of the week 11/16–11/22 (CST, UTC−6). */
const at = (day: number, hour: number) => Date.parse("2026-11-16T06:00:00Z") + day * 24 * H + hour * H;
const iso = (t: number) => new Date(t).toISOString();

describe("tripSpan", () => {
  it("reads both ends", () => {
    expect(tripSpan({ trip_start: iso(at(0, 8)), trip_end: iso(at(1, 14)) })).toEqual({ start: at(0, 8), end: at(1, 14) });
  });

  it("is a point with one end, and puts reversed ends in order", () => {
    expect(tripSpan({ trip_start: iso(at(2, 9)), trip_end: null })).toEqual({ start: at(2, 9), end: at(2, 9) });
    expect(tripSpan({ trip_start: null, trip_end: iso(at(2, 9)) })).toEqual({ start: at(2, 9), end: at(2, 9) });
    expect(tripSpan({ trip_start: iso(at(3, 0)), trip_end: iso(at(2, 0)) })).toEqual({ start: at(2, 0), end: at(3, 0) });
  });

  it("is null without a usable date", () => {
    expect(tripSpan({ trip_start: null, trip_end: null })).toBeNull();
    expect(tripSpan({ trip_start: "soon", trip_end: "" })).toBeNull();
  });
});

describe("inWeek", () => {
  it("takes a span that overlaps the week, not one that only touches it", () => {
    expect(inWeek({ start: at(1, 0), end: at(2, 0) }, B)).toBe(true);
    expect(inWeek({ start: at(-2, 0), end: at(0, 1) }, B)).toBe(true);
    expect(inWeek({ start: at(6, 23), end: at(8, 0) }, B)).toBe(true);
    expect(inWeek({ start: at(-3, 0), end: at(9, 0) }, B)).toBe(true);
    expect(inWeek({ start: at(-2, 0), end: B[0] }, B)).toBe(false);
    expect(inWeek({ start: B[7], end: at(8, 0) }, B)).toBe(false);
  });

  it("takes a point from Monday 00:00 up to, not including, the next Monday", () => {
    expect(inWeek({ start: B[0], end: B[0] }, B)).toBe(true);
    expect(inWeek({ start: B[7] - 1, end: B[7] - 1 }, B)).toBe(true);
    expect(inWeek({ start: B[7], end: B[7] }, B)).toBe(false);
  });
});

describe("weekPosition", () => {
  it("counts days and fractions of a day, clamped to the week", () => {
    expect(weekPosition(B[0], B)).toBe(0);
    expect(weekPosition(at(1, 12), B)).toBe(1.5);
    expect(weekPosition(at(6, 18), B)).toBe(6.75);
    expect(weekPosition(at(-1, 0), B)).toBe(0);
    expect(weekPosition(at(9, 0), B)).toBe(7);
  });

  it("keeps each day its own width on the night the clocks fall back", () => {
    const fall = plannerWeek("2026-10-26", "2026-10-28", "America/Chicago").boundaries;
    // Sunday 11/1 is 25 hours long (midnight CDT is 05:00Z); its noon CST (18:00Z) is 13 of them in.
    const sundayNoonCst = Date.parse("2026-11-01T18:00:00Z");
    expect(weekPosition(sundayNoonCst, fall)).toBeCloseTo(6 + 13 / 25, 10);
    expect(weekPosition(fall[7], fall)).toBe(7);
  });
});

describe("placeOnWeek", () => {
  it("places a trip inside the week", () => {
    expect(placeOnWeek({ start: at(0, 6), end: at(1, 18) }, B)).toEqual({ from: 0.25, to: 1.75, before: false, after: false });
  });

  it("clips a trip that starts before the week or ends after it, and says so", () => {
    expect(placeOnWeek({ start: at(-1, 12), end: at(0, 12) }, B)).toEqual({ from: 0, to: 0.5, before: true, after: false });
    expect(placeOnWeek({ start: at(6, 12), end: at(7, 10) }, B)).toEqual({ from: 6.5, to: 7, before: false, after: true });
    expect(placeOnWeek({ start: at(-2, 0), end: at(9, 0) }, B)).toEqual({ from: 0, to: 7, before: true, after: true });
  });

  it("widens a short bar to the minimum, to the left at the week's end", () => {
    expect(placeOnWeek({ start: at(2, 6), end: at(2, 9) }, B)).toEqual({ from: 2.25, to: 2.25 + MIN_BAR_DAYS, before: false, after: false });
    expect(placeOnWeek({ start: at(2, 6), end: at(2, 6) }, B)?.to).toBe(2.25 + MIN_BAR_DAYS);
    expect(placeOnWeek({ start: at(6, 22), end: at(6, 23) }, B)).toEqual({ from: 7 - MIN_BAR_DAYS, to: 7, before: false, after: false });
  });

  it("a trip that starts in the last hours of the week is drawn whole inside the grid, anchored to its right edge, clickable and numbered (fix wave 1115)", () => {
    const at23 = placeOnWeek({ start: at(6, 23), end: at(8, 10) }, B)!;
    expect(at23).toEqual({ from: 7 - MIN_BAR_DAYS, to: 7, before: false, after: true });
    expect(barPx(at23.to - at23.from)).toBeGreaterThanOrEqual(MIN_BAR_PX);
    expect(barFace("2611-00013", at23.to - at23.from, 1)).toEqual({ mode: "tail", text: "013" });
    const lastMinute = placeOnWeek({ start: at(6, 23.9), end: at(6, 23.95) }, B)!;
    expect(lastMinute.to).toBe(7);
    expect(lastMinute.from).toBe(7 - MIN_BAR_DAYS);
  });

  it("is null off the week", () => {
    expect(placeOnWeek({ start: at(-5, 0), end: at(-4, 0) }, B)).toBeNull();
    expect(placeOnWeek({ start: at(8, 0), end: at(9, 0) }, B)).toBeNull();
  });
});
