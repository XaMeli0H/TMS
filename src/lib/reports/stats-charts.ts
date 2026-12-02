// The charts of the Stats tab (Phase 6b): the database's rows (stats_* of
// migrations 0011 §4 and 0013 §10) laid out as categories × series, the
// empty days, weeks, months and hours filled with zero; the series named and
// toned; the axis scale; the values as the charts, their tables and the CSV
// write them. Every ratio is one integer division (metrics.ts). Pure.
import { centsToDecimal } from "@/lib/accounting/csv";
import { formatDate } from "@/lib/format/datetime";
import { formatCents } from "@/lib/format/money";
import { toCsv } from "@/lib/grid/csv";
import type { ColumnDef } from "@/lib/grid/types";
import { CHARGE_KINDS, inactiveMemberLabel, LOAD_TYPES } from "@/lib/loads/model";
import { OWNERSHIP_OPTIONS } from "@/lib/trucks/model";
import type {
  AssetType,
  StatsDeliveringFuelRow,
  StatsEnteredRow,
  StatsExpenseMonthRow,
  StatsExpenseRow,
  StatsMaintenanceRow,
  StatsMovedRow,
  StatsOwnershipRow,
  StatsSalesRow,
  StatsTrucksHourRow,
  StatsWeeklyRow,
} from "@/types/database";
import { divRound, formatTenths, perMileCents, relativeChange, type Change } from "./metrics";
import type { DateRange } from "./period";
import { daysOf, WEEKDAY_LABELS } from "./stats";

/** What a chart's numbers are: counts, cents, tenths of a mile, cents per mile, thousandths of a gallon, or cents per gallon. */
export type ValueUnit = "count" | "cents" | "tenths" | "per_mile" | "gallons" | "per_gallon";

/** A series' colour: one of the six series tokens (--series-1 … --series-6) or the muted "Other" (--series-other). */
export type SeriesTone = 1 | 2 | 3 | 4 | 5 | 6 | "other";

export type Series = { key: string; label: string; tone: SeriesTone };
/** A point of the x axis: its short label under the chart and its full name in the table and tooltips. */
export type Category = { key: string; label: string; title: string };
/** The bars side by side in one category (last week and this week), the earlier one faded. */
export type BarGroup = { key: string; label: string; faded: boolean };

/** Stacked bars: values[category][group][series]. */
export type BarChart = { kind: "bars"; unit: ValueUnit; categories: Category[]; groups: BarGroup[]; series: Series[]; values: number[][][] };
/** Lines: values[series][category]; null where the value is not defined (no miles). */
export type LineChart = { kind: "lines"; unit: ValueUnit; categories: Category[]; series: Series[]; values: (number | null)[][] };
export type Chart = BarChart | LineChart;

/** A dispatcher or sales rep chart shows this many people; the rest are one "Other" series. */
export const TOP_SERIES = 5;

export const WEEK_GROUPS: BarGroup[] = [
  { key: "last", label: "Last week", faded: true },
  { key: "this", label: "This week", faded: false },
];
const ONE_GROUP: BarGroup[] = [{ key: "all", label: "", faded: false }];
const TONES: SeriesTone[] = [1, 2, 3, 4, 5, 6];
const COUNT = new Intl.NumberFormat("en-US");

/** No value above zero anywhere: the chart says "No data for this period". */
export function isEmpty(c: Chart): boolean {
  return c.kind === "bars" ? !c.values.some((g) => g.some((s) => s.some((v) => v > 0))) : !c.values.some((s) => s.some((v) => v !== null && v > 0));
}

/** The sum of a bar (one group of one category). */
export function barTotal(c: BarChart, cat: number, group: number): number {
  return c.values[cat][group].reduce((a, v) => a + v, 0);
}

// ── Values as people read them ──────────────────────────────────────────────

/** A value in a table or tooltip: "1,234", "$1,234.50", "1,234" miles, "$2.45". "—" for null. */
export function formatValue(unit: ValueUnit, v: number | null): string {
  if (v === null) return "—";
  switch (unit) {
    case "count":
      return COUNT.format(v);
    case "cents":
      return formatCents(v, { cents: "if_any" });
    case "tenths":
      return formatTenths(v);
    case "per_mile":
    case "per_gallon":
      return formatCents(v);
    case "gallons":
      return GALLONS.format(v / 1000);
  }
}

const GALLONS = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

/** A value on the axis: whole dollars, whole miles. */
export function formatAxis(unit: ValueUnit, v: number): string {
  if (unit === "cents") return formatCents(v, { cents: false });
  if (unit === "gallons") return COUNT.format(Math.round(v / 1000));
  return formatValue(unit, v);
}

// ── The phone's narrow drawing (docs/mobile.md) ─────────────────────────────

const COMPACT = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/**
 * A value on a phone's axis, short enough for a 40px gutter: "$25K", "$1.2M", "12K" miles; small
 * values as formatAxis writes them ("$500", "7"). The table under the chart keeps every exact number.
 */
export function formatAxisCompact(unit: ValueUnit, v: number): string {
  const whole = unit === "cents" ? v / 100 : unit === "tenths" ? v / 10 : unit === "gallons" ? v / 1000 : null;
  if (whole === null || Math.abs(whole) < 1000) return formatAxis(unit, v);
  const text = COMPACT.format(whole);
  return unit === "cents" ? (whole < 0 ? `−$${text.slice(1)}` : `$${text}`) : text;
}

/**
 * Every how many categories an x-axis label is written so that none overlaps the next: labels of
 * `maxChars` characters (about `charW` px each, plus a gap) over `width` px for `count` categories.
 * 1 when they all fit. The desktop keeps its own rule (at most 13 labels).
 */
export function labelStep(count: number, maxChars: number, width: number, charW = 6.4): number {
  if (count <= 1) return 1;
  const room = Math.max(1, Math.floor(width / (maxChars * charW + 10)));
  return Math.max(1, Math.ceil(count / room));
}

/** A value label above a bar is drawn only when it fits the bar's slot (`slot` px, 10px text); otherwise the table carries it. */
export function valueLabelFits(texts: readonly string[], slot: number, charW = 5.8): boolean {
  const longest = texts.reduce((a, t) => Math.max(a, t.length), 0);
  return longest * charW + 2 <= slot;
}

/** A value in the CSV: a plain number a spreadsheet reads (dollars with cents, miles with their tenth). */
export function csvValue(unit: ValueUnit, v: number | null): string {
  if (v === null) return "";
  if (unit === "cents" || unit === "per_mile" || unit === "per_gallon") return centsToDecimal(v);
  if (unit === "tenths") return `${Math.trunc(v / 10)}.${Math.abs(v % 10)}`;
  if (unit === "gallons") return `${Math.trunc(v / 1000)}.${String(Math.abs(v % 1000)).padStart(3, "0")}`;
  return String(v);
}

/** The smallest step of each unit: a load, a dollar, a mile, a cent. */
const MIN_STEP: Record<ValueUnit, number> = { count: 1, cents: 100, tenths: 10, per_mile: 1, gallons: 1000, per_gallon: 1 };

/**
 * The value axis for values up to `max`: a "nice" step (1, 2 or 5 × a power
 * of ten, never below the unit's smallest step) giving at most about five
 * gridlines, the top at a whole step at or above `max`, and the ticks from 0.
 */
export function niceScale(max: number, unit: ValueUnit): { top: number; ticks: number[] } {
  const min = MIN_STEP[unit];
  let step = min;
  if (max > 0) {
    const rough = max / 4;
    const mag = 10 ** Math.floor(Math.log10(rough));
    step = Math.max(min, [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= rough)!);
    step = Math.ceil(step / min) * min;
  }
  const top = max > 0 ? Math.ceil(max / step) * step : step * 4;
  const ticks: number[] = [];
  for (let t = 0; t <= top; t += step) ticks.push(t);
  return { top, ticks };
}

/**
 * The scale of a line chart, which may dip below zero (a week whose fuel cost
 * more than its loads brought): niceScale's steps over the whole span, zero
 * always on a tick. Without negatives it is niceScale with bottom 0.
 */
export function niceRange(min: number, max: number, unit: ValueUnit): { bottom: number; top: number; ticks: number[] } {
  if (min >= 0) return { bottom: 0, ...niceScale(max, unit) };
  const step = niceScale(Math.max(max, 0) - min, unit).ticks[1];
  const bottom = Math.floor(min / step) * step;
  const top = max > 0 ? Math.ceil(max / step) * step : 0;
  const ticks: number[] = [];
  for (let t = bottom; t <= top; t += step) ticks.push(t);
  return { bottom, top, ticks };
}

// ── Series of people ────────────────────────────────────────────────────────

/**
 * People as series: the TOP_SERIES largest by `value` (ties by name) each its
 * own series, the rest together as "Other" — unless only one would be left,
 * which then keeps its own series. A null key (no dispatcher, no sales rep)
 * is "none". `index` maps a key to its series.
 */
export function topSeries(totals: readonly { key: string | null; label: string; value: number }[]): { series: Series[]; index: (key: string | null) => number } {
  const sorted = [...totals].sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "en-US"));
  const own = sorted.length <= TOP_SERIES + 1 ? sorted : sorted.slice(0, TOP_SERIES);
  const series: Series[] = own.map((t, i) => ({ key: t.key ?? "none", label: t.label, tone: TONES[i] }));
  if (own.length < sorted.length) series.push({ key: "other", label: "Other", tone: "other" });
  const at = new Map(own.map((t, i) => [t.key ?? "none", i]));
  return { series, index: (key) => at.get(key ?? "none") ?? series.length - 1 };
}

/** A person's name on a chart: the name, "… · inactive" for a former member, `none` without a person. */
function personLabel(key: string | null, name: string | null, none: string, inactive = false): string {
  if (key === null) return none;
  if (inactive) return inactiveMemberLabel(name);
  return name ?? "Unnamed member";
}

/** Totals per key, keeping the first label seen. */
function totalsBy<R>(rows: readonly R[], key: (r: R) => string | null, label: (r: R) => string, value: (r: R) => number) {
  const m = new Map<string | null, { key: string | null; label: string; value: number }>();
  for (const r of rows) {
    const k = key(r);
    const t = m.get(k) ?? { key: k, label: label(r), value: 0 };
    t.value += value(r);
    m.set(k, t);
  }
  return [...m.values()];
}

// ── This week against last week ─────────────────────────────────────────────

export type WeekPair = { thisWeek: DateRange; lastWeek: DateRange };

/** The seven weekdays; the table names both dates ("Sun, Nov 8 and Nov 15"). */
export function weekdayCategories(p: WeekPair): Category[] {
  const last = daysOf(p.lastWeek);
  const cur = daysOf(p.thisWeek);
  return WEEKDAY_LABELS.map((label, i) => ({ key: label, label, title: `${label}, ${shortDate(last[i])} and ${shortDate(cur[i])}` }));
}

/** "Nov 8". */
export function shortDate(d: string): string {
  return formatDate(d).replace(/, \d{4}$/, "");
}

/** [last week, this week] → day index 0–6 of `day`, or null outside both weeks. */
function slotOf(p: WeekPair, day: string): { group: number; day: number } | null {
  for (const [group, w] of [p.lastWeek, p.thisWeek].entries()) {
    if (day >= w.from && day <= w.to) return { group, day: daysOf(w).indexOf(day) };
  }
  return null;
}

function emptyBars(cats: number, groups: number, series: number): number[][][] {
  return Array.from({ length: cats }, () => Array.from({ length: groups }, () => Array<number>(series).fill(0)));
}

export type EnteredStats = {
  /** Loads entered by day and dispatcher, last week beside this week. */
  loads: BarChart;
  /** Linehaul of the loads entered by day. */
  linehaul: BarChart;
  thisWeekLoads: number;
  lastWeekLoads: number;
  /** This week's loads against last week's, in percent. */
  change: Change;
};

export function enteredStats(rows: readonly StatsEnteredRow[], p: WeekPair): EnteredStats {
  const people = topSeries(
    totalsBy(rows, (r) => r.dispatcher_member_id, (r) => personLabel(r.dispatcher_member_id, r.dispatcher_name, "No dispatcher"), (r) => r.loads),
  );
  const categories = weekdayCategories(p);
  const loads = emptyBars(7, 2, people.series.length);
  const linehaul = emptyBars(7, 2, 1);
  const weekLoads = [0, 0];
  for (const r of rows) {
    const s = slotOf(p, r.day);
    if (!s) continue;
    loads[s.day][s.group][people.index(r.dispatcher_member_id)] += r.loads;
    linehaul[s.day][s.group][0] += r.linehaul_cents;
    weekLoads[s.group] += r.loads;
  }
  return {
    loads: { kind: "bars", unit: "count", categories, groups: WEEK_GROUPS, series: people.series, values: loads },
    linehaul: { kind: "bars", unit: "cents", categories, groups: WEEK_GROUPS, series: [{ key: "linehaul", label: "Linehaul", tone: 1 }], values: linehaul },
    thisWeekLoads: weekLoads[1],
    lastWeekLoads: weekLoads[0],
    change: relativeChange(weekLoads[1], weekLoads[0]),
  };
}

const CHARGE_COLUMNS = {
  linehaul: "linehaul_cents",
  fuel_surcharge: "fuel_surcharge_cents",
  detention: "detention_cents",
  lumper: "lumper_cents",
  storage: "storage_cents",
  misc: "misc_cents",
} as const satisfies Partial<Record<(typeof CHARGE_KINDS)[number]["value"], keyof StatsMovedRow>>;
/** The kinds stats_moved has a column for; its misc holds every other kind (0047). */
const MOVED_KINDS = CHARGE_KINDS.filter((k): k is Extract<typeof k, { value: keyof typeof CHARGE_COLUMNS }> => k.value in CHARGE_COLUMNS);

export type MovedStats = {
  /** Charges by day and kind, last week beside this week. */
  charges: BarChart;
  /** Loads by day. */
  count: BarChart;
  /** Each week's charges: [last week, this week]. */
  weekCents: [number, number];
};

/** Delivered or picked up loads (stats_moved) by day: every kind of charge that has an amount (linehaul always). */
export function movedStats(rows: readonly StatsMovedRow[], p: WeekPair): MovedStats {
  const kinds = MOVED_KINDS.filter((k) => k.value === "linehaul" || rows.some((r) => r[CHARGE_COLUMNS[k.value]] > 0));
  const series: Series[] = kinds.map((k) => ({ key: k.value, label: k.label, tone: TONES[MOVED_KINDS.findIndex((x) => x.value === k.value)] }));
  const categories = weekdayCategories(p);
  const charges = emptyBars(7, 2, series.length);
  const count = emptyBars(7, 2, 1);
  const weekCents: [number, number] = [0, 0];
  for (const r of rows) {
    const s = slotOf(p, r.day);
    if (!s) continue;
    kinds.forEach((k, i) => {
      charges[s.day][s.group][i] += r[CHARGE_COLUMNS[k.value]];
      weekCents[s.group] += r[CHARGE_COLUMNS[k.value]];
    });
    count[s.day][s.group][0] += r.loads;
  }
  return {
    charges: { kind: "bars", unit: "cents", categories, groups: WEEK_GROUPS, series, values: charges },
    count: { kind: "bars", unit: "count", categories, groups: WEEK_GROUPS, series: [{ key: "loads", label: "Loads", tone: 1 }], values: count },
    weekCents,
  };
}

// ── By week ─────────────────────────────────────────────────────────────────

/** The weeks of the range by their Sunday: "Nov 8" under the chart, "Week of Nov 8, 2026" in the table. */
export function weekCategories(weeks: readonly string[]): Category[] {
  return weeks.map((w) => ({ key: w, label: shortDate(w), title: `Week of ${formatDate(w)}` }));
}

export type WeeklyStats = {
  /** Loaded and empty miles of the delivered loads, stacked. */
  miles: BarChart;
  /** Revenue per loaded mile of all delivered loads. */
  perMile: LineChart;
  /** Revenue per loaded mile by load type (the types the range has). */
  byType: LineChart;
  /** Linehaul of the delivered loads. */
  linehaul: BarChart;
};

export function weeklyStats(rows: readonly StatsWeeklyRow[], weeks: readonly string[]): WeeklyStats {
  const categories = weekCategories(weeks);
  const at = new Map(weeks.map((w, i) => [w, i]));
  const n = weeks.length;
  const miles = emptyBars(n, 1, 2);
  const linehaul = emptyBars(n, 1, 1);
  const revenue = Array<number>(n).fill(0);
  const loaded = Array<number>(n).fill(0);
  const types = LOAD_TYPES.filter((t) => rows.some((r) => r.load_type === t.value));
  const typeRevenue = types.map(() => Array<number>(n).fill(0));
  const typeLoaded = types.map(() => Array<number>(n).fill(0));
  for (const r of rows) {
    const i = at.get(r.week_start);
    if (i === undefined) continue;
    miles[i][0][0] += r.loaded_tenths;
    miles[i][0][1] += r.empty_tenths;
    linehaul[i][0][0] += r.linehaul_cents;
    revenue[i] += r.miles_revenue_cents;
    loaded[i] += r.loaded_tenths;
    const t = types.findIndex((x) => x.value === r.load_type);
    typeRevenue[t][i] += r.miles_revenue_cents;
    typeLoaded[t][i] += r.loaded_tenths;
  }
  return {
    miles: {
      kind: "bars",
      unit: "tenths",
      categories,
      groups: ONE_GROUP,
      series: [
        { key: "loaded", label: "Loaded", tone: 1 },
        { key: "empty", label: "Empty", tone: 3 },
      ],
      values: miles,
    },
    perMile: { kind: "lines", unit: "per_mile", categories, series: [{ key: "all", label: "All loads", tone: 1 }], values: [revenue.map((c, i) => perMileCents(c, loaded[i]))] },
    byType: {
      kind: "lines",
      unit: "per_mile",
      categories,
      series: types.map((t) => ({ key: t.value, label: t.label, tone: TONES[LOAD_TYPES.findIndex((x) => x.value === t.value)] })),
      values: types.map((_, k) => typeRevenue[k].map((c, i) => perMileCents(c, typeLoaded[k][i]))),
    },
    linehaul: { kind: "bars", unit: "cents", categories, groups: ONE_GROUP, series: [{ key: "linehaul", label: "Linehaul", tone: 1 }], values: linehaul },
  };
}

/** Revenue of the delivered loads by week and sales rep: the TOP_SERIES largest over the range, the rest as "Other". */
export function salesStats(rows: readonly StatsSalesRow[], weeks: readonly string[]): BarChart {
  const people = topSeries(
    totalsBy(rows, (r) => r.sales_rep_member_id, (r) => personLabel(r.sales_rep_member_id, r.sales_rep_name, "No sales rep", r.inactive), (r) => r.revenue_cents),
  );
  const at = new Map(weeks.map((w, i) => [w, i]));
  const values = emptyBars(weeks.length, 1, people.series.length);
  for (const r of rows) {
    const i = at.get(r.week_start);
    if (i !== undefined) values[i][0][people.index(r.sales_rep_member_id)] += r.revenue_cents;
  }
  return { kind: "bars", unit: "cents", categories: weekCategories(weeks), groups: ONE_GROUP, series: people.series, values };
}

const UNIT_SERIES: Record<AssetType, Series> = {
  truck: { key: "truck", label: "Trucks", tone: 1 },
  trailer: { key: "trailer", label: "Trailers", tone: 3 },
};

/** Completed repair cost by week of completion: a line for trucks and one for trailers, and the range's total. */
export function maintenanceStats(rows: readonly StatsMaintenanceRow[], weeks: readonly string[]): { chart: LineChart; totalCents: number } {
  const at = new Map(weeks.map((w, i) => [w, i]));
  const values = [Array<number>(weeks.length).fill(0), Array<number>(weeks.length).fill(0)];
  let totalCents = 0;
  for (const r of rows) {
    const i = at.get(r.week_start);
    if (i === undefined) continue;
    values[r.unit_type === "truck" ? 0 : 1][i] += r.cost_cents;
    totalCents += r.cost_cents;
  }
  return { chart: { kind: "lines", unit: "cents", categories: weekCategories(weeks), series: [UNIT_SERIES.truck, UNIT_SERIES.trailer], values }, totalCents };
}

// ── Truck expenses (Phase 11) ───────────────────────────────────────────────

export type ExpenseWeeklyStats = {
  /** Fuel bought by week of its day. */
  fuel: BarChart;
  /** Tolls by week. */
  tolls: BarChart;
  /** (Revenue of the delivered loads with loaded miles − that week's fuel of the trucks that delivered) per loaded mile. */
  fuelPerMile: LineChart;
  fuelCents: number;
  tollCents: number;
};

/**
 * The weekly expense charts: fuel and tolls of each week (stats_expenses),
 * and the fuel-adjusted revenue per loaded mile, which takes the week's
 * delivered loads (stats_weekly: their revenue and loaded miles) less that
 * week's fuel of the trucks that delivered a load in it
 * (stats_delivering_fuel, owner decision 2026-11-17): a truck that sat idle
 * does not weigh on the loads that moved. A week without loaded miles has no
 * value. The Weekly fuel cost chart keeps every truck's fuel.
 */
export function expenseWeeklyStats(
  rows: readonly StatsExpenseRow[],
  weekly: readonly StatsWeeklyRow[],
  weeks: readonly string[],
  deliveringFuel: readonly StatsDeliveringFuelRow[],
): ExpenseWeeklyStats {
  const categories = weekCategories(weeks);
  const at = new Map(weeks.map((w, i) => [w, i]));
  const n = weeks.length;
  const fuel = emptyBars(n, 1, 1);
  const tolls = emptyBars(n, 1, 1);
  const revenue = Array<number>(n).fill(0);
  const loaded = Array<number>(n).fill(0);
  const movedFuel = Array<number>(n).fill(0);
  for (const r of deliveringFuel) {
    const i = at.get(r.week_start);
    if (i !== undefined) movedFuel[i] += r.fuel_cents;
  }
  let fuelCents = 0;
  let tollCents = 0;
  for (const r of rows) {
    const i = at.get(r.week_start);
    if (i === undefined) continue;
    if (r.kind === "fuel") {
      fuel[i][0][0] += r.amount_cents;
      fuelCents += r.amount_cents;
    } else if (r.kind === "toll") {
      tolls[i][0][0] += r.amount_cents;
      tollCents += r.amount_cents;
    }
  }
  for (const r of weekly) {
    const i = at.get(r.week_start);
    if (i === undefined) continue;
    revenue[i] += r.miles_revenue_cents;
    loaded[i] += r.loaded_tenths;
  }
  return {
    fuel: { kind: "bars", unit: "cents", categories, groups: ONE_GROUP, series: [{ key: "fuel", label: "Fuel", tone: 1 }], values: fuel },
    tolls: { kind: "bars", unit: "cents", categories, groups: ONE_GROUP, series: [{ key: "tolls", label: "Tolls", tone: 2 }], values: tolls },
    fuelPerMile: {
      kind: "lines",
      unit: "per_mile",
      categories,
      series: [{ key: "fuel_adjusted", label: "After fuel", tone: 1 }],
      values: [revenue.map((c, i) => perMileCents(c - movedFuel[i], loaded[i]))],
    },
    fuelCents,
    tollCents,
  };
}

export type ExpenseMonthlyStats = { fuelCost: BarChart; gallons: BarChart; pricePerGallon: LineChart };

/** "Nov" under the chart, "Nov 2026" in the table, for months given by their first day. */
export function monthCategories(months: readonly string[]): Category[] {
  return months.map((m) => ({ key: m, label: MONTH.format(new Date(`${m}T12:00:00Z`)), title: MONTH_YEAR.format(new Date(`${m}T12:00:00Z`)) }));
}

/** Fuel by month (stats_expenses_monthly): its cost, its gallons and the average price per gallon (none in a month without gallons). */
export function expenseMonthlyStats(rows: readonly StatsExpenseMonthRow[], months: readonly string[]): ExpenseMonthlyStats {
  const categories = monthCategories(months);
  const at = new Map(months.map((m, i) => [m, i]));
  const cost = emptyBars(months.length, 1, 1);
  const gallons = emptyBars(months.length, 1, 1);
  for (const r of rows) {
    const i = at.get(r.month_start);
    if (i === undefined || r.kind !== "fuel") continue;
    cost[i][0][0] += r.amount_cents;
    gallons[i][0][0] += r.gallons_milli;
  }
  return {
    fuelCost: { kind: "bars", unit: "cents", categories, groups: ONE_GROUP, series: [{ key: "fuel", label: "Fuel", tone: 1 }], values: cost },
    gallons: { kind: "bars", unit: "gallons", categories, groups: ONE_GROUP, series: [{ key: "gallons", label: "Gallons", tone: 3 }], values: gallons },
    pricePerGallon: {
      kind: "lines",
      unit: "per_gallon",
      categories,
      series: [{ key: "per_gallon", label: "Per gallon", tone: 1 }],
      values: [cost.map((c, i) => (gallons[i][0][0] > 0 ? divRound(c[0][0] * 1000, gallons[i][0][0]) : null))],
    },
  };
}

// ── Fleet ───────────────────────────────────────────────────────────────────

/** The series of the own names past the free tones (not a "custom:<label>" key, so no name can take it). */
const OTHER_KEY = "custom-other";

/**
 * Units alive at each month's end by ownership (the kinds the room has), one
 * chart per unit type: the presets in their order and tones, then the room's
 * own names (0032, option_label) by label in the tones left free; when
 * there are more names than free tones, the last tone's place is one "Other"
 * series of the rest (as topSeries does for people).
 */
export function ownershipStats(rows: readonly StatsOwnershipRow[], months: readonly string[]): Record<AssetType, BarChart> {
  const categories = monthCategories(months);
  const at = new Map(months.map((m, i) => [m, i]));
  const keyOf = (r: StatsOwnershipRow) => (r.ownership === "custom" ? `custom:${r.option_label ?? ""}` : r.ownership);
  const chart = (type: AssetType): BarChart => {
    const own = rows.filter((r) => r.unit_type === type);
    const presets: Series[] = OWNERSHIP_OPTIONS.filter((o) => own.some((r) => r.ownership === o.value)).map((o) => ({
      key: o.value,
      label: o.label,
      tone: TONES[OWNERSHIP_OPTIONS.findIndex((x) => x.value === o.value)],
    }));
    const named = [...new Set(own.filter((r) => r.ownership === "custom" && r.option_label).map((r) => r.option_label as string))].sort((a, b) => a.localeCompare(b, "en-US"));
    // Own names take the tones the chart's presets leave free, the sixth first; the names past them are one "Other" series.
    const free = [TONES[OWNERSHIP_OPTIONS.length], ...TONES.slice(0, OWNERSHIP_OPTIONS.length)].filter((t) => !presets.some((p) => p.tone === t));
    const shown = named.length <= free.length ? named : named.slice(0, free.length - 1);
    const custom: Series[] = shown.map((label, i) => ({ key: `custom:${label}`, label, tone: free[i] }));
    const rest = shown.length < named.length;
    if (rest) custom.push({ key: OTHER_KEY, label: "Other", tone: "other" });
    const series = [...presets, ...custom];
    const index = new Map(series.map((s, i) => [s.key, i]));
    const values = emptyBars(months.length, 1, series.length);
    for (const r of own) {
      const i = at.get(r.month_start);
      const k = index.get(keyOf(r)) ?? (rest && r.ownership === "custom" ? index.get(OTHER_KEY) : undefined);
      if (i !== undefined && k !== undefined) values[i][0][k] += r.units;
    }
    return { kind: "bars", unit: "count", categories, groups: ONE_GROUP, series, values };
  };
  return { truck: chart("truck"), trailer: chart("trailer") };
}

const MONTH = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const MONTH_YEAR = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/** "1 AM" of an instant in `tz`. */
export function hourLabel(iso: string, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", timeZone: tz }).format(new Date(iso));
}

/** Active trucks busy with a load and free, by hour of the day (the hours that have begun). */
export function trucksByHour(rows: readonly StatsTrucksHourRow[], tz: string): BarChart {
  const categories = rows.map((r) => {
    const label = hourLabel(r.hour_start, tz);
    return { key: r.hour_start, label, title: label };
  });
  return {
    kind: "bars",
    unit: "count",
    categories,
    groups: ONE_GROUP,
    series: [
      { key: "busy", label: "On a load", tone: 1 },
      { key: "free", label: "Free", tone: "other" },
    ],
    values: rows.map((r) => [[r.busy, r.free]]),
  };
}

// ── The weekly charts' CSV ──────────────────────────────────────────────────

export const WEEKLY_CHARTS = [
  { key: "miles", title: "Weekly total miles" },
  { key: "per_mile", title: "Weekly $ per loaded mile" },
  { key: "by_type", title: "Contract vs spot $ per mile" },
  { key: "linehaul", title: "Weekly linehaul" },
  { key: "sales", title: "Sales distribution" },
  { key: "maintenance", title: "Weekly maintenance cost" },
  { key: "fuel", title: "Weekly fuel cost" },
  { key: "tolls", title: "Weekly tolls" },
  { key: "fuel_per_mile", title: "Weekly fuel-adjusted $ per loaded mile" },
] as const;
export type WeeklyChartKey = (typeof WEEKLY_CHARTS)[number]["key"];

export function isWeeklyChart(v: unknown): v is WeeklyChartKey {
  return typeof v === "string" && WEEKLY_CHARTS.some((c) => c.key === v);
}

/** The charts by month (the last OWNERSHIP_MONTHS months) and of the fleet, exported too (QA MON-8). */
export const MONTHLY_CHARTS = [
  { key: "fuel_month", title: "Fuel cost by month" },
  { key: "gallons_month", title: "Gallons by month" },
  { key: "price_month", title: "Average price per gallon by month" },
  { key: "truck_ownership", title: "Truck ownership" },
  { key: "trailer_ownership", title: "Trailer ownership" },
] as const;
export type MonthlyChartKey = (typeof MONTHLY_CHARTS)[number]["key"];
/** Trucks by hour of one day (the URL's `day`). */
export const HOURS_CHART = "trucks_by_hour";

/** Every chart of the Stats tab with an Export link (the four week-against-week ones have none). */
export type StatsChartKey = WeeklyChartKey | MonthlyChartKey | typeof HOURS_CHART;

export function isStatsChart(v: unknown): v is StatsChartKey {
  return isWeeklyChart(v) || v === HOURS_CHART || (typeof v === "string" && MONTHLY_CHARTS.some((c) => c.key === v));
}

/** The CSV's first column of a chart: "Week of" (its Sunday), "Month" (its first day) or "Hour" (its start). */
export function chartFirstHeader(key: StatsChartKey): string {
  return isWeeklyChart(key) ? "Week of" : key === HOURS_CHART ? "Hour" : "Month";
}

/**
 * A chart as CSV: one row per category (a week's Sunday, a month's first day
 * or an hour's start, ISO; `first` names that column), a column per series,
 * and for stacked bars of more than one series their total.
 */
export function chartCsv(c: Chart, first = "Week of"): string {
  const n = c.series.length;
  const value = (i: number, s: number): number | null => (c.kind === "bars" ? c.values[i][0][s] : c.values[s][i]);
  const cols: ColumnDef<number>[] = [
    { key: "week", header: first, cell: (i) => c.categories[i].key, csv: (i) => c.categories[i].key },
    ...c.series.map((s, k): ColumnDef<number> => ({ key: s.key, header: s.label, cell: (i) => csvValue(c.unit, value(i, k)), csv: (i) => csvValue(c.unit, value(i, k)) })),
  ];
  if (c.kind === "bars" && n > 1) cols.push({ key: "total", header: "Total", cell: (i) => csvValue(c.unit, barTotal(c, i, 0)), csv: (i) => csvValue(c.unit, barTotal(c, i, 0)) });
  return toCsv(cols, c.categories.map((_, i) => i));
}
