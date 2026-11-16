"use client";

import { FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { buildSettlements, type PayrollFormState } from "@/lib/actions/payroll";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";

const EMPTY: PayrollFormState = {};

/**
 * Build settlements (payroll edit): drafts for every driver of the week with
 * delivered loads or waiting amounts, and says how many were built. Render it
 * keyed by the week, so another week starts without an old answer.
 */
export function BuildSettlements({ week, disabled }: { week: string; disabled: boolean }) {
  const [state, action] = useFormAction<PayrollFormState>(buildSettlements, EMPTY, FORM_STATE_REFUSAL);
  return (
    <form action={action} className="flex items-center gap-2" aria-label="Build settlements">
      <input type="hidden" name="week" value={week} />
      <RoomIdField />
      {state.built !== undefined && !state.error ? (
        <span role="status" className="text-text2">
          {state.built === 0 ? "Nothing new to build" : `${state.built} built`}
        </span>
      ) : null}
      <FormAlert state={state} fields={[]} />
      {disabled ? null : <SubmitButton size="sm">Build settlements</SubmitButton>}
    </form>
  );
}
