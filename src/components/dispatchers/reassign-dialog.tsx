"use client";

import { useState } from "react";
import { useGridSelection } from "@/components/grid/grid-selection";
import { FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { Dialog } from "@/components/ui/dialog";
import { useFormAction } from "@/components/ui/use-form-action";
import { reassignDrivers, reassignLoads, type ReassignState } from "@/lib/actions/dispatchers";
import type { ReassignMember } from "@/lib/dispatchers/types";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";

export type { ReassignMember };

const NONE = "none";
const EMPTY: ReassignState = {};

/**
 * Gives the checked drivers or loads another dispatcher (dispatchers Task 6).
 * The picker offers the room's members who may work loads, and "No dispatcher".
 * For drivers, "Also move their open loads" (checked) is offered only with the
 * loads edit right; the action checks the rights again.
 */
export function ReassignDialog({ kind, ids, members, canMoveLoads, onClose }: { kind: "drivers" | "loads"; ids: string[]; members: ReassignMember[]; canMoveLoads: boolean; onClose: () => void }) {
  const [state, action, pending] = useFormAction<ReassignState>(kind === "drivers" ? reassignDrivers : reassignLoads, EMPTY, FORM_STATE_REFUSAL);
  const [chosen, setChosen] = useState<ComboOption | null>(null);
  const options: ComboOption[] = [{ value: NONE, label: "No dispatcher" }, ...members.filter((m) => m.loads_access !== false).map((m) => ({ value: m.id, label: m.name }))];
  const what = kind === "drivers" ? (ids.length === 1 ? "1 driver" : `${ids.length} drivers`) : ids.length === 1 ? "1 load" : `${ids.length} loads`;
  return (
    <Dialog open title="Change dispatcher" onClose={onClose}>
      {state.done ? (
        <div className="flex flex-col gap-4">
          <p role="status" className="m-0">
            {state.done}
          </p>
          <div className="flex justify-end">
            <Button type="button" variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      ) : (
        <form action={action} className="flex flex-col gap-4">
          <RoomIdField />
          {ids.map((id) => (
            <input key={id} type="hidden" name={kind === "drivers" ? "driver_id" : "load_id"} value={id} />
          ))}
          <input type="hidden" name="dispatcher_member_id" value={chosen && chosen.value !== NONE ? chosen.value : ""} />
          <p className="m-0 text-text2">{`For ${what}.`}</p>
          <Combobox name="dispatcher_pick" label="New dispatcher" value={chosen} options={options} onChange={setChosen} placeholder="Choose a dispatcher" error={undefined} />
          {kind === "drivers" && canMoveLoads ? <Checkbox name="move_loads" label="Also move their open loads" defaultChecked /> : null}
          <FormAlert state={state} fields={[]} />
          <div className="flex justify-end gap-2">
            <Button type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={chosen === null || pending}>
              Change dispatcher
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/** The bulk bar's button: opens the dialog for the grid's checked rows and clears them once closed after a change. */
export function ReassignButton({ kind, members, canMoveLoads }: { kind: "drivers" | "loads"; members: ReassignMember[]; canMoveLoads: boolean }) {
  const { ids, clear } = useGridSelection();
  const [open, setOpen] = useState<string[] | null>(null);
  return (
    <>
      <Button type="button" size="sm" onClick={() => setOpen(ids)}>
        Change dispatcher
      </Button>
      {open ? (
        <ReassignDialog
          kind={kind}
          ids={open}
          members={members}
          canMoveLoads={canMoveLoads}
          onClose={() => {
            setOpen(null);
            clear();
          }}
        />
      ) : null}
    </>
  );
}
