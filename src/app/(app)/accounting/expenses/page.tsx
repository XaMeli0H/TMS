import type { Metadata } from "next";
import { ExpenseForm } from "@/components/accounting/expense-form";
import { ExpensesScreen } from "@/components/accounting/expenses-screen";
import { TopBar } from "@/components/shell/top-bar";
import { getAccountingTabCounts } from "@/lib/accounting/queries";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { expenseTotals } from "@/lib/expenses/calc";
import { getExpense, getExpenseOptions, getExpenses, getExpenseSums } from "@/lib/expenses/queries";
import { expensesHref, parseExpensesPanel, parseExpensesState } from "@/lib/expenses/screen";
import { todayIn } from "@/lib/format/datetime";

export const metadata: Metadata = { title: "Expenses · Accounting · TMS" };

/**
 * Accounting › Expenses (Phase 11): the truck expenses of the active room
 * with their filters (`kind`, `truck`, `from`–`to`), the totals over every
 * filtered row, the page and the CSV export; the add (`new`) and edit
 * (`edit=<id>`) dialogs. Guarded at accounting view; the dialogs and
 * Archive show for accounting edit only. Every read is bound to the active
 * room (src/lib/expenses/queries.ts).
 */
export default async function ExpensesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule("accounting", "view");
  const sp = await searchParams;
  const state = parseExpensesState(sp);
  const panel = parseExpensesPanel(sp);
  const organizationId = session.organization.id;
  const today = todayIn(session.timezone);
  const canEdit = hasModuleAccess(session, "accounting", "edit");
  const [counts, page, sums, options, editing] = await Promise.all([
    getAccountingTabCounts(organizationId),
    getExpenses(organizationId, state, state.page),
    getExpenseSums(organizationId, state),
    getExpenseOptions(organizationId),
    canEdit && panel.kind === "edit" ? getExpense(organizationId, panel.id) : Promise.resolve(null),
  ]);
  const listHref = expensesHref(state);
  const dialog =
    canEdit && (panel.kind === "new" || (panel.kind === "edit" && editing)) ? (
      <ExpenseForm
        key={panel.kind === "edit" ? `${panel.id}:${editing?.updated_at}` : "new"}
        expense={panel.kind === "edit" ? editing : null}
        trucks={options.trucks}
        drivers={options.drivers}
        today={today}
        closeHref={listHref}
        defaultTruck={state.truck}
      />
    ) : null;
  return (
    <>
      <TopBar title="Accounting" />
      <ExpensesScreen
        state={{ ...state, page: page.page }}
        counts={counts}
        rows={page.rows}
        total={page.total}
        pageSize={page.pageSize}
        totals={expenseTotals(sums)}
        trucks={options.trucks}
        can={{ edit: canEdit, loads: hasModuleAccess(session, "loads", "view") }}
      />
      {dialog}
    </>
  );
}
