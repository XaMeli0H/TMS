"use client";

import { useState } from "react";
import { EntityForm, formHelpers } from "@/components/masterdata/entity-form";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { savePayTerms } from "@/lib/actions/payroll";
import { centsToDecimal } from "@/lib/accounting/csv";
import { millsToRateText } from "@/lib/format/money";
import { PAY_METHODS } from "@/lib/payroll/model";
import type { DriverPayTerms, PayMethod } from "@/types/database";

const money = (c: number | null | undefined) => (c === null || c === undefined ? "" : centsToDecimal(c));
/** A rate per mile in mills as it is typed: "0.62", "0.625". */
const rate = (m: number | null | undefined) => (m === null || m === undefined ? "" : millsToRateText(m));
const pct = (p: number | null | undefined) => (p === null || p === undefined ? "" : String(Number(p)));

/**
 * A driver's pay terms (payroll edit): per mile or a percent of the linehaul
 * (with the fuel surcharge when ticked), the empty mile rate (blank: unpaid),
 * the detention share and the weekly escrow up to a target. Rates are typed
 * in dollars per mile. Changing them never changes a settlement already
 * built; a draft takes them with Recalculate.
 */
export function PayTermsForm({ driver, terms, closeHref }: { driver: { id: string; name: string }; terms: DriverPayTerms | null; closeHref: string }) {
  const defaults = terms
    ? {
        pay_method: terms.pay_method,
        loaded_rate: rate(terms.loaded_rate_mills),
        empty_rate: rate(terms.empty_rate_mills),
        pay_percent: pct(terms.pay_percent),
        detention_share_pct: pct(terms.detention_share_pct),
        escrow_weekly: terms.escrow_weekly_cents > 0 ? money(terms.escrow_weekly_cents) : "",
        escrow_target: money(terms.escrow_target_cents),
      }
    : { pay_method: "per_mile", detention_share_pct: "0" };
  const [method, setMethod] = useState<PayMethod>((terms?.pay_method ?? "per_mile") as PayMethod);
  return (
    <EntityForm
      action={savePayTerms}
      title={`Pay terms · ${driver.name}`}
      closeHref={closeHref}
      returnTo={closeHref}
      id={terms?.id}
      updatedAt={terms?.updated_at}
      confirmDiscard="Discard your changes?"
      focusFirstField
    >
      {(s) => {
        const f = formHelpers(s, defaults);
        const shown = (s.values?.pay_method as PayMethod | undefined) ?? method;
        return (
          <>
            <input type="hidden" name="driver_id" value={driver.id} />
            <Field label="Method" name="pay_method" error={f.error("pay_method")}>
              <Select name="pay_method" defaultValue={f.value("pay_method")} required onChange={(e) => setMethod(e.target.value as PayMethod)}>
                {PAY_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </Field>
            {shown === "percent" ? (
              <Field label="Percent of linehaul" name="pay_percent" error={f.error("pay_percent")} hint="Up to two decimals, such as 27.5.">
                <Input name="pay_percent" inputMode="decimal" required defaultValue={f.value("pay_percent")} />
              </Field>
            ) : (
              <Field label="Loaded mile rate ($)" name="loaded_rate" error={f.error("loaded_rate")} hint="Per loaded mile, up to three decimals, such as 0.625.">
                <Input name="loaded_rate" inputMode="decimal" required defaultValue={f.value("loaded_rate")} />
              </Field>
            )}
            {shown === "percent" ? (
              <div className="col-span-2">
                <Checkbox name="percent_includes_fuel" label="Count the fuel surcharge too" defaultChecked={s.values ? s.values.percent_includes_fuel === "on" : (terms?.percent_includes_fuel ?? false)} />
              </div>
            ) : null}
            <Field label="Empty mile rate ($)" name="empty_rate" error={f.error("empty_rate")} hint="Blank: empty miles are not paid.">
              <Input name="empty_rate" inputMode="decimal" defaultValue={f.value("empty_rate")} />
            </Field>
            <Field label="Detention share (%)" name="detention_share_pct" error={f.error("detention_share_pct")} hint="The driver's part of detention charges.">
              <Input name="detention_share_pct" inputMode="decimal" defaultValue={f.value("detention_share_pct")} />
            </Field>
            <Field label="Weekly escrow ($)" name="escrow_weekly" error={f.error("escrow_weekly")} hint="Blank: none.">
              <Input name="escrow_weekly" inputMode="decimal" defaultValue={f.value("escrow_weekly")} />
            </Field>
            <Field label="Escrow target ($)" name="escrow_target" error={f.error("escrow_target")} hint="Blank: no limit.">
              <Input name="escrow_target" inputMode="decimal" defaultValue={f.value("escrow_target")} />
            </Field>
          </>
        );
      }}
    </EntityForm>
  );
}
