import type { Metadata } from "next";
import { AccountingScreen, type AccountingData } from "@/components/accounting/accounting-screen";
import { TopBar } from "@/components/shell/top-bar";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { isLoadsTab } from "@/lib/accounting/model";
import { getAccountingTabCounts, getAccountingSettings, getAccountingTotals, getInvoices, getReadyToBill } from "@/lib/accounting/queries";
import { parseAccountingState } from "@/lib/accounting/screen";
import { todayIn } from "@/lib/format/datetime";

export const metadata: Metadata = { title: "Accounting · TMS" };

/**
 * Accounting (Phase 5): the loads ready to bill and the invoices by state,
 * with the tab's totals, a search, the CSV export and the QuickBooks file. Guarded at accounting
 * view; Create invoice, Mark paid and Void show for accounting edit only.
 * Every read is bound to the active room (src/lib/accounting/queries.ts).
 */
export default async function AccountingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule("accounting", "view");
  const state = parseAccountingState(await searchParams);
  const tab = state.tab;
  const organizationId = session.organization.id;
  const today = todayIn(session.timezone);
  // The Billed tab's "Not exported yet" filter (QuickBooks file, 0022) narrows the list and its totals, not the tab counts.
  const notExported = state.tab === "billed" && state.qbo === "new";
  const opts = { q: state.q, page: state.page, notExported, factored: state.factored };
  const [counts, totals, settings, data] = await Promise.all([
    getAccountingTabCounts(organizationId),
    getAccountingTotals(organizationId, state.tab, today, opts),
    getAccountingSettings(organizationId),
    isLoadsTab(tab)
      ? getReadyToBill(organizationId, { ...opts, papersComplete: tab === "papers" }).then((p): AccountingData => ({ tab, ...p }))
      : getInvoices(organizationId, tab, opts).then((p): AccountingData => ({ tab, ...p })),
  ]);
  return (
    <>
      <TopBar title="Accounting" />
      <AccountingScreen
        state={{ ...state, page: data.page }}
        counts={counts}
        totals={totals}
        data={data}
        can={{ edit: hasModuleAccess(session, "accounting", "edit"), loads: hasModuleAccess(session, "loads", "view") }}
        today={today}
        factor={{ name: settings?.factor_name ?? null, feePercent: settings?.factor_fee_percent ?? null }}
        tz={session.timezone}
      />
    </>
  );
}
