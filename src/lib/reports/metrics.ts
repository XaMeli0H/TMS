// The indicators of the Reports screen (Phase 6), computed from the integers
// the database returns (cents, tenths of a mile, counts). Every ratio is one
// integer division rounded half away from zero, so a number on the screen can
// be recomputed by hand from the period's loads. Pure.
import { formatMiles } from "@/lib/format/distance";
import { formatCents } from "@/lib/format/money";
import type { ReportSummaryRow } from "@/types/database";

/** `n / d` rounded to the nearest integer, halves away from zero; null when `d` is 0. Safe integers only. */
export function divRound(n: number, d: number): number | null {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d)) throw new RangeError(`Not exact: ${n} / ${d}`);
  if (d === 0) return null;
  const q = Math.abs(n) / Math.abs(d);
  const r = Math.floor(q + 0.5);
  return (Math.sign(n) * Math.sign(d) || 1) * r;
}

/** `part` of `whole` in tenths of a percent (123 = 12.3%); null when `whole` is 0. */
export function shareTenths(part: number, whole: number): number | null {
  return divRound(part * 1000, whole);
}

/** Revenue per loaded mile in cents: cents over tenths of a mile × 10; null without miles. */
export function perMileCents(cents: number, tenths: number): number | null {
  return tenths > 0 ? divRound(cents * 10, tenths) : null;
}

/** "12.3%"; "—" for null. */
export function formatShare(tenths: number | null): string {
  if (tenths === null) return "—";
  return `${(tenths / 10).toFixed(1)}%`;
}

/** "$3.29"; "—" for null. */
export function formatPerMile(cents: number | null): string {
  return cents === null ? "—" : formatCents(cents);
}

/** Tenths of a mile as the loads list writes miles: whole miles ("6,581"). */
export function formatTenths(tenths: number): string {
  return formatMiles(tenths / 10);
}

/** The values the tiles compare: integers (cents, tenths of a mile, tenths of a percent) or null when undefined. */
export type Indicators = {
  revenue: number;
  linehaul: number;
  loads: number;
  loadedTenths: number;
  emptyShare: number | null;
  perMile: number | null;
  average: number | null;
  onTime: number | null;
  /** 0047: gross per truck with a delivered load. */
  perTruck: number | null;
};

/**
 * The empty-mile share of a period (owner decision 2026-11-17): every
 * delivered load's empty miles over every delivered load's loaded plus empty
 * miles, a missing value counting as 0; null when no load has its empty
 * miles recorded (empty_known = 0) or there are no miles at all.
 * report_summary (migration 0028) sums the same way.
 */
export function emptyShareTenths(s: Pick<ReportSummaryRow, "empty_tenths" | "loaded_tenths" | "empty_known">): number | null {
  if (s.empty_known === 0) return null;
  return shareTenths(s.empty_tenths, s.loaded_tenths + s.empty_tenths);
}

export function indicators(s: ReportSummaryRow): Indicators {
  return {
    revenue: s.revenue_cents,
    linehaul: s.linehaul_cents,
    loads: s.loads,
    loadedTenths: s.loaded_tenths,
    emptyShare: emptyShareTenths(s),
    perMile: perMileCents(s.miles_revenue_cents, s.loaded_tenths),
    average: divRound(s.revenue_cents, s.loads),
    onTime: shareTenths(s.on_time, s.on_time_known),
    perTruck: divRound(s.revenue_cents, s.trucks ?? 0),
  };
}

export type ChangeTone = "good" | "bad" | "flat";
export type Change = { text: string; tone: ChangeTone } | null;

const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "");

/**
 * The change of an amount or count against the previous period, in tenths of
 * a percent of the previous value: "+12.5%", "−3.0%", "0.0%". Null when either
 * side is undefined or the previous one is 0 (no base to measure from).
 * `higherIsBetter` picks the tone.
 */
export function relativeChange(cur: number | null, prev: number | null, higherIsBetter = true): Change {
  if (cur === null || prev === null || prev === 0) return null;
  const t = divRound((cur - prev) * 1000, prev)!;
  return { text: `${sign(t)}${(Math.abs(t) / 10).toFixed(1)}%`, tone: toneOf(t, higherIsBetter) };
}

/** The change of a share (tenths of a percent) in percentage points: "+2.1 pts". Null when either side is undefined. */
export function pointChange(cur: number | null, prev: number | null, higherIsBetter = true): Change {
  if (cur === null || prev === null) return null;
  const t = cur - prev;
  return { text: `${sign(t)}${(Math.abs(t) / 10).toFixed(1)} pts`, tone: toneOf(t, higherIsBetter) };
}

function toneOf(t: number, higherIsBetter: boolean): ChangeTone {
  if (t === 0) return "flat";
  return t > 0 === higherIsBetter ? "good" : "bad";
}

export type Tile = { key: keyof Indicators; label: string; value: string; change: Change; note?: string };

const COUNT = new Intl.NumberFormat("en-US");
const plural = (n: number, one: string, many: string) => `${COUNT.format(n)} ${n === 1 ? one : many}`;

/**
 * The KPI tiles of a period against the previous one. Money is shown exactly
 * as the loads list shows it (whole dollars without cents, else with them),
 * so Revenue and Linehaul can be checked against the Delivered tab's footer.
 */
export function tiles(cur: ReportSummaryRow, prev: ReportSummaryRow): Tile[] {
  const a = indicators(cur);
  const b = indicators(prev);
  const money = (c: number) => formatCents(c, { cents: "if_any" });
  const out: Tile[] = [
    { key: "revenue", label: "Revenue", value: money(a.revenue), change: relativeChange(a.revenue, b.revenue) },
    { key: "linehaul", label: "Linehaul", value: money(a.linehaul), change: relativeChange(a.linehaul, b.linehaul) },
    { key: "loads", label: "Loads", value: COUNT.format(a.loads), change: relativeChange(a.loads, b.loads) },
    { key: "loadedTenths", label: "Loaded miles", value: formatTenths(a.loadedTenths), change: relativeChange(a.loadedTenths, b.loadedTenths) },
    {
      key: "emptyShare",
      label: "Empty miles",
      value: formatShare(a.emptyShare),
      change: pointChange(a.emptyShare, b.emptyShare, false),
      ...(cur.loads === 0
        ? {}
        : cur.empty_known === 0
          ? { note: "No empty miles recorded" }
          : cur.empty_known < cur.loads
            ? { note: `${COUNT.format(cur.empty_known)} of ${plural(cur.loads, "load", "loads")} ${cur.empty_known === 1 ? "has" : "have"} empty miles` }
            : {}),
    },
    {
      key: "perMile",
      label: "Revenue per loaded mile",
      value: formatPerMile(a.perMile),
      change: relativeChange(a.perMile, b.perMile),
      ...(cur.miles_loads < cur.loads ? { note: `${plural(cur.loads - cur.miles_loads, "load", "loads")} without miles left out` } : {}),
    },
    { key: "average", label: "Average per load", value: a.average === null ? "—" : money(a.average), change: relativeChange(a.average, b.average) },
    {
      key: "perTruck",
      label: "Average per truck",
      value: a.perTruck === null ? "—" : money(a.perTruck),
      change: relativeChange(a.perTruck, b.perTruck),
      ...(cur.trucks ? { note: `${plural(cur.trucks, "truck", "trucks")} with a delivered load` } : {}),
    },
    {
      key: "onTime",
      label: "On-time delivery",
      value: formatShare(a.onTime),
      change: pointChange(a.onTime, b.onTime),
      ...(cur.on_time_known < cur.loads ? { note: `${plural(cur.loads - cur.on_time_known, "load", "loads")} without times left out` } : {}),
    },
  ];
  return out;
}

/** "3 cancelled with charges · $1,500" or null when there are none. */
export function cancelledLine(s: ReportSummaryRow): string | null {
  if (s.cancelled_loads === 0) return null;
  return `${COUNT.format(s.cancelled_loads)} · ${formatCents(s.cancelled_cents, { cents: "if_any" })}`;
}

/** "$250": the TONU of cancelled loads inside the revenue (0047), which the Delivered tab does not have; null without any. */
export function tonuLine(s: ReportSummaryRow): string | null {
  return s.tonu_cents ? formatCents(s.tonu_cents, { cents: "if_any" }) : null;
}
