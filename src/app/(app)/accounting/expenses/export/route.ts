import { requireModule } from "@/lib/auth/guards";
import { expensesCsv } from "@/lib/expenses/csv";
import { getExpensesForExport } from "@/lib/expenses/queries";
import { parseExpensesState } from "@/lib/expenses/screen";
import { todayIn } from "@/lib/format/datetime";

/**
 * CSV of the Expenses tab with its filters (every page), of the active room:
 * day, truck, driver, kind, vendor, state, gallons, price per gallon,
 * amount, load, odometer, notes and source.
 */
export async function GET(request: Request) {
  const session = await requireModule("accounting", "view");
  const state = parseExpensesState(Object.fromEntries(new URL(request.url).searchParams));
  const rows = await getExpensesForExport(session.organization.id, state);
  return new Response(expensesCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="expenses-${todayIn(session.timezone)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
