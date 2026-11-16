import { defaultWeek, inWeek, isoWeekNumber, isWeekStart, payDayOf, usDate, weekBounds, weekEndOf, weekLabel, weekNumberOf, weekOfInstant, weekStartOf, weekStrip } from "./week";

const HOUR = 3_600_000;
const hours = (b: { from: string; to: string }) => (Date.parse(b.to) - Date.parse(b.from)) / HOUR;

describe("the payroll week: Tuesday to Monday", () => {
  it("starts on the Tuesday on or before any day", () => {
    for (const day of ["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14", "2026-11-15", "2026-11-16"]) expect(weekStartOf(day)).toBe("2026-11-10");
    expect(weekStartOf("2026-11-17")).toBe("2026-11-17");
    expect(weekStartOf("2027-01-01")).toBe("2026-12-29");
    expect(weekStartOf("2028-03-01")).toBe("2028-02-29");
  });

  it("ends on the Monday and is paid on the Friday after it", () => {
    expect(weekEndOf("2026-11-10")).toBe("2026-11-16");
    expect(payDayOf("2026-11-10")).toBe("2026-11-20");
    expect(isWeekStart("2026-11-10")).toBe(true);
    expect(isWeekStart("2026-11-11")).toBe(false);
    expect(isWeekStart("2026-02-30")).toBe(false);
    expect(isWeekStart(null)).toBe(false);
  });

  it("puts a Delivered step in the week of its day in the room's zone: Monday 23:59 is the old week, Tuesday 00:00 the new one", () => {
    // Chicago is UTC-6 in November.
    expect(weekOfInstant("2026-11-17T05:59:59Z", "America/Chicago")).toBe("2026-11-10");
    expect(weekOfInstant("2026-11-17T06:00:00Z", "America/Chicago")).toBe("2026-11-17");
    // The same instant is still Monday in Los Angeles.
    expect(weekOfInstant("2026-11-17T06:00:00Z", "America/Los_Angeles")).toBe("2026-11-10");
    expect(inWeek("2026-11-17T05:59:59.999Z", "2026-11-10", "America/Chicago")).toBe(true);
    expect(inWeek("2026-11-17T06:00:00Z", "2026-11-10", "America/Chicago")).toBe(false);
    expect(inWeek("2026-11-10T06:00:00Z", "2026-11-10", "America/Chicago")).toBe(true);
    expect(inWeek("2026-11-10T05:59:59Z", "2026-11-10", "America/Chicago")).toBe(false);
  });

  it("is 169 hours long over the fall-back night and 167 over the spring-forward night; 168 in Arizona", () => {
    // 2026-11-01 02:00 CDT → 01:00 CST falls in the week of Tuesday 2026-10-27.
    const fall = weekBounds("2026-10-27", "America/Chicago");
    expect(fall).toEqual({ from: "2026-10-27T05:00:00.000Z", to: "2026-11-03T06:00:00.000Z" });
    expect(hours(fall)).toBe(169);
    // 2026-03-08 02:00 CST → 03:00 CDT falls in the week of Tuesday 2026-03-03.
    const spring = weekBounds("2026-03-03", "America/Chicago");
    expect(spring).toEqual({ from: "2026-03-03T06:00:00.000Z", to: "2026-03-10T05:00:00.000Z" });
    expect(hours(spring)).toBe(167);
    expect(hours(weekBounds("2026-03-03", "America/Phoenix"))).toBe(168);
    expect(hours(weekBounds("2026-11-10", "America/New_York"))).toBe(168);
    // A delivery in the doubled hour of the fall-back night stays in its week.
    expect(weekOfInstant("2026-11-01T06:30:00Z", "America/Chicago")).toBe("2026-10-27");
    expect(weekOfInstant("2026-11-01T07:30:00Z", "America/Chicago")).toBe("2026-10-27");
  });

  it("numbers the week by the ISO week of its Monday", () => {
    expect(isoWeekNumber("2026-11-16")).toBe(47);
    expect(isoWeekNumber("2026-01-01")).toBe(1);
    expect(isoWeekNumber("2025-12-29")).toBe(1);
    expect(isoWeekNumber("2027-01-01")).toBe(53);
    expect(isoWeekNumber("2024-12-30")).toBe(1);
    expect(isoWeekNumber("2021-01-03")).toBe(53);
    expect(weekNumberOf("2026-11-10")).toBe(47);
    // The week across the new year takes the number of its Monday (2027-01-04: week 1).
    expect(weekNumberOf("2026-12-29")).toBe(1);
  });

  it("labels a week as the office's sheet does", () => {
    expect(usDate("2026-11-10")).toBe("11/10/2026");
    expect(weekLabel("2026-11-10")).toBe("Week #47 · 11/10/2026 – 11/16/2026 · Due 11/20/2026");
  });

  it("opens on the last week that has ended, and lists weeks newest first", () => {
    expect(defaultWeek("2026-11-16")).toBe("2026-11-03");
    expect(defaultWeek("2026-11-17")).toBe("2026-11-10");
    expect(weekStrip("2026-11-17", 3)).toEqual(["2026-11-17", "2026-11-10", "2026-11-03"]);
  });
});
