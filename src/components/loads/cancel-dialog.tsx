"use client";

import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { cancelLoad } from "@/lib/actions/loads";
import { errorMessage } from "@/lib/errors/messages";
import { fieldError, FormAlert, LoadFormIds, useLoadAction } from "./form-state";

/**
 * Cancel a load before delivery (`?cancel=1`), with a required reason (field `note`). The server's
 * note_required is said as "Add a reason." here: the field is labelled Reason (step back keeps "Add a note.").
 */
export function CancelDialog({ loadId, loadNumber, updatedAt, closeHref, returnTo }: { loadId: string; loadNumber: string; updatedAt: string; closeHref: string; returnTo: string }) {
  const { state, formAction, version } = useLoadAction(cancelLoad, updatedAt);
  return (
    <Dialog open title={`Cancel load ${loadNumber}`} closeHref={closeHref}>
      <form action={formAction} noValidate className="flex flex-col gap-4">
        <LoadFormIds loadId={loadId} version={version} returnTo={returnTo} />
        <FormAlert state={state} fields={["note"]} />
        <Field label="Reason" name="cancel-note" error={state.fieldErrors?.note === "note_required" ? errorMessage("reason_required") : fieldError(state, "note")} hint="The reason goes into the status history.">
          <Textarea key={JSON.stringify(state.values ?? null)} id="cancel-note" name="note" rows={3} maxLength={2000} required defaultValue={state.values?.note ?? ""} />
        </Field>
        {/* The only submit button: Enter never cancels by accident from elsewhere, and the reason is a textarea. */}
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Link href={closeHref} scroll={false} className={buttonClass("secondary")}>
            Keep load
          </Link>
          <SubmitButton variant="danger">Cancel load</SubmitButton>
        </div>
      </form>
    </Dialog>
  );
}
