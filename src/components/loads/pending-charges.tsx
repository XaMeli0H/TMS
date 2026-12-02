"use client";

import { useState } from "react";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { addPendingCharge, decidePendingCharge } from "@/lib/actions/pending-charges";
import { formatCents } from "@/lib/format/money";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import { canApprovePending, PENDING_KINDS, pendingKindsFor, pendingTotalCents } from "@/lib/loads/pending-charges";
import type { FormState } from "@/lib/masterdata/form";
import type { LoadPendingCharge, LoadStatus } from "@/types/database";
import { fieldError, FormAlert } from "./form-state";

const EMPTY: FormState = {};
const FIELDS = ["kind", "amount", "description"] as const;
const kindLabel = (k: string) => PENDING_KINDS.find((c) => c.value === k)?.label ?? k;

/**
 * The load card's "Pending charges": money the broker has not agreed to, with
 * its own total, never part of the charges above it. Approve moves a row to
 * the charges; a cancelled load takes TONU only. Only rows not decided yet are
 * shown: approved ones are charges, rejected ones are in the history.
 */
export function PendingCharges({ loadId, status, charges, edit }: { loadId: string; status: LoadStatus; charges: LoadPendingCharge[]; edit: boolean }) {
  const [add, addAction] = useFormAction(addPendingCharge, EMPTY, FORM_STATE_REFUSAL);
  const [decided, decideAction, deciding] = useFormAction(decidePendingCharge, EMPTY, FORM_STATE_REFUSAL);
  // The form is open for the list it was opened on: a row added (or decided) closes it.
  const list = charges.map((c) => c.id).join();
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === list;
  if (charges.length === 0 && !edit) return null;
  return (
    <DetailSection title="Pending charges">
      {charges.length > 0 ? (
        <dl className="num m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-[5px]">
          {charges.map((c) => {
            const name = `${kindLabel(c.kind)} ${formatCents(c.amount_cents)}`;
            return (
              <div key={c.id} className="contents">
                <dt className="min-w-0 break-words text-text2">{c.description ? `${kindLabel(c.kind)} · ${c.description}` : kindLabel(c.kind)}</dt>
                <dd className="m-0 text-right">{formatCents(c.amount_cents)}</dd>
                {edit ? (
                  <dd className="col-span-2 m-0">
                    <form action={decideAction} className="flex gap-1.5">
                      <input type="hidden" name="id" value={c.id} />
                      <RoomIdField />
                      {canApprovePending(status, c.kind) ? (
                        <Button type="submit" size="sm" name="decision" value="approve" disabled={deciding} aria-label={`Approve ${name}`}>
                          Approve
                        </Button>
                      ) : null}
                      <Button type="submit" size="sm" variant="ghost" name="decision" value="reject" disabled={deciding} aria-label={`Reject ${name}`}>
                        Reject
                      </Button>
                    </form>
                  </dd>
                ) : null}
              </div>
            );
          })}
          <div className="contents font-[650] text-text">
            <dt className="border-t border-line pt-[5px]">Pending total</dt>
            <dd className="m-0 border-t border-line pt-[5px] text-right">{formatCents(pendingTotalCents(charges))}</dd>
          </div>
        </dl>
      ) : null}
      <FormAlert state={decided} fields={[]} />
      <FormAlert state={add} fields={open ? FIELDS : []} />
      {edit && !open ? (
        <div className="pt-1.5">
          <Button size="sm" onClick={() => setOpenOn(list)}>
            Add pending charge
          </Button>
        </div>
      ) : null}
      {edit && open ? (
        <form action={addAction} noValidate className="flex flex-col gap-2 pt-1.5" aria-label="Add pending charge">
          <input type="hidden" name="load_id" value={loadId} />
          <RoomIdField />
          <div key={JSON.stringify(add.values ?? null)} className="flex flex-col gap-2">
            <Field label="Kind" name="pending-kind" error={fieldError(add, "kind")}>
              <Select id="pending-kind" name="kind" defaultValue={add.values?.kind}>
                {pendingKindsFor(status).map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Amount ($)" name="pending-amount" error={fieldError(add, "amount")}>
              <Input id="pending-amount" name="amount" inputMode="decimal" autoComplete="off" placeholder="0.00" defaultValue={add.values?.amount} />
            </Field>
            <Field label="Description" name="pending-description" error={fieldError(add, "description")}>
              <Input id="pending-description" name="description" maxLength={200} autoComplete="off" defaultValue={add.values?.description} />
            </Field>
          </div>
          <div className="flex gap-1.5">
            <SubmitButton size="sm">Add</SubmitButton>
            <Button size="sm" variant="ghost" onClick={() => setOpenOn(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </DetailSection>
  );
}
