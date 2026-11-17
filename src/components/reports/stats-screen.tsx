import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { FIELD_CLASS } from "@/components/ui/input";
import { formatDate } from "@/lib/format/datetime";
import { formatCents } from "@/lib/format/money";
import type { Change } from "@/lib/reports/metrics";
import { rangeLabel, type DateRange } from "@/lib/reports/period";
import { DEFAULT_WEEKS, enteredHref, MAX_WEEKS, STATS_PATH, statsExportHref, statsHref, WEEK_PRESETS, type StatsState, type WeekRange } from "@/lib/reports/stats";
import type { BarChart, EnteredStats, ExpenseMonthlyStats, ExpenseWeeklyStats, LineChart, MovedStats, WeeklyStats } from "@/lib/reports/stats-charts";
import { StatsChart } from "./stats-chart";

const COUNT = new Intl.NumberFormat("en-US");
const TONE = { good: "text-ok", bad: "text-bad", flat: "text-muted" } as const;
const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,520px),1fr))] gap-3";
// Phone (docs/mobile.md): the range presets are a row of chips that scrolls sideways, the date fields stack in a grid.
const PHONE_LABEL = "max-md:min-w-0 max-md:flex-col max-md:items-stretch max-md:gap-1";
const PHONE_DATE = "max-md:w-full max-md:min-w-0";

function CountTile({ id, label, value, change, href }: { id: string; label: string; value: number; change?: Change; href: string | null }) {
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1 rounded-panel border border-tile-line bg-tile px-3.5 py-3">
      <h3 id={id} className="m-0 text-label font-normal uppercase tracking-[.06em] text-muted">
        {label}
      </h3>
      <p data-kpi-value="" className="num m-0 text-[22px] font-[650] leading-tight tracking-[-.01em] text-text">
        {COUNT.format(value)}
      </p>
      {change !== undefined ? (
        <p className="num m-0 text-secondary">
          {change ? <span className={TONE[change.tone]}>{change.text}</span> : <span className="text-muted">—</span>}
          <span className="text-muted"> vs last week</span>
        </p>
      ) : null}
      {href ? (
        <Link href={href} className="text-secondary text-muted underline-offset-2 hover:text-text hover:underline max-md:-mb-2 max-md:inline-flex max-md:min-h-11 max-md:items-center">
          Open these loads
        </Link>
      ) : null}
    </section>
  );
}

function GroupHeading({ id, title, sub }: { id: string; title: string; sub: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h2 id={id} className="m-0 text-[15px] font-[650]">
        {title}
      </h2>
      <span className="text-text2">{sub}</span>
    </div>
  );
}

/** Hidden fields that keep the weekly range when another form of the page is sent. */
function KeepWeeks({ state }: { state: StatsState }) {
  if (state.weeks === "custom" && state.range) {
    return (
      <>
        <input type="hidden" name="from" value={state.range.from} />
        <input type="hidden" name="to" value={state.range.to} />
      </>
    );
  }
  return state.weeks !== DEFAULT_WEEKS ? <input type="hidden" name="weeks" value={String(state.weeks)} /> : null;
}

/**
 * The Stats tab (Phase 6b): this week against last week (Sunday to
 * Saturday), the weekly trends over a chosen range of whole weeks (CSV per
 * chart; fuel and tolls among them), fuel by month, and the fleet (ownership by month, trucks by hour of a day). Every
 * number is the room's (src/lib/reports/stats-charts.ts lays them out).
 */
export function StatsScreen(p: {
  state: StatsState;
  today: string;
  pair: { thisWeek: DateRange; lastWeek: DateRange };
  entered: EnteredStats;
  delivered: MovedStats;
  pickedUp: MovedStats;
  range: WeekRange;
  weekly: WeeklyStats;
  sales: BarChart;
  maintenance: { chart: LineChart; totalCents: number };
  expenses: ExpenseWeeklyStats;
  fuelByMonth: ExpenseMonthlyStats;
  ownership: { truck: BarChart; trailer: BarChart };
  day: string;
  hours: BarChart;
  /** "CT": the room's zone the hours are counted in (stats_trucks_by_hour), named in the title since a person may show event times in another zone. */
  hoursZone?: string;
  canLoads: boolean;
}) {
  const { state, pair, entered, delivered, pickedUp, range, weekly } = p;
  const weekTotals = (m: MovedStats) => (
    <>
      Last week {formatCents(m.weekCents[0], { cents: "if_any" })} · This week {formatCents(m.weekCents[1], { cents: "if_any" })}
    </>
  );
  const exp = (chart: string) => statsExportHref(chart, range);
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-auto">
      <div className="flex flex-col gap-6 px-[18px] py-4 max-md:px-4">
        <section aria-labelledby="stats-week" className="flex flex-col gap-3">
          <GroupHeading id="stats-week" title="This week against last week" sub={`${rangeLabel(pair.thisWeek)}, compared with ${rangeLabel(pair.lastWeek)}`} />
          <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3 max-md:grid-cols-2 max-md:gap-2">
            <CountTile id="tile-this-week" label="Loads this week" value={entered.thisWeekLoads} change={entered.change} href={p.canLoads ? enteredHref(pair.thisWeek) : null} />
            <CountTile id="tile-last-week" label="Loads last week" value={entered.lastWeekLoads} href={p.canLoads ? enteredHref(pair.lastWeek) : null} />
          </div>
          <div className={GRID}>
            <StatsChart id="chart-entered" title="Loads entered" chart={entered.loads} firstColumn="Day" />
            <StatsChart id="chart-linehaul-entered" title="Linehaul entered" chart={entered.linehaul} firstColumn="Day" />
            <StatsChart id="chart-delivered" title="Delivered by date" chart={delivered.charges} firstColumn="Day" footer={weekTotals(delivered)} />
            <StatsChart id="chart-picked-up" title="Picked up by date" chart={pickedUp.charges} firstColumn="Day" footer={weekTotals(pickedUp)} />
            <StatsChart id="chart-delivered-count" title="Delivered count" chart={delivered.count} firstColumn="Day" />
            <StatsChart id="chart-picked-up-count" title="Picked up count" chart={pickedUp.count} firstColumn="Day" />
          </div>
        </section>

        <section aria-labelledby="stats-weekly" className="flex flex-col gap-3">
          <GroupHeading id="stats-weekly" title="By week" sub={`${rangeLabel(range)}, delivered loads by week of delivery`} />
          <div className="flex flex-wrap items-center gap-3">
            <nav aria-label="Weeks" className="inline-flex overflow-hidden rounded-control border border-line bg-raised max-md:flex max-md:max-w-full max-md:overflow-x-auto max-md:overscroll-x-contain max-md:[scrollbar-width:none]">
              {WEEK_PRESETS.map((n) => {
                const on = state.weeks === n;
                return (
                  <Link
                    key={n}
                    href={statsHref(state, { weeks: n })}
                    aria-current={on ? "page" : undefined}
                    className={cx("block px-2.5 py-[5px] font-medium text-text2 hover:bg-hover max-md:flex max-md:min-h-11 max-md:shrink-0 max-md:items-center max-md:whitespace-nowrap max-md:px-3", on && "bg-hover font-semibold text-text")}
                  >
                    {n} weeks
                  </Link>
                );
              })}
            </nav>
            <form action={STATS_PATH} method="get" aria-label="Custom weeks" className="flex flex-wrap items-center gap-2 max-md:grid max-md:w-full max-md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] max-md:items-end">
              {state.day !== null ? <input type="hidden" name="day" value={state.day} /> : null}
              <label className={cx("flex items-center gap-1.5 text-text2", PHONE_LABEL)}>
                From
                <input type="date" name="from" required defaultValue={range.from} className={cx(FIELD_CLASS, "w-auto py-1", PHONE_DATE)} />
              </label>
              <label className={cx("flex items-center gap-1.5 text-text2", PHONE_LABEL)}>
                To
                <input type="date" name="to" required defaultValue={range.to} className={cx(FIELD_CLASS, "w-auto py-1", PHONE_DATE)} />
              </label>
              <button type="submit" className={buttonClass(state.weeks === "custom" ? "primary" : "secondary", "sm")}>
                Apply
              </button>
            </form>
          </div>
          {range.clipped ? (
            <p role="status" className="m-0 text-warn">
              A range is at most {MAX_WEEKS} weeks: this one starts on {formatDate(range.from)}.
            </p>
          ) : null}
          <div className={GRID}>
            <StatsChart id="chart-miles" title="Weekly total miles" chart={weekly.miles} firstColumn="Week" exportHref={exp("miles")} />
            <StatsChart id="chart-per-mile" title="Weekly $ per loaded mile" chart={weekly.perMile} firstColumn="Week" exportHref={exp("per_mile")} />
            <StatsChart id="chart-by-type" title="Contract vs spot $ per mile" chart={weekly.byType} firstColumn="Week" exportHref={exp("by_type")} />
            <StatsChart id="chart-linehaul" title="Weekly linehaul" chart={weekly.linehaul} firstColumn="Week" exportHref={exp("linehaul")} />
            <StatsChart id="chart-sales" title="Sales distribution" chart={p.sales} firstColumn="Week" exportHref={exp("sales")} />
            <StatsChart
              id="chart-maintenance"
              title="Weekly maintenance cost"
              chart={p.maintenance.chart}
              firstColumn="Week"
              exportHref={exp("maintenance")}
              footer={<>Total for the range {formatCents(p.maintenance.totalCents, { cents: "if_any" })}</>}
            />
            <StatsChart
              id="chart-fuel"
              title="Weekly fuel cost"
              chart={p.expenses.fuel}
              firstColumn="Week"
              exportHref={exp("fuel")}
              footer={<>Total for the range {formatCents(p.expenses.fuelCents, { cents: "if_any" })}</>}
            />
            <StatsChart
              id="chart-tolls"
              title="Weekly tolls"
              chart={p.expenses.tolls}
              firstColumn="Week"
              exportHref={exp("tolls")}
              footer={<>Total for the range {formatCents(p.expenses.tollCents, { cents: "if_any" })}</>}
            />
            <StatsChart
              id="chart-fuel-per-mile"
              title="Weekly fuel-adjusted $ per loaded mile"
              chart={p.expenses.fuelPerMile}
              firstColumn="Week"
              exportHref={exp("fuel_per_mile")}
              footer={<>Revenue less that week&apos;s fuel of the trucks that delivered, per loaded mile.</>}
            />
          </div>
        </section>

        <section aria-labelledby="stats-monthly" className="flex flex-col gap-3">
          <GroupHeading id="stats-monthly" title="By month" sub="Fuel bought in each of the last 12 months" />
          <div className={GRID}>
            <StatsChart id="chart-fuel-month" title="Fuel cost by month" chart={p.fuelByMonth.fuelCost} firstColumn="Month" exportHref={statsExportHref("fuel_month")} />
            <StatsChart id="chart-gallons-month" title="Gallons by month" chart={p.fuelByMonth.gallons} firstColumn="Month" exportHref={statsExportHref("gallons_month")} />
            <StatsChart id="chart-price-month" title="Average price per gallon by month" chart={p.fuelByMonth.pricePerGallon} firstColumn="Month" exportHref={statsExportHref("price_month")} />
          </div>
        </section>

        <section aria-labelledby="stats-fleet" className="flex flex-col gap-3">
          <GroupHeading id="stats-fleet" title="Fleet" sub="Units at each month's end by their ownership today; trucks by hour of a day" />
          <div className={GRID}>
            <StatsChart id="chart-truck-ownership" title="Truck ownership" chart={p.ownership.truck} firstColumn="Month" exportHref={statsExportHref("truck_ownership")} />
            <StatsChart id="chart-trailer-ownership" title="Trailer ownership" chart={p.ownership.trailer} firstColumn="Month" exportHref={statsExportHref("trailer_ownership")} />
            <div className="flex min-w-0 flex-col gap-2">
              <form action={STATS_PATH} method="get" aria-label="Day" className="flex flex-wrap items-center gap-2 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-end">
                <KeepWeeks state={state} />
                <label className={cx("flex items-center gap-1.5 text-text2", PHONE_LABEL)}>
                  Day
                  <input type="date" name="day" required max={p.today} defaultValue={p.day} className={cx(FIELD_CLASS, "w-auto py-1", PHONE_DATE)} />
                </label>
                <button type="submit" className={buttonClass("secondary", "sm")}>
                  Show
                </button>
              </form>
              <StatsChart id="chart-trucks-by-hour" title={`Trucks by hour, ${formatDate(p.day)}${p.hoursZone ? ` (${p.hoursZone})` : ""}`} chart={p.hours} firstColumn="Hour" exportHref={statsExportHref("trucks_by_hour", null, p.day)} />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
