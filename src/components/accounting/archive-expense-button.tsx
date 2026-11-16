"use client";

import { FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import { buttonClass } from "@/components/ui/button";
import { useFormAction } from "@/components/ui/use-form-action";
import { archiveExpense } from "@/lib/actions/expenses";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import type { FormState } from "@/lib/masterdata/form";

const EMPTY: FormState = {};

/** Archives an expense (accounting edit): it leaves the list, the totals and the reports. */
export function ArchiveExpenseButton({ id, updatedAt, label }: { id: string; updatedAt: string; label: string }) {
  const [state, action] = useFormAction(archiveExpense, EMPTY, FORM_STATE_REFUSAL);
  return (
    <form action={action} className="inline-flex flex-col items-end gap-1">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="updated_at" value={updatedAt} />
      <RoomIdField />
      <button type="submit" aria-label={`Archive ${label}`} className={buttonClass("ghost", "sm")}>
        Archive
      </button>
      <FormAlert state={state} fields={[]} />
    </form>
  );
}
