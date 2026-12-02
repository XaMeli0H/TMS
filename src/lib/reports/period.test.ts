import { addDays, bucketFor, bucketLabel, customPeriod, dayCount, precedingRange, presetPeriod, rangeLabel, trendBuckets, weekStart } from "./period";

describe("calendar days", () => {
  it("adds days across months, years and a leap day", () => {
    expect(addDays("2026-11-15", 1)).toBe("2026-11-16");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09"); // a spring-forward night is still one day
  });

  it("counts both ends", () => {
    expect(dayCount({ from: "2026-11-15", to: "2026-11-15" })).toBe(1);
    expect(dayCount({ from: "2026-11-01", to: "2026-11-30" })).toBe(30);
    expect(dayCount({ from: "2026-03-01", to: "2026-03-31" })).toBe(31);
  });

  it("weeks start on Monday", () => {
    expect(weekStart("2026-11-15")).toBe("2026-11-09"); // Sunday → the Monday before
    expect(weekStart("2026-11-16")).toBe("2026-11-16"); // Monday
    expect(weekStart("2026-11-18")).toBe("2026-11-16"); // Wednesday
    expect(weekStart("2027-01-02")).toBe("2026-12-28"); // across the year
  });
});

describe("presets", () => {
  const today = "2026-11-18"; // a Wednesday

  it("this week: Monday to today, against the same weekdays a week back", () => {
    expect(presetPeriod("this_week", today)).toEqual({ key: "this_week", from: "2026-11-16", to: "2026-11-18", previous: { from: "2026-11-09", to: "2026-11-11" } });
    // On a Sunday the week is Monday to Sunday.
    expect(presetPeriod("this_week", "2026-11-15")).toMatchObject({ from: "2026-11-09", to: "2026-11-15" });
  });

  it("last week: Monday to Sunday, against the week before", () => {
    expect(presetPeriod("last_week", today)).toEqual({ key: "last_week", from: "2026-11-09", to: "2026-11-15", previous: { from: "2026-11-02", to: "2026-11-08" } });
  });

  it("this month: the 1st to today, against the same days of last month, cut at its end", () => {
    expect(presetPeriod("this_month", today)).toEqual({ key: "this_month", from: "2026-11-01", to: "2026-11-18", previous: { from: "2026-10-01", to: "2026-10-18" } });
    expect(presetPeriod("this_month", "2027-03-31").previous).toEqual({ from: "2027-02-01", to: "2027-02-28" });
    expect(presetPeriod("this_month", "2028-03-30").previous).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(presetPeriod("this_month", "2027-01-10").previous).toEqual({ from: "2026-12-01", to: "2026-12-10" });
  });

  it("last month: the whole month, against the whole month before", () => {
    expect(presetPeriod("last_month", today)).toEqual({ key: "last_month", from: "2026-10-01", to: "2026-10-31", previous: { from: "2026-09-01", to: "2026-09-30" } });
    expect(presetPeriod("last_month", "2027-01-05")).toMatchObject({ from: "2026-12-01", to: "2026-12-31", previous: { from: "2026-11-01", to: "2026-11-30" } });
  });

  it("last 90 days: today and the 89 days before, against the 90 days before", () => {
    const p = presetPeriod("last_90", today);
    expect(p).toEqual({ key: "last_90", from: "2026-08-21", to: "2026-11-18", previous: { from: "2026-05-23", to: "2026-08-20" } });
    expect(dayCount(p)).toBe(90);
    expect(dayCount(p.previous)).toBe(90);
  });
});

describe("years (0047)", () => {
  it("this year: Jan 1 to today, against the same days a year back, cut at Feb 28", () => {
    expect(presetPeriod("this_year", "2026-11-18")).toEqual({ key: "this_year", from: "2026-01-01", to: "2026-11-18", previous: { from: "2025-01-01", to: "2025-11-18" } });
    expect(presetPeriod("this_year", "2028-02-29").previous).toEqual({ from: "2027-01-01", to: "2027-02-28" });
  });

  it("last year: the whole year, against the year before; a leap year fits the longest range", () => {
    expect(presetPeriod("last_year", "2029-03-02")).toEqual({ key: "last_year", from: "2028-01-01", to: "2028-12-31", previous: { from: "2027-01-01", to: "2027-12-31" } });
    expect(dayCount(presetPeriod("last_year", "2029-03-02"))).toBe(366);
  });
});

describe("month and year buckets (0047)", () => {
  it("fills every month, from the first of the first one, across a year", () => {
    const pts = trendBuckets({ from: "2026-11-18", to: "2027-01-02" }, "month", [{ bucket_start: "2026-12-01", loads: 2, revenue_cents: 500 }]);
    expect(pts).toEqual([
      { start: "2026-11-01", loads: 0, revenueCents: 0 },
      { start: "2026-12-01", loads: 2, revenueCents: 500 },
      { start: "2027-01-01", loads: 0, revenueCents: 0 },
    ]);
  });

  it("fills every year", () => {
    expect(trendBuckets({ from: "2026-11-18", to: "2027-01-02" }, "year", [{ bucket_start: "2027-01-01", loads: 1, revenue_cents: 9 }]).map((p) => [p.start, p.loads])).toEqual([
      ["2026-01-01", 0],
      ["2027-01-01", 1],
    ]);
  });

  it("labels a month and a year by name", () => {
    expect(bucketLabel("2026-12-01", "month")).toBe("Dec 2026");
    expect(bucketLabel("2026-01-01", "year")).toBe("2026");
    expect(bucketLabel("2026-11-09", "week")).toBe("Nov 9");
  });
});

describe("custom ranges", () => {
  it("reads a reversed range the right way round and compares with the days just before", () => {
    expect(customPeriod("2026-11-10", "2026-11-01")).toEqual({ key: "custom", from: "2026-11-01", to: "2026-11-10", previous: { from: "2026-10-22", to: "2026-10-31" }, clipped: false });
    expect(precedingRange({ from: "2026-11-15", to: "2026-11-15" })).toEqual({ from: "2026-11-14", to: "2026-11-14" });
  });

  it("keeps a range of 400 days; cuts a longer one at the start", () => {
    expect(customPeriod("2025-10-12", "2026-11-15")).toMatchObject({ from: "2025-10-12", clipped: false });
    expect(dayCount(customPeriod("2025-10-12", "2026-11-15"))).toBe(400);
    const long = customPeriod("2020-01-01", "2026-11-15");
    expect(long).toMatchObject({ from: "2025-10-12", to: "2026-11-15", clipped: true });
  });
});

describe("labels", () => {
  it("writes a range with its year once", () => {
    expect(rangeLabel({ from: "2026-11-01", to: "2026-11-15" })).toBe("Nov 1 – Nov 15, 2026");
    expect(rangeLabel({ from: "2025-12-29", to: "2026-01-04" })).toBe("Dec 29, 2025 – Jan 4, 2026");
    expect(rangeLabel({ from: "2026-11-15", to: "2026-11-15" })).toBe("Nov 15, 2026");
    expect(bucketLabel("2026-11-09")).toBe("Nov 9");
  });
});

describe("trend buckets", () => {
  it("by day below 15 days, by week from 15", () => {
    expect(bucketFor({ from: "2026-11-01", to: "2026-11-14" })).toBe("day");
    expect(bucketFor({ from: "2026-11-01", to: "2026-11-15" })).toBe("week");
  });

  it("fills every day of the period, the database's rows in place", () => {
    const pts = trendBuckets({ from: "2026-11-09", to: "2026-11-12" }, "day", [{ bucket_start: "2026-11-10", loads: 2, revenue_cents: 300000 }]);
    expect(pts).toEqual([
      { start: "2026-11-09", loads: 0, revenueCents: 0 },
      { start: "2026-11-10", loads: 2, revenueCents: 300000 },
      { start: "2026-11-11", loads: 0, revenueCents: 0 },
      { start: "2026-11-12", loads: 0, revenueCents: 0 },
    ]);
  });

  it("weeks from the Monday of the first day to the last day", () => {
    const pts = trendBuckets({ from: "2026-11-01", to: "2026-11-18" }, "week", [{ bucket_start: "2026-11-09", loads: 8, revenue_cents: 1318000 }]);
    expect(pts.map((p) => p.start)).toEqual(["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16"]);
    expect(pts[2]).toEqual({ start: "2026-11-09", loads: 8, revenueCents: 1318000 });
  });
});
