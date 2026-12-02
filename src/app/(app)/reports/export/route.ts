import { requireModule } from "@/lib/auth/guards";
import { todayIn } from "@/lib/format/datetime";
import { breakdownCsv } from "@/lib/reports/csv";
import { loadBreakdown } from "@/lib/reports/load";
import { parseReportsState, resolvePeriod } from "@/lib/reports/screen";

/**
 * CSV of the Reports screen's breakdown (the tab, period and sort of the URL)
 * in the active room: one row per customer, driver, dispatcher or truck, the
 * same lines the table shows.
 */
export async function GET(request: Request) {
  const session = await requireModule("reports", "view");
  const state = parseReportsState(Object.fromEntries(new URL(request.url).searchParams));
  const period = resolvePeriod(state, todayIn(session.timezone));
  const { lines, showMoney } = await loadBreakdown(session, state, period);
  return new Response(breakdownCsv(state.by, lines, showMoney), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="report-${state.by}-${period.from}-to-${period.to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
