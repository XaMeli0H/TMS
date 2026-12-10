"use client";

import Link from "next/link";
import { useState } from "react";
import { formHelpers } from "@/components/masterdata/entity-form";
import { RoomIdField } from "@/components/shell/room-scope";
import { buttonClass } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DIALOG_FOOTER } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { useFormAction } from "@/components/ui/use-form-action";
import { hookTrailer } from "@/lib/actions/trailer-hooks";
import { errorMessage } from "@/lib/errors/messages";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import { activeFirst, statusNote } from "@/lib/loads/pickers";
import type { FormState } from "@/lib/masterdata/form";

export interface TrailerOption {
  id: string;
  unit_number: string;
  /** The trailer's status; absent means active. */
  status?: string;
  /** The truck the trailer is hooked to now, or null when it is free. */
  hookedTo: { truckId: string; unitNumber: string } | null;
}

const EMPTY: FormState = {};
const UNHOOK_HINT_ID = "hook-unhook-hint";

/** "T-22", "T-22 · out of service", "T-22 · on 1041": the unit, its status in words, the truck it is on. */
function optionLabel(o: TrailerOption): string {
  return [o.unit_number, statusNote("trailer", o.status), o.hookedTo ? `on ${o.hookedTo.unitNumber}` : null].filter(Boolean).join(" · ");
}

/** The trailer select, the take-over box (only for a trailer on another truck) and the note; remounted with the posted values after a failed submit. */
function Fields({ state, options, currentTrailerUnit, currentTrailerId }: { state: FormState; options: TrailerOption[]; currentTrailerUnit: string | null; currentTrailerId: string | null }) {
  const f = formHelpers(state);
  const [selected, setSelected] = useState(f.value("trailer_id"));
  const picked = options.find((o) => o.id === selected);
  const takeOver = f.value("take_over");
  // A posted tick belongs to the posted trailer only: picking another one after a failed submit starts unticked.
  const ticked = (takeOver === "on" || takeOver === "true") && selected === f.value("trailer_id");
  const describedBy =
    [f.error("trailer_id") ? "trailer_id-error" : null, options.length === 0 ? "trailer_id-hint" : null, currentTrailerUnit ? UNHOOK_HINT_ID : null].filter(Boolean).join(" ") || undefined;
  return (
    <>
      {/* What this dialog shows (0057): the database refuses with hook_changed when either differs at save. */}
      <input type="hidden" name="seen" value="1" />
      <input type="hidden" name="seen_trailer_truck" value={picked?.hookedTo?.truckId ?? ""} />
      <input type="hidden" name="seen_truck_trailer" value={currentTrailerId ?? ""} />
      <Field label="Trailer" name="trailer_id" error={f.error("trailer_id")} hint={options.length === 0 ? "No trailers to hook." : undefined}>
        <Select name="trailer_id" defaultValue={f.value("trailer_id")} required aria-describedby={describedBy} onChange={(e) => setSelected(e.target.value)}>
          <option value="">Choose a trailer</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {optionLabel(o)}
            </option>
          ))}
        </Select>
      </Field>
      {picked?.hookedTo ? <Checkbox key={picked.hookedTo.truckId} name="take_over" label={`Take it from truck ${picked.hookedTo.unitNumber}`} defaultChecked={ticked} /> : null}
      {currentTrailerUnit ? <p id={UNHOOK_HINT_ID} className="m-0 text-secondary text-text2">Trailer {currentTrailerUnit} will be unhooked.</p> : null}
      <Field label="Note" name="note" error={f.error("note")}>
        <Textarea name="note" defaultValue={f.value("note")} maxLength={500} rows={2} />
      </Field>
    </>
  );
}

/** Hook a trailer to a truck (opened from the truck card). */
export function HookTrailerDialog({
  truckId,
  truckUnit,
  currentTrailerUnit,
  currentTrailerId,
  options,
  closeHref,
}: {
  truckId: string;
  truckUnit: string;
  currentTrailerUnit: string | null;
  /** The trailer on this truck now (null = none); sent as what the person saw. */
  currentTrailerId: string | null;
  options: TrailerOption[];
  closeHref: string;
}) {
  const [state, formAction] = useFormAction(hookTrailer, EMPTY, FORM_STATE_REFUSAL);
  // Free trailers first, then those on other trucks; the active ones first in each group. The trailer already on this truck is left out.
  const candidates = options.filter((o) => o.hookedTo?.truckId !== truckId);
  const ordered = [...activeFirst(candidates.filter((o) => o.hookedTo === null)), ...activeFirst(candidates.filter((o) => o.hookedTo !== null))];
  return (
    <Dialog open title={`Hook trailer to ${truckUnit}`} closeHref={closeHref}>
      <form action={formAction} noValidate className="flex flex-col gap-4">
        <RoomIdField />
        <input type="hidden" name="truck_id" value={truckId} />
        <input type="hidden" name="returnTo" value={closeHref} />
        {state.error ? (
          <p role="alert" className="m-0 rounded-control border border-line bg-pill-bg px-3 py-2 font-semibold text-pill-fg">
            {errorMessage(state.error)}
          </p>
        ) : null}
        <div key={JSON.stringify(state.values ?? null)} className="flex flex-col gap-3">
          <Fields state={state} options={ordered} currentTrailerUnit={currentTrailerUnit} currentTrailerId={currentTrailerId} />
        </div>
        <div className={DIALOG_FOOTER}>
          <Link href={closeHref} scroll={false} className={buttonClass("secondary")}>
            Cancel
          </Link>
          <SubmitButton>Hook</SubmitButton>
        </div>
      </form>
    </Dialog>
  );
}
