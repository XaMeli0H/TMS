"use client";

import { FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import { useFormAction } from "@/components/ui/use-form-action";
import { archivePayItem } from "@/lib/actions/payroll";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import type { FormState } from "@/lib/masterdata/form";

const EMPTY: FormState = {};

/** Removes a waiting amount from a driver's card (payroll edit); an amount on a settlement is changed there. */
export function ArchiveItemButton({ id, updatedAt, label }: { id: string; updatedAt: string; label: string }) {
  const [state, action] = useFormAction(archivePayItem, EMPTY, FORM_STATE_REFUSAL);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="updated_at" value={updatedAt} />
      <RoomIdField />
      <button type="submit" aria-label={`Remove ${label}`} className="rounded-small px-1 text-secondary text-muted hover:text-text max-md:min-h-11 max-md:px-2">
        Remove
      </button>
      <FormAlert state={state} fields={[]} />
    </form>
  );
}
