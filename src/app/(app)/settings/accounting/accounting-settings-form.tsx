"use client";

import { fieldError, FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { useFormAction } from "@/components/ui/use-form-action";
import { saveAccountingSettings } from "@/lib/actions/accounting";
import { MAX_FACTOR_NAME } from "@/lib/accounting/factor";
import { DEFAULT_TERMS_DAYS, MAX_CARRIER_DETAILS, MAX_INVOICE_FOOTER, MAX_REMIT_TO, MAX_TERMS_DAYS } from "@/lib/accounting/model";
import { FORM_STATE_REFUSAL, type RefusalOptions } from "@/lib/forms/refusal";
import type { FormState } from "@/lib/masterdata/form";

type Stored = { carrier_details: string | null; remit_to: string | null; invoice_footer: string | null; default_payment_terms_days: number; factor_name?: string | null; factor_fee_percent?: number | null; updated_at: string };
type State = FormState & { done?: boolean };

const FIELDS = ["carrier_details", "remit_to", "invoice_footer", "default_payment_terms_days", "factor_name", "factor_fee_percent"];

/** The save, marked done when it went through (React resets the form after each action). */
async function save(prev: State, form: FormData): Promise<State> {
  const next = await saveAccountingSettings(prev, form);
  return { ...next, done: !next.error && !next.fieldErrors };
}

/**
 * The room's accounting settings (admin edit; read-only otherwise): the
 * carrier's lines printed at the top of every invoice, Remit to, the footer
 * (a factoring notice goes here) and the default payment terms. Posts the
 * stored row's version (empty before the first save), so a save in between is
 * refused, never overwritten.
 */
export function AccountingSettingsForm({ settings, readOnly }: { settings: Stored | null; readOnly: boolean }) {
  const [state, action] = useFormAction<State>(save, {}, FORM_STATE_REFUSAL as RefusalOptions<State>);
  const v = (k: keyof Omit<Stored, "updated_at">) => state.values?.[k] ?? (settings?.[k] === null || settings?.[k] === undefined ? "" : String(settings[k]));
  return (
    <form action={action} noValidate aria-label="Accounting settings" className="flex flex-col gap-3">
      <RoomIdField />
      <input type="hidden" name="updated_at" value={settings?.updated_at ?? ""} />
      <FormAlert state={state} fields={FIELDS} />
      <div key={`${settings?.updated_at ?? ""}|${JSON.stringify(state.values ?? null)}`} className="flex flex-col gap-3">
        <Field label="Carrier details" name="carrier_details" error={fieldError(state, "carrier_details")} hint="Name, address, phone, MC and DOT numbers, as printed at the top of each new invoice.">
          <Textarea name="carrier_details" rows={5} maxLength={MAX_CARRIER_DETAILS} defaultValue={v("carrier_details")} disabled={readOnly} />
        </Field>
        <Field label="Remit to" name="remit_to" error={fieldError(state, "remit_to")} hint="Where customers send payment.">
          <Textarea name="remit_to" rows={4} maxLength={MAX_REMIT_TO} defaultValue={v("remit_to")} disabled={readOnly} />
        </Field>
        <Field label="Invoice footer" name="invoice_footer" error={fieldError(state, "invoice_footer")} hint="Printed at the bottom of each new invoice, for example a factoring notice.">
          <Textarea name="invoice_footer" rows={4} maxLength={MAX_INVOICE_FOOTER} defaultValue={v("invoice_footer")} disabled={readOnly} />
        </Field>
        <Field
          label="Default payment terms (days)"
          name="default_payment_terms_days"
          error={fieldError(state, "default_payment_terms_days")}
          hint={`Used for a customer without payment terms of its own, 0 to ${MAX_TERMS_DAYS}. A customer's own terms come first.`}
        >
          <Input name="default_payment_terms_days" inputMode="numeric" className="max-w-[120px]" defaultValue={settings || state.values ? v("default_payment_terms_days") : String(DEFAULT_TERMS_DAYS)} disabled={readOnly} />
        </Field>
        <Field label="Factoring company" name="factor_name" error={fieldError(state, "factor_name")} hint="Filled in when you mark an invoice factored.">
          <Input name="factor_name" maxLength={MAX_FACTOR_NAME} defaultValue={v("factor_name")} disabled={readOnly} />
        </Field>
        <Field label="Usual factoring fee (%)" name="factor_fee_percent" error={fieldError(state, "factor_fee_percent")} hint="0 to 100, two decimals at most.">
          <Input name="factor_fee_percent" inputMode="decimal" className="max-w-[120px]" defaultValue={v("factor_fee_percent")} disabled={readOnly} />
        </Field>
      </div>
      {readOnly ? (
        <p className="m-0 text-secondary text-muted">You can view these settings. Ask an admin to change them.</p>
      ) : (
        <div className="flex items-center gap-3">
          <SubmitButton>Save</SubmitButton>
          {state.done ? (
            <span role="status" className="text-secondary text-ok">
              Saved
            </span>
          ) : null}
        </div>
      )}
    </form>
  );
}
