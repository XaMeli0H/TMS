"use client";

import { useState } from "react";
import { FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { undoImport, type UndoState } from "@/lib/actions/imports";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import type { ImportSection } from "@/lib/imports/sections";

const EMPTY: UndoState = {};

/** History's Undo of one upload: asks first, then archives what it created and puts back what it filled or updated. */
export function UndoButton({ section, runId, fileName }: { section: ImportSection; runId: string; fileName: string }) {
  const [open, setOpen] = useState(false);
  const [state, formAction] = useFormAction(undoImport.bind(null, section), EMPTY, FORM_STATE_REFUSAL);
  if (!open) {
    return (
      <Button size="sm" onClick={() => setOpen(true)}>
        Undo
      </Button>
    );
  }
  return (
    <form action={formAction} className="flex flex-col items-end gap-2" aria-label={`Undo ${fileName}`}>
      <input type="hidden" name="run_id" value={runId} />
      <RoomIdField />
      <p className="m-0 max-w-[280px] whitespace-normal text-left text-text2">Archive the records this upload created and put back what it changed? Records changed since stay as they are.</p>
      <FormAlert state={state} fields={[]} />
      <div className="flex gap-1.5">
        <SubmitButton variant="danger" size="sm">
          Undo upload
        </SubmitButton>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Keep
        </Button>
      </div>
    </form>
  );
}
