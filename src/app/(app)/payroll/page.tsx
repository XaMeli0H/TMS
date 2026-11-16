import type { Metadata } from "next";
import { PayrollScreen } from "@/components/payroll/payroll-screen";
import { SettlementCard } from "@/components/payroll/settlement-card";
import { MissingRecordPanel } from "@/components/shell/detail-panel";
import { TopBar } from "@/components/shell/top-bar";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { todayIn } from "@/lib/format/datetime";
import { getPayrollLoadOptions, getSettlement, getSettlementLines, getUnsettled, getWeekSettlements } from "@/lib/payroll/queries";
import { parsePayrollPanel, parsePayrollState, payrollHref } from "@/lib/payroll/screen";

export const metadata: Metadata = { title: "Payroll · TMS" };

/**
 * Payroll (Phase 10): a week of driver settlements (`?week=<Tuesday>`, the
 * strip `?weeks=<newest Tuesday>`), by tab, with the drivers not built yet,
 * the CSV export and the week's print; a settlement's card (`?id=`).
 * Guarded at payroll view; Build settlements and the card's controls show
 * for payroll edit only. Every read is bound to the active room
 * (src/lib/payroll/queries.ts).
 */
export default async function PayrollPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule("payroll", "view");
  const sp = await searchParams;
  const today = todayIn(session.timezone);
  const state = parsePayrollState(sp, today);
  const panel = parsePayrollPanel(sp);
  const organizationId = session.organization.id;
  const canEdit = hasModuleAccess(session, "payroll", "edit");
  const [rows, unsettled, card, lines] = await Promise.all([
    getWeekSettlements(organizationId, state.week),
    getUnsettled(organizationId, state.week),
    panel.id ? getSettlement(organizationId, panel.id) : Promise.resolve(null),
    panel.id ? getSettlementLines(organizationId, panel.id) : Promise.resolve([]),
  ]);
  const loads = card && canEdit && card.status === "draft" ? await getPayrollLoadOptions(organizationId, card.driver_id) : [];
  const listHref = payrollHref(state);

  return (
    <>
      <TopBar title="Payroll" />
      <div className="flex min-h-0 flex-1">
        <PayrollScreen state={state} rows={rows} unsettled={unsettled} canEdit={canEdit} today={today} selectedId={panel.id} />
        {panel.id ? (
          card ? (
            <SettlementCard
              s={card}
              lines={lines}
              loads={loads}
              canEdit={canEdit}
              canSeeLoads={hasModuleAccess(session, "loads", "view")}
              closeHref={listHref}
              today={today}
              tz={session.displayTimezone}
            />
          ) : (
            <MissingRecordPanel key="missing" closeHref={listHref} />
          )
        ) : null}
      </div>
    </>
  );
}
