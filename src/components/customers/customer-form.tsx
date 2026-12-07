"use client";

import { EntityForm, formHelpers } from "@/components/masterdata/entity-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { saveCustomer } from "@/lib/actions/customers";
import { CUSTOMER_FORM_SCHEMA, DEFAULT_PAYMENT_TERMS_DAYS } from "@/lib/customers/form";
import { CREDIT_STATUSES, CUSTOMER_FIELDS, CUSTOMER_STATUSES } from "@/lib/customers/model";
import { formatCents } from "@/lib/format/money";
import { formatUsPhone, US_STATES } from "@/lib/format/us";
import type { Customer } from "@/types/database";

/** Create (`row` null) or edit a customer. Fields in spec order; the server validates (parseCustomerForm). */
export function CustomerForm({ row, closeHref }: { row: Customer | null; closeHref: string }) {
  // The stored +1XXXXXXXXXX is shown as people type it; the server normalises it back.
  // The credit limit is typed in dollars: "25000.00", without "$" or commas so it reads back as typed.
  const initial = row
    ? { ...row, phone: row.phone ? formatUsPhone(row.phone) : null, credit_limit_cents: row.credit_limit_cents === null ? null : (row.credit_limit_cents / 100).toFixed(2) }
    : { status: "active", payment_terms_days: DEFAULT_PAYMENT_TERMS_DAYS, credit_status: "unknown", factoring_status: "unknown" };
  return (
    <EntityForm action={saveCustomer} title={row ? `Edit ${row.name}` : "New customer"} closeHref={closeHref} returnTo={closeHref} id={row?.id} updatedAt={row?.updated_at}>
      {(s) => {
        const f = formHelpers(s, initial, CUSTOMER_FORM_SCHEMA);
        const field = (name: keyof typeof CUSTOMER_FIELDS, control: React.ReactElement, hint?: string) => (
          <Field label={CUSTOMER_FIELDS[name].label} name={name} error={f.error(name)} hint={hint}>
            {control}
          </Field>
        );
        return (
          <>
            <div className="col-span-2">{field("name", <Input name="name" defaultValue={f.value("name")} required maxLength={200} />)}</div>
            {field(
              "status",
              <Select name="status" defaultValue={f.value("status")}>
                {CUSTOMER_STATUSES.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>,
            )}
            {field("payment_terms_days", <Input name="payment_terms_days" defaultValue={f.value("payment_terms_days")} inputMode="numeric" />, "Days, 0 to 180. Empty is Net 30.")}
            {field("mc_number", <Input name="mc_number" defaultValue={f.value("mc_number")} maxLength={40} autoComplete="off" />, "Digits; MC- is optional.")}
            {field("dot_number", <Input name="dot_number" defaultValue={f.value("dot_number")} maxLength={40} autoComplete="off" />)}
            {field("contact_name", <Input name="contact_name" defaultValue={f.value("contact_name")} maxLength={100} />)}
            {field("phone", <Input type="tel" name="phone" defaultValue={f.value("phone")} autoComplete="off" />)}
            {field("email", <Input type="email" name="email" defaultValue={f.value("email")} maxLength={200} autoComplete="off" />)}
            {field("billing_email", <Input type="email" name="billing_email" defaultValue={f.value("billing_email")} maxLength={200} autoComplete="off" />)}
            <div className="col-span-2">{field("address_line1", <Input name="address_line1" defaultValue={f.value("address_line1")} maxLength={200} />)}</div>
            {field("city", <Input name="city" defaultValue={f.value("city")} maxLength={100} />)}
            {field(
              "state",
              <Select name="state" defaultValue={f.value("state")}>
                <option value="">—</option>
                {US_STATES.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.code} · {st.name}
                  </option>
                ))}
              </Select>,
            )}
            {field("zip", <Input name="zip" defaultValue={f.value("zip")} inputMode="numeric" maxLength={10} />)}
            {(["credit_status", "factoring_status"] as const).map((name) => (
              <div key={name}>
                {field(
                  name,
                  <Select name={name} defaultValue={f.value(name)}>
                    {CREDIT_STATUSES.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>,
                )}
              </div>
            ))}
            {field("credit_limit_cents", <Input name="credit_limit_cents" defaultValue={f.value("credit_limit_cents")} inputMode="decimal" autoComplete="off" />, `Dollars, e.g. ${formatCents(2500000)}. Empty is no limit.`)}
            {field(
              "rating",
              <Select name="rating" defaultValue={f.value("rating")}>
                <option value="">Not rated</option>
                {[5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={String(n)}>
                    {n} of 5
                  </option>
                ))}
              </Select>,
              "Your own rating: 1 is a problem broker.",
            )}
            <div className="col-span-2">{field("notes", <Textarea name="notes" defaultValue={f.value("notes")} maxLength={2000} />)}</div>
          </>
        );
      }}
    </EntityForm>
  );
}
