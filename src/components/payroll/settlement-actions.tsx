"use client";

import { useState } from "react";
import { fieldError, FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import Link from "next/link";
import { Button, buttonClass } from "@/components/ui/button";
import { DIALOG_FOOTER_PHONE } from "@/components/ui/dialog";
import { SheetOnPhone } from "@/components/ui/phone-sheet";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { useFormAction } from "@/components/ui/use-form-action";
import {
  addSettlementItem,
  approveSettlement,
  markSettlementPaid,
  markSettlementSent,
  recalculateSettlement,
  removeSettlementItem,
  voidSettlement,
} from "@/lib/actions/payroll";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import type { FormState } from "@/lib/masterdata/form";
import { DRIVER_PAYMENT_METHODS, MAX_ITEM_NOTE, MAX_PAYMENT_REFERENCE, MAX_VOID_NOTE, PAY_ITEM_KINDS } from "@/lib/payroll/model";
import { canMarkSent, canVoid, isEditable } from "@/lib/payroll/status-machine";
import type { PayrollLoadOption, SettlementStatus } from "@/types/database";
import { DateField } from "@/components/ui/date-field";

const EMPTY: FormState = {};
/** Remounts a form's fields with what was posted after a failed submit (React resets a form after its action). */
const fieldsKey = (state: FormState) => JSON.stringify(state.values ?? null);

export type SettlementForActions = {
  id: string;
  settlement_number: string;
  status: SettlementStatus;
  updated_at: string;
  week_end: string;
  pay_on: string;
  sent_at: string | null;
};

/** The hidden fields of a form on one settlement: it, the version it was shown at, the room. */
function Ids({ s }: { s: SettlementForActions }) {
  return (
    <>
      <input type="hidden" name="id" value={s.id} />
      <input type="hidden" name="updated_at" value={s.updated_at} />
      <RoomIdField />
    </>
  );
}

/**
 * The controls of a settlement's card (payroll edit): Recalculate and
 * Approve (draft), Add an amount (draft), Mark paid with its day, method and
 * reference (approved), Mark sent (approved or paid), Void with a note. One
 * form open at a time. Render it keyed by the settlement's version, so a
 * refreshed one starts closed and without an old answer.
 */
export function SettlementActions({ s, today, loads, printHref }: { s: SettlementForActions; today: string; loads: PayrollLoadOption[]; printHref?: string }) {
  const [open, setOpen] = useState<"item" | "paid" | "void" | null>(null);
  const [recalc, recalcAction] = useFormAction(recalculateSettlement, EMPTY, FORM_STATE_REFUSAL);
  const [approved, approveAction] = useFormAction(approveSettlement, EMPTY, FORM_STATE_REFUSAL);
  const [sent, sentAction] = useFormAction(markSettlementSent, EMPTY, FORM_STATE_REFUSAL);
  const [item, itemAction] = useFormAction(addSettlementItem, EMPTY, FORM_STATE_REFUSAL);
  const [paid, paidAction] = useFormAction(markSettlementPaid, EMPTY, FORM_STATE_REFUSAL);
  const [voided, voidAction] = useFormAction(voidSettlement, EMPTY, FORM_STATE_REFUSAL);
  const toggle = (which: "item" | "paid" | "void") => setOpen(open === which ? null : which);
  const id = (field: string) => `${field}-${s.id}`;
  const draft = isEditable(s.status);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {draft ? (
          <form action={approveAction} aria-label={`Approve ${s.settlement_number}`}>
            <Ids s={s} />
            <SubmitButton size="sm">Approve</SubmitButton>
          </form>
        ) : null}
        {draft ? (
          <form action={recalcAction} aria-label={`Recalculate ${s.settlement_number}`}>
            <Ids s={s} />
            <SubmitButton size="sm" variant="secondary">
              Recalculate
            </SubmitButton>
          </form>
        ) : null}
        {draft ? (
          <Button size="sm" aria-expanded={open === "item"} onClick={() => toggle("item")}>
            Add amount
          </Button>
        ) : null}
        {s.status === "approved" ? (
          <Button size="sm" variant="primary" aria-expanded={open === "paid"} onClick={() => toggle("paid")}>
            Mark paid
          </Button>
        ) : null}
        {canMarkSent(s) ? (
          <form action={sentAction} aria-label={`Mark sent ${s.settlement_number}`}>
            <Ids s={s} />
            <SubmitButton size="sm" variant="secondary">
              Mark sent
            </SubmitButton>
          </form>
        ) : null}
        {canVoid(s.status) ? (
          <Button size="sm" variant="ghost" aria-expanded={open === "void"} onClick={() => toggle("void")}>
            Void
          </Button>
        ) : null}
        {/* The card's footer (Print sheet) gives way to these controls on a phone: the link comes along. */}
        {printHref ? (
          <Link href={printHref} className={`${buttonClass("secondary", "sm")} md:hidden`}>
            Print sheet
          </Link>
        ) : null}
      </div>
      <FormAlert state={approved} fields={[]} />
      <FormAlert state={recalc} fields={[]} />
      <FormAlert state={sent} fields={[]} />
      {open === "item" && draft ? (
        <SheetOnPhone title={`Add amount to ${s.settlement_number}`} onClose={() => setOpen(null)} sheet="full">
          <form action={itemAction} noValidate className="flex flex-col gap-2" aria-label={`Add amount to ${s.settlement_number}`}>
            <Ids s={s} />
            <div key={fieldsKey(item)} className="flex flex-col gap-2">
              <Field label="Kind" name={id("kind")} error={fieldError(item, "kind")}>
                <Select id={id("kind")} name="kind" required defaultValue={item.values?.kind ?? ""}>
                  <option value="">Choose a kind</option>
                  {PAY_ITEM_KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Date" name={id("item-on")} error={fieldError(item, "item_on")}>
                <DateField id={id("item-on")} name="item_on" required defaultValue={item.values?.item_on ?? (today < s.pay_on ? today : s.pay_on)} />
              </Field>
              <Field label="Amount ($)" name={id("amount")} error={fieldError(item, "amount")}>
                <Input id={id("amount")} name="amount" inputMode="decimal" required defaultValue={item.values?.amount ?? ""} />
              </Field>
              <Field label="Load" name={id("load")} error={fieldError(item, "load_id")} hint="Optional.">
                <Select id={id("load")} name="load_id" defaultValue={item.values?.load_id ?? ""}>
                  <option value="">No load</option>
                  {loads.map((l) => (
                    <option key={l.id} value={l.id}>
                      {`${l.load_number} · ${l.route}${l.status === "cancelled" ? " · Cancelled" : ""}`}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Note" name={id("note")} error={fieldError(item, "note")} hint="Optional.">
                <Input id={id("note")} name="note" maxLength={MAX_ITEM_NOTE} defaultValue={item.values?.note ?? ""} />
              </Field>
            </div>
            <FormAlert state={item} fields={["kind", "item_on", "amount", "load_id", "note"]} />
            <div className={`flex gap-1.5 ${DIALOG_FOOTER_PHONE}`}>
              <SubmitButton size="sm">Add</SubmitButton>
              <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
                Close
              </Button>
            </div>
          </form>
        </SheetOnPhone>
      ) : null}
      {open === "paid" && s.status === "approved" ? (
        <SheetOnPhone title={`Mark paid ${s.settlement_number}`} onClose={() => setOpen(null)}>
          <form action={paidAction} noValidate className="flex flex-col gap-2" aria-label={`Mark paid ${s.settlement_number}`}>
            <Ids s={s} />
            <div key={fieldsKey(paid)} className="flex flex-col gap-2">
              <Field label="Paid on" name={id("paid-on")} error={fieldError(paid, "paid_on")}>
                <DateField id={id("paid-on")} name="paid_on" required max={today} defaultValue={paid.values?.paid_on ?? today} />
              </Field>
              <Field label="Method" name={id("method")} error={fieldError(paid, "payment_method")}>
                <Select id={id("method")} name="payment_method" required defaultValue={paid.values?.payment_method ?? "ach"}>
                  {DRIVER_PAYMENT_METHODS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Payment number" name={id("reference")} error={fieldError(paid, "payment_reference")} hint="Optional: check or transfer number.">
                <Input id={id("reference")} name="payment_reference" maxLength={MAX_PAYMENT_REFERENCE} defaultValue={paid.values?.payment_reference ?? ""} />
              </Field>
            </div>
            <FormAlert state={paid} fields={["paid_on", "payment_method", "payment_reference"]} />
            <div className={`flex gap-1.5 ${DIALOG_FOOTER_PHONE}`}>
              <SubmitButton size="sm">Save payment</SubmitButton>
              <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
                Close
              </Button>
            </div>
          </form>
        </SheetOnPhone>
      ) : null}
      {open === "void" && canVoid(s.status) ? (
        <SheetOnPhone title={`Void ${s.settlement_number}`} onClose={() => setOpen(null)}>
          <form action={voidAction} noValidate className="flex flex-col gap-2" aria-label={`Void ${s.settlement_number}`}>
            <Ids s={s} />
            <p className="m-0 text-text2">Its loads and amounts can go on a new settlement.</p>
            <div key={fieldsKey(voided)}>
              <Field label="Note" name={id("void-note")} error={fieldError(voided, "note")} hint="Why it is void. Required.">
                <Textarea id={id("void-note")} name="note" rows={2} required maxLength={MAX_VOID_NOTE} defaultValue={voided.values?.note ?? ""} />
              </Field>
            </div>
            <FormAlert state={voided} fields={["note"]} />
            <div className={`flex gap-1.5 ${DIALOG_FOOTER_PHONE}`}>
              <SubmitButton size="sm" variant="danger">
                Void settlement
              </SubmitButton>
              <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
                Close
              </Button>
            </div>
          </form>
        </SheetOnPhone>
      ) : null}
    </div>
  );
}

/** Remove a one-off line from a draft (payroll edit): the amount waits for the next settlement. */
export function RemoveItemButton({ s, itemId, label }: { s: SettlementForActions; itemId: string; label: string }) {
  const [state, action] = useFormAction(removeSettlementItem, EMPTY, FORM_STATE_REFUSAL);
  return (
    <form action={action} className="inline">
      <Ids s={s} />
      <input type="hidden" name="item_id" value={itemId} />
      <button type="submit" aria-label={`Remove ${label}`} className="rounded-small px-1 text-secondary text-muted hover:text-text max-md:min-h-11 max-md:px-2">
        Remove
      </button>
      <FormAlert state={state} fields={[]} />
    </form>
  );
}
