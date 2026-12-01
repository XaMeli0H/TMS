"use client";

import { EntityForm, formHelpers } from "@/components/masterdata/entity-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { saveExpense } from "@/lib/actions/expenses";
import { EXPENSE_KINDS, MAX_EXPENSE_NOTES, MAX_EXPENSE_VENDOR, MAX_LOAD_NUMBER } from "@/lib/expenses/model";
import { US_STATES } from "@/lib/format/us";
import type { ExpenseOption, UnitExpenseListRow } from "@/types/database";
import { DateField } from "@/components/ui/date-field";

/** The form's values of a saved expense (amount in dollars, gallons and miles as typed numbers). */
function rowValues(e: UnitExpenseListRow): Record<string, string> {
  return {
    kind: e.kind,
    occurred_on: e.occurred_on,
    truck_id: e.truck_id,
    driver_id: e.driver_id ?? "",
    amount: (e.amount_cents / 100).toFixed(2),
    gallons: e.gallons === null ? "" : String(Number(e.gallons)),
    state: e.state ?? "",
    vendor: e.vendor ?? "",
    odometer_mi: e.odometer_mi === null ? "" : String(Number(e.odometer_mi)),
    notes: e.notes ?? "",
    load_number: e.load_number ?? "",
  };
}

/** Options without the archived ones, except the one the expense already names. */
const choosable = (options: readonly ExpenseOption[], current: string | null) => options.filter((o) => !o.archived || o.id === current);

/**
 * Add or edit a truck expense (accounting edit): the kind, the day (not
 * after today), the truck, optionally the driver and the load (by its
 * number), the amount, gallons for fuel (and DEF if known), the state, the
 * vendor, the odometer and a note.
 */
export function ExpenseForm({
  expense,
  trucks,
  drivers,
  today,
  closeHref,
  defaultTruck,
}: {
  expense: UnitExpenseListRow | null;
  trucks: ExpenseOption[];
  drivers: ExpenseOption[];
  today: string;
  closeHref: string;
  defaultTruck: string | null;
}) {
  const row = expense ? rowValues(expense) : { occurred_on: today, truck_id: defaultTruck ?? "" };
  return (
    <EntityForm
      action={saveExpense}
      title={expense ? "Edit expense" : "Add expense"}
      closeHref={closeHref}
      returnTo={closeHref}
      id={expense?.id}
      updatedAt={expense?.updated_at}
      confirmDiscard="Discard this expense?"
      focusFirstField
    >
      {(s) => {
        const f = formHelpers(s, row);
        return (
          <>
            <Field label="Kind" name="kind" error={f.error("kind")}>
              <Select name="kind" defaultValue={f.value("kind")} required>
                <option value="">Choose a kind</option>
                {EXPENSE_KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Date" name="occurred_on" error={f.error("occurred_on")}>
              <DateField name="occurred_on" required max={today} defaultValue={f.value("occurred_on")} />
            </Field>
            <Field label="Truck" name="truck_id" error={f.error("truck_id")}>
              <Select name="truck_id" defaultValue={f.value("truck_id")} required>
                <option value="">Choose a truck</option>
                {choosable(trucks, expense?.truck_id ?? null).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.archived ? `${t.label} · Archived` : t.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Driver" name="driver_id" error={f.error("driver_id")} hint="Optional.">
              <Select name="driver_id" defaultValue={f.value("driver_id")}>
                <option value="">No driver</option>
                {choosable(drivers, expense?.driver_id ?? null).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.archived ? `${d.label} · Archived` : d.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Amount ($)" name="amount" error={f.error("amount")}>
              <Input name="amount" inputMode="decimal" required defaultValue={f.value("amount")} />
            </Field>
            <Field label="Gallons" name="gallons" error={f.error("gallons")} hint="Fuel and DEF only; required for fuel.">
              <Input name="gallons" inputMode="decimal" defaultValue={f.value("gallons")} />
            </Field>
            <Field label="State" name="state" error={f.error("state")} hint="Where it was bought.">
              <Select name="state" defaultValue={f.value("state")}>
                <option value="">No state</option>
                {US_STATES.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.code} · {st.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Vendor" name="vendor" error={f.error("vendor")} hint="Optional.">
              <Input name="vendor" maxLength={MAX_EXPENSE_VENDOR} defaultValue={f.value("vendor")} />
            </Field>
            <Field label="Load" name="load_number" error={f.error("load_number")} hint="Optional: the load number.">
              <Input name="load_number" maxLength={MAX_LOAD_NUMBER} defaultValue={f.value("load_number")} />
            </Field>
            <Field label="Odometer (mi)" name="odometer_mi" error={f.error("odometer_mi")} hint="Optional.">
              <Input name="odometer_mi" inputMode="decimal" defaultValue={f.value("odometer_mi")} />
            </Field>
            <div className="col-span-2">
              <Field label="Notes" name="notes" error={f.error("notes")} hint="Optional.">
                <Input name="notes" maxLength={MAX_EXPENSE_NOTES} defaultValue={f.value("notes")} />
              </Field>
            </div>
          </>
        );
      }}
    </EntityForm>
  );
}
