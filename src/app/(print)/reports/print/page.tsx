import type { Metadata } from "next";
import { ReportsSheet } from "@/components/reports/reports-sheet";
import { requireModule } from "@/lib/auth/guards";
import { todayIn } from "@/lib/format/datetime";
import { loadBreakdown } from "@/lib/reports/load";
import { tiles } from "@/lib/reports/metrics";
import { bucketFor, trendBuckets } from "@/lib/reports/period";
import { getReportSummary, getReportTrend } from "@/lib/reports/queries";
import { parseReportsState, reportsHref, resolvePeriod } from "@/lib/reports/screen";

export const metadata: Metadata = { title: "Report · TMS" };

/** The printable report (0047): the screen's tab, period, sort and trend from the URL, outside the app shell. Guarded at reports view. */
export default async function ReportsPrintPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule("reports", "view");
  const state = parseReportsState(await searchParams);
  const organizationId = session.organization.id;
  const period = resolvePeriod(state, todayIn(session.timezone));
  const bucket = state.trend ?? bucketFor(period);
  const [{ summary, lines, showMoney }, previous, trendRows] = await Promise.all([
    loadBreakdown(session, state, period),
    getReportSummary(organizationId, period.previous),
    getReportTrend(organizationId, period, bucket),
  ]);
  return (
    <ReportsSheet
      roomName={session.organization.name}
      by={state.by}
      period={period}
      summary={summary}
      tiles={tiles(summary, previous)}
      trend={trendBuckets(period, bucket, trendRows)}
      bucket={bucket}
      lines={lines}
      showMoney={showMoney}
      backHref={reportsHref(state)}
    />
  );
}
