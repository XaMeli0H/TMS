"use client";

import { EntityForm, formHelpers } from "@/components/masterdata/entity-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { addPayItem } from "@/lib/actions/payroll";
import { MAX_ITEM_NOTE, PAY_ITEM_KINDS } from "@/lib/payroll/model";
import type { PayrollLoadOption } from "@/types/database";
import { DateField } from "@/components/ui/date-field";

/**
 * A one-off amount for a driver (payroll edit): an advance, fine or other
 * deduction comes off his pay; a reimbursement, bonus or escrow refund is
 * added. It waits for his first settlement paid on or after its date.
 */
export function PayItemForm({ driver, loads, today, closeHref }: { driver: { id: string; name: string }; loads: PayrollLoadOption[]; today: string; closeHref: string }) {
  return (
    <EntityForm action={addPayItem} title={`Add amount · ${driver.name}`} closeHref={closeHref} returnTo={closeHref} confirmDiscard="Discard this amount?" focusFirstField>
      {(s) => {
        const f = formHelpers(s, { item_on: today });
        return (
          <>
            <input type="hidden" name="driver_id" value={driver.id} />
            <Field label="Kind" name="kind" error={f.error("kind")}>
              <Select name="kind" defaultValue={f.value("kind")} required>
                <option value="">Choose a kind</option>
                {PAY_ITEM_KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Date" name="item_on" error={f.error("item_on")}>
              <DateField name="item_on" required defaultValue={f.value("item_on")} />
            </Field>
            <Field label="Amount ($)" name="amount" error={f.error("amount")}>
              <Input name="amount" inputMode="decimal" required defaultValue={f.value("amount")} />
            </Field>
            <Field label="Load" name="load_id" error={f.error("load_id")} hint="Optional: a lumper or TONU, for example.">
              <Select name="load_id" defaultValue={f.value("load_id")}>
                <option value="">No load</option>
                {loads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {`${l.load_number} · ${l.route}${l.status === "cancelled" ? " · Cancelled" : ""}`}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="col-span-2">
              <Field label="Note" name="note" error={f.error("note")} hint="Optional.">
                <Input name="note" maxLength={MAX_ITEM_NOTE} defaultValue={f.value("note")} />
              </Field>
            </div>
          </>
        );
      }}
    </EntityForm>
  );
}
