import type { Metadata } from "next";
import { EmptyState } from "@/components/ui/empty-state";
import { SettlementSheet, SheetFrame } from "@/components/payroll/settlement-sheet";
import { requireModule } from "@/lib/auth/guards";
import { todayIn } from "@/lib/format/datetime";
import { getWeekSheets } from "@/lib/payroll/queries";
import { parsePayrollState, PAYROLL_PATH } from "@/lib/payroll/screen";
import { weekNumberOf } from "@/lib/payroll/week";

export const metadata: Metadata = { title: "Payroll sheets · TMS" };

/**
 * Every settlement of a week that is not void (`?week=<Tuesday>`), each on
 * its own printed pages: one print or one PDF for the whole week. Guarded at
 * payroll view; the reads are bound to the session's room.
 */
export default async function WeekSheetsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule("payroll", "view");
  const sp = await searchParams;
  const { week } = parsePayrollState(sp, todayIn(session.timezone));
  const sheets = await getWeekSheets(session.organization.id, week);
  return (
    <SheetFrame backHref={`${PAYROLL_PATH}?week=${week}`}>
      <h1 className="sr-only">Settlements of week #{weekNumberOf(week)}</h1>
      {sheets.length === 0 ? <EmptyState title="No settlements to print" body="This week has no settlement that is not void." /> : null}
      {sheets.map(({ settlement, lines }) => (
        <SettlementSheet key={settlement.id} s={settlement} lines={lines} carrier={session.organization.name} />
      ))}
    </SheetFrame>
  );
}
