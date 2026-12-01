"use client";

import { useState } from "react";
import { fieldError, FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { useFormAction } from "@/components/ui/use-form-action";
import { advanceRepairOrder, cancelRepairOrder, stepBackRepairOrder } from "@/lib/actions/maintenance";
import { centsToDecimal } from "@/lib/accounting/csv";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import { MAX_REPAIR_NOTE, repairStatusLabel } from "@/lib/maintenance/model";
import { canCancel, nextStep, previousStatus } from "@/lib/maintenance/status-machine";
import type { FormState } from "@/lib/masterdata/form";
import type { RepairStatus } from "@/types/database";
import { DateField } from "@/components/ui/date-field";

const EMPTY: FormState = {};
/** Remounts a form's fields with what was posted after a failed submit (React resets a form after its action). */
const fieldsKey = (state: FormState) => JSON.stringify(state.values ?? null);

export type RepairForActions = {
  id: string;
  ro_number: string;
  status: RepairStatus;
  updated_at: string;
  reported_on: string;
  parts_cents: number | null;
  labor_cents: number | null;
};

/** The hidden fields of a form on one repair order: it, the version it was shown at, the room. */
function Ids({ r }: { r: RepairForActions }) {
  return (
    <>
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="updated_at" value={r.updated_at} />
      <RoomIdField />
    </>
  );
}

/**
 * The state controls of a repair order's card (maintenance edit): the next
 * step (Schedule and Start service at once; Complete with its date and the
 * costs), Step back with a note, Cancel with an optional note. One form open
 * at a time. Render it keyed by the repair order's version, so a refreshed
 * one starts closed and without an old answer.
 */
export function RepairActions({ r, today }: { r: RepairForActions; today: string }) {
  const [open, setOpen] = useState<"complete" | "back" | "cancel" | null>(null);
  const [next, nextAction] = useFormAction(advanceRepairOrder, EMPTY, FORM_STATE_REFUSAL);
  const [back, backAction] = useFormAction(stepBackRepairOrder, EMPTY, FORM_STATE_REFUSAL);
  const [cancelled, cancelAction] = useFormAction(cancelRepairOrder, EMPTY, FORM_STATE_REFUSAL);
  const step = nextStep(r.status);
  const previous = previousStatus(r.status);
  const toggle = (which: "complete" | "back" | "cancel") => setOpen(open === which ? null : which);
  const id = (field: string) => `${field}-${r.id}`;
  const money = (c: number | null) => (c === null ? "" : centsToDecimal(c));

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {step && step.to !== "completed" ? (
          <form action={nextAction} aria-label={`${step.label} ${r.ro_number}`}>
            <Ids r={r} />
            <SubmitButton size="sm">{step.label}</SubmitButton>
          </form>
        ) : null}
        {step && step.to === "completed" ? (
          <Button size="sm" variant="primary" aria-expanded={open === "complete"} onClick={() => toggle("complete")}>
            Complete
          </Button>
        ) : null}
        {previous ? (
          <Button size="sm" aria-expanded={open === "back"} onClick={() => toggle("back")}>
            Step back
          </Button>
        ) : null}
        {canCancel(r.status) ? (
          <Button size="sm" variant="ghost" aria-expanded={open === "cancel"} onClick={() => toggle("cancel")}>
            Cancel repair
          </Button>
        ) : null}
      </div>
      {step && step.to !== "completed" ? <FormAlert state={next} fields={[]} /> : null}
      {open === "complete" ? (
        <form action={nextAction} noValidate className="flex flex-col gap-2" aria-label={`Complete ${r.ro_number}`}>
          <Ids r={r} />
          <div key={fieldsKey(next)} className="flex flex-col gap-2">
            <Field label="Completed on" name={id("completed-on")} error={fieldError(next, "completed_on")}>
              <DateField id={id("completed-on")} name="completed_on" required min={r.reported_on} max={today} defaultValue={next.values?.completed_on ?? today} />
            </Field>
            <Field label="Parts ($)" name={id("parts")} error={fieldError(next, "parts")} hint="Use 0 if there were none.">
              <Input id={id("parts")} name="parts" inputMode="decimal" required defaultValue={next.values?.parts ?? money(r.parts_cents)} />
            </Field>
            <Field label="Labor ($)" name={id("labor")} error={fieldError(next, "labor")}>
              <Input id={id("labor")} name="labor" inputMode="decimal" required defaultValue={next.values?.labor ?? money(r.labor_cents)} />
            </Field>
          </div>
          <FormAlert state={next} fields={["completed_on", "parts", "labor"]} />
          <div className="flex gap-1.5">
            <SubmitButton size="sm">Complete repair</SubmitButton>
            <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
              Close
            </Button>
          </div>
        </form>
      ) : null}
      {open === "back" && previous ? (
        <form action={backAction} noValidate className="flex flex-col gap-2" aria-label={`Step back ${r.ro_number}`}>
          <Ids r={r} />
          <p className="m-0 text-text2">Back to {repairStatusLabel(previous)}.</p>
          <div key={fieldsKey(back)}>
            <Field label="Note" name={id("back-note")} error={fieldError(back, "note")} hint="Why it goes back. Required.">
              <Textarea id={id("back-note")} name="note" rows={2} required maxLength={MAX_REPAIR_NOTE} defaultValue={back.values?.note ?? ""} />
            </Field>
          </div>
          <FormAlert state={back} fields={["note"]} />
          <div className="flex gap-1.5">
            <SubmitButton size="sm">Step back</SubmitButton>
            <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
              Close
            </Button>
          </div>
        </form>
      ) : null}
      {open === "cancel" ? (
        <form action={cancelAction} noValidate className="flex flex-col gap-2" aria-label={`Cancel ${r.ro_number}`}>
          <Ids r={r} />
          <div key={fieldsKey(cancelled)}>
            <Field label="Note" name={id("cancel-note")} error={fieldError(cancelled, "note")} hint="Optional.">
              <Textarea id={id("cancel-note")} name="note" rows={2} maxLength={MAX_REPAIR_NOTE} defaultValue={cancelled.values?.note ?? ""} />
            </Field>
          </div>
          <FormAlert state={cancelled} fields={["note"]} />
          <div className="flex gap-1.5">
            <SubmitButton size="sm" variant="danger">
              Cancel repair
            </SubmitButton>
            <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
              Close
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
