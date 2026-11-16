// The truck expenses in Reports (Phase 11): the weekly and monthly charts
// laid out from the stats rows, and the Trucks tab's costs and net.
import type { ReportBreakdownRow, StatsExpenseMonthRow, StatsExpenseRow, StatsWeeklyRow } from "@/types/database";
import { breakdownCsv } from "./csv";
import { breakdownLines, costTotals, sortLines, withTruckCosts } from "./screen";
import { chartCsv, expenseMonthlyStats, expenseWeeklyStats, formatValue, isWeeklyChart } from "./stats-charts";

const WEEKS = ["2026-11-01", "2026-11-08", "2026-11-15"];
const ex = (week_start: string, kind: StatsExpenseRow["kind"], amount_cents: number, gallons_milli = 0): StatsExpenseRow => ({ week_start, kind, entries: 1, amount_cents, gallons_milli });
const wk = (week_start: string, miles_revenue_cents: number, loaded_tenths: number): StatsWeeklyRow => ({
  week_start,
  load_type: "spot",
  loads: 1,
  revenue_cents: miles_revenue_cents,
  linehaul_cents: miles_revenue_cents,
  loaded_tenths,
  empty_tenths: 0,
  miles_revenue_cents,
});

describe("the weekly expense charts", () => {
  it("fuel and tolls by week, other kinds left out, weeks outside the range ignored", () => {
    const s = expenseWeeklyStats([ex("2026-11-01", "fuel", 40000, 100000), ex("2026-11-01", "fuel", 35000), ex("2026-11-08", "toll", 1500), ex("2026-11-08", "def", 2000), ex("2026-10-25", "fuel", 99999)], [], WEEKS);
    expect(s.fuel.values.map((v) => v[0][0])).toEqual([75000, 0, 0]);
    expect(s.tolls.values.map((v) => v[0][0])).toEqual([0, 1500, 0]);
    expect(s.fuelCents).toBe(75000);
    expect(s.tollCents).toBe(1500);
  });

  it("fuel-adjusted revenue per loaded mile: (revenue − the week's fuel) / loaded miles; none without miles", () => {
    // 1,000 miles, $3,000 revenue, $750 fuel → $2.25 a mile; the second week has fuel and no miles.
    const s = expenseWeeklyStats([ex("2026-11-01", "fuel", 75000), ex("2026-11-08", "fuel", 1000)], [wk("2026-11-01", 300000, 10000)], WEEKS);
    expect(s.fuelPerMile.values[0]).toEqual([225, null, null]);
    expect(chartCsv(s.fuelPerMile).split("\r\n")[1]).toBe("2026-11-01,2.25");
  });

  it("the new weekly charts have an export", () => {
    for (const k of ["fuel", "tolls", "fuel_per_mile"]) expect(isWeeklyChart(k)).toBe(true);
  });
});

describe("the monthly fuel charts", () => {
  const MONTHS = ["2026-10-01", "2026-11-01"];
  const m = (month_start: string, kind: StatsExpenseMonthRow["kind"], amount_cents: number, gallons_milli: number): StatsExpenseMonthRow => ({ month_start, kind, entries: 1, amount_cents, gallons_milli });

  it("fuel cost, gallons and the average price per gallon by month (fuel only)", () => {
    const s = expenseMonthlyStats([m("2026-11-01", "fuel", 37500, 100000), m("2026-11-01", "def", 2000, 5000)], MONTHS);
    expect(s.fuelCost.values.map((v) => v[0][0])).toEqual([0, 37500]);
    expect(s.gallons.values.map((v) => v[0][0])).toEqual([0, 100000]);
    expect(s.pricePerGallon.values[0]).toEqual([null, 375]);
    expect(s.fuelCost.categories.map((c) => c.title)).toEqual(["Oct 2026", "Nov 2026"]);
    expect(formatValue("gallons", 100500)).toBe("100.5");
    expect(formatValue("per_gallon", 375)).toBe("$3.75");
  });
});

describe("the Trucks tab's costs", () => {
  const T1 = "11111111-1111-4111-8111-111111111111";
  const T2 = "22222222-2222-4222-8222-222222222222";
  const row = (key: string | null, name: string | null, revenue: number): ReportBreakdownRow => ({ key, name, inactive: false, loads: 2, revenue_cents: revenue, loaded_tenths: 10000, miles_revenue_cents: revenue, on_time: 1, on_time_known: 2 });

  it("adds fuel, tolls, repairs and net to each truck; a truck with costs and no loads gets its own line", () => {
    const plain = breakdownLines([row(T1, "1031", 500000), row(null, null, 100000)], "trucks", 600000);
    const lines = withTruckCosts(plain, [
      { truck_id: T1, unit_number: "1031", fuel_cents: 80000, toll_cents: 5000, maintenance_cents: 25000 },
      { truck_id: T2, unit_number: "1032", fuel_cents: 10000, toll_cents: 0, maintenance_cents: 0 },
    ], 600000);
    expect(lines.map((l) => [l.name, l.costs?.netCents])).toEqual([
      ["1031", 390000],
      ["No truck", 100000],
      ["1032", -10000],
    ]);
    expect(costTotals(lines)).toEqual({ fuelCents: 90000, tollCents: 5000, maintenanceCents: 25000, netCents: 480000 });
    expect(sortLines(lines, { key: "net", dir: "asc" }).map((l) => l.name)).toEqual(["1032", "No truck", "1031"]);
    const csv = breakdownCsv("trucks", lines).split("\r\n");
    expect(csv[0].endsWith("On-time %,Fuel,Tolls,Maintenance,Net")).toBe(true);
    expect(csv[1].endsWith(",800.00,50.00,250.00,3900.00")).toBe(true);
    expect(breakdownCsv("drivers", plain).split("\r\n")[0]).not.toContain("Fuel");
  });
});
