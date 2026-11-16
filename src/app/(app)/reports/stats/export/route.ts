import { requireModule } from "@/lib/auth/guards";
import { todayIn } from "@/lib/format/datetime";
import { parseStatsState, resolveWeeks } from "@/lib/reports/stats";
import { chartCsv, isWeeklyChart, maintenanceStats, salesStats, weeklyStats, type Chart } from "@/lib/reports/stats-charts";
import { getStatsMaintenance, getStatsSales, getStatsWeekly } from "@/lib/reports/stats-queries";

/**
 * CSV of one weekly chart of the Stats tab (`chart`: miles, per_mile,
 * by_type, linehaul, sales, maintenance) over the URL's weeks in the active
 * room: one row per week, the numbers the chart's table shows.
 */
export async function GET(request: Request) {
  const session = await requireModule("reports", "view");
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const chart = params.chart;
  if (!isWeeklyChart(chart)) return new Response("Unknown chart", { status: 400, headers: { "Cache-Control": "no-store" } });
  const range = resolveWeeks(parseStatsState(params), todayIn(session.timezone));
  const organizationId = session.organization.id;
  let c: Chart;
  if (chart === "sales") c = salesStats(await getStatsSales(organizationId, range), range.weeks);
  else if (chart === "maintenance") c = maintenanceStats(await getStatsMaintenance(organizationId, range), range.weeks).chart;
  else {
    const w = weeklyStats(await getStatsWeekly(organizationId, range), range.weeks);
    c = chart === "miles" ? w.miles : chart === "per_mile" ? w.perMile : chart === "by_type" ? w.byType : w.linehaul;
  }
  return new Response(chartCsv(c), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="stats-${chart}-${range.from}-to-${range.to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
