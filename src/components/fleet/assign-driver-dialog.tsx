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
import { hookTrailerToDriver } from "@/lib/actions/trailer-hooks";
import { errorMessage } from "@/lib/errors/messages";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import { activeFirst, statusNote } from "@/lib/loads/pickers";
import type { FormState } from "@/lib/masterdata/form";

export interface DriverOption {
  id: string;
  name: string;
  /** The driver's status; absent means active. */
  status?: string;
  /** The unit number of the truck the driver holds now, or null. */
  truckUnit: string | null;
  /** The id of that truck (trailer mode compares trucks by id). */
  truckId?: string | null;
  /** The unit number of the trailer hooked to that truck now, or null. */
  truckTrailerUnit?: string | null;
  /** The id of that trailer (sent as what the person saw, 0057). */
  truckTrailerId?: string | null;
}

type Hooked = { truckId: string; unitNumber: string } | null;

export type AssignDriverDialogProps =
  | { mode: "truck"; truckId: string; truckUnit: string; seat: "primary" | "co"; seatHolderName?: string | null; drivers: DriverOption[]; closeHref: string }
  | { mode: "trailer"; trailerId: string; trailerUnit: string; hookedTo: Hooked; drivers: DriverOption[]; closeHref: string };

const EMPTY: FormState = {};
const UNHOOK_HINT_ID = "assign-unhook-hint";
const LEAVES_HINT_ID = "assign-leaves-hint";

function optionLabel(d: DriverOption, mode: "truck" | "trailer"): string {
  const where = mode === "trailer" ? (d.truckUnit ? `on ${d.truckUnit}` : "no truck") : d.truckUnit ? `on ${d.truckUnit}` : null;
  return [d.name, statusNote("driver", d.status), where].filter(Boolean).join(" · ");
}

function Fields({
  state,
  drivers,
  mode,
  truckId,
  hookedTo,
  seatHolderName,
}: {
  state: FormState;
  drivers: DriverOption[];
  mode: "truck" | "trailer";
  /** Truck mode: the truck the seat is on. */
  truckId: string | null;
  hookedTo: Hooked;
  seatHolderName: string | null;
}) {
  const f = formHelpers(state);
  const [selected, setSelected] = useState(f.value("driver_id"));
  const picked = drivers.find((d) => d.id === selected);
  const takeOver = f.value("take_over");
  const showTakeOver = mode === "trailer" && hookedTo !== null && picked?.truckId != null && picked.truckId !== hookedTo.truckId;
  // The driver's truck already has a trailer: it is unhooked when this one is hooked there (not when it is already on that truck).
  const unhooked = mode === "trailer" && picked?.truckId != null && picked.truckId !== hookedTo?.truckId ? (picked.truckTrailerUnit ?? null) : null;
  // Truck mode moves a driver (assign_equipment ends their row on another truck): say which truck loses them.
  const leaves = mode === "truck" && picked?.truckId != null && picked.truckId !== truckId && picked.truckUnit ? picked : null;
  const describedBy =
    [f.error("driver_id") ? "driver_id-error" : null, drivers.length === 0 ? "driver_id-hint" : null, unhooked ? UNHOOK_HINT_ID : null, leaves ? LEAVES_HINT_ID : null].filter(Boolean).join(" ") ||
    undefined;
  return (
    <>
      {mode === "trailer" ? (
        <>
          {/* What this dialog shows (0057): a different truck, or a trailer moved meanwhile, is refused with hook_changed. */}
          <input type="hidden" name="seen" value="1" />
          <input type="hidden" name="seen_truck" value={picked?.truckId ?? ""} />
          <input type="hidden" name="seen_trailer_truck" value={hookedTo?.truckId ?? ""} />
          <input type="hidden" name="seen_truck_trailer" value={picked?.truckTrailerId ?? ""} />
        </>
      ) : null}
      <Field label="Driver" name="driver_id" error={f.error("driver_id")} hint={drivers.length === 0 ? "No drivers to assign." : undefined}>
        <Select name="driver_id" defaultValue={f.value("driver_id")} required aria-describedby={describedBy} onChange={(e) => setSelected(e.target.value)}>
          <option value="">Choose a driver</option>
          {activeFirst(drivers).map((d) => (
            <option key={d.id} value={d.id} disabled={mode === "trailer" && d.truckUnit === null}>
              {optionLabel(d, mode)}
            </option>
          ))}
        </Select>
      </Field>
      {mode === "trailer" ? <p className="m-0 text-secondary text-text2">The trailer is hooked to the driver&apos;s truck.</p> : null}
      {unhooked && picked?.truckUnit ? (
        <p id={UNHOOK_HINT_ID} className="m-0 text-secondary text-text2">
          Trailer {unhooked} will be unhooked from {picked.truckUnit}.
        </p>
      ) : null}
      {leaves ? (
        <p id={LEAVES_HINT_ID} className="m-0 text-secondary text-text2">
          {leaves.name} leaves truck {leaves.truckUnit}.
        </p>
      ) : null}
      {mode === "truck" && seatHolderName ? <Checkbox name="take_over" label={`Take it from ${seatHolderName}`} defaultChecked={takeOver === "on" || takeOver === "true"} /> : null}
      {showTakeOver && hookedTo ? <Checkbox name="take_over" label={`Take it from truck ${hookedTo.unitNumber}`} defaultChecked={takeOver === "on" || takeOver === "true"} /> : null}
      <Field label="Note" name="note" error={f.error("note")}>
        <Textarea name="note" defaultValue={f.value("note")} maxLength={500} rows={2} />
      </Field>
    </>
  );
}

/** Assign a driver to a truck seat, or give a trailer to a driver (it is hooked to that driver's truck). */
export function AssignDriverDialog(props: AssignDriverDialogProps) {
  // Both actions are bound unconditionally (hooks); only the one of the mode is posted.
  const [truckState, truckAction] = useFormAction(assignEquipment, EMPTY, FORM_STATE_REFUSAL);
  const [trailerState, trailerAction] = useFormAction(hookTrailerToDriver, EMPTY, FORM_STATE_REFUSAL);
  const { closeHref, drivers } = props;
  const isTruck = props.mode === "truck";
  const state = isTruck ? truckState : trailerState;
  const title = props.mode === "truck" ? `Assign ${props.seat === "co" ? "co-driver" : "driver"} to ${props.truckUnit}` : `Assign ${props.trailerUnit} to a driver`;
  return (
    <Dialog open title={title} closeHref={closeHref}>
      <form action={isTruck ? truckAction : trailerAction} noValidate className="flex flex-col gap-4">
        <RoomIdField />
        {props.mode === "truck" ? (
          <>
            <input type="hidden" name="asset_type" value="truck" />
            <input type="hidden" name="asset_id" value={props.truckId} />
            <input type="hidden" name="seat" value={props.seat} />
          </>
        ) : (
          <input type="hidden" name="trailer_id" value={props.trailerId} />
        )}
        <input type="hidden" name="returnTo" value={closeHref} />
        {state.error ? (
          <p role="alert" className="m-0 rounded-control border border-line bg-pill-bg px-3 py-2 font-semibold text-pill-fg">
            {errorMessage(state.error)}
          </p>
        ) : null}
        <div key={JSON.stringify(state.values ?? null)} className="flex flex-col gap-3">
          <Fields
            state={state}
            drivers={drivers}
            mode={props.mode}
            truckId={props.mode === "truck" ? props.truckId : null}
            hookedTo={props.mode === "trailer" ? props.hookedTo : null}
            seatHolderName={props.mode === "truck" ? (props.seatHolderName ?? null) : null}
          />
        </div>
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
