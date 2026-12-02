"use client";

import { useState } from "react";
import { fieldError, FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { addCommission } from "@/lib/actions/team";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import { formatDate } from "@/lib/format/datetime";
import type { FormState } from "@/lib/masterdata/form";
import { formatPercent2 } from "@/lib/percent";
import { currentCommission } from "@/lib/team/commission";

export type CommissionTerms = { id: string; percent: number; valid_from: string };

/**
 * A member's commission as a dispatcher (0047): every percent with its first
 * day, newest first, the one in force on `today` marked. Terms are never
 * edited; a room admin adds a new percent from a day on.
 */
export function Commission({ memberId, terms, today, canEdit }: { memberId: string; terms: readonly CommissionTerms[]; today: string; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useFormAction<FormState>(
    async (prev, form) => {
      const next = await addCommission(prev, form);
      if (!next.error && !next.fieldErrors) setOpen(false);
      return next;
    },
    {},
    FORM_STATE_REFUSAL,
  );
  const now = currentCommission(terms, today);
  return (
    <div className="flex flex-col gap-2">
      {terms.length === 0 ? (
        <p className="m-0 text-text2">No commission</p>
      ) : (
        <ul className="num m-0 list-none p-0">
          {terms.map((t) => (
            <li key={t.id} className={t === now ? "text-text" : "text-text2"}>
              {`${formatPercent2(t.percent)} from ${formatDate(t.valid_from)}${t === now ? " · now" : ""}`}
            </li>
          ))}
        </ul>
      )}
      {canEdit && !open ? (
        <div>
          <Button size="sm" onClick={() => setOpen(true)}>
            New percent
          </Button>
        </div>
      ) : null}
      {canEdit && open ? (
        <form action={action} noValidate aria-label="New commission" className="flex flex-col gap-2">
          <RoomIdField />
          <input type="hidden" name="member_id" value={memberId} />
          <div key={JSON.stringify(state.values ?? null)} className="flex flex-col gap-2">
            <Field label="Percent" name="commission-percent" error={fieldError(state, "percent")} hint="Of the load's approved charges, 0 to 100.">
              <Input id="commission-percent" name="percent" inputMode="decimal" required defaultValue={state.values?.percent ?? ""} />
            </Field>
            <Field label="From" name="commission-from" error={fieldError(state, "valid_from")} hint="Loads delivered from this day on.">
              <DateField id="commission-from" name="valid_from" required defaultValue={state.values?.valid_from ?? today} />
            </Field>
          </div>
          <FormAlert state={state} fields={["percent", "valid_from"]} />
          <div className="flex gap-1.5">
            <SubmitButton size="sm">Save</SubmitButton>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
