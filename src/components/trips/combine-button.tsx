"use client";

import { useGridSelection } from "@/components/grid/grid-selection";
import { FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { useFormAction } from "@/components/ui/use-form-action";
import { combineLoadsInTrip } from "@/lib/actions/trips";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import type { FormState } from "@/lib/masterdata/form";

const EMPTY: FormState = {};
/** A trip has 2 to 5 loads (create_trip checks again). */
const MIN = 2;
const MAX = 5;

/**
 * "Combine in trip" in the loads grid's selection bar (0046): posts the checked
 * loads to combineLoadsInTrip, which opens the new trip's panel; a refusal
 * (different crews, a closed load, a load in another trip) shows beside it.
 */
export function CombineButton() {
  const { ids } = useGridSelection();
  const [state, action, pending] = useFormAction<FormState>(combineLoadsInTrip, EMPTY, FORM_STATE_REFUSAL);
  return (
    <form action={action} className="flex items-center gap-2">
      <RoomIdField />
      {ids.map((id) => (
        <input key={id} type="hidden" name="ids" value={id} />
      ))}
      <Button type="submit" size="sm" disabled={pending || ids.length < MIN || ids.length > MAX}>
        Combine in trip
      </Button>
      <FormAlert state={state} fields={[]} />
    </form>
  );
}
