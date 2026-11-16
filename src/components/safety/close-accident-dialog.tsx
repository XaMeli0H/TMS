"use client";

import { RoomIdField } from "@/components/shell/room-scope";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogCloseLink } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { useFormAction } from "@/components/ui/use-form-action";
import { closeAccident } from "@/lib/actions/safety";
import { errorMessage } from "@/lib/errors/messages";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import type { FormState } from "@/lib/masterdata/form";

const EMPTY: FormState = {};

/**
 * Close an open accident (`?close=1` on its card), with its closing note
 * (required: the server answers "Add a closing note." under the field). Posts the accident, the version the card showed and the room; on
 * success the card shows it closed.
 */
export function CloseAccidentDialog({ id, updatedAt, title, closeHref, returnTo }: { id: string; updatedAt: string; title: string; closeHref: string; returnTo: string }) {
  const [state, action] = useFormAction(closeAccident, EMPTY, FORM_STATE_REFUSAL);
  const fieldError = state.fieldErrors?.closing_note ? errorMessage(state.fieldErrors.closing_note) : undefined;
  return (
    <Dialog open title={title} closeHref={closeHref}>
      <form action={action} noValidate className="flex flex-col gap-4">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="updated_at" value={updatedAt} />
        <input type="hidden" name="returnTo" value={returnTo} />
        <RoomIdField />
        {state.error ? (
          <p role="alert" className="m-0 rounded-control border border-line bg-pill-bg px-3 py-2 font-semibold text-pill-fg">
            {errorMessage(state.error)}
          </p>
        ) : null}
        <div key={JSON.stringify(state.values ?? null)}>
          <Field label="Closing note" name="closing_note" error={fieldError} hint="How it was settled: claim, repairs, outcome.">
            <Textarea name="closing_note" defaultValue={state.values?.closing_note ?? ""} maxLength={2000} required />
          </Field>
        </div>
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <DialogCloseLink href={closeHref} className={buttonClass("secondary")}>
            Cancel
          </DialogCloseLink>
          <SubmitButton>Close accident</SubmitButton>
        </div>
      </form>
    </Dialog>
  );
}
