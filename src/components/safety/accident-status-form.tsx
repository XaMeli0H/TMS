"use client";

import { RoomIdField } from "@/components/shell/room-scope";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { setAccidentStatus } from "@/lib/actions/safety";
import { errorMessage } from "@/lib/errors/messages";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import type { FormState } from "@/lib/masterdata/form";
import { ACCIDENT_STATUSES, OPEN_ACCIDENT_STATUSES, type OpenAccidentStatus } from "@/lib/safety/model";

const EMPTY: FormState = {};

/** Moves an open accident between its open statuses; posts the version the card showed, so a second editor gets "stale". */
export function AccidentStatusForm({ id, updatedAt, status, returnTo }: { id: string; updatedAt: string; status: OpenAccidentStatus; returnTo: string }) {
  const [state, action] = useFormAction(setAccidentStatus, EMPTY, FORM_STATE_REFUSAL);
  const fieldError = state.fieldErrors?.status ? errorMessage(state.fieldErrors.status) : undefined;
  const chosen = state.values?.status ?? status;
  return (
    <form action={action} noValidate className="flex flex-col gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="updated_at" value={updatedAt} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <RoomIdField />
      {state.error ? (
        <p role="alert" className="m-0 rounded-control border border-line bg-pill-bg px-3 py-2 font-semibold text-pill-fg">
          {errorMessage(state.error)}
        </p>
      ) : null}
      <div key={JSON.stringify(state.values ?? null)} className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field label="Status" name="status" error={fieldError}>
            <Select name="status" defaultValue={chosen}>
              {OPEN_ACCIDENT_STATUSES.map((v) => (
                <option key={v} value={v}>
                  {ACCIDENT_STATUSES.find((s) => s.value === v)?.label ?? v}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <SubmitButton variant="secondary" pendingLabel="Changing">Change status</SubmitButton>
      </div>
    </form>
  );
}
