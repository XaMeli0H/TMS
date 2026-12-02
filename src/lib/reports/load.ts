import "server-only";
import type { OrgSessionContext } from "@/lib/auth/session";
import { canSeeProfit } from "@/lib/profit/view";
import type { ReportSummaryRow } from "@/types/database";
import type { Period } from "./period";
import { getReportBreakdown, getReportDispatcherMoney, getReportSummary, getReportTruckCosts } from "./queries";
import { breakdownLines, breakdownOf, sortLines, withDispatcherMoney, withTruckCosts, type BreakdownLine, type ReportsState } from "./screen";

/**
 * The breakdown of the state's tab in the session's room, as the screen, the
 * CSV and the print show it: one read, so the three agree. Trucks get their
 * costs; dispatchers their commission and estimated profit, asked only for a
 * person with the rights (`showMoney`).
 */
export async function loadBreakdown(session: OrgSessionContext, state: ReportsState, period: Period): Promise<{ summary: ReportSummaryRow; lines: BreakdownLine[]; showMoney: boolean }> {
  const org = session.organization.id;
  const trucks = state.by === "trucks";
  const showMoney = state.by === "dispatchers" && canSeeProfit(session);
  const [summary, rows, costs, money] = await Promise.all([
    getReportSummary(org, period),
    getReportBreakdown(org, period, breakdownOf(state.by).by),
    trucks ? getReportTruckCosts(org, period) : [],
    showMoney ? getReportDispatcherMoney(org, period) : [],
  ]);
  let lines = breakdownLines(rows, state.by, summary.revenue_cents);
  if (trucks) lines = withTruckCosts(lines, costs, summary.revenue_cents);
  if (showMoney) lines = withDispatcherMoney(lines, money);
  return { summary, lines: sortLines(lines, state.sort), showMoney };
}
