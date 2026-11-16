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
 * kind (the amounts in a right-aligned column of tabular figures, as every
 * block of the card), the total in bold, and a link to the Expenses tab
 * filtered to the truck and those days. Without expenses it says so and
 * offers no link to an empty list. Nothing for anyone else. `today` is
 * todayIn of the room.
 */
export async function TruckExpenses({ organizationId, truckId, today, canView }: { organizationId: string; truckId: string; today: string; canView: boolean }) {
  if (!canView) return null;
  const from = addDays(today, -(TRUCK_EXPENSE_DAYS - 1));
  const { lines, total_cents } = sumsByKind(await getTruckExpenseSums(organizationId, truckId, from, today));
  return (
    <DetailSection title={`Expenses, last ${TRUCK_EXPENSE_DAYS} days`}>
      {lines.length === 0 ? (
        <p className="m-0 text-muted">No expenses in the last {TRUCK_EXPENSE_DAYS} days.</p>
      ) : (
        <div className="flex flex-col gap-2">
          <KeyValues
            rows={[
              ...lines.map((l) => ({ label: l.label, value: formatCents(l.cents) })),
              { label: "Total", value: <span className="font-semibold text-text">{formatCents(total_cents)}</span> },
            ]}
          />
          <Link href={truckExpensesHref(truckId, from, today)} className="w-fit text-secondary text-muted underline-offset-2 hover:text-text hover:underline">
            Open these expenses
          </Link>
        </div>
      )}
    </DetailSection>
  );
}
