"use client";

import { useState } from "react";
import { fieldError, FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { DIALOG_FOOTER_PHONE } from "@/components/ui/dialog";
import { SheetOnPhone } from "@/components/ui/phone-sheet";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { useFormAction } from "@/components/ui/use-form-action";
import { createInvoice, factorInvoice, markInvoicePaid, unfactorInvoice, voidInvoice, type AccountingFormState } from "@/lib/actions/accounting";
import { centsToDecimal } from "@/lib/accounting/csv";
import { factorFeeCents, MAX_FACTOR_NAME } from "@/lib/accounting/factor";
import { MAX_PAYMENT_REFERENCE, MAX_VOID_REASON, PAYMENT_METHODS } from "@/lib/accounting/model";
import { papersMissingText, type InvoicePaper } from "@/lib/accounting/papers";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import { DateField } from "@/components/ui/date-field";

const EMPTY: AccountingFormState = {};

/** Remounts a form's fields with what was posted after a failed submit (React resets a form after its action). */
const fieldsKey = (state: AccountingFormState) => JSON.stringify(state.values ?? null);

/**
 * Create invoice (accounting edit, a delivered load in Ready to bill): a small
 * form with an optional invoice date (empty: today in the room's zone; the
 * database refuses a day before delivery or after today). Posts the load and
 * the version it was shown at. Render it keyed by that version, so a refreshed
 * load starts closed and without an old answer.
 *
 * `missing` (the Ready to bill list, from accounting_ready_list.documents_missing):
 * the papers the load lacks. With any, the button is shown disabled with the
 * sentence that names them, instead of a refusal after the click (QA). The
 * database still refuses such a load (invoice_create), whatever the screen.
 */
export function CreateInvoiceAction({
  load,
  today,
  size = "sm",
  missing = [],
}: {
  load: { id: string; load_number: string; updated_at: string };
  today: string;
  size?: "sm" | "md";
  missing?: readonly InvoicePaper[];
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useFormAction(createInvoice, EMPTY, FORM_STATE_REFUSAL);
  const dateId = `invoice-date-${load.id}`;
  const blocked = papersMissingText(missing);
  if (blocked) {
    const hintId = `invoice-blocked-${load.id}`;
    return (
      <>
        <Button size={size} variant="primary" disabled aria-describedby={hintId}>
          Create invoice
        </Button>
        <p id={hintId} className="m-0 basis-full text-right text-secondary text-warn max-md:text-left">
          {blocked}
        </p>
      </>
    );
  }
  return (
    <>
      <Button size={size} variant="primary" aria-expanded={open} onClick={() => setOpen(!open)}>
        Create invoice
      </Button>
      {open ? (
        <SheetOnPhone title={`Create invoice for ${load.load_number}`} onClose={() => setOpen(false)}>
          <form action={action} noValidate className="flex basis-full flex-col gap-2 pt-1 text-left" aria-label={`Create invoice for ${load.load_number}`}>
            <input type="hidden" name="load_id" value={load.id} />
            <input type="hidden" name="updated_at" value={load.updated_at} />
            <RoomIdField />
            <div key={fieldsKey(state)}>
              <Field label="Invoice date" name={dateId} error={fieldError(state, "issued_on")} hint="Leave empty for today.">
                <DateField id={dateId} name="issued_on" max={today} defaultValue={state.values?.issued_on ?? ""} />
              </Field>
            </div>
            <FormAlert state={state} fields={["issued_on"]} />
            <div className={`flex gap-1.5 ${DIALOG_FOOTER_PHONE}`}>
              <SubmitButton size="sm">Create invoice</SubmitButton>
              <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </SheetOnPhone>
      ) : null}
    </>
  );
}

/** The hidden fields of a form on one invoice: it, its load's version (what the functions compare) and the room. */
function InvoiceIds({ id, loadVersion }: { id: string; loadVersion: string }) {
  return (
    <>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="updated_at" value={loadVersion} />
      <RoomIdField />
    </>
  );
}

type InvoiceForActions = { id: string; invoice_number: string; total_cents: number; issued_on: string };

/** The room's usual factoring company and fee (Settings, Accounting). */
export type FactorDefaults = { name: string | null; feePercent: number | null };
type OpenForm = "paid" | "void" | "factor" | "unfactor";

/**
 * Mark paid (the date, today by default; the amount, the whole total by
 * default, since there are no partial payments; the method; a reference) and
 * Void (a reason) of one issued invoice, as `offers` allows (invoiceOffers).
 * Mark factored fills in the settings' company and usual fee (`factorDefaults`)
 * and the rest as the advance; Remove mark asks for a reason (0047).
 * One form open at a time. Render it keyed by the load's version.
 */
export function InvoiceActions({
  invoice,
  loadVersion,
  offers,
  today,
  factorDefaults,
}: {
  invoice: InvoiceForActions;
  loadVersion: string;
  offers: { markPaid: boolean; void: boolean; factor?: boolean; unfactor?: boolean };
  today: string;
  factorDefaults?: FactorDefaults;
}) {
  const [open, setOpen] = useState<OpenForm | null>(null);
  const [paid, paidAction] = useFormAction(markInvoicePaid, EMPTY, FORM_STATE_REFUSAL);
  const [voided, voidAction] = useFormAction(voidInvoice, EMPTY, FORM_STATE_REFUSAL);
  const [factored, factorAction] = useFormAction(factorInvoice, EMPTY, FORM_STATE_REFUSAL);
  const [unfactored, unfactorAction] = useFormAction(unfactorInvoice, EMPTY, FORM_STATE_REFUSAL);
  const usualFee = factorDefaults && factorDefaults.feePercent !== null ? factorFeeCents(invoice.total_cents, factorDefaults.feePercent) : null;
  const toggle = (which: OpenForm) => setOpen(open === which ? null : which);
  const id = (field: string) => `${field}-${invoice.id}`;
  return (
    <>
      {offers.markPaid ? (
        <Button size="sm" aria-expanded={open === "paid"} onClick={() => toggle("paid")}>
          Mark paid
        </Button>
      ) : null}
      {offers.factor ? (
        <Button size="sm" variant="ghost" aria-expanded={open === "factor"} onClick={() => toggle("factor")}>
          Mark factored
        </Button>
      ) : null}
      {offers.unfactor ? (
        <Button size="sm" variant="ghost" aria-expanded={open === "unfactor"} onClick={() => toggle("unfactor")}>
          Remove mark
        </Button>
      ) : null}
      {offers.void ? (
        <Button size="sm" variant="ghost" aria-expanded={open === "void"} onClick={() => toggle("void")}>
          Void
        </Button>
      ) : null}
      {open === "paid" ? (
        <SheetOnPhone title={`Mark ${invoice.invoice_number} paid`} onClose={() => setOpen(null)}>
          <form action={paidAction} noValidate className="flex basis-full flex-col gap-2 pt-1 text-left" aria-label={`Mark ${invoice.invoice_number} paid`}>
            <InvoiceIds id={invoice.id} loadVersion={loadVersion} />
            <div key={fieldsKey(paid)} className="flex flex-col gap-2">
              <Field label="Payment date" name={id("paid-on")} error={fieldError(paid, "paid_on")}>
                <DateField id={id("paid-on")} name="paid_on" required min={invoice.issued_on} max={today} defaultValue={paid.values?.paid_on ?? today} />
              </Field>
              <Field label="Amount ($)" name={id("amount")} error={fieldError(paid, "amount")} hint="The whole invoice total. Partial payments are not supported.">
                <Input id={id("amount")} name="amount" inputMode="decimal" required defaultValue={paid.values?.amount ?? centsToDecimal(invoice.total_cents)} />
              </Field>
              <Field label="Method" name={id("method")} error={fieldError(paid, "payment_method")}>
                <Select id={id("method")} name="payment_method" required defaultValue={paid.values?.payment_method ?? ""}>
                  <option value="">Choose a method</option>
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Reference" name={id("reference")} error={fieldError(paid, "payment_reference")} hint="Check or ACH trace number, optional.">
                <Input id={id("reference")} name="payment_reference" maxLength={MAX_PAYMENT_REFERENCE} defaultValue={paid.values?.payment_reference ?? ""} />
              </Field>
            </div>
            <FormAlert state={paid} fields={["paid_on", "amount", "payment_method", "payment_reference"]} />
            <div className={`flex gap-1.5 ${DIALOG_FOOTER_PHONE}`}>
              <SubmitButton size="sm">Mark paid</SubmitButton>
              <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
                Cancel
              </Button>
            </div>
          </form>
        </SheetOnPhone>
      ) : null}
      {open === "factor" ? (
        <SheetOnPhone title={`Mark ${invoice.invoice_number} factored`} onClose={() => setOpen(null)}>
          <form action={factorAction} noValidate className="flex basis-full flex-col gap-2 pt-1 text-left" aria-label={`Mark ${invoice.invoice_number} factored`}>
            <InvoiceIds id={invoice.id} loadVersion={loadVersion} />
            <div key={fieldsKey(factored)} className="flex flex-col gap-2">
              <Field label="Factored on" name={id("factored-on")} error={fieldError(factored, "factored_on")}>
                <DateField id={id("factored-on")} name="factored_on" required min={invoice.issued_on} max={today} defaultValue={factored.values?.factored_on ?? today} />
              </Field>
              <Field label="Factoring company" name={id("factor-name")} error={fieldError(factored, "factor_name")}>
                <Input id={id("factor-name")} name="factor_name" required maxLength={MAX_FACTOR_NAME} defaultValue={factored.values?.factor_name ?? factorDefaults?.name ?? ""} />
              </Field>
              <Field label="Fee ($)" name={id("fee")} error={fieldError(factored, "fee")} hint="What the factoring company keeps.">
                <Input id={id("fee")} name="fee" inputMode="decimal" required defaultValue={factored.values?.fee ?? (usualFee === null ? "" : centsToDecimal(usualFee))} />
              </Field>
              <Field label="Advance ($)" name={id("advance")} error={fieldError(factored, "advance")} hint="What it paid you. Fee and advance are at most the invoice total.">
                <Input id={id("advance")} name="advance" inputMode="decimal" required defaultValue={factored.values?.advance ?? (usualFee === null ? "" : centsToDecimal(invoice.total_cents - usualFee))} />
              </Field>
            </div>
            <FormAlert state={factored} fields={["factored_on", "factor_name", "fee", "advance"]} />
            <div className={`flex gap-1.5 ${DIALOG_FOOTER_PHONE}`}>
              <SubmitButton size="sm">Mark factored</SubmitButton>
              <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
                Cancel
              </Button>
            </div>
          </form>
        </SheetOnPhone>
      ) : null}
      {open === "unfactor" ? (
        <SheetOnPhone title={`Remove the factored mark of ${invoice.invoice_number}`} onClose={() => setOpen(null)}>
          <form action={unfactorAction} noValidate className="flex basis-full flex-col gap-2 pt-1 text-left" aria-label={`Remove the factored mark of ${invoice.invoice_number}`}>
            <InvoiceIds id={invoice.id} loadVersion={loadVersion} />
            <p className="m-0 text-text2">The invoice is no longer marked as factored.</p>
            <div key={fieldsKey(unfactored)}>
              <Field label="Reason" name={id("unfactor-reason")} error={fieldError(unfactored, "reason")}>
                <Textarea id={id("unfactor-reason")} name="reason" rows={2} required maxLength={MAX_VOID_REASON} defaultValue={unfactored.values?.reason ?? ""} />
              </Field>
            </div>
            <FormAlert state={unfactored} fields={["reason"]} />
            <div className={`flex gap-1.5 ${DIALOG_FOOTER_PHONE}`}>
              <SubmitButton size="sm">Remove mark</SubmitButton>
              <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
                Cancel
              </Button>
            </div>
          </form>
        </SheetOnPhone>
      ) : null}
      {open === "void" ? (
        <SheetOnPhone title={`Void ${invoice.invoice_number}`} onClose={() => setOpen(null)}>
          <form action={voidAction} noValidate className="flex basis-full flex-col gap-2 pt-1 text-left" aria-label={`Void ${invoice.invoice_number}`}>
            <InvoiceIds id={invoice.id} loadVersion={loadVersion} />
            <p className="m-0 text-text2">The load can be invoiced again. The new invoice gets the next number.</p>
            <div key={fieldsKey(voided)}>
              <Field label="Reason" name={id("void-reason")} error={fieldError(voided, "reason")}>
                <Textarea id={id("void-reason")} name="reason" rows={2} required maxLength={MAX_VOID_REASON} defaultValue={voided.values?.reason ?? ""} />
              </Field>
            </div>
            <FormAlert state={voided} fields={["reason"]} />
            <div className={`flex gap-1.5 ${DIALOG_FOOTER_PHONE}`}>
              <SubmitButton size="sm" variant="danger">
                Void invoice
              </SubmitButton>
              <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
                Cancel
              </Button>
            </div>
          </form>
        </SheetOnPhone>
      ) : null}
    </>
  );
}
