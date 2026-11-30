import type { StatsEnteredRow, StatsMovedRow, StatsWeeklyRow } from "@/types/database";
import { weekPair } from "./stats";
import {
  barTotal,
  formatAxisCompact,
  labelStep,
  valueLabelFits,
  chartCsv,
  chartFirstHeader,
  csvValue,
  enteredStats,
  formatAxis,
  formatValue,
  hourLabel,
  isEmpty,
  isStatsChart,
  isWeeklyChart,
  maintenanceStats,
  movedStats,
  niceRange,
  niceScale,
  ownershipStats,
  salesStats,
  topSeries,
  trucksByHour,
  weeklyStats,
} from "./stats-charts";

const pair = weekPair("2026-11-18"); // this week Nov 15–21, last week Nov 8–14
const entered = (day: string, k: string | null, name: string | null, loads: number, linehaul = 0): StatsEnteredRow => ({
  day,
  dispatcher_member_id: k,
  dispatcher_name: name,
  loads,
  linehaul_cents: linehaul,
});
const moved = (day: string, loads: number, c: Partial<StatsMovedRow> = {}): StatsMovedRow => ({
  day,
  loads,
  linehaul_cents: 0,
  fuel_surcharge_cents: 0,
  detention_cents: 0,
  lumper_cents: 0,
  storage_cents: 0,
  misc_cents: 0,
  ...c,
});

describe("niceScale", () => {
  it("steps of 1, 2 or 5 × a power of ten, at least the unit's smallest", () => {
    expect(niceScale(7, "count")).toEqual({ top: 8, ticks: [0, 2, 4, 6, 8] });
    expect(niceScale(1, "count")).toEqual({ top: 1, ticks: [0, 1] });
    expect(niceScale(0, "count")).toEqual({ top: 4, ticks: [0, 1, 2, 3, 4] });
    expect(niceScale(1_234_500, "cents").top).toBe(1_500_000);
    expect(niceScale(30, "cents")).toEqual({ top: 100, ticks: [0, 100] });
    expect(niceScale(245, "per_mile")).toEqual({ top: 300, ticks: [0, 100, 200, 300] });
  });
});

describe("values", () => {
  it("as the tables, the axis and the CSV write them", () => {
    expect(formatValue("count", 1234)).toBe("1,234");
    expect(formatValue("cents", 123450)).toBe("$1,234.50");
    expect(formatValue("cents", 120000)).toBe("$1,200");
    expect(formatValue("tenths", 12345)).toBe("1,235");
    expect(formatValue("per_mile", 245)).toBe("$2.45");
    expect(formatValue("per_mile", null)).toBe("—");
    expect(formatAxis("cents", 150000)).toBe("$1,500");
    expect([csvValue("cents", 123450), csvValue("tenths", 12345), csvValue("count", 3), csvValue("per_mile", null)]).toEqual(["1234.50", "1234.5", "3", ""]);
  });
});

describe("topSeries", () => {
  const t = (key: string | null, label: string, value: number) => ({ key, label, value });
  it("keeps up to six people as their own series", () => {
    const s = topSeries([t("a", "Ann", 1), t("b", "Bo", 5), t(null, "No dispatcher", 3)]);
    expect(s.series.map((x) => [x.key, x.label, x.tone])).toEqual([
      ["b", "Bo", 1],
      ["none", "No dispatcher", 2],
      ["a", "Ann", 3],
    ]);
    expect([s.index("b"), s.index(null), s.index("a")]).toEqual([0, 1, 2]);
  });
  it("past six, the five largest (ties by name) and Other", () => {
    const s = topSeries(["a", "b", "c", "d", "e", "f", "g"].map((k, i) => t(k, k.toUpperCase(), i < 2 ? 9 : 7 - i)));
    expect(s.series.map((x) => x.label)).toEqual(["A", "B", "C", "D", "E", "Other"]);
    expect(s.series.at(-1)!.tone).toBe("other");
    expect([s.index("f"), s.index("g"), s.index("zzz")]).toEqual([5, 5, 5]);
  });
});

describe("enteredStats", () => {
  const rows = [
    entered("2026-11-08", "m1", "Dana Whitfield", 2, 300_000), // last week Sunday
    entered("2026-11-16", "m1", "Dana Whitfield", 1, 150_000), // this week Monday
    entered("2026-11-16", null, null, 1, 0),
    entered("2026-11-21", "m2", null, 3, 90_050), // a member without a name
    entered("2026-11-22", "m1", "Dana Whitfield", 9, 1), // outside both weeks
  ];
  const s = enteredStats(rows, pair);
  it("adds up each week's loads and their change", () => {
    expect([s.thisWeekLoads, s.lastWeekLoads, s.change]).toEqual([5, 2, { text: "+150.0%", tone: "good" }]);
  });
  it("lays loads out by weekday, last week beside this week, by dispatcher", () => {
    expect(s.loads.categories.map((c) => c.label)).toEqual(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
    expect(s.loads.categories[0].title).toBe("Sun, Nov 8 and Nov 15");
    expect(s.loads.series.map((x) => x.label)).toEqual(["Dana Whitfield", "Unnamed member", "No dispatcher"]);
    expect(s.loads.values[0]).toEqual([[2, 0, 0], [0, 0, 0]]);
    expect(s.loads.values[1]).toEqual([[0, 0, 0], [1, 0, 1]]);
    expect(barTotal(s.loads, 6, 1)).toBe(3);
    expect(s.linehaul.values[6]).toEqual([[0], [90_050]]);
    expect(isEmpty(s.loads)).toBe(false);
  });
  it("without loads, the charts are empty and the change undefined", () => {
    const none = enteredStats([], pair);
    expect([isEmpty(none.loads), isEmpty(none.linehaul), none.change]).toEqual([true, true, null]);
  });
});

describe("movedStats", () => {
  it("shows linehaul and the kinds that have an amount; totals per week", () => {
    const s = movedStats([moved("2026-11-09", 2, { linehaul_cents: 200_000, fuel_surcharge_cents: 30_000 }), moved("2026-11-20", 1, { linehaul_cents: 100_000, detention_cents: 22_500 })], pair);
    expect(s.charges.series.map((x) => [x.key, x.tone])).toEqual([
      ["linehaul", 1],
      ["fuel_surcharge", 2],
      ["detention", 3],
    ]);
    expect(s.charges.values[1][0]).toEqual([200_000, 30_000, 0]);
    expect(s.charges.values[5][1]).toEqual([100_000, 0, 22_500]);
    expect(s.weekCents).toEqual([230_000, 122_500]);
    expect(s.count.values[1]).toEqual([[2], [0]]);
    expect(s.charges.groups.map((g) => [g.label, g.faded])).toEqual([
      ["Last week", true],
      ["This week", false],
    ]);
  });
});

describe("weeklyStats", () => {
  const weeks = ["2026-11-01", "2026-11-08", "2026-11-15"];
  const w = (week_start: string, load_type: StatsWeeklyRow["load_type"], loaded: number, empty: number, rev: number, lh: number): StatsWeeklyRow => ({
    week_start,
    load_type,
    loads: 1,
    revenue_cents: rev,
    linehaul_cents: lh,
    loaded_tenths: loaded,
    empty_tenths: empty,
    miles_revenue_cents: loaded > 0 ? rev : 0,
  });
  const s = weeklyStats([w("2026-11-01", "spot", 5005, 400, 280_050, 250_000), w("2026-11-01", "contract", 2500, 0, 100_000, 90_000), w("2026-11-15", "contract", 0, 0, 50_000, 50_000)], weeks);
  it("miles stacked loaded and empty; linehaul; weeks without loads are zero", () => {
    expect(s.miles.values.map((v) => v[0])).toEqual([[7505, 400], [0, 0], [0, 0]]);
    expect(s.linehaul.values.map((v) => v[0][0])).toEqual([340_000, 0, 50_000]);
    expect(s.miles.categories.map((c) => [c.label, c.title])[0]).toEqual(["Nov 1", "Week of Nov 1, 2026"]);
  });
  it("revenue per loaded mile overall and by load type; null without loaded miles", () => {
    expect(s.perMile.values).toEqual([[506, null, null]]); // 380,050 cents over 750.5 mi
    expect(s.byType.series.map((x) => x.label)).toEqual(["Spot", "Contract"]);
    expect(s.byType.values).toEqual([
      [560, null, null],
      [400, null, null],
    ]);
    expect(isEmpty(s.byType)).toBe(false);
  });
  it("every chart with an Export link is one the export route serves; its first column is named for its categories (QA MON-8)", () => {
    for (const k of ["miles", "fuel_per_mile", "fuel_month", "gallons_month", "price_month", "truck_ownership", "trailer_ownership", "trucks_by_hour"]) expect(isStatsChart(k)).toBe(true);
    for (const k of ["", "entered", "fuel_monthly", "__proto__"]) expect(isStatsChart(k)).toBe(false);
    expect([chartFirstHeader("miles"), chartFirstHeader("fuel_month"), chartFirstHeader("truck_ownership"), chartFirstHeader("trucks_by_hour")]).toEqual(["Week of", "Month", "Month", "Hour"]);
    expect(chartCsv(s.perMile, "Month").replace(/^\uFEFF/, "").split("\r\n")[0]).toBe("Month,All loads");
  });

  it("the CSV has a row per week and the total of stacked series", () => {
    const lines = chartCsv(s.miles).replace(/^﻿/, "").trim().split("\r\n");
    expect(lines).toEqual(["Week of,Loaded,Empty,Total", "2026-11-01,750.5,40.0,790.5", "2026-11-08,0.0,0.0,0.0", "2026-11-15,0.0,0.0,0.0"]);
    expect(chartCsv(s.perMile).replace(/^﻿/, "").trim().split("\r\n")).toEqual(["Week of,All loads", "2026-11-01,5.06", "2026-11-08,", "2026-11-15,"]);
  });
});

describe("sales, maintenance, ownership, trucks by hour", () => {
  const weeks = ["2026-11-08", "2026-11-15"];
  it("sales by rep, an inactive one marked", () => {
    const c = salesStats(
      [
        { week_start: "2026-11-08", sales_rep_member_id: "r1", sales_rep_name: "Priya Nair", inactive: false, loads: 2, revenue_cents: 400_000 },
        { week_start: "2026-11-15", sales_rep_member_id: "r2", sales_rep_name: "Sam Reed", inactive: true, loads: 1, revenue_cents: 100_000 },
        { week_start: "2026-11-15", sales_rep_member_id: null, sales_rep_name: null, inactive: false, loads: 1, revenue_cents: 50_000 },
      ],
      weeks,
    );
    expect(c.series.map((s) => s.label)).toEqual(["Priya Nair", "Sam Reed · inactive", "No sales rep"]);
    expect(c.values).toEqual([[[400_000, 0, 0]], [[0, 100_000, 50_000]]]);
  });
  it("maintenance: trucks and trailers by week and the range's total", () => {
    const m = maintenanceStats(
      [
        { week_start: "2026-11-08", unit_type: "truck", orders: 1, cost_cents: 42_640 },
        { week_start: "2026-11-15", unit_type: "trailer", orders: 2, cost_cents: 87_000 },
        { week_start: "2026-10-04", unit_type: "truck", orders: 1, cost_cents: 1 },
      ],
      weeks,
    );
    expect(m.chart.values).toEqual([
      [42_640, 0],
      [0, 87_000],
    ]);
    expect(m.totalCents).toBe(129_640);
    expect(maintenanceStats([], weeks).chart.values).toEqual([
      [0, 0],
      [0, 0],
    ]);
    expect(isEmpty(maintenanceStats([], weeks).chart)).toBe(true);
  });
  it("ownership per unit type, the kinds the room has, months filled", () => {
    const o = ownershipStats(
      [
        { month_start: "2026-10-01", unit_type: "truck", ownership: "owned", option_label: null, units: 3 },
        { month_start: "2026-11-01", unit_type: "truck", ownership: "owned", option_label: null, units: 4 },
        { month_start: "2026-11-01", unit_type: "truck", ownership: "owner_operator", option_label: null, units: 1 },
        { month_start: "2026-11-01", unit_type: "trailer", ownership: "operating_lease", option_label: null, units: 2 },
      ],
      ["2026-09-01", "2026-10-01", "2026-11-01"],
    );
    expect(o.truck.series.map((s) => [s.label, s.tone])).toEqual([
      ["Owned", 1],
      ["Owner-operator", 5],
    ]);
    expect(o.truck.values).toEqual([[[0, 0]], [[3, 0]], [[4, 1]]]);
    expect(o.truck.categories.map((c) => [c.label, c.title])[2]).toEqual(["Nov", "Nov 2026"]);
    expect(o.trailer.values.map((v) => v[0])).toEqual([[0], [0], [2]]);
  });
  it("0032: the room's own ownership names are series of their own, by label, never 'custom'", () => {
    const months = ["2026-10-01", "2026-11-01"];
    const o = ownershipStats(
      [
        { month_start: "2026-10-01", unit_type: "truck", ownership: "owned", option_label: null, units: 3 },
        { month_start: "2026-10-01", unit_type: "truck", ownership: "custom", option_label: "Rent to own", units: 1 },
        { month_start: "2026-11-01", unit_type: "truck", ownership: "custom", option_label: "Lease to own", units: 2 },
        { month_start: "2026-11-01", unit_type: "truck", ownership: "custom", option_label: "Rent to own", units: 1 },
      ],
      months,
    );
    expect(o.truck.series.map((s) => [s.label, s.tone])).toEqual([
      ["Owned", 1],
      ["Lease to own", 6],
      ["Rent to own", 2],
    ]);
    expect(o.truck.values).toEqual([[[3, 0, 1]], [[0, 2, 1]]]);
    expect(o.truck.series.some((s) => /custom/i.test(s.label))).toBe(false);
    expect(o.trailer.series).toEqual([]);
  });

  it("0032: own names past the free tones are one Other series, not several of the same grey", () => {
    const names = ["A1", "A2", "A3", "A4", "A5", "A6", "A7"];
    const o = ownershipStats(
      [
        { month_start: "2026-11-01", unit_type: "truck", ownership: "owned", option_label: null, units: 1 },
        ...names.map((n) => ({ month_start: "2026-11-01", unit_type: "truck" as const, ownership: "custom" as const, option_label: n, units: 1 })),
      ],
      ["2026-11-01"],
    );
    // Owned takes tone 1; five tones are free: four names, then Other for the last three.
    expect(o.truck.series.map((s) => [s.label, s.tone])).toEqual([
      ["Owned", 1],
      ["A1", 6],
      ["A2", 2],
      ["A3", 3],
      ["A4", 4],
      ["Other", "other"],
    ]);
    expect(o.truck.values).toEqual([[[1, 1, 1, 1, 1, 3]]]);
    expect(o.truck.series.filter((s) => s.tone === "other")).toHaveLength(1);
    // As many names as free tones: each its own series.
    const five = ownershipStats(
      [{ month_start: "2026-11-01", unit_type: "truck", ownership: "owned", option_label: null, units: 1 }, ...names.slice(0, 5).map((n) => ({ month_start: "2026-11-01", unit_type: "truck" as const, ownership: "custom" as const, option_label: n, units: 1 }))],
      ["2026-11-01"],
    );
    expect(five.truck.series.map((s) => s.label)).toEqual(["Owned", "A1", "A2", "A3", "A4", "A5"]);
  });

  it("trucks by hour in the room's zone", () => {
    const c = trucksByHour(
      [
        { hour_start: "2026-11-16T06:00:00+00:00", busy: 2, free: 5 },
        { hour_start: "2026-11-16T07:00:00+00:00", busy: 3, free: 4 },
      ],
      "America/Chicago",
    );
    expect(c.categories.map((x) => x.label)).toEqual(["12 AM", "1 AM"]);
    expect(c.values).toEqual([[[2, 5]], [[3, 4]]]);
    expect(hourLabel("2026-03-08T08:00:00Z", "America/Chicago")).toBe("3 AM"); // the hour after the spring-forward gap
  });
  it("knows the weekly charts' keys", () => {
    expect([isWeeklyChart("miles"), isWeeklyChart("sales"), isWeeklyChart("hours"), isWeeklyChart(undefined)]).toEqual([true, true, false, false]);
  });
});

describe("niceRange", () => {
  it("is niceScale from zero when nothing is negative", () => {
    expect(niceRange(0, 7, "count")).toEqual({ bottom: 0, top: 8, ticks: [0, 2, 4, 6, 8] });
  });
  it("covers a dip below zero with zero on a tick", () => {
    const r = niceRange(-830, 140, "per_mile");
    expect(r.bottom).toBeLessThanOrEqual(-830);
    expect(r.top).toBeGreaterThanOrEqual(140);
    expect(r.ticks).toContain(0);
    expect(r.ticks[0]).toBe(r.bottom);
    expect(r.ticks.at(-1)).toBe(r.top);
  });
  it("all below zero ends at zero", () => {
    expect(niceRange(-300, -100, "cents").top).toBe(0);
  });
});

describe("the Stats screen's Export links (QA MON-8)", () => {
  it("name only charts the export route serves", async () => {
    const { readFileSync } = await import("node:fs");
    const text = readFileSync("src/components/reports/stats-screen.tsx", "utf8");
    const keys = [...text.matchAll(/(?:statsExportHref|exp)\("(\w+)"/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThanOrEqual(15);
    for (const k of keys) expect(isStatsChart(k), k).toBe(true);
    for (const k of ["fuel_month", "gallons_month", "price_month", "truck_ownership", "trailer_ownership", "trucks_by_hour"]) expect(keys).toContain(k);
  });
});

describe("the phone's axis and labels", () => {
  it("formatAxisCompact: short dollars, miles and gallons; small values as formatAxis", () => {
    expect(formatAxisCompact("cents", 2_500_000)).toBe("$25K");
    expect(formatAxisCompact("cents", 120_000_000)).toBe("$1.2M");
    expect(formatAxisCompact("cents", 50_000)).toBe("$500");
    expect(formatAxisCompact("tenths", 300_000)).toBe("30K");
    expect(formatAxisCompact("count", 15)).toBe("15");
    expect(formatAxisCompact("per_mile", 300)).toBe("$3.00");
  });

  it("labelStep: every label when they fit, fewer for 12, 26 and 52 weeks on a 290px axis", () => {
    expect(labelStep(7, 3, 290)).toBe(1);
    const s12 = labelStep(12, 6, 290);
    const s52 = labelStep(52, 6, 290);
    expect(s12).toBeGreaterThan(1);
    expect(s52).toBeGreaterThan(s12);
    // Never more labels than the width holds.
    for (const n of [12, 26, 52]) expect(Math.ceil(n / labelStep(n, 6, 290)) * (6 * 6.4 + 10)).toBeLessThanOrEqual(290 + 6 * 6.4 + 10);
    expect(labelStep(1, 6, 10)).toBe(1);
  });

  it("valueLabelFits: only when the longest label fits the slot", () => {
    expect(valueLabelFits(["13", "4"], 20)).toBe(true);
    expect(valueLabelFits(["$12,000"], 20)).toBe(false);
    expect(valueLabelFits([], 5)).toBe(true);
  });
});
