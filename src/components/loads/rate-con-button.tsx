"use client";

import { useRef, useState, type ReactNode } from "react";
import { useRoomId } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { readRateConfirmation, type RateConState } from "@/lib/actions/rate-con";
import { ROOM_FIELD } from "@/lib/auth/room";
import { errorMessage } from "@/lib/errors/messages";
import { withGuardRefusal } from "@/lib/forms/refusal";
import type { LoadDraft } from "@/lib/loads/draft";

const ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";

// A guard refusal (forbidden, unauthenticated, no_room) is the button's own error, not the error page.
const read = withGuardRefusal<RateConState, FormData>((_prev, form) => readRateConfirmation(form), { refused: (code) => ({ error: code }) });

/**
 * "Fill from rate confirmation" on the new-load form (Task 8). The file input
 * has no name, so the load form never posts it by itself; the chosen file goes
 * to readRateConfirmation, and with a draft back `onDraft` gets both (the form
 * keeps the file to attach on save). An error shows under the button; the
 * form keeps what was typed. Not a form of its own: it sits inside the load form.
 */
export function RateConButton({ onDraft }: { onDraft: (draft: LoadDraft, file: File) => void }): ReactNode {
  const roomId = useRoomId();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setReading(true);
    setError(null);
    const form = new FormData();
    form.set(ROOM_FIELD, roomId);
    form.set("file", file);
    try {
      const r = await read({}, form);
      if (r.draft) onDraft(r.draft, file);
      else setError(errorMessage(r.fieldErrors?.file ?? r.error ?? "rate_con_failed"));
    } catch {
      setError(errorMessage("rate_con_failed"));
    } finally {
      setReading(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="col-span-2 flex flex-col gap-1">
      <div>
        <Button type="button" variant="secondary" disabled={reading} onClick={() => input.current?.click()}>
          {reading ? "Reading…" : "Fill from rate confirmation"}
        </Button>
        <input ref={input} type="file" accept={ACCEPT} hidden data-rate-con-file aria-label="Rate confirmation file" onChange={(e) => void onFile(e.target.files?.[0])} />
      </div>
      {error ? (
        <p role="alert" className="m-0 text-secondary text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
