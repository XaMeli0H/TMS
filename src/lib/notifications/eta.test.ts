import { describe, expect, it } from "vitest";
import { lateRisk, needsEtaCall, type EtaStop } from "./eta";

const NOW = new Date("2026-12-04T15:00:00Z"); // 9:00 AM in Chicago
const min = (m: number) => new Date(NOW.getTime() + m * 60_000).toISOString();

// Dallas, TX; window 10:00 AM–noon Chicago time.
const stop = (o: Partial<EtaStop> = {}): EtaStop => ({
  type: "delivery",
  appointment_start: min(60),
  appointment_end: min(180),
  fcfs: false,
  tz: "America/Chicago",
  lat: 32.7767,
  lng: -96.797,
  ...o,
});
const fresh = (o: Partial<{ lat: number; lng: number; recorded_at: string }> = {}) => ({ lat: 32.9, lng: -96.9, recorded_at: min(-5), ...o });

describe("lateRisk", () => {
  it("is on time when the road ETA is 30 minutes before the close", () => {
    const r = lateRisk(stop(), fresh(), { seconds: 150 * 60 }, NOW);
    expect(r).toEqual({ late: false, how: "eta", text: "ETA 11:30 AM by road" });
  });

  it("is late when the road ETA is 29 minutes before the close", () => {
    const r = lateRisk(stop(), fresh(), { seconds: 151 * 60 }, NOW);
    expect(r).toEqual({ late: true, how: "eta", text: "ETA 11:31 AM by road" });
  });

  it("eta fallback: no position uses the time rule and says so", () => {
    expect(lateRisk(stop({ appointment_start: min(-10) }), null, null, NOW)).toEqual({ late: true, how: "time", text: "no truck position" });
    expect(lateRisk(stop(), null, null, NOW)).toEqual({ late: false, how: "time", text: "no truck position" });
  });

  it("eta fallback: a road ETA is ignored without a fresh position", () => {
    const stale = fresh({ recorded_at: min(-16) });
    expect(lateRisk(stop({ appointment_start: min(-10) }), stale, { seconds: 60 }, NOW)).toEqual({ late: true, how: "time", text: "no truck position" });
  });

  it("eta fallback: Apple refused and the straight line does not decide it uses the time rule", () => {
    const mid = fresh({ lat: 33.2, lng: -97.1 }); // ~35 mi out
    expect(lateRisk(stop(), mid, null, NOW)).toEqual({ late: false, how: "time", text: "no road ETA" });
    expect(lateRisk(stop({ appointment_start: min(-10) }), mid, null, NOW)).toEqual({ late: true, how: "time", text: "no road ETA" });
  });

  it("a truck plainly close enough is on time without asking Apple, even after the window opened", () => {
    const r = lateRisk(stop({ appointment_start: min(-10), appointment_end: min(11 * 60) }), fresh({ lat: 32.78, lng: -96.8 }), null, NOW);
    expect(r).toEqual({ late: false, how: "eta", text: "on time by distance" });
  });

  it("an FCFS stop is not late just because it opened", () => {
    const s = stop({ fcfs: true, appointment_start: min(-60), appointment_end: min(60) });
    expect(lateRisk(s, null, null, NOW).late).toBe(false);
    expect(lateRisk({ ...s, appointment_end: min(30) }, null, null, NOW).late).toBe(true);
  });

  it("an undispatched pickup is late 2 hours before its window opens", () => {
    const s = stop({ type: "pickup", appointment_start: min(119), appointment_end: min(240), notDispatched: true });
    expect(lateRisk(s, null, null, NOW).late).toBe(true);
    expect(lateRisk({ ...s, appointment_start: min(121) }, null, null, NOW).late).toBe(false);
    expect(lateRisk({ ...s, notDispatched: false }, null, null, NOW).late).toBe(false);
  });

  it("a truck too far away by straight line is late without asking Apple", () => {
    const far = fresh({ lat: 40.7128, lng: -74.006 }); // New York, ~1,370 mi
    const r = lateRisk(stop(), far, null, NOW);
    expect(r.late).toBe(true);
    expect(r.how).toBe("eta");
    expect(r.text).toMatch(/^ETA .+ at best$/);
  });

  it("reads the FCFS close as the end of the opening day", () => {
    const s = stop({ fcfs: true, appointment_start: min(-60), appointment_end: null });
    // Closes at local midnight: a road ETA of 3 hours is well inside.
    expect(lateRisk(s, fresh(), { seconds: 3 * 3600 }, NOW).late).toBe(false);
  });
});

describe("needsEtaCall", () => {
  const near = fresh({ lat: 33.2, lng: -97.1 }); // ~35 mi out: not decisive for a 3-hour window
  it("asks with a fresh position and no earlier call", () => {
    expect(needsEtaCall(stop(), near, null, NOW)).toBe(true);
  });
  it("asks at most once per stop per 10 minutes", () => {
    expect(needsEtaCall(stop(), near, min(-9), NOW)).toBe(false);
    expect(needsEtaCall(stop(), near, min(-10), NOW)).toBe(true);
  });
  it("does not ask without a fresh position or stop coordinates", () => {
    expect(needsEtaCall(stop(), null, null, NOW)).toBe(false);
    expect(needsEtaCall(stop(), { ...near, recorded_at: min(-16) }, null, NOW)).toBe(false);
    expect(needsEtaCall(stop({ lat: null, lng: null }), near, null, NOW)).toBe(false);
  });
  it("does not ask when the straight line already decides it", () => {
    expect(needsEtaCall(stop(), fresh({ lat: 40.7128, lng: -74.006 }), null, NOW)).toBe(false); // plainly late
    expect(needsEtaCall(stop({ appointment_end: min(11 * 60) }), fresh({ lat: 32.78, lng: -96.8 }), null, NOW)).toBe(false); // plainly on time
  });
  it("does not ask for a window that closes more than 12 hours out", () => {
    expect(needsEtaCall(stop({ appointment_end: min(12 * 60 + 1) }), near, null, NOW)).toBe(false);
  });
});
