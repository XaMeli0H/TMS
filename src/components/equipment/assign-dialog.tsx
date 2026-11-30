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
import { assignEquipment } from "@/lib/actions/equipment";
import { errorMessage } from "@/lib/errors/messages";
import { SEATS, isSeat, seatLabel } from "@/lib/equipment/seat";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import { activeFirst, statusNote } from "@/lib/loads/pickers";
import type { FormState } from "@/lib/masterdata/form";
import type { AssetType } from "@/types/database";

export interface AssetOption {
  id: string;
  unit_number: string;
  holder: { driverId: string; name: string } | null;
  /** A truck's co-driver seat holder (0042); absent or null when the seat is open. */
  coHolder?: { driverId: string; name: string } | null;
  /** The unit's status; absent means active. */
  status?: string;
}

const EMPTY: FormState = {};

/** "1041", "1041 · with Marcus Hill" when another driver holds it, "1041 · out of service" when not active (the load pickers' words). */
function optionLabel(o: AssetOption, type: AssetType): string {
  const note = statusNote(type, o.status);
  return [o.unit_number, note, o.holder ? `with ${o.holder.name}` : null].filter(Boolean).join(" · ");
}

/**
 * The unit select, the take-over box and the note. Remounted with the posted
 * values after a failed submit (React resets a form after its action runs), so
 * the select, the box and `selected` all start from what was sent; the select
 * is uncontrolled and `selected` only decides whether the box is shown.
 */
function Fields({ state, options, type }: { state: FormState; options: AssetOption[]; type: AssetType }) {
  const f = formHelpers(state);
  const [selected, setSelected] = useState(f.value("asset_id"));
  // Dispatchers Task 6: a truck is assigned to a seat; the take-over names whoever holds that seat.
  const posted = f.value("seat");
  const [seat, setSeat] = useState(isSeat(posted) ? posted : "primary");
  const unit = options.find((o) => o.id === selected);
  const holder = (type === "truck" && seat === "co" ? unit?.coHolder : unit?.holder) ?? null;
  const takeOver = f.value("take_over");
  return (
    <>
      <Field label={type === "truck" ? "Truck" : "Trailer"} name="asset_id" error={f.error("asset_id")} hint={options.length === 0 ? `No ${type}s to assign.` : undefined}>
        <Select name="asset_id" defaultValue={f.value("asset_id")} required onChange={(e) => setSelected(e.target.value)}>
          <option value="">Choose a {type}</option>
          {/* Units that are not active come after the active ones; none is blocked (the server's rules decide). */}
          {activeFirst(options).map((o) => (
            <option key={o.id} value={o.id}>
              {optionLabel(o, type)}
            </option>
          ))}
        </Select>
      </Field>
      {type === "truck" ? (
        <Field label="Seat" name="seat" error={f.error("seat")}>
          <Select name="seat" value={seat} onChange={(e) => setSeat(isSeat(e.target.value) ? e.target.value : "primary")}>
            {SEATS.map((s) => (
              <option key={s} value={s}>
                {seatLabel(s)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {holder ? <Checkbox name="take_over" label={`Take it from ${holder.name}`} defaultChecked={takeOver === "on" || takeOver === "true"} /> : null}
      <Field label="Note" name="note" error={f.error("note")}>
        <Textarea name="note" defaultValue={f.value("note")} maxLength={500} rows={2} />
      </Field>
    </>
  );
}

/** Assign a truck or trailer to a driver (`?id=<driver>&assign=truck|trailer` on /drivers). */
export function AssignDialog({
  driverId,
  driverName,
  type,
  options,
  closeHref,
}: {
  driverId: string;
  driverName: string;
  type: AssetType;
  options: AssetOption[];
  closeHref: string;
}) {
  const [state, formAction] = useFormAction(assignEquipment, EMPTY, FORM_STATE_REFUSAL);
  return (
    <Dialog open title={`Assign ${type} to ${driverName}`} closeHref={closeHref}>
      <form action={formAction} noValidate className="flex flex-col gap-4">
        <RoomIdField />
        <input type="hidden" name="driver_id" value={driverId} />
        <input type="hidden" name="asset_type" value={type} />
        <input type="hidden" name="returnTo" value={closeHref} />
        {state.error ? (
          <p role="alert" className="m-0 rounded-control border border-line bg-pill-bg px-3 py-2 font-semibold text-pill-fg">
            {errorMessage(state.error)}
          </p>
        ) : null}
        <div key={JSON.stringify(state.values ?? null)} className="flex flex-col gap-3">
          <Fields state={state} options={options} type={type} />
        </div>
        {/* Assign is the form's only submit button, so Enter in any field assigns. */}
        <div className={DIALOG_FOOTER}>
          <Link href={closeHref} scroll={false} className={buttonClass("secondary")}>
            Cancel
          </Link>
          <SubmitButton>Assign</SubmitButton>
        </div>
      </form>
    </Dialog>
  );
}
