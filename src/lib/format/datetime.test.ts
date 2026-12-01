import { formatCsvDateTime, sameClock, formatDate, formatDateTime, formatDayTime, formatDuration, formatTime, formatWindow, todayIn, US_TIMEZONES, utcToZonedLocal, zonedTimeToUtc } from "./datetime";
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

// "Now" for the tests below: Saturday 14 November 2026, midday in Chicago.
const NOW = new Date("2026-11-14T18:00:00Z");

describe("formatDayTime", () => {
  it("weekday, month/day and 24-hour time in the zone", () => {
    expect(formatDayTime("2026-11-16T13:00:00Z", "America/Chicago", NOW)).toBe("Mon 11/16 7:00 AM");
    expect(formatDayTime("2026-11-17T05:30:00Z", "America/Chicago", NOW)).toBe("Mon 11/16 11:30 PM");
    expect(formatDayTime("2026-11-16T06:00:00Z", "America/Chicago", NOW)).toBe("Mon 11/16 12:00 AM");
  });

  it("two Tuesdays a month apart read differently (the old format printed both as \"Tue 09:00\")", () => {
    expect(formatDayTime("2026-10-20T14:00:00Z", "America/Chicago", NOW)).toBe("Tue 10/20 9:00 AM");
    expect(formatDayTime("2026-11-17T15:00:00Z", "America/Chicago", NOW)).toBe("Tue 11/17 9:00 AM");
  });

  it("the year is added when it is not the current year in that zone", () => {
    expect(formatDayTime("2025-11-18T15:00:00Z", "America/Chicago", NOW)).toBe("Tue 11/18/25 9:00 AM");
    expect(formatDayTime("2027-01-05T15:00:00Z", "America/Chicago", NOW)).toBe("Tue 1/5/27 9:00 AM");
  });

  it("year boundary west of UTC: the zone's year decides, for the time and for now", () => {
    // 03:00 UTC on 1 January 2027 is 21:00 on 31 December 2026 in Chicago.
    const newYearsEveLocal = "2027-01-01T03:00:00Z";
    // Now = 20:00 on 31 December in Chicago (already 2027 in UTC at 02:00Z the next day).
    expect(formatDayTime(newYearsEveLocal, "America/Chicago", new Date("2027-01-01T02:00:00Z"))).toBe("Thu 12/31 9:00 PM");
    // Now = 01:00 on 1 January 2027 in Chicago: the evening before is last year.
    expect(formatDayTime(newYearsEveLocal, "America/Chicago", new Date("2027-01-01T07:00:00Z"))).toBe("Thu 12/31/26 9:00 PM");
    // The same instant in New York is already 2027 there.
    expect(formatDayTime(newYearsEveLocal, "America/New_York", new Date("2027-01-01T07:00:00Z"))).toBe("Thu 12/31/26 10:00 PM");
    expect(formatDayTime("2027-01-01T05:30:00Z", "America/New_York", new Date("2027-01-01T07:00:00Z"))).toBe("Fri 1/1 12:30 AM");
  });

  it("daylight-saving nights: the repeated hour and the skipped hour", () => {
    // Fall back, 1 November 2026 in Chicago: 01:30 happens twice (CDT, then CST).
    expect(formatDayTime("2026-11-01T06:30:00Z", "America/Chicago", NOW)).toBe("Sun 11/1 1:30 AM");
    expect(formatDayTime("2026-11-01T07:30:00Z", "America/Chicago", NOW)).toBe("Sun 11/1 1:30 AM");
    // Spring forward, 14 March 2027: 01:59 CST is followed by 03:00 CDT.
    const spring = new Date("2027-03-01T12:00:00Z");
    expect(formatDayTime("2027-03-14T07:59:00Z", "America/Chicago", spring)).toBe("Sun 3/14 1:59 AM");
    expect(formatDayTime("2027-03-14T08:00:00Z", "America/Chicago", spring)).toBe("Sun 3/14 3:00 AM");
    // Arizona keeps standard time all year.
    expect(formatDayTime("2027-03-14T08:00:00Z", "America/Phoenix", spring)).toBe("Sun 3/14 1:00 AM");
  });
});

describe("formatTime", () => {
  it("24-hour time in the zone", () => {
    expect(formatTime("2026-11-16T13:00:00Z", "America/Chicago")).toBe("7:00 AM");
    expect(formatTime("2026-11-16T13:00:00Z", "America/Los_Angeles")).toBe("5:00 AM");
  });
});

describe("formatWindow", () => {
  it("contract value: same day", () => {
    expect(formatWindow("2026-11-16T13:00:00Z", "2026-11-16T20:00:00Z", "America/Los_Angeles", NOW)).toBe("Mon 11/16 5:00 AM–12:00 PM");
  });

  it("crosses midnight in the zone", () => {
    expect(formatWindow("2026-11-17T04:00:00Z", "2026-11-17T08:00:00Z", "America/Chicago", NOW)).toBe("Mon 11/16 10:00 PM – Tue 11/17 2:00 AM");
  });

  it("no end: just the start", () => {
    expect(formatWindow("2026-11-16T13:00:00Z", null, "America/Chicago", NOW)).toBe("Mon 11/16 7:00 AM");
  });

  it("each end carries its own year when it is not this year", () => {
    const now = new Date("2026-12-31T18:00:00Z");
    expect(formatWindow("2027-01-01T04:00:00Z", "2027-01-01T08:00:00Z", "America/Chicago", now)).toBe("Thu 12/31 10:00 PM – Fri 1/1/27 2:00 AM");
    expect(formatWindow("2025-06-02T13:00:00Z", "2025-06-02T20:00:00Z", "America/Chicago", now)).toBe("Mon 6/2/25 8:00 AM–3:00 PM");
  });
});

describe("zone labels (exploratory fix A2-1)", () => {
  it("formatDayTime with { zone: true } adds the zone's short name at that instant, after the time", () => {
    // Winter and summer in one zone: standard and daylight names.
    expect(formatDayTime("2026-11-14T23:54:00Z", "America/Los_Angeles", NOW, { zone: true })).toBe("Sat 11/14 3:54 PM PST");
    expect(formatDayTime("2026-07-14T22:54:00Z", "America/Los_Angeles", NOW, { zone: true })).toBe("Tue 7/14 3:54 PM PDT");
    expect(formatDayTime("2026-11-14T23:54:00Z", "America/New_York", NOW, { zone: true })).toBe("Sat 11/14 6:54 PM EST");
    expect(formatDayTime("2026-07-14T22:54:00Z", "America/New_York", NOW, { zone: true })).toBe("Tue 7/14 6:54 PM EDT");
    // Arizona has no daylight time: MST in summer too.
    expect(formatDayTime("2026-07-14T22:54:00Z", "America/Phoenix", NOW, { zone: true })).toBe("Tue 7/14 3:54 PM MST");
    expect(formatDayTime("2026-11-14T22:54:00Z", "America/Phoenix", NOW, { zone: true })).toBe("Sat 11/14 3:54 PM MST");
    // The two-digit-year form keeps the label last.
    expect(formatDayTime("2025-11-18T15:00:00Z", "America/Chicago", NOW, { zone: true })).toBe("Tue 11/18/25 9:00 AM CST");
    // The two 1:30 AMs of the fall-back night now read differently.
    expect(formatDayTime("2026-11-01T06:30:00Z", "America/Chicago", NOW, { zone: true })).toBe("Sun 11/1 1:30 AM CDT");
    expect(formatDayTime("2026-11-01T07:30:00Z", "America/Chicago", NOW, { zone: true })).toBe("Sun 11/1 1:30 AM CST");
  });

  it("sameClock: the same short name and offset at that instant (A2-5)", () => {
    expect(sameClock("2026-01-14T15:00:00Z", "America/Detroit", "America/New_York")).toBe(true);
    expect(sameClock("2026-07-14T15:00:00Z", "America/Detroit", "America/New_York")).toBe(true);
    expect(sameClock("2026-01-14T15:00:00Z", "America/Phoenix", "America/Denver")).toBe(true);
    expect(sameClock("2026-07-14T15:00:00Z", "America/Phoenix", "America/Denver")).toBe(false);
    expect(sameClock("2026-07-14T15:00:00Z", "America/Chicago", "America/Chicago")).toBe(true);
    expect(sameClock("2026-07-14T15:00:00Z", "America/Chicago", "America/New_York")).toBe(false);
  });

  it("without the option nothing changes", () => {
    expect(formatDayTime("2026-11-14T23:54:00Z", "America/Los_Angeles", NOW)).toBe("Sat 11/14 3:54 PM");
    expect(formatDayTime("2026-11-14T23:54:00Z", "America/Los_Angeles", NOW, { zone: false })).toBe("Sat 11/14 3:54 PM");
  });

  it("formatTime takes the same option", () => {
    expect(formatTime("2026-11-16T13:00:00Z", "America/Chicago", { zone: true })).toBe("7:00 AM CST");
  });

  it("formatWindow: one label after a same-day range, one per end across days, both when the name changes within the day", () => {
    expect(formatWindow("2026-11-16T13:00:00Z", "2026-11-16T20:00:00Z", "America/Los_Angeles", NOW, { zone: true })).toBe("Mon 11/16 5:00 AM–12:00 PM PST");
    expect(formatWindow("2026-11-17T04:00:00Z", "2026-11-17T08:00:00Z", "America/Chicago", NOW, { zone: true })).toBe("Mon 11/16 10:00 PM CST – Tue 11/17 2:00 AM CST");
    expect(formatWindow("2026-11-16T13:00:00Z", null, "America/Chicago", NOW, { zone: true })).toBe("Mon 11/16 7:00 AM CST");
    // Fall back inside the window: 12:30 AM CDT to 3:00 AM CST.
    expect(formatWindow("2026-11-01T05:30:00Z", "2026-11-01T09:00:00Z", "America/Chicago", NOW, { zone: true })).toBe("Sun 11/1 12:30 AM CDT–3:00 AM CST");
    expect(formatWindow("2026-11-16T13:00:00Z", "2026-11-16T20:00:00Z", "America/Los_Angeles", NOW)).toBe("Mon 11/16 5:00 AM–12:00 PM");
  });
});

describe("formatCsvDateTime", () => {
  it("date, 24-hour time and the zone's UTC offset at that instant", () => {
    expect(formatCsvDateTime("2026-11-18T19:00:00Z", "America/New_York")).toBe("2026-11-18 14:00 -05:00");
    expect(formatCsvDateTime("2026-07-01T19:00:00Z", "America/New_York")).toBe("2026-07-01 15:00 -04:00");
    expect(formatCsvDateTime("2026-11-18T19:00:00Z", "Pacific/Honolulu")).toBe("2026-11-18 09:00 -10:00");
  });

  it("the two 01:30s of the fall-back night differ by their offset", () => {
    expect(formatCsvDateTime("2026-11-01T06:30:00Z", "America/Chicago")).toBe("2026-11-01 01:30 -05:00");
    expect(formatCsvDateTime("2026-11-01T07:30:00Z", "America/Chicago")).toBe("2026-11-01 01:30 -06:00");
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
  it("is the one day-and-time format (kept as a name for its callers)", () => {
    expect(formatDateTime("2026-11-14T03:30:00Z", "America/Chicago", NOW)).toBe("Fri 11/13 9:30 PM");
    expect(formatDateTime("2025-11-14T03:30:00Z", "America/Chicago", NOW)).toBe("Thu 11/13/25 9:30 PM");
  });
});

// ── Phase 2 Task 2: zoned local time ↔ UTC (Review Focus 4) ──
describe("zonedTimeToUtc and utcToZonedLocal", () => {
  it("contract values", () => {
    expect(zonedTimeToUtc("2026-11-16T07:00", "America/Los_Angeles")).toBe("2026-11-16T15:00:00.000Z");
    expect(zonedTimeToUtc("2026-11-16T07:00", "America/Phoenix")).toBe("2026-11-16T14:00:00.000Z");
    expect(zonedTimeToUtc("2026-11-01T00:00", "America/Chicago")).toBe("2026-11-01T05:00:00.000Z");
    expect(zonedTimeToUtc("2026-11-01T04:00", "America/Chicago")).toBe("2026-11-01T10:00:00.000Z"); // window of 5 real hours
    expect(zonedTimeToUtc("2026-11-01T01:30", "America/Chicago")).toBe("2026-11-01T06:30:00.000Z"); // first 01:30
    expect(zonedTimeToUtc("2027-03-14T02:30", "America/Chicago")).toBeNull(); // clocks skip 02:00–03:00
    expect(zonedTimeToUtc("2026-02-30T07:00", "America/Chicago")).toBeNull();
    expect(utcToZonedLocal("2026-11-01T07:30:00Z", "America/Chicago")).toBe("2026-11-01T01:30");
    expect(formatWindow("2026-11-01T05:00:00Z", "2026-11-01T10:00:00Z", "America/Chicago", NOW)).toBe("Sun 11/1 12:00 AM–4:00 AM");
  });

  it("fall back: both 01:30s read back as 01:30; the local time names the earlier one", () => {
    expect(utcToZonedLocal("2026-11-01T06:30:00Z", "America/Chicago")).toBe("2026-11-01T01:30");
    expect(utcToZonedLocal("2026-11-01T07:30:00Z", "America/Chicago")).toBe("2026-11-01T01:30");
    expect(zonedTimeToUtc("2026-11-01T01:00", "America/Chicago")).toBe("2026-11-01T06:00:00.000Z");
    expect(zonedTimeToUtc("2026-11-01T01:59", "America/Chicago")).toBe("2026-11-01T06:59:00.000Z");
    expect(zonedTimeToUtc("2026-11-01T02:00", "America/Chicago")).toBe("2026-11-01T08:00:00.000Z");
    expect(zonedTimeToUtc("2026-11-01T00:59", "America/Chicago")).toBe("2026-11-01T05:59:00.000Z");
  });

  it("spring forward: every minute of the gap is null, its edges exist", () => {
    expect(zonedTimeToUtc("2027-03-14T01:59", "America/Chicago")).toBe("2027-03-14T07:59:00.000Z");
    expect(zonedTimeToUtc("2027-03-14T02:00", "America/Chicago")).toBeNull();
    expect(zonedTimeToUtc("2027-03-14T02:59", "America/Chicago")).toBeNull();
    expect(zonedTimeToUtc("2027-03-14T03:00", "America/Chicago")).toBe("2027-03-14T08:00:00.000Z");
    expect(zonedTimeToUtc("2027-03-14T02:30", "America/New_York")).toBeNull();
    expect(zonedTimeToUtc("2027-03-14T02:30", "America/Anchorage")).toBeNull();
  });

  it("Arizona and Hawaii have no gap and no overlap", () => {
    expect(zonedTimeToUtc("2027-03-14T02:30", "America/Phoenix")).toBe("2027-03-14T09:30:00.000Z");
    expect(zonedTimeToUtc("2026-11-01T01:30", "America/Phoenix")).toBe("2026-11-01T08:30:00.000Z");
    expect(zonedTimeToUtc("2027-03-14T02:30", "Pacific/Honolulu")).toBe("2027-03-14T12:30:00.000Z");
    expect(zonedTimeToUtc("2026-11-01T01:30", "Pacific/Honolulu")).toBe("2026-11-01T11:30:00.000Z");
  });

  it("round trip: every existing quarter hour of the two change days, in all seven zones", () => {
    for (const { value: tz } of US_TIMEZONES) {
      for (const day of ["2026-11-01", "2027-03-14", "2026-07-04"]) {
        for (let m = 0; m < 24 * 60; m += 15) {
          const local = `${day}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
          const utc = zonedTimeToUtc(local, tz);
          if (utc !== null) expect(utcToZonedLocal(utc, tz), `${tz} ${local}`).toBe(local);
        }
      }
    }
  });

  it("each instant of a day maps back to itself unless it is the later of two equal local times", () => {
    const start = Date.parse("2026-11-01T00:00:00Z");
    for (let t = start; t < start + 36 * 3_600_000; t += 15 * 60_000) {
      const iso = new Date(t).toISOString();
      const back = zonedTimeToUtc(utcToZonedLocal(iso, "America/Chicago"), "America/Chicago")!;
      if (iso >= "2026-11-01T07:00:00.000Z" && iso < "2026-11-01T08:00:00.000Z") expect(back).toBe(new Date(t - 3_600_000).toISOString());
      else expect(back).toBe(iso);
    }
  });

  it("malformed local times are null; a bad zone throws like the rest of this module", () => {
    for (const bad of ["", "2026-11-16", "2026-11-16 07:00", "2026-11-16T7:00", "2026-11-16T24:00", "2026-11-16T07:60", "2026-11-16T07:00:00", "2026-13-01T07:00", "x"]) {
      expect(zonedTimeToUtc(bad, "America/Chicago"), bad).toBeNull();
    }
    expect(() => zonedTimeToUtc("2026-11-16T07:00", "Mars/Olympus")).toThrow(RangeError);
    expect(() => utcToZonedLocal("not a date", "America/Chicago")).toThrow(RangeError);
  });

  it("utcToZonedLocal drops seconds (a form default is to the minute)", () => {
    expect(utcToZonedLocal("2026-11-16T15:00:59.999Z", "America/Los_Angeles")).toBe("2026-11-16T07:00");
    expect(utcToZonedLocal("2026-11-16T06:00:00Z", "America/Chicago")).toBe("2026-11-16T00:00");
  });
});
