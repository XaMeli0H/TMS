import {
  daysOf,
  DEFAULT_WEEKS,
  enteredHref,
  MAX_WEEKS,
  ownershipMonths,
  parseStatsState,
  resolveDay,
  resolveWeeks,
  statsExportHref,
  statsHref,
  sundayOf,
  weekOf,
  weekPair,
} from "./stats";

describe("Stats weeks run Sunday to Saturday", () => {
  it("finds the Sunday of any day, the Sunday itself included", () => {
    expect(sundayOf("2026-11-15")).toBe("2026-11-15"); // a Sunday
    expect(sundayOf("2026-11-16")).toBe("2026-11-15");
    expect(sundayOf("2026-11-21")).toBe("2026-11-15"); // Saturday
    expect(sundayOf("2026-11-22")).toBe("2026-11-22");
    expect(sundayOf("2027-01-02")).toBe("2026-12-27"); // across the year
  });
  it("this week and last week on a Monday and on a Sunday", () => {
    expect(weekPair("2026-11-16")).toEqual({ thisWeek: { from: "2026-11-15", to: "2026-11-21" }, lastWeek: { from: "2026-11-08", to: "2026-11-14" } });
    expect(weekPair("2026-11-15").lastWeek).toEqual({ from: "2026-11-08", to: "2026-11-14" });
    expect(weekOf("2026-03-08")).toEqual({ from: "2026-03-08", to: "2026-03-14" }); // the spring-forward Sunday is a calendar day like any other
  });
  it("lists a week's seven days", () => {
    expect(daysOf({ from: "2026-11-15", to: "2026-11-21" })).toEqual(["2026-11-15", "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21"]);
  });
});

describe("parseStatsState", () => {
  it("defaults to 12 weeks and today", () => {
    expect(parseStatsState({})).toEqual({ weeks: DEFAULT_WEEKS, range: null, day: null });
    expect(parseStatsState({ weeks: "7", day: "2026-02-30" })).toEqual({ weeks: 12, range: null, day: null });
  });
  it("reads a preset, a custom range (two real dates win) and a day", () => {
    expect(parseStatsState({ weeks: "26" }).weeks).toBe(26);
    expect(parseStatsState({ weeks: "4", from: "2026-09-01", to: "2026-10-01", day: "2026-11-10" })).toEqual({
      weeks: "custom",
      range: { from: "2026-09-01", to: "2026-10-01" },
      day: "2026-11-10",
    });
    expect(parseStatsState({ from: "2026-09-01" }).weeks).toBe(12);
    expect(parseStatsState({ weeks: ["52", "4"] }).weeks).toBe(52);
  });
});

describe("resolveWeeks", () => {
  const today = "2026-11-16";
  it("a preset of n weeks ends with this week's Saturday", () => {
    const r = resolveWeeks(parseStatsState({}), today);
    expect([r.from, r.to, r.weeks.length, r.clipped]).toEqual(["2026-08-30", "2026-11-21", 12, false]);
    expect(r.weeks[0]).toBe("2026-08-30");
    expect(r.weeks.at(-1)).toBe("2026-11-15");
    expect(resolveWeeks(parseStatsState({ weeks: "4" }), today).from).toBe("2026-10-25");
  });
  it("a custom range covers the whole weeks of its dates, either order", () => {
    const r = resolveWeeks(parseStatsState({ from: "2026-10-14", to: "2026-10-01" }), today);
    expect([r.from, r.to, r.weeks]).toEqual(["2026-09-27", "2026-10-17", ["2026-09-27", "2026-10-04", "2026-10-11"]]);
  });
  it("a custom range longer than 53 weeks keeps its end and is cut", () => {
    const r = resolveWeeks(parseStatsState({ from: "2024-01-01", to: "2026-11-16" }), today);
    expect(r.weeks.length).toBe(MAX_WEEKS);
    expect([r.to, r.clipped]).toEqual(["2026-11-21", true]);
    expect(r.from).toBe("2025-11-16");
    const exact = resolveWeeks(parseStatsState({ from: "2025-11-16", to: "2026-11-21" }), today);
    expect([exact.weeks.length, exact.clipped]).toEqual([53, false]);
  });
});

describe("the day of Trucks by hour", () => {
  it("is today unless an earlier day is asked", () => {
    expect(resolveDay(parseStatsState({}), "2026-11-16")).toBe("2026-11-16");
    expect(resolveDay(parseStatsState({ day: "2026-11-10" }), "2026-11-16")).toBe("2026-11-10");
    expect(resolveDay(parseStatsState({ day: "2026-11-17" }), "2026-11-16")).toBe("2026-11-16");
  });
});

describe("ownership months", () => {
  it("twelve months ending with this one, across a year", () => {
    const m = ownershipMonths("2026-02-10");
    expect(m.months.length).toBe(12);
    expect([m.months[0], m.months[11], m.from, m.to]).toEqual(["2025-03-01", "2026-02-01", "2025-03-01", "2026-02-10"]);
    expect(ownershipMonths("2026-12-31").months[0]).toBe("2026-01-01");
  });
});

describe("links", () => {
  it("writes only what differs from the defaults; a preset drops a custom range", () => {
    const s = parseStatsState({});
    expect(statsHref(s)).toBe("/reports/stats");
    expect(statsHref(s, { weeks: 26 })).toBe("/reports/stats?weeks=26");
    const custom = parseStatsState({ from: "2026-09-01", to: "2026-10-01", day: "2026-11-10" });
    expect(statsHref(custom)).toBe("/reports/stats?from=2026-09-01&to=2026-10-01&day=2026-11-10");
    expect(statsHref(custom, { weeks: 4 })).toBe("/reports/stats?weeks=4&day=2026-11-10");
  });
  it("the export names the chart and the resolved weeks; the tiles open the All tab by entry day", () => {
    expect(statsExportHref("miles", { from: "2026-08-30", to: "2026-11-21" })).toBe("/reports/stats/export?chart=miles&from=2026-08-30&to=2026-11-21");
    // QA MON-8: the monthly and fleet charts export too; Trucks by hour keeps its day.
    expect(statsExportHref("fuel_month")).toBe("/reports/stats/export?chart=fuel_month");
    expect(statsExportHref("trucks_by_hour", null, "2026-11-12")).toBe("/reports/stats/export?chart=trucks_by_hour&day=2026-11-12");
    expect(enteredHref({ from: "2026-11-15", to: "2026-11-21" })).toBe("/loads?tab=all&f.entered=2026-11-15..2026-11-21");
  });
});
