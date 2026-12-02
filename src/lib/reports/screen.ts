// The Reports screen's URL state (Phase 6): the period (a preset, or a custom
// `from`–`to`), the breakdown tab and its sort, read from the query and
// written back into links; the breakdown's rows as the table shows them. Pure.
import { isIsoDate } from "@/lib/grid/url-state";
import { inactiveMemberLabel } from "@/lib/loads/model";
import { formatCents } from "@/lib/format/money";
import type { ReportBreakdownRow, ReportBy, ReportDispatcherMoneyRow, ReportTruckCostRow } from "@/types/database";
import { divRound, formatPerMile, formatShare, formatTenths, perMileCents, shareTenths } from "./metrics";
import { customPeriod, DEFAULT_PERIOD, isBucket, isPeriodPreset, presetPeriod, type Bucket, type DateRange, type Period, type PeriodKey } from "./period";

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

export const SORT_KEYS = ["name", "loads", "revenue", "share", "miles", "rate", "empty", "total", "deadhead", "all_rate", "average", "pending", "commission", "profit", "on_time", "fuel", "tolls", "other", "maintenance", "net"] as const;
/** The sort keys of the truck costs: only the Trucks tab has their columns. */
export const COST_SORT_KEYS: readonly SortKey[] = ["fuel", "tolls", "other", "maintenance", "net"];
/** The sort keys of the Dispatchers tab's own columns (0047). */
export const DISPATCHER_SORT_KEYS: readonly SortKey[] = ["average", "pending", "commission", "profit"];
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
  /** The trend's buckets as chosen; absent: by the period's length (bucketFor). */
  trend?: Bucket;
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
  const known = (SORT_KEYS as readonly string[]).includes(key) && (by === "trucks" || !COST_SORT_KEYS.includes(key as SortKey)) && (by === "dispatchers" || !DISPATCHER_SORT_KEYS.includes(key as SortKey));
  const trend = first(sp.trend);
  const sort: Sort = known ? { key: key as SortKey, dir } : DEFAULT_SORT;
  return { period: custom ? "custom" : isPeriodPreset(p) ? p : DEFAULT_PERIOD, range: custom ? { from, to } : null, by, sort, ...(isBucket(trend) ? { trend } : {}) };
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
  if (s.trend) u.set("trend", s.trend);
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
  return `${REPORTS_PATH}/export${query({ ...s, trend: undefined, period: "custom", range: { from: period.from, to: period.to } })}`;
}

/** The printable page of the current screen (0047), on the resolved dates. */
export function reportsPrintHref(s: ReportsState, period: DateRange): string {
  return `${REPORTS_PATH}/print${query({ ...s, period: "custom", range: { from: period.from, to: period.to } })}`;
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
  /** The revenue behind the rates: without lumper, loads with miles only (0047). */
  milesRevenueCents: number;
  /** The rate over loaded miles. */
  perMileCents: number | null;
  /** 0047: an unknown empty value counts as 0; `emptyKnown` says how many loads have one. */
  emptyTenths: number;
  emptyKnown: number;
  totalTenths: number;
  /** Empty of total miles, tenths of a percent; null when no load has its empty miles, or without miles. */
  deadheadTenths: number | null;
  /** The rate over loaded and empty miles; null like deadheadTenths. */
  allMileCents: number | null;
  averageCents: number | null;
  pendingCents: number;
  onTime: number;
  onTimeKnown: number;
  /** Tenths of a percent; null without loads with both times. */
  onTimeTenths: number | null;
  /** The truck's costs of the period (the Trucks tab only; null elsewhere). Net is the revenue less the three. */
  costs: TruckCosts | null;
  /** Commission and estimated profit (Dispatchers, with the rights to see them; null elsewhere). */
  money: DispatcherMoney | null;
};

/** profitCents: the known profits together, null when none is known; profitUnknown: how many loads have none. */
export type DispatcherMoney = { commissionCents: number; profitCents: number | null; profitUnknown: number };

/** A truck's costs: fuel, tolls, other expenses (DEF, scale, parking, other), repairs, and net = revenue less all four (owner decision 2026-11-17). */
export type TruckCosts = { fuelCents: number; tollCents: number; otherCents: number; maintenanceCents: number; netCents: number };

/** The hint of the Net column. */
export const NET_HINT = "Revenue less fuel, tolls, other expenses and repairs.";

type Sums = Pick<BreakdownLine, "loads" | "revenueCents" | "loadedTenths" | "milesRevenueCents" | "emptyTenths" | "emptyKnown" | "pendingCents" | "onTime" | "onTimeKnown">;

/** The ratios of a line from its integers. */
function ratios(s: Sums, totalRevenueCents: number) {
  const totalTenths = s.loadedTenths + s.emptyTenths;
  return {
    shareTenths: shareTenths(s.revenueCents, totalRevenueCents),
    perMileCents: perMileCents(s.milesRevenueCents, s.loadedTenths),
    totalTenths,
    deadheadTenths: s.emptyKnown === 0 ? null : shareTenths(s.emptyTenths, totalTenths),
    allMileCents: s.emptyKnown === 0 ? null : perMileCents(s.milesRevenueCents, totalTenths),
    averageCents: divRound(s.revenueCents, s.loads),
    onTimeTenths: shareTenths(s.onTime, s.onTimeKnown),
  };
}

const NO_SUMS: Sums = { loads: 0, revenueCents: 0, loadedTenths: 0, milesRevenueCents: 0, emptyTenths: 0, emptyKnown: 0, pendingCents: 0, onTime: 0, onTimeKnown: 0 };

/** The rows of breakdown `by` with their ratios; `totalRevenueCents` is the period's revenue (the share's base). */
export function breakdownLines(rows: readonly ReportBreakdownRow[], by: BreakdownKey, totalRevenueCents: number): BreakdownLine[] {
  const def = breakdownOf(by);
  return rows.map((r) => {
    const sums: Sums = {
      loads: r.loads,
      revenueCents: r.revenue_cents,
      loadedTenths: r.loaded_tenths,
      milesRevenueCents: r.miles_revenue_cents,
      emptyTenths: r.empty_tenths ?? 0,
      emptyKnown: r.empty_known ?? 0,
      pendingCents: r.pending_cents ?? 0,
      onTime: r.on_time,
      onTimeKnown: r.on_time_known,
    };
    return {
      key: r.key,
      name: r.key === null ? def.none : r.inactive ? inactiveMemberLabel(r.name) : (r.name ?? "Unnamed member"),
      inactive: r.key !== null && r.inactive === true,
      ...sums,
      ...ratios(sums, totalRevenueCents),
      costs: null,
      money: null,
    };
  });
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
      ...NO_SUMS,
      ...ratios(NO_SUMS, totalRevenueCents),
      costs: net(0, c),
      money: null,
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

/** The Dispatchers tab's lines with each one's commission and estimated profit (report_dispatcher_money: asked only with the rights). */
export function withDispatcherMoney(lines: readonly BreakdownLine[], rows: readonly ReportDispatcherMoneyRow[]): BreakdownLine[] {
  const by = new Map(rows.map((r) => [r.member_id, r]));
  return lines.map((l) => {
    const r = by.get(l.key);
    return { ...l, money: { commissionCents: r?.commission_cents ?? 0, profitCents: r?.profit_cents ?? null, profitUnknown: r?.profit_unknown ?? 0 } };
  });
}

/** The Total line: the integers of all lines added, the ratios divided again. */
export function breakdownTotals(lines: readonly BreakdownLine[]): BreakdownLine {
  const sums = { ...NO_SUMS };
  for (const l of lines) for (const k of Object.keys(sums) as (keyof Sums)[]) sums[k] += l[k];
  const money = lines.flatMap((l) => (l.money ? [l.money] : []));
  const known = money.flatMap((m) => (m.profitCents === null ? [] : [m.profitCents]));
  const add = (ns: number[]) => ns.reduce((a, n) => a + n, 0);
  return {
    key: null,
    name: "Total",
    inactive: false,
    ...sums,
    ...ratios(sums, sums.revenueCents),
    costs: lines.some((l) => l.costs) ? costTotals(lines) : null,
    money:
      money.length === 0
        ? null
        : { commissionCents: add(money.map((m) => m.commissionCents)), profitCents: known.length === 0 ? null : add(known), profitUnknown: add(money.map((m) => m.profitUnknown)) },
  };
}

/** A column of the breakdown after the name: the screen's table, the Sort by sheet and the print all read it. */
export type BreakdownColumn = {
  key: SortKey;
  label: string;
  /** The label in a phone card when it is shorter. */
  phone?: string;
  /** Shown on a phone card's first line. */
  primary?: boolean;
  hint?: string;
  text: (l: BreakdownLine) => string;
  title?: (l: BreakdownLine) => string;
  bad?: (l: BreakdownLine) => boolean;
};

const COUNT = new Intl.NumberFormat("en-US");
const money = (n: number | null | undefined) => (n === null || n === undefined ? "—" : formatCents(n, { cents: "if_any" }));
const emptyTitle = (l: BreakdownLine) => `${COUNT.format(l.emptyKnown)} of ${COUNT.format(l.loads)} ${l.loads === 1 ? "load has" : "loads have"} empty miles recorded`;

/** The columns of `by`; commission and estimated profit only with `showMoney` (canSeeProfit). */
export function breakdownColumns(by: BreakdownKey, showMoney: boolean): BreakdownColumn[] {
  const col = (key: SortKey, label: string, text: BreakdownColumn["text"], more: Partial<BreakdownColumn> = {}): BreakdownColumn => ({ key, label, text, ...more });
  return [
    col("loads", "Loads", (l) => COUNT.format(l.loads)),
    col("revenue", "Revenue", (l) => money(l.revenueCents), { primary: true }),
    col("share", "Share", (l) => formatShare(l.shareTenths)),
    col("miles", "Loaded mi", (l) => formatTenths(l.loadedTenths)),
    col("rate", "Per mile", (l) => formatPerMile(l.perMileCents), { hint: "Revenue without lumper per loaded mile." }),
    col("empty", "Empty mi", (l) => formatTenths(l.emptyTenths), { title: emptyTitle, hint: "A load without empty miles counts as 0." }),
    col("total", "Total mi", (l) => formatTenths(l.totalTenths)),
    col("deadhead", "Deadhead", (l) => formatShare(l.deadheadTenths), { title: emptyTitle, hint: "Empty miles of all miles." }),
    col("all_rate", "All-mile RPM", (l) => formatPerMile(l.allMileCents), { hint: "Revenue without lumper per loaded and empty mile." }),
    ...(by === "dispatchers"
      ? [
          col("average", "Average per load", (l) => money(l.averageCents), { phone: "Average" }),
          col("pending", "Pending charges", (l) => money(l.pendingCents), { phone: "Pending", hint: "Not approved yet, so not in revenue." }),
          ...(showMoney
            ? [
                col("commission", "Commission", (l) => money(l.money?.commissionCents)),
                col("profit", "Estimated profit", (l) => `${money(l.money?.profitCents)}${l.money && l.money.profitUnknown > 0 ? ` · ${COUNT.format(l.money.profitUnknown)} not known` : ""}`, {
                  hint: "Approved charges less lumper, driver pay, commission and truck costs. Loads without a known profit are left out.",
                  bad: (l) => (l.money?.profitCents ?? 0) < 0,
                }),
              ]
            : []),
        ]
      : []),
    ...(by === "trucks"
      ? [
          col("fuel", "Fuel", (l) => money(l.costs?.fuelCents)),
          col("tolls", "Tolls", (l) => money(l.costs?.tollCents)),
          col("other", "Other expenses", (l) => money(l.costs?.otherCents), { phone: "Other", hint: "DEF, scale, parking and other truck expenses." }),
          col("maintenance", "Maintenance", (l) => money(l.costs?.maintenanceCents)),
          col("net", "Net", (l) => money(l.costs?.netCents), { primary: true, hint: NET_HINT, bad: (l) => (l.costs?.netCents ?? 0) < 0 }),
        ]
      : []),
    col("on_time", "On time", (l) => formatShare(l.onTimeTenths), { title: (l) => `${l.onTime} of ${l.onTimeKnown} loads with an arrival and a window` }),
  ];
}

const SORT_VALUE: Record<Exclude<SortKey, "name">, (l: BreakdownLine) => number | null> = {
  loads: (l) => l.loads,
  revenue: (l) => l.revenueCents,
  share: (l) => l.revenueCents,
  miles: (l) => l.loadedTenths,
  rate: (l) => l.perMileCents,
  empty: (l) => l.emptyTenths,
  total: (l) => l.totalTenths,
  deadhead: (l) => l.deadheadTenths,
  all_rate: (l) => l.allMileCents,
  average: (l) => l.averageCents,
  pending: (l) => l.pendingCents,
  commission: (l) => l.money?.commissionCents ?? null,
  profit: (l) => l.money?.profitCents ?? null,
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
