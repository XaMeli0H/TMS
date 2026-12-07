import { homeTimeRefusal, homeTimeText, overlaps, parseHomeTimeForm, tripDays } from "./home-time";

const TZ = "America/Chicago";

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

describe("tripDays", () => {
  it("turns the trip span into its days in the room's zone", () => {
    expect(tripDays({ trip_start: "2026-12-08T14:00:00Z", trip_end: "2026-12-10T05:30:00Z" }, TZ)).toEqual({ from: "2026-12-08", to: "2026-12-09" });
  });
  it("is null without dates", () => {
    expect(tripDays({ trip_start: null, trip_end: null }, TZ)).toBeNull();
  });
});

describe("overlaps", () => {
  it("counts a shared edge day", () => {
    expect(overlaps({ from: "2026-12-08", to: "2026-12-10" }, { from: "2026-12-10", to: "2026-12-12" })).toBe(true);
  });
  it("is false for neighbouring days", () => {
    expect(overlaps({ from: "2026-12-08", to: "2026-12-09" }, { from: "2026-12-10", to: "2026-12-10" })).toBe(false);
  });
});

describe("homeTimeRefusal", () => {
  const periods = [{ starts_on: "2026-12-09", ends_on: "2026-12-11" }];
  it("refuses a trip that touches a period", () => {
    expect(homeTimeRefusal(periods, { from: "2026-12-07", to: "2026-12-09" })).toEqual({ code: "driver_home_time", reason: "on home time" });
  });
  it("passes a trip outside every period, and a load without dates", () => {
    expect(homeTimeRefusal(periods, { from: "2026-12-12", to: "2026-12-13" })).toBeNull();
    expect(homeTimeRefusal(periods, null)).toBeNull();
  });
});

describe("homeTimeText", () => {
  it("reads as a short range, one day as one date", () => {
    expect(homeTimeText({ starts_on: "2026-12-10", ends_on: "2026-12-14" })).toBe("12/10–12/14");
    expect(homeTimeText({ starts_on: "2026-12-10", ends_on: "2026-12-10" })).toBe("12/10");
  });
});

describe("parseHomeTimeForm", () => {
  it("reads a valid period", () => {
    const r = parseHomeTimeForm(form({ driver_id: "d1", starts_on: "2026-12-10", ends_on: "2026-12-14", note: " Family " }));
    expect(r).toEqual({ ok: true, value: { id: null, driverId: "d1", startsOn: "2026-12-10", endsOn: "2026-12-14", note: "Family" } });
  });
  it("refuses reversed dates", () => {
    const r = parseHomeTimeForm(form({ driver_id: "d1", starts_on: "2026-12-14", ends_on: "2026-12-10" }));
    expect(r).toEqual({ ok: false, fieldErrors: { ends_on: "home_time_order" } });
  });
  // Both ends are included (spec: calendar days, both ends): at most 90 days means ends_on - starts_on <= 89,
  // the same rule as the table's check. 2026-01-01..2026-03-31 is 31 + 28 + 31 = 90 days.
  it("refuses a period longer than 90 days, counting both ends", () => {
    expect(parseHomeTimeForm(form({ driver_id: "d1", starts_on: "2026-01-01", ends_on: "2026-04-01" }))).toEqual({ ok: false, fieldErrors: { ends_on: "home_time_too_long" } });
    expect(parseHomeTimeForm(form({ driver_id: "d1", starts_on: "2026-01-01", ends_on: "2026-03-31" })).ok).toBe(true);
  });
  it("requires the driver and both dates", () => {
    const r = parseHomeTimeForm(form({}));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.fieldErrors).toMatchObject({ driver_id: "required", starts_on: "required", ends_on: "required" });
  });
});
