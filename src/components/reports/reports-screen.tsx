import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { EmptyState } from "@/components/ui/empty-state";
import { FIELD_CLASS } from "@/components/ui/input";
import { Tabs } from "@/components/ui/tabs";
import { formatCents } from "@/lib/format/money";
import { cancelledLine, formatPerMile, formatShare, formatTenths, type Tile } from "@/lib/reports/metrics";
import { bucketFor, PERIOD_PRESETS, rangeLabel, type Period, type TrendPoint } from "@/lib/reports/period";
import {
  BREAKDOWNS,
  breakdownOf,
  costTotals,
  NET_HINT,
  DEFAULT_BREAKDOWN,
  DEFAULT_SORT,
  deliveredHref,
  loadsHref,
  REPORTS_PATH,
  reportsExportHref,
  reportsHref,
  sortHref,
  type BreakdownLine,
  type ReportsState,
  type SortKey,
  type TruckCosts,
} from "@/lib/reports/screen";
import type { ReportSummaryRow } from "@/types/database";
import { SortSheet, type SortChoice } from "./sort-sheet";
import { TrendChart } from "./trend-chart";

const TH = "border-b border-line px-2 py-2 font-normal first:pl-[18px] last:pr-[18px]";
const TD = "border-b border-line px-2 py-2 first:pl-[18px] last:pr-[18px]";
/*
 * The breakdown on a phone (docs/mobile.md): each row a card, the name and the revenue (and a
 * truck's net) on the first line, every other figure in a three-column label–value grid under it
 * (the label is the cell's data-label); the Total row is the first card, set apart. The headers are
 * not shown, so the order is chosen in the Sort by sheet. Desktop classes are untouched.
 */
const PHONE_TABLE = "max-md:flex max-md:flex-col";
const PHONE_ROW = "max-md:flex max-md:flex-wrap max-md:items-baseline max-md:gap-x-3 max-md:gap-y-2 max-md:border-b max-md:border-line max-md:px-4 max-md:py-3";
const PHONE_CELL = "max-md:border-0 max-md:p-0 max-md:first:pl-0 max-md:last:pr-0";
const PHONE_NAME = `${PHONE_CELL} max-md:min-w-0 max-md:flex-1 max-md:text-[14px]`;
const PHONE_PRIMARY = `${PHONE_CELL} max-md:order-1 max-md:whitespace-nowrap max-md:text-[14px] max-md:font-semibold`;
const PHONE_KV = `${PHONE_CELL} max-md:order-3 max-md:basis-[calc((100%-24px)/3)] max-md:min-w-0 max-md:text-left max-md:before:block max-md:before:text-label max-md:before:font-normal max-md:before:uppercase max-md:before:tracking-[.06em] max-md:before:text-muted max-md:before:content-[attr(data-label)]`;
/** The end of a card's first line (phone only; not displayed from 768px up). */
const PhoneBreak = () => <td aria-hidden="true" className="hidden max-md:order-2 max-md:block max-md:h-0 max-md:basis-full max-md:border-0 max-md:p-0" />;
const COUNT = new Intl.NumberFormat("en-US");
const TONE = { good: "text-ok", bad: "text-bad", flat: "text-muted" } as const;

function KpiTile({ tile }: { tile: Tile }) {
  const id = `kpi-${tile.key}`;
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1 rounded-panel border border-tile-line bg-tile px-3.5 py-3 max-md:px-3 max-md:py-2.5">
      <h3 id={id} className="m-0 text-label font-normal uppercase tracking-[.06em] text-muted">
        {tile.label}
      </h3>
      <p data-kpi-value="" className="num m-0 text-[22px] font-[650] leading-tight tracking-[-.01em] text-text max-md:text-[19px]">
        {tile.value}
      </p>
      <p className="num m-0 text-secondary">
        {tile.change ? <span className={TONE[tile.change.tone]}>{tile.change.text}</span> : <span className="text-muted">—</span>}
        <span className="text-muted"> vs previous</span>
      </p>
      {tile.note ? <p className="m-0 text-secondary text-muted">{tile.note}</p> : null}
    </section>
  );
}

function SortHeader({ state, k, label, right, hint }: { state: ReportsState; k: SortKey; label: string; right?: boolean; hint?: string }) {
  const on = state.sort.key === k;
  return (
    <th scope="col" aria-sort={on ? (state.sort.dir === "asc" ? "ascending" : "descending") : undefined} className={cx(TH, right && "text-right")} title={hint}>
      <Link href={sortHref(state, k)} aria-description={hint} className={cx("hover:text-text", on && "font-semibold text-text")}>
        {label}
        {on ? <span aria-hidden="true">{state.sort.dir === "asc" ? " ↑" : " ↓"}</span> : null}
      </Link>
    </th>
  );
}

/** A truck's fuel, tolls, repairs and net (the Trucks tab); a net below zero in the bad tone. */
function CostCells({ c }: { c: TruckCosts | null }) {
  const money = (n: number | undefined) => (n === undefined ? "—" : formatCents(n, { cents: "if_any" }));
  return (
    <>
      <td data-label="Fuel" className={cx(TD, "text-right", PHONE_KV)}>{money(c?.fuelCents)}</td>
      <td data-label="Tolls" className={cx(TD, "text-right", PHONE_KV)}>{money(c?.tollCents)}</td>
      <td data-label="Other" className={cx(TD, "text-right", PHONE_KV)}>{money(c?.otherCents)}</td>
      <td data-label="Maintenance" className={cx(TD, "text-right", PHONE_KV)}>{money(c?.maintenanceCents)}</td>
      <td className={cx(TD, "text-right", c !== null && c.netCents < 0 && "text-bad", PHONE_PRIMARY, "max-md:before:font-normal max-md:before:text-muted max-md:before:content-['Net_']")}>{money(c?.netCents)}</td>
    </>
  );
}

function BreakdownTable({ state, lines, period, summary, canLoads }: { state: ReportsState; lines: BreakdownLine[]; period: Period; summary: ReportSummaryRow; canLoads: boolean }) {
  const def = breakdownOf(state.by);
  // Truck expenses (Phase 11): the Trucks tab adds each truck's costs and net.
  const costs = state.by === "trucks" ? costTotals(lines) : null;
  return (
    <table aria-label={def.label} className={cx("num w-full border-collapse text-left", PHONE_TABLE)}>
      <thead className="max-md:hidden">
        <tr className="text-label uppercase tracking-[.06em] text-muted">
          <SortHeader state={state} k="name" label={def.column} />
          <SortHeader state={state} k="loads" label="Loads" right />
          <SortHeader state={state} k="revenue" label="Revenue" right />
          <SortHeader state={state} k="share" label="Share" right />
          <SortHeader state={state} k="miles" label="Loaded mi" right />
          <SortHeader state={state} k="rate" label="Per mile" right />
          {costs ? (
            <>
              <SortHeader state={state} k="fuel" label="Fuel" right />
              <SortHeader state={state} k="tolls" label="Tolls" right />
              <SortHeader state={state} k="other" label="Other expenses" right hint="DEF, scale, parking and other truck expenses." />
              <SortHeader state={state} k="maintenance" label="Maintenance" right />
              <SortHeader state={state} k="net" label="Net" right hint={NET_HINT} />
            </>
          ) : null}
          <SortHeader state={state} k="on_time" label="On time" right />
        </tr>
      </thead>
      <tbody className="max-md:block">
        {lines.map((l) => {
          const href = canLoads ? loadsHref(state.by, l.key, period) : null;
          return (
            <tr key={l.key ?? "none"} data-row="" className={PHONE_ROW}>
              <th scope="row" className={cx(TD, "font-normal", l.key === null && "text-muted", PHONE_NAME)}>
                {href ? (
                  <Link href={href} className="text-text underline-offset-2 hover:underline">
                    {l.name}
                  </Link>
                ) : (
                  l.name
                )}
              </th>
              <td data-label="Loads" className={cx(TD, "text-right", PHONE_KV)}>{COUNT.format(l.loads)}</td>
              <td className={cx(TD, "text-right", PHONE_PRIMARY)}>{formatCents(l.revenueCents, { cents: "if_any" })}</td>
              <PhoneBreak />
              <td data-label="Share" className={cx(TD, "text-right", PHONE_KV)}>{formatShare(l.shareTenths)}</td>
              <td data-label="Loaded mi" className={cx(TD, "text-right", PHONE_KV)}>{formatTenths(l.loadedTenths)}</td>
              <td data-label="Per mile" className={cx(TD, "text-right", PHONE_KV)}>{formatPerMile(l.perMileCents)}</td>
              {costs ? <CostCells c={l.costs} /> : null}
              <td data-label="On time" className={cx(TD, "text-right", PHONE_KV)} title={`${l.onTime} of ${l.onTimeKnown} loads with an arrival and a window`}>
                {formatShare(l.onTimeTenths)}
              </td>
            </tr>
          );
        })}
      </tbody>
      <tfoot className="max-md:order-first max-md:block max-md:border-b max-md:border-line max-md:bg-raised">
        <tr className={cx("font-semibold", PHONE_ROW, "max-md:border-0")}>
          <th scope="row" className={cx(TD, "font-semibold", PHONE_NAME)}>
            Total
          </th>
          <td data-label="Loads" className={cx(TD, "text-right", PHONE_KV)}>{COUNT.format(summary.loads)}</td>
          <td className={cx(TD, "text-right", PHONE_PRIMARY)}>{formatCents(summary.revenue_cents, { cents: "if_any" })}</td>
          <PhoneBreak />
          <td data-label="Share" className={cx(TD, "text-right", PHONE_KV)}>{summary.loads > 0 ? "100.0%" : "—"}</td>
          <td data-label="Loaded mi" className={cx(TD, "text-right", PHONE_KV)}>{formatTenths(summary.loaded_tenths)}</td>
          <td className={cx(TD, "max-md:hidden")} />
          {costs ? <CostCells c={costs} /> : null}
          <td className={cx(TD, "max-md:hidden")} />
        </tr>
      </tfoot>
    </table>
  );
}

/** The labels of the sort keys, as the headers say them. */
function sortLabel(state: ReportsState, k: SortKey): string {
  const labels: Record<SortKey, string> = {
    name: breakdownOf(state.by).column,
    loads: "Loads",
    revenue: "Revenue",
    share: "Share",
    miles: "Loaded mi",
    rate: "Per mile",
    fuel: "Fuel",
    tolls: "Tolls",
    other: "Other expenses",
    maintenance: "Maintenance",
    net: "Net",
    on_time: "On time",
  };
  return labels[k];
}

/** The phone's Sort by sheet: every column the table sorts by (the headers' order), and the direction of the current one. */
export function sortChoices(state: ReportsState): { current: string; choices: SortChoice[]; directions: SortChoice[] } {
  const keys: SortKey[] = ["name", "loads", "revenue", "share", "miles", "rate", ...(state.by === "trucks" ? (["fuel", "tolls", "other", "maintenance", "net"] as SortKey[]) : []), "on_time"];
  const choices = keys.map((k) => ({
    key: k,
    label: sortLabel(state, k),
    on: state.sort.key === k,
    href: reportsHref(state, { sort: { key: k, dir: state.sort.key === k ? state.sort.dir : k === "name" ? "asc" : "desc" } }),
  }));
  const directions = (["asc", "desc"] as const).map((dir) => ({
    key: dir,
    label: dir === "asc" ? "Ascending" : "Descending",
    on: state.sort.dir === dir,
    href: reportsHref(state, { sort: { key: state.sort.key, dir } }),
  }));
  return { current: `${sortLabel(state, state.sort.key)} ${state.sort.dir === "asc" ? "↑" : "↓"}`, choices, directions };
}

/**
 * The Reports screen (Phase 6): the period (presets and a custom range), the
 * indicators against the previous period, the cancelled-with-charges line,
 * revenue by day or week, and the breakdown tabs with their sortable table
 * and CSV export. Every number comes from the room's delivered loads in the
 * period (src/lib/reports/); a person with loads view can open the loads
 * behind them in the loads list.
 */
export function ReportsScreen(p: {
  state: ReportsState;
  period: Period & { clipped: boolean };
  summary: ReportSummaryRow;
  tiles: Tile[];
  trend: TrendPoint[];
  lines: BreakdownLine[];
  canLoads: boolean;
}) {
  const { state, period, summary, tiles, trend, lines, canLoads } = p;
  const cancelled = cancelledLine(summary);
  const bucket = bucketFor(period);
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-auto">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-[18px] py-2 max-md:px-4">
        <nav aria-label="Period" className="inline-flex overflow-hidden rounded-control border border-line bg-raised max-md:flex max-md:max-w-full max-md:overflow-x-auto max-md:overscroll-x-contain max-md:[scrollbar-width:none]">
          {PERIOD_PRESETS.map((x) => {
            const on = state.period === x.key;
            return (
              <Link
                key={x.key}
                href={reportsHref(state, { period: x.key })}
                aria-current={on ? "page" : undefined}
                className={cx("block px-2.5 py-[5px] font-medium text-text2 hover:bg-hover max-md:flex max-md:min-h-11 max-md:shrink-0 max-md:items-center max-md:whitespace-nowrap max-md:px-3", on && "bg-hover font-semibold text-text")}
              >
                {x.label}
              </Link>
            );
          })}
        </nav>
        <form action={REPORTS_PATH} method="get" aria-label="Custom range" className="flex flex-wrap items-center gap-2 max-md:grid max-md:w-full max-md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] max-md:items-end">
          {state.by !== DEFAULT_BREAKDOWN ? <input type="hidden" name="by" value={state.by} /> : null}
          {state.sort.key !== DEFAULT_SORT.key || state.sort.dir !== DEFAULT_SORT.dir ? (
            <input type="hidden" name="sort" value={`${state.sort.dir === "desc" ? "-" : ""}${state.sort.key}`} />
          ) : null}
          <label className="flex items-center gap-1.5 text-text2 max-md:min-w-0 max-md:flex-col max-md:items-stretch max-md:gap-1">
            From
            <input type="date" name="from" required defaultValue={period.from} className={cx(FIELD_CLASS, "w-auto py-1 max-md:w-full max-md:min-w-0")} />
          </label>
          <label className="flex items-center gap-1.5 text-text2 max-md:min-w-0 max-md:flex-col max-md:items-stretch max-md:gap-1">
            To
            <input type="date" name="to" required defaultValue={period.to} className={cx(FIELD_CLASS, "w-auto py-1 max-md:w-full max-md:min-w-0")} />
          </label>
          <button type="submit" className={buttonClass(state.period === "custom" ? "primary" : "secondary", "sm")}>
            Apply
          </button>
        </form>
      </div>

      <div className="flex flex-col gap-5 px-[18px] py-4 max-md:px-4">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="m-0 text-[15px] font-[650]">{rangeLabel(period)}</h2>
          <span className="text-text2">Delivered loads, compared with {rangeLabel(period.previous)}</span>
          {canLoads ? (
            <Link href={deliveredHref(period)} className="text-muted underline-offset-2 hover:text-text hover:underline">
              Open these loads
            </Link>
          ) : null}
        </div>
        {period.clipped ? <p role="status" className="m-0 text-warn">A range is at most 400 days: this one starts on {rangeLabel({ from: period.from, to: period.from })}.</p> : null}

        <section aria-label="Indicators" className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3 max-md:grid-cols-2 max-md:gap-2">
          {tiles.map((t) => (
            <KpiTile key={t.key} tile={t} />
          ))}
        </section>
        {cancelled ? (
          <p className="num m-0 text-text2">
            Cancelled with charges: {cancelled} <span className="text-muted">(not in revenue)</span>
          </p>
        ) : null}

        <section aria-labelledby="trend-heading" className="flex flex-col gap-2">
          <h2 id="trend-heading" className="m-0 text-[15px] font-[650]">
            Revenue by {bucket === "day" ? "day" : "week"}
          </h2>
          <TrendChart points={trend} bucket={bucket} />
        </section>
      </div>

      <section aria-labelledby="breakdown-heading" className="flex flex-col">
        <h2 id="breakdown-heading" className="sr-only">
          Breakdown
        </h2>
        <div className="flex items-end max-md:flex-wrap">
          <Tabs label="Breakdown" className="flex-1 px-[18px] max-md:min-w-0 max-md:basis-full max-md:px-4" active={state.by} items={BREAKDOWNS.map((b) => ({ key: b.key, label: b.label, href: reportsHref(state, { by: b.key }) }))} />
          {lines.length > 0 ? (
            <div className="contents max-md:flex max-md:w-full max-md:items-center max-md:justify-between max-md:gap-2 max-md:border-b max-md:border-line max-md:px-4 max-md:py-2">
              <SortSheet {...sortChoices(state)} />
              <a href={reportsExportHref(state, period)} download className="border-b border-line px-[18px] py-2 text-muted hover:text-text max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:border-0 max-md:px-2">
                Export
              </a>
            </div>
          ) : null}
        </div>
        {lines.length === 0 ? (
          <EmptyState title="No delivered loads" body="Loads delivered in this period are counted here." />
        ) : (
          <BreakdownTable state={state} lines={lines} period={period} summary={summary} canLoads={canLoads} />
        )}
      </section>
    </div>
  );
}
