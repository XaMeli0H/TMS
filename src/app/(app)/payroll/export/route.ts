import { requireModule } from "@/lib/auth/guards";
import { todayIn } from "@/lib/format/datetime";
import { settlementsCsv } from "@/lib/payroll/csv";
import { TAB_STATUSES } from "@/lib/payroll/model";
import { getWeekSettlements } from "@/lib/payroll/queries";
import { parsePayrollState } from "@/lib/payroll/screen";

/**
 * CSV of a tab of /payroll for its week, of the active room: one row per
 * settlement in the weekly payroll table's columns (driver, type, $/mi,
 * miles, loaded and empty shares, linehaul, detention, fuel surcharge,
 * driver pay, adjustments, settlement, settlement date, sent).
 */
export async function GET(request: Request) {
  const session = await requireModule("payroll", "view");
  const today = todayIn(session.timezone);
  const state = parsePayrollState(Object.fromEntries(new URL(request.url).searchParams), today);
  const rows = (await getWeekSettlements(session.organization.id, state.week)).filter((r) => TAB_STATUSES[state.tab].includes(r.status));
  return new Response(settlementsCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="payroll-${state.week}-${state.tab}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
