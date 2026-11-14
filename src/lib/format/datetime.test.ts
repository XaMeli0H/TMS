import { formatDate, formatDateTime, formatDayTime, formatDuration, formatWindow, todayIn, US_TIMEZONES } from "./datetime";
import { isUsState, US_STATES } from "./us";

describe("todayIn", () => {
  it("contract value: the date in the room's zone, not UTC", () => {
    expect(todayIn("America/Chicago", new Date("2026-11-14T03:30:00Z"))).toBe("2026-11-13");
  });

  it("same instant in another zone", () => {
    expect(todayIn("America/New_York", new Date("2026-11-14T04:30:00Z"))).toBe("2026-11-13");
    expect(todayIn("America/New_York", new Date("2026-11-14T05:30:00Z"))).toBe("2026-11-14");
  });
});

describe("invalid input is explicit", () => {
  it("an unknown zone throws a RangeError naming it", () => {
    expect(() => todayIn("Mars/Olympus")).toThrow(RangeError);
    expect(() => todayIn("Mars/Olympus")).toThrow('Invalid time zone: "Mars/Olympus"');
    expect(() => formatDayTime("2026-11-16T13:00:00Z", "")).toThrow(RangeError);
  });

  it("an invalid date throws a RangeError naming it", () => {
    expect(() => formatDayTime("not a date", "America/Chicago")).toThrow('Invalid date: "not a date"');
    expect(() => formatWindow("2026-11-16T13:00:00Z", "garbage", "America/Chicago")).toThrow(RangeError);
    expect(() => todayIn("America/Chicago", new Date(Number.NaN))).toThrow(RangeError);
  });

  it("formatDuration of a non-finite value is a dash", () => {
    expect(formatDuration(Number.NaN)).toBe("—");
    expect(formatDuration(Number.POSITIVE_INFINITY, { signed: true })).toBe("—");
  });
});

describe("formatDayTime", () => {
  it("weekday and 24-hour time in the zone", () => {
    expect(formatDayTime("2026-11-16T13:00:00Z", "America/Chicago")).toBe("Mon 07:00");
    expect(formatDayTime("2026-11-17T05:30:00Z", "America/Chicago")).toBe("Mon 23:30");
    expect(formatDayTime("2026-11-16T06:00:00Z", "America/Chicago")).toBe("Mon 00:00");
  });
});

describe("formatWindow", () => {
  it("contract value: same day", () => {
    expect(formatWindow("2026-11-16T13:00:00Z", "2026-11-16T20:00:00Z", "America/Los_Angeles")).toBe("Mon 05:00–12:00");
  });

  it("crosses midnight in the zone", () => {
    expect(formatWindow("2026-11-17T04:00:00Z", "2026-11-17T08:00:00Z", "America/Chicago")).toBe("Mon 22:00 – Tue 02:00");
  });

  it("no end: just the start", () => {
    expect(formatWindow("2026-11-16T13:00:00Z", null, "America/Chicago")).toBe("Mon 07:00");
  });
});

describe("formatDuration", () => {
  it("contract values", () => {
    expect(formatDuration(65, { signed: true })).toBe("+1h 05m");
    expect(formatDuration(-20, { signed: true })).toBe("−0h 20m");
    expect(formatDuration(1020, { signed: true })).toBe("+17h 00m");
  });

  it("unsigned", () => {
    expect(formatDuration(65)).toBe("1h 05m");
    expect(formatDuration(0)).toBe("0h 00m");
    expect(formatDuration(-90)).toBe("−1h 30m");
  });

  it("zero signed is positive, fractions round to the minute", () => {
    expect(formatDuration(0, { signed: true })).toBe("+0h 00m");
    expect(formatDuration(59.6)).toBe("1h 00m");
  });
});

describe("US_TIMEZONES", () => {
  it("the seven zones the database accepts, in order", () => {
    expect(US_TIMEZONES.map((z) => z.value)).toEqual([
      "America/New_York",
      "America/Chicago",
      "America/Denver",
      "America/Phoenix",
      "America/Los_Angeles",
      "America/Anchorage",
      "Pacific/Honolulu",
    ]);
    expect(US_TIMEZONES.map((z) => z.label)).toEqual(["Eastern", "Central", "Mountain", "Arizona", "Pacific", "Alaska", "Hawaii"]);
  });

  it("matches the check on organizations.timezone in the baseline migration", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync("supabase/migrations/20261114120000_0001_platform_base.sql", "utf8");
    const m = /timezone in \(([^)]*)\)/.exec(sql);
    expect(m).not.toBeNull();
    const zones = [...m![1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    expect(zones).toEqual(US_TIMEZONES.map((z) => z.value));
  });
});

describe("US_STATES", () => {
  it("50 states and DC, unique codes", () => {
    expect(US_STATES).toHaveLength(51);
    expect(new Set(US_STATES.map((s) => s.code)).size).toBe(51);
    expect(US_STATES.find((s) => s.code === "DC")?.name).toBe("District of Columbia");
  });

  it("isUsState takes exact two-letter codes only", () => {
    expect(isUsState("TX")).toBe(true);
    expect(isUsState("DC")).toBe(true);
    expect(isUsState("tx")).toBe(false);
    expect(isUsState("PR")).toBe(false);
    expect(isUsState("")).toBe(false);
    expect(isUsState("toString")).toBe(false);
  });
});

// ── Phase 1 Task 1: calendar dates ──
describe("formatDate", () => {
  it("a date column is shown as is, whatever the zone", () => {
    expect(formatDate("2027-03-04")).toBe("Mar 4, 2027");
    expect(formatDate("2027-03-04", "Pacific/Honolulu")).toBe("Mar 4, 2027");
  });
  it("a timestamp is shown in the zone", () => {
    expect(formatDate("2026-11-14T03:30:00Z", "America/Chicago")).toBe("Nov 13, 2026");
    expect(() => formatDate("2026-11-14T03:30:00Z")).toThrow(RangeError);
    expect(() => formatDate("2027-02-30")).toThrow(RangeError);
  });
});

describe("formatDateTime", () => {
  it("date and 24-hour time in the zone", () => {
    expect(formatDateTime("2026-11-14T03:30:00Z", "America/Chicago")).toBe("Nov 13, 2026 21:30");
  });
});
