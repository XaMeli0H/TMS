"use client";

import { useId, useState, useTransition, type CSSProperties, type ReactNode } from "react";
import { fieldError, FormAlert } from "@/components/loads/form-state";
import { RoomIdField, useRoomId } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { DateField } from "@/components/ui/date-field";
import { Dialog, DIALOG_FOOTER } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { useFormAction } from "@/components/ui/use-form-action";
import { archiveHomeTime, saveHomeTime } from "@/lib/actions/home-time";
import { errorMessage } from "@/lib/errors/messages";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import type { FormState } from "@/lib/masterdata/form";
import type { PlannerHomeBar } from "@/lib/planner/board";
import { HOME_TIME_NOTE_MAX } from "@/lib/planner/home-time";

// Colleague point 6: home time on the dispatch board. A dispatcher (dispatch
// edit) adds a period from the driver's row and opens one from its bar to
// change or archive it; everyone else sees the bars only.

const EMPTY: FormState = {};
const FIELDS = ["starts_on", "ends_on", "note"] as const;

/** A whole-day home period: striped in the idle tone (a bad ring is added when a trip of the driver touches it). */
export const HOME_BAR =
  "flex items-start overflow-hidden whitespace-nowrap rounded-small border border-dashed border-d-idle bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--d-idle)_18%,transparent)_0_6px,transparent_6px_12px)] px-1.5 py-0.5 text-label text-muted";

/** "Add home time" in a driver's row header. */
export function AddHomeTime({ driverId, driverName }: { driverId: string; driverName: string }): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={`Add home time for ${driverName}`}
        onClick={() => setOpen(true)}
        className="w-fit rounded-small text-secondary text-text2 underline hover:text-text max-md:min-h-11"
      >
        Add home time
      </button>
      {open ? <HomeTimeDialog driverId={driverId} driverName={driverName} period={null} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** One home period on the week: a button that opens it for an editor, a plain band for everyone else. */
export function HomeBar({ bar, driverId, driverName, canEdit, style }: { bar: PlannerHomeBar; driverId: string; driverName: string; canEdit: boolean; style: CSSProperties }): ReactNode {
  const [open, setOpen] = useState(false);
  const className = cx("absolute", HOME_BAR, bar.conflict && "ring-2 ring-d-bad", bar.before && "rounded-l-none", bar.after && "rounded-r-none");
  if (!canEdit) {
    return (
      <div data-planner-home role="img" aria-label={bar.label} title={bar.label} data-conflict={bar.conflict ? "" : undefined} className={className} style={style}>
        <span aria-hidden="true">Home time</span>
      </div>
    );
  }
  return (
    <>
      <button
        type="button"
        data-planner-home
        aria-label={bar.label}
        title={bar.label}
        data-conflict={bar.conflict ? "" : undefined}
        onClick={() => setOpen(true)}
        className={cx(className, "cursor-pointer text-left hover:text-text")}
        style={style}
      >
        <span aria-hidden="true">Home time</span>
      </button>
      {open ? <HomeTimeDialog driverId={driverId} driverName={driverName} period={bar} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** From, To and Note of a new period (period null) or of an existing one, with Archive. */
function HomeTimeDialog({ driverId, driverName, period, onClose }: { driverId: string; driverName: string; period: PlannerHomeBar | null; onClose: () => void }): ReactNode {
  const save = async (prev: FormState, form: FormData) => {
    const r = await saveHomeTime(prev, form);
    if (!r.error && !r.fieldErrors) onClose();
    return r;
  };
  const [state, formAction] = useFormAction(save, EMPTY, FORM_STATE_REFUSAL);
  const v = state.values;
  const uid = useId();
  const id = (k: string) => `${k}-${uid}`;
  return (
    <Dialog open title={`Home time · ${driverName}`} onClose={onClose} focusFirstField>
      <form action={formAction} className="flex flex-col gap-3">
        <input type="hidden" name="id" value={period?.id ?? ""} />
        <input type="hidden" name="driver_id" value={driverId} />
        <RoomIdField />
        <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
          <Field label="From" name={id("starts-on")} error={fieldError(state, "starts_on")}>
            <DateField id={id("starts-on")} name="starts_on" defaultValue={v?.starts_on ?? period?.startsOn ?? ""} required />
          </Field>
          <Field label="To" name={id("ends-on")} error={fieldError(state, "ends_on")}>
            <DateField id={id("ends-on")} name="ends_on" defaultValue={v?.ends_on ?? period?.endsOn ?? ""} required />
          </Field>
        </div>
        <Field label="Note" name={id("note")} error={fieldError(state, "note")}>
          <Textarea id={id("note")} name="note" rows={2} maxLength={HOME_TIME_NOTE_MAX} defaultValue={v?.note ?? period?.note ?? ""} />
        </Field>
        <FormAlert state={state} fields={FIELDS} />
        <div className={DIALOG_FOOTER}>
          {period ? <ArchiveHomeTime id={period.id} onDone={onClose} /> : null}
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <SubmitButton variant="primary" size="sm" pendingLabel="Saving">
            Save
          </SubmitButton>
        </div>
      </form>
    </Dialog>
  );
}

/** Archive: the driver is free on those days again. Not a submit of the form around it. */
function ArchiveHomeTime({ id, onDone }: { id: string; onDone: () => void }): ReactNode {
  const roomId = useRoomId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const archive = () =>
    start(async () => {
      setError(null);
      try {
        const r = await archiveHomeTime(roomId, id);
        if (r.ok) onDone();
        else setError(errorMessage(r.error));
      } catch {
        setError(errorMessage("save_failed"));
      }
    });
  return (
    <span className="mr-auto flex items-center gap-2">
      <Button size="sm" variant="ghost" onClick={archive} disabled={pending}>
        Archive
      </Button>
      {error ? (
        <span role="alert" className="text-secondary text-bad">
          {error}
        </span>
      ) : null}
    </span>
  );
}
