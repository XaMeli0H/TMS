// The Reports screen's URL state (Phase 6): the period (a preset, or a custom
// `from`–`to`), the breakdown tab and its sort, read from the query and
// written back into links; the breakdown's rows as the table shows them. Pure.
import { isIsoDate } from "@/lib/grid/url-state";
import { inactiveMemberLabel } from "@/lib/loads/model";
import type { ReportBreakdownRow, ReportBy, ReportTruckCostRow } from "@/types/database";
import { perMileCents, shareTenths } from "./metrics";
import { customPeriod, DEFAULT_PERIOD, isPeriodPreset, presetPeriod, type DateRange, type Period, type PeriodKey } from "./period";

export const REPORTS_PATH = "/reports";

export const BREAKDOWNS = [
  { key: "customers", label: "Customers", by: "customer", column: "Customer", none: "No customer" },
  { key: "drivers", label: "Drivers", by: "driver", column: "Driver", none: "No driver" },
  { key: "dispatchers", label: "Dispatchers", by: "dispatcher", column: "Dispatcher", none: "No dispatcher" },
  { key: "trucks", label: "Trucks", by: "truck", column: "Truck", none: "No truck" },
] as const satisfies readonly { key: string; label: string; by: ReportBy; column: string; none: string }[];

export type BreakdownKey = (typeof BREAKDOWNS)[number]["key"];
export const DEFAULT_BREAKDOWN: BreakdownKey = "customers";

export function breakdownOf(key: BreakdownKey) {
  return BREAKDOWNS.find((b) => b.key === key)!;
}

export const SORT_KEYS = ["name", "loads", "revenue", "share", "miles", "rate", "on_time", "fuel", "tolls", "other", "maintenance", "net"] as const;
/** The sort keys of the truck costs: only the Trucks tab has their columns. */
export const COST_SORT_KEYS: readonly SortKey[] = ["fuel", "tolls", "other", "maintenance", "net"];
export type SortKey = (typeof SORT_KEYS)[number];
export type Sort = { key: SortKey; dir: "asc" | "desc" };
export const DEFAULT_SORT: Sort = { key: "revenue", dir: "desc" };

export type ReportsState = {
  /** The preset in the URL, or "custom" when `from` and `to` are given. */
  period: PeriodKey;
  /** A custom range as given (either order); null for a preset. */
  range: DateRange | null;
  by: BreakdownKey;
  sort: Sort;
};

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * The state of a request's query. Two real dates in `from` and `to` make a
 * custom range (whatever `period` says); one alone, or an unknown preset, is
 * the default period. An unknown tab or sort is the default.
 */
export function parseReportsState(sp: Params): ReportsState {
  const from = first(sp.from)?.trim() ?? "";
  const to = first(sp.to)?.trim() ?? "";
  const custom = isIsoDate(from) && isIsoDate(to);
  const p = first(sp.period);
  const byRaw = first(sp.by);
  const by = BREAKDOWNS.some((b) => b.key === byRaw) ? (byRaw as BreakdownKey) : DEFAULT_BREAKDOWN;
  const sortRaw = first(sp.sort) ?? "";
  const dir = sortRaw.startsWith("-") ? "desc" : "asc";
  const key = sortRaw.replace(/^-/, "");
  const known = (SORT_KEYS as readonly string[]).includes(key) && (by === "trucks" || !COST_SORT_KEYS.includes(key as SortKey));
  const sort: Sort = known ? { key: key as SortKey, dir } : DEFAULT_SORT;
  return { period: custom ? "custom" : isPeriodPreset(p) ? p : DEFAULT_PERIOD, range: custom ? { from, to } : null, by, sort };
}

/** The state's period on `today` (the room's day). */
export function resolvePeriod(s: ReportsState, today: string): Period & { clipped: boolean } {
  if (s.period === "custom" && s.range) return customPeriod(s.range.from, s.range.to);
  return { ...presetPeriod(s.period === "custom" ? DEFAULT_PERIOD : s.period, today), clipped: false };
}

function query(s: ReportsState): string {
  const u = new URLSearchParams();
  if (s.period === "custom" && s.range) {
    u.set("from", s.range.from);
    u.set("to", s.range.to);
  } else if (s.period !== DEFAULT_PERIOD) u.set("period", s.period);
  if (s.by !== DEFAULT_BREAKDOWN) u.set("by", s.by);
  if (s.sort.key !== DEFAULT_SORT.key || s.sort.dir !== DEFAULT_SORT.dir) u.set("sort", `${s.sort.dir === "desc" ? "-" : ""}${s.sort.key}`);
  const text = u.toString();
  return text === "" ? "" : `?${text}`;
}

/** A link to the screen with `patch` applied. A preset drops a custom range. */
export function reportsHref(s: ReportsState, patch: Partial<ReportsState> = {}): string {
  const next = { ...s, ...patch };
  if (next.period !== "custom") next.range = null;
  return `${REPORTS_PATH}${query(next)}`;
}

/** The CSV of the current breakdown and period (`period` is the resolved one, so the file matches the page). */
export function reportsExportHref(s: ReportsState, period: DateRange): string {
  return `${REPORTS_PATH}/export${query({ ...s, period: "custom", range: { from: period.from, to: period.to } })}`;
}

/** A column header's link: the same column flips its direction; another starts descending (names ascending). */
export function sortHref(s: ReportsState, key: SortKey): string {
  const dir = s.sort.key === key ? (s.sort.dir === "desc" ? "asc" : "desc") : key === "name" ? "asc" : "desc";
  return reportsHref(s, { sort: { key, dir } });
}

/** A breakdown row as the table and the CSV show it: integers and the ratios computed from them. */
export type BreakdownLine = {
  key: string | null;
  /** A deactivated dispatcher's is "<name> · inactive", as the loads screens name former members. */
  name: string;
  inactive: boolean;
  loads: number;
  revenueCents: number;
  /** Tenths of a percent of the period's revenue. */
  shareTenths: number | null;
  loadedTenths: number;
  perMileCents: number | null;
  onTime: number;
  onTimeKnown: number;
  /** Tenths of a percent; null without loads with both times. */
  onTimeTenths: number | null;
  /** The truck's costs of the period (the Trucks tab only; null elsewhere). Net is the revenue less the three. */
  costs: TruckCosts | null;
};

/** A truck's costs: fuel, tolls, other expenses (DEF, scale, parking, other), repairs, and net = revenue less all four (owner decision 2026-11-17). */
export type TruckCosts = { fuelCents: number; tollCents: number; otherCents: number; maintenanceCents: number; netCents: number };

/** The hint of the Net column. */
export const NET_HINT = "Revenue less fuel, tolls, other expenses and repairs.";

/** The rows of breakdown `by` with their ratios; `totalRevenueCents` is the period's revenue (the share's base). */
export function breakdownLines(rows: readonly ReportBreakdownRow[], by: BreakdownKey, totalRevenueCents: number): BreakdownLine[] {
  const def = breakdownOf(by);
  return rows.map((r) => ({
    key: r.key,
    name: r.key === null ? def.none : r.inactive ? inactiveMemberLabel(r.name) : (r.name ?? "Unnamed member"),
    inactive: r.key !== null && r.inactive === true,
    loads: r.loads,
    revenueCents: r.revenue_cents,
    shareTenths: shareTenths(r.revenue_cents, totalRevenueCents),
    loadedTenths: r.loaded_tenths,
    perMileCents: perMileCents(r.miles_revenue_cents, r.loaded_tenths),
    onTime: r.on_time,
    onTimeKnown: r.on_time_known,
    onTimeTenths: shareTenths(r.on_time, r.on_time_known),
    costs: null,
  }));
}

/**
 * The Trucks tab's lines with each truck's costs of the period
 * (report_truck_costs): fuel, tolls, other expenses (DEF, scale, parking,
 * other), completed repairs, and net = revenue less the four (every truck
 * expense and the repairs: owner decision 2026-11-17). A truck with costs and no delivered load gets its own line
 * (no loads, no revenue, a net below zero); the line without a truck has no
 * costs.
 */
export function withTruckCosts(lines: readonly BreakdownLine[], costs: readonly ReportTruckCostRow[], totalRevenueCents: number): BreakdownLine[] {
  const byTruck = new Map(costs.map((c) => [c.truck_id, c]));
  const net = (revenue: number, c: ReportTruckCostRow | undefined): TruckCosts => {
    const fuel = c?.fuel_cents ?? 0;
    const toll = c?.toll_cents ?? 0;
    const other = c?.other_cents ?? 0;
    const maint = c?.maintenance_cents ?? 0;
    return { fuelCents: fuel, tollCents: toll, otherCents: other, maintenanceCents: maint, netCents: revenue - fuel - toll - other - maint };
  };
  const out = lines.map((l) => ({ ...l, costs: net(l.revenueCents, l.key === null ? undefined : byTruck.get(l.key)) }));
  const seen = new Set(lines.map((l) => l.key));
  for (const c of costs) {
    if (seen.has(c.truck_id)) continue;
    out.push({
      key: c.truck_id,
      name: c.unit_number ?? "Unnamed truck",
      inactive: false,
      loads: 0,
      revenueCents: 0,
      shareTenths: shareTenths(0, totalRevenueCents),
      loadedTenths: 0,
      perMileCents: null,
      onTime: 0,
      onTimeKnown: 0,
      onTimeTenths: null,
      costs: net(0, c),
    });
  }
  return out;
}

/** The costs of all lines together (the Trucks tab's Total row). */
export function costTotals(lines: readonly BreakdownLine[]): TruckCosts {
  const t: TruckCosts = { fuelCents: 0, tollCents: 0, otherCents: 0, maintenanceCents: 0, netCents: 0 };
  for (const l of lines) {
    if (!l.costs) continue;
    t.fuelCents += l.costs.fuelCents;
    t.tollCents += l.costs.tollCents;
    t.otherCents += l.costs.otherCents;
    t.maintenanceCents += l.costs.maintenanceCents;
    t.netCents += l.costs.netCents;
  }
  return t;
}

const SORT_VALUE: Record<Exclude<SortKey, "name">, (l: BreakdownLine) => number | null> = {
  loads: (l) => l.loads,
  revenue: (l) => l.revenueCents,
  share: (l) => l.revenueCents,
  miles: (l) => l.loadedTenths,
  rate: (l) => l.perMileCents,
  on_time: (l) => l.onTimeTenths,
  fuel: (l) => l.costs?.fuelCents ?? null,
  tolls: (l) => l.costs?.tollCents ?? null,
  other: (l) => l.costs?.otherCents ?? null,
  maintenance: (l) => l.costs?.maintenanceCents ?? null,
  net: (l) => l.costs?.netCents ?? null,
};

/** The lines in `sort` order; empty values (no rate, no on-time share) last either way; ties by name, then key. */
export function sortLines(lines: readonly BreakdownLine[], sort: Sort): BreakdownLine[] {
  const byName = (a: BreakdownLine, b: BreakdownLine) => a.name.localeCompare(b.name, "en-US") || (a.key ?? "").localeCompare(b.key ?? "");
  const m = sort.dir === "asc" ? 1 : -1;
  return [...lines].sort((a, b) => {
    if (sort.key === "name") return m * byName(a, b);
    const va = SORT_VALUE[sort.key](a);
    const vb = SORT_VALUE[sort.key](b);
    if (va === null || vb === null) return va === vb ? byName(a, b) : va === null ? 1 : -1;
    return m * (va - vb) || byName(a, b);
  });
}

/**
 * Where a row leads: the Delivered tab of the loads list with the row's
 * customer or dispatcher and the period's delivery dates; null for drivers and
 * trucks (the list has no such filter) and for the row without a value. A
 * dispatcher deactivated since links the same way: the loads list accepts a
 * former member's id from a link (loadFilters), so the link finds the loads
 * the row counted.
 */
export function loadsHref(by: BreakdownKey, key: string | null, period: DateRange): string | null {
  if (key === null || (by !== "customers" && by !== "dispatchers")) return null;
  const filter = by === "customers" ? "customer" : "dispatcher";
  return `/loads?tab=delivered&f.${filter}=${encodeURIComponent(key)}&f.delivered=${period.from}..${period.to}`;
}

/** The Delivered tab of the loads list for the period's delivery dates: the loads the indicators count. */
export function deliveredHref(period: DateRange): string {
  return `/loads?tab=delivered&f.delivered=${period.from}..${period.to}`;
}
