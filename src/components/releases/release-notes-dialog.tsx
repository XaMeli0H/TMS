"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Dialog } from "@/components/ui/dialog";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { markReleasesRead, type ReleasesReadState } from "@/lib/actions/shell";
import { errorMessage } from "@/lib/errors/messages";
import type { RefusalOptions } from "@/lib/forms/refusal";
import type { Release } from "@/lib/releases/notes";
import { ReleaseList } from "./release-list";
import { decide, hide, serverVisibility, subscribe, visibility } from "./visibility";

/** A refused guard (signed out meanwhile): its sentence in the dialog, which stays open. */
const READ_REFUSAL: RefusalOptions<ReleasesReadState> = {
  refused: (code) => ({ error: errorMessage(code) }),
};

/** Stored: hidden for the rest of this page view, whatever re-renders or remounts the layout. */
async function markRead(): Promise<ReleasesReadState> {
  const next = await markReleasesRead();
  if (next?.saved) hide();
  return next;
}

/**
 * What's new: the releases the person has not marked as read, rendered by the
 * (app) layout only when there are any. It opens once per page view, after the
 * first commit and only when no other dialog is open then (src/components/releases/visibility.ts).
 * Escape or the close control hides it for this page view; "Mark as read"
 * stores the newest release and closes it. `data-release-notes` tells the
 * end-to-end checks what was decided.
 */
export function ReleaseNotesDialog({ releases }: { releases: readonly Release[] }) {
  const shown = useSyncExternalStore(subscribe, visibility, serverVisibility);
  const [state, action] = useFormAction<ReleasesReadState>(markRead, undefined, READ_REFUSAL);

  useEffect(() => {
    decide(document);
  }, []);

  const open = shown === "open" && !state?.saved;
  return (
    <>
      <span hidden data-release-notes={open ? "open" : shown === "pending" ? "pending" : "closed"} />
      <Dialog open={open} title="What's new" onClose={hide}>
        <form action={action} className="flex flex-col gap-4">
          <ReleaseList releases={releases} />
          {state?.error ? (
            <p role="alert" className="m-0 text-secondary font-semibold text-bad">
              {state.error}
            </p>
          ) : null}
          <div className="flex justify-end">
            <SubmitButton>Mark as read</SubmitButton>
          </div>
        </form>
      </Dialog>
    </>
  );
}
