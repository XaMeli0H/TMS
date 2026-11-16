import Link from "next/link";
import { DetailSection, KeyValues } from "@/components/masterdata/detail-blocks";
import { addDays } from "@/lib/accounting/dates";
import { sumsByKind } from "@/lib/expenses/calc";
import { TRUCK_EXPENSE_DAYS } from "@/lib/expenses/model";
import { getTruckExpenseSums } from "@/lib/expenses/queries";
import { truckExpensesHref } from "@/lib/expenses/screen";
import { formatCents } from "@/lib/format/money";

/**
 * The Expenses section of a truck's card (Phase 11), for people with
 * accounting view (`canView`): what the truck cost over the last 90 days by
 * kind, the total, and a link to the Expenses tab filtered to the truck and
 * those days. Nothing for anyone else. `today` is todayIn of the room.
 */
export async function TruckExpenses({ organizationId, truckId, today, canView }: { organizationId: string; truckId: string; today: string; canView: boolean }) {
  if (!canView) return null;
  const from = addDays(today, -(TRUCK_EXPENSE_DAYS - 1));
  const { lines, total_cents } = sumsByKind(await getTruckExpenseSums(organizationId, truckId, from, today));
  return (
    <DetailSection title={`Expenses, last ${TRUCK_EXPENSE_DAYS} days`}>
      <div className="flex flex-col gap-2">
        {lines.length === 0 ? (
          <p className="m-0 text-muted">No expenses.</p>
        ) : (
          <KeyValues rows={[...lines.map((l) => ({ label: l.label, value: formatCents(l.cents) })), { label: "Total", value: formatCents(total_cents) }]} />
        )}
        <Link href={truckExpensesHref(truckId, from, today)} className="text-secondary text-muted underline-offset-2 hover:text-text hover:underline">
          Open these expenses
        </Link>
      </div>
    </DetailSection>
  );
}
