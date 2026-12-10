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

export interface TruckOption {
  id: string;
  unit_number: string;
  /** The truck's status; absent means active. */
  status?: string;
  /** The trailer hooked to the truck now, or null. */
  trailer: { id: string; unitNumber: string } | null;
}

const EMPTY: FormState = {};
const UNHOOK_HINT_ID = "hook-unhook-hint";

/** "1041", "1041 · out of service", "1041 · with T-22". */
function optionLabel(o: TruckOption): string {
  return [o.unit_number, statusNote("truck", o.status), o.trailer ? `with ${o.trailer.unitNumber}` : null].filter(Boolean).join(" · ");
}

function Fields({ state, options, hookedTo }: { state: FormState; options: TruckOption[]; hookedTo: { truckId: string; unitNumber: string } | null }) {
  const f = formHelpers(state);
  const [selected, setSelected] = useState(f.value("truck_id"));
  const picked = options.find((o) => o.id === selected);
  const takeOver = f.value("take_over");
  const describedBy =
    [f.error("truck_id") ? "truck_id-error" : null, options.length === 0 ? "truck_id-hint" : null, picked?.trailer ? UNHOOK_HINT_ID : null].filter(Boolean).join(" ") || undefined;
  return (
    <>
      {/* What this dialog shows (0057): the database refuses with hook_changed when either differs at save. */}
      <input type="hidden" name="seen" value="1" />
      <input type="hidden" name="seen_trailer_truck" value={hookedTo?.truckId ?? ""} />
      <input type="hidden" name="seen_truck_trailer" value={picked?.trailer?.id ?? ""} />
      <Field label="Truck" name="truck_id" error={f.error("truck_id")} hint={options.length === 0 ? "No trucks to hook to." : undefined}>
        <Select name="truck_id" defaultValue={f.value("truck_id")} required aria-describedby={describedBy} onChange={(e) => setSelected(e.target.value)}>
          <option value="">Choose a truck</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {optionLabel(o)}
            </option>
          ))}
        </Select>
      </Field>
      {hookedTo ? <Checkbox name="take_over" label={`Take it from truck ${hookedTo.unitNumber}`} defaultChecked={takeOver === "on" || takeOver === "true"} /> : null}
      {picked?.trailer ? (
        <p id={UNHOOK_HINT_ID} className="m-0 text-secondary text-text2">
          Trailer {picked.trailer.unitNumber} will be unhooked from {picked.unit_number}.
        </p>
      ) : null}
      <Field label="Note" name="note" error={f.error("note")}>
        <Textarea name="note" defaultValue={f.value("note")} maxLength={500} rows={2} />
      </Field>
    </>
  );
}

/** Hook a trailer to a truck (opened from the trailer card). */
export function HookToTruckDialog({
  trailerId,
  trailerUnit,
  hookedTo,
  options,
  closeHref,
}: {
  trailerId: string;
  trailerUnit: string;
  hookedTo: { truckId: string; unitNumber: string } | null;
  options: TruckOption[];
  closeHref: string;
}) {
  const [state, formAction] = useFormAction(hookTrailer, EMPTY, FORM_STATE_REFUSAL);
  // Trucks without a trailer first, then those with one; active first in each group. The truck it is on now is left out.
  const candidates = options.filter((o) => o.id !== hookedTo?.truckId);
  const ordered = [...activeFirst(candidates.filter((o) => o.trailer === null)), ...activeFirst(candidates.filter((o) => o.trailer !== null))];
  return (
    <Dialog open title={`Hook ${trailerUnit} to a truck`} closeHref={closeHref}>
      <form action={formAction} noValidate className="flex flex-col gap-4">
        <RoomIdField />
        <input type="hidden" name="trailer_id" value={trailerId} />
        <input type="hidden" name="returnTo" value={closeHref} />
        {state.error ? (
          <p role="alert" className="m-0 rounded-control border border-line bg-pill-bg px-3 py-2 font-semibold text-pill-fg">
            {errorMessage(state.error)}
          </p>
        ) : null}
        <div key={JSON.stringify(state.values ?? null)} className="flex flex-col gap-3">
          <Fields state={state} options={ordered} hookedTo={hookedTo} />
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
