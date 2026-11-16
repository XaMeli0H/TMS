import { requireModule } from "@/lib/auth/guards";
import { todayIn } from "@/lib/format/datetime";
import { breakdownCsv } from "@/lib/reports/csv";
import { getReportBreakdown, getReportSummary, getReportTruckCosts } from "@/lib/reports/queries";
import { breakdownLines, breakdownOf, withTruckCosts, parseReportsState, resolvePeriod, sortLines } from "@/lib/reports/screen";

/**
 * CSV of the Reports screen's breakdown (the tab, period and sort of the URL)
 * in the active room: one row per customer, driver, dispatcher or truck, the
 * same lines the table shows.
 */
export async function GET(request: Request) {
  const session = await requireModule("reports", "view");
  const state = parseReportsState(Object.fromEntries(new URL(request.url).searchParams));
  const organizationId = session.organization.id;
  const period = resolvePeriod(state, todayIn(session.timezone));
  const trucks = state.by === "trucks";
  const [summary, rows, costs] = await Promise.all([
    getReportSummary(organizationId, period),
    getReportBreakdown(organizationId, period, breakdownOf(state.by).by),
    trucks ? getReportTruckCosts(organizationId, period) : Promise.resolve([]),
  ]);
  const plain = breakdownLines(rows, state.by, summary.revenue_cents);
  const lines = sortLines(trucks ? withTruckCosts(plain, costs, summary.revenue_cents) : plain, state.sort);
  return new Response(breakdownCsv(state.by, lines), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="report-${state.by}-${period.from}-to-${period.to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
