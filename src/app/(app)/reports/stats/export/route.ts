import { requireModule } from "@/lib/auth/guards";
import { todayIn } from "@/lib/format/datetime";
import { ownershipMonths, parseStatsState, resolveDay, resolveWeeks } from "@/lib/reports/stats";
import {
  chartCsv,
  chartFirstHeader,
  expenseMonthlyStats,
  expenseWeeklyStats,
  HOURS_CHART,
  isStatsChart,
  isWeeklyChart,
  maintenanceStats,
  ownershipStats,
  salesStats,
  trucksByHour,
  weeklyStats,
  type Chart,
} from "@/lib/reports/stats-charts";
import {
  getStatsDeliveringFuel,
  getStatsExpenses,
  getStatsExpensesMonthly,
  getStatsMaintenance,
  getStatsOwnership,
  getStatsSales,
  getStatsTrucksByHour,
  getStatsWeekly,
} from "@/lib/reports/stats-queries";

/**
 * CSV of one chart of the Stats tab in the active room, the numbers its table
 * shows (`chart`): a weekly one (miles, per_mile, by_type, linehaul, sales,
 * maintenance, fuel, tolls, fuel_per_mile) over the URL's weeks, one row per
 * week; a monthly one (fuel_month, gallons_month, price_month,
 * truck_ownership, trailer_ownership) over the last 12 months, one row per
 * month; trucks_by_hour for the URL's `day`, one row per hour (QA MON-8).
 */
export async function GET(request: Request) {
  const session = await requireModule("reports", "view");
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const chart = params.chart;
  if (!isStatsChart(chart)) return new Response("Unknown chart", { status: 400, headers: { "Cache-Control": "no-store" } });
  const today = todayIn(session.timezone);
  const state = parseStatsState(params);
  const organizationId = session.organization.id;
  let c: Chart;
  let span: string;
  if (isWeeklyChart(chart)) {
    const range = resolveWeeks(state, today);
    span = `${range.from}-to-${range.to}`;
    if (chart === "sales") c = salesStats(await getStatsSales(organizationId, range), range.weeks);
    else if (chart === "maintenance") c = maintenanceStats(await getStatsMaintenance(organizationId, range), range.weeks).chart;
    else if (chart === "fuel" || chart === "tolls" || chart === "fuel_per_mile") {
      const perMile = chart === "fuel_per_mile";
      const [exp, weekly, moved] = await Promise.all([
        getStatsExpenses(organizationId, range),
        perMile ? getStatsWeekly(organizationId, range) : Promise.resolve([]),
        perMile ? getStatsDeliveringFuel(organizationId, range) : Promise.resolve([]),
      ]);
      const e = expenseWeeklyStats(exp, weekly, range.weeks, moved);
      c = chart === "fuel" ? e.fuel : chart === "tolls" ? e.tolls : e.fuelPerMile;
    } else {
      const w = weeklyStats(await getStatsWeekly(organizationId, range), range.weeks);
      c = chart === "miles" ? w.miles : chart === "per_mile" ? w.perMile : chart === "by_type" ? w.byType : w.linehaul;
    }
  } else if (chart === HOURS_CHART) {
    const day = resolveDay(state, today);
    span = day;
    c = trucksByHour(await getStatsTrucksByHour(organizationId, day), session.timezone);
  } else {
    const months = ownershipMonths(today);
    span = `${months.from}-to-${months.to}`;
    if (chart === "truck_ownership" || chart === "trailer_ownership") {
      const o = ownershipStats(await getStatsOwnership(organizationId, months), months.months);
      c = chart === "truck_ownership" ? o.truck : o.trailer;
    } else {
      const m = expenseMonthlyStats(await getStatsExpensesMonthly(organizationId, months), months.months);
      c = chart === "fuel_month" ? m.fuelCost : chart === "gallons_month" ? m.gallons : m.pricePerGallon;
    }
  }
  return new Response(chartCsv(c, chartFirstHeader(chart)), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="stats-${chart}-${span}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
