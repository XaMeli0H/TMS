import type { Metadata } from "next";
import { ReportsScreen } from "@/components/reports/reports-screen";
import { ReportsTabs } from "@/components/reports/reports-tabs";
import { TopBar } from "@/components/shell/top-bar";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { todayIn } from "@/lib/format/datetime";
import { tiles } from "@/lib/reports/metrics";
import { bucketFor, trendBuckets } from "@/lib/reports/period";
import { getReportBreakdown, getReportSummary, getReportTruckCosts, getReportTrend } from "@/lib/reports/queries";
import { breakdownLines, breakdownOf, withTruckCosts, parseReportsState, resolvePeriod, sortLines } from "@/lib/reports/screen";

export const metadata: Metadata = { title: "Reports · TMS" };

/**
 * Reports (Phase 6): the active room's delivered loads of a period — the
 * indicators against the previous period, revenue by day or week, and the
 * breakdown by customer, driver, dispatcher or truck (with each truck's fuel,
 * tolls, repairs and net). Guarded at reports view;
 * the period's days are the room's (todayIn of its zone). The database sums,
 * the app divides (src/lib/reports/metrics.ts).
 */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule("reports", "view");
  const state = parseReportsState(await searchParams);
  const organizationId = session.organization.id;
  const period = resolvePeriod(state, todayIn(session.timezone));
  const bucket = bucketFor(period);
  const trucks = state.by === "trucks";
  const [summary, previous, trendRows, rows, costs] = await Promise.all([
    getReportSummary(organizationId, period),
    getReportSummary(organizationId, period.previous),
    getReportTrend(organizationId, period, bucket),
    getReportBreakdown(organizationId, period, breakdownOf(state.by).by),
    trucks ? getReportTruckCosts(organizationId, period) : Promise.resolve([]),
  ]);
  const plain = breakdownLines(rows, state.by, summary.revenue_cents);
  // Truck expenses (Phase 11): the Trucks tab adds fuel, tolls, repairs and net per truck.
  const lines = trucks ? withTruckCosts(plain, costs, summary.revenue_cents) : plain;
  return (
    <>
      <TopBar title="Reports" />
      <ReportsTabs active="overview" />
      <ReportsScreen
        state={state}
        period={period}
        summary={summary}
        tiles={tiles(summary, previous)}
        trend={trendBuckets(period, bucket, trendRows)}
        lines={sortLines(lines, state.sort)}
        canLoads={hasModuleAccess(session, "loads", "view")}
      />
    </>
  );
}
