// Actual miles from odometer readings (spec 2026-12-01, decision 359): pure.
import { ACTUAL_SWEEP_DAYS, actualMiles, ODOMETER_MAX_RATIO, ODOMETER_MIN_RATIO, ODOMETER_WINDOW_MIN, odometerAt, odometerPair, type OdometerReading } from "./actual-miles";

const r = (at: string, miles: number, source: "obd" | "gps" = "obd"): OdometerReading => ({ at, miles, source });

describe("the constants", () => {
  it("are the plan's values", () => {
    expect([ODOMETER_WINDOW_MIN, ODOMETER_MIN_RATIO, ODOMETER_MAX_RATIO, ACTUAL_SWEEP_DAYS]).toEqual([30, 0.5, 3, 7]);
  });
});

describe("actualMiles", () => {
  it("computes loaded and empty", () => {
    expect(actualMiles({ loadedStart: 100_000, loadedEnd: 100_512.34, emptyStart: 99_900, emptyEnd: 100_000, plannedLoaded: 500, plannedEmpty: 90 })).toEqual({ actual_loaded_mi: 512.3, actual_empty_mi: 100 });
  });

  it("rejects negative difference", () => {
    expect(actualMiles({ loadedStart: 100_500, loadedEnd: 100_000, emptyStart: 5, emptyEnd: 5, plannedLoaded: null, plannedEmpty: null })).toEqual({ actual_loaded_mi: null, actual_empty_mi: null });
  });

  it("rejects implausible ratio", () => {
    expect(actualMiles({ loadedStart: 0, loadedEnd: 2000, emptyStart: 0, emptyEnd: 40, plannedLoaded: 500, plannedEmpty: 100 }).actual_loaded_mi).toBeNull();
    expect(actualMiles({ loadedStart: 0, loadedEnd: 200, emptyStart: 0, emptyEnd: 40, plannedLoaded: 500, plannedEmpty: 100 })).toEqual({ actual_loaded_mi: null, actual_empty_mi: null });
    // Without a planned value only the sign and the column's range count.
    expect(actualMiles({ loadedStart: 0, loadedEnd: 2000, emptyStart: null, emptyEnd: null, plannedLoaded: null, plannedEmpty: null }).actual_loaded_mi).toBe(2000);
    expect(actualMiles({ loadedStart: 0, loadedEnd: 10_001, emptyStart: null, emptyEnd: null, plannedLoaded: null, plannedEmpty: null }).actual_loaded_mi).toBeNull();
  });

  it("null empty without previous delivery", () => {
    expect(actualMiles({ loadedStart: 0, loadedEnd: 500, emptyStart: null, emptyEnd: 0, plannedLoaded: 500, plannedEmpty: null }).actual_empty_mi).toBeNull();
  });
});

describe("odometerAt", () => {
  const AT = "2026-11-20T12:00:00Z";
  it("rejects reading outside window", () => {
    expect(odometerAt([r("2026-11-20T11:29:00Z", 1000), r("2026-11-20T12:31:00Z", 1100)], AT)).toBeNull();
    expect(odometerAt([r("2026-11-20T11:31:00Z", 1000)], AT)).toBe(1000);
  });

  it("prefers obd", () => {
    expect(odometerAt([r("2026-11-20T12:00:00Z", 2000, "gps"), r("2026-11-20T12:20:00Z", 1000, "obd")], AT)).toBe(1000);
    expect(odometerAt([r("2026-11-20T12:00:00Z", 2000, "gps"), r("2026-11-20T13:20:00Z", 1000, "obd")], AT)).toBe(2000);
  });

  it("takes the nearest reading of a source", () => {
    expect(odometerAt([r("2026-11-20T11:50:00Z", 990), r("2026-11-20T12:02:00Z", 1001), r("2026-11-20T12:10:00Z", 1010)], AT)).toBe(1001);
    expect(odometerAt([r("2026-11-20T12:00:00Z", 1000, "obd")], AT, ODOMETER_WINDOW_MIN, "gps")).toBeNull();
  });
});

describe("odometerPair", () => {
  it("never mixes OBD and GPS in one difference", () => {
    const readings = [r("2026-11-20T08:00:00Z", 1000, "obd"), r("2026-11-20T08:00:00Z", 5000, "gps"), r("2026-11-20T16:00:00Z", 5400, "gps")];
    expect(odometerPair(readings, "2026-11-20T08:00:00Z", "2026-11-20T16:00:00Z")).toEqual([5000, 5400]);
    readings.push(r("2026-11-20T16:05:00Z", 1420, "obd"));
    expect(odometerPair(readings, "2026-11-20T08:00:00Z", "2026-11-20T16:00:00Z")).toEqual([1000, 1420]);
    expect(odometerPair(readings, "2026-11-20T08:00:00Z", null)).toEqual([null, null]);
  });
});
