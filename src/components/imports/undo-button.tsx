"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { Dialog, DIALOG_FOOTER } from "@/components/ui/dialog";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { undoImport, type UndoState } from "@/lib/actions/imports";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import type { ImportSection } from "@/lib/imports/sections";

const EMPTY: UndoState = {};

const QUESTION = "Archive the records this upload created and put back what it changed? Records changed since, or in use now, stay as they are.";

/** A phone (narrower than 768px, docs/mobile.md): the question opens as a bottom sheet instead of inside the row. */
const onPhone = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(width < 48rem)").matches;

/**
 * History's Undo of one upload: asks first, then archives what it created and
 * puts back what it filled or updated. A run undone meanwhile (another tab)
 * says so and the list refreshes to show it undone (FL-9). On a phone the question is a bottom
 * sheet (decided at the tap, so nothing moves on load); on a desktop it opens in the row as before.
 */
export function UndoButton({ section, runId, fileName }: { section: ImportSection; runId: string; fileName: string }) {
  const [open, setOpen] = useState<false | "inline" | "sheet">(false);
  const router = useRouter();
  const [state, formAction] = useFormAction(undoImport.bind(null, section), EMPTY, FORM_STATE_REFUSAL);
  const stale = state.error === "import_already_undone";
  useEffect(() => {
    if (stale) router.refresh();
  }, [stale, router]);
  if (open !== "inline") {
    return (
      <>
        <Button size="sm" onClick={() => setOpen(onPhone() ? "sheet" : "inline")}>
          Undo
        </Button>
        {open === "sheet" ? (
          // The row's cell is right-aligned and unwrapped; the sheet is not.
          <div className="whitespace-normal text-left">
            <Dialog open title="Undo this upload?" onClose={() => setOpen(false)} sheet="auto">
              <form action={formAction} className="flex flex-col gap-3" aria-label={`Undo ${fileName}`}>
                <input type="hidden" name="run_id" value={runId} />
                <RoomIdField />
                <p className="m-0 font-semibold [overflow-wrap:anywhere]">{fileName}</p>
                <p className="m-0 text-text2">{QUESTION}</p>
                <FormAlert state={state} fields={[]} />
                <div className={DIALOG_FOOTER}>
                  <Button onClick={() => setOpen(false)}>Keep</Button>
                  <SubmitButton variant="danger">Undo upload</SubmitButton>
                </div>
              </form>
            </Dialog>
          </div>
        ) : null}
      </>
    );
  }
  return (
    <form action={formAction} className="flex flex-col items-end gap-2" aria-label={`Undo ${fileName}`}>
      <input type="hidden" name="run_id" value={runId} />
      <RoomIdField />
      <p className="m-0 max-w-[280px] whitespace-normal text-left text-text2">{QUESTION}</p>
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
