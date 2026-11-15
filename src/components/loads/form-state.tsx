"use client";

import { useState } from "react";
import { RoomIdField } from "@/components/shell/room-scope";
import { useFormAction } from "@/components/ui/use-form-action";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import { errorMessage } from "@/lib/errors/messages";
import type { FormState } from "@/lib/masterdata/form";

const EMPTY: FormState = {};

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

/**
 * useActionState for a form on one load, with the version it must post.
 *
 * - `version`: the `updated_at` to post. After "audit_failed" the change was
 *   saved: the form posts the returned `saved.updatedAt` until the load on
 *   screen moves on (the page refreshed with a newer `updatedAt`), also after
 *   a later failed submit in between (whose state carries no `saved`).
 * - `state`: the last answer while it still belongs to the load on screen;
 *   once the load has changed under it (a later step succeeded, the page
 *   refreshed) an old error is no longer shown. A saved-but-not-recorded
 *   answer stays while the screen shows exactly the saved version.
 */
export function useLoadAction(action: Action, updatedAt: string) {
  const [state, formAction, pending] = useFormAction(action, EMPTY, FORM_STATE_REFUSAL);
  const [mem, setMem] = useState<{ state: FormState; base: string; saved: string | null }>({ state, base: updatedAt, saved: null });
  let cur = mem;
  if (mem.state !== state) {
    cur = { state, base: updatedAt, saved: state.saved?.updatedAt ?? (mem.base === updatedAt ? mem.saved : null) };
    setMem(cur);
  }
  const fresh = cur.base === updatedAt || (cur.saved !== null && cur.saved === updatedAt);
  return { state: fresh ? state : EMPTY, formAction, pending, version: fresh && cur.saved ? cur.saved : updatedAt };
}

/**
 * The form-level messages of a state: its `error`, plus every field error on
 * a field this form does not have (so nothing is ever silent).
 */
export function formLevelCodes(state: FormState, fields: readonly string[]): string[] {
  const codes = state.error ? [state.error] : [];
  for (const [k, c] of Object.entries(state.fieldErrors ?? {})) if (!fields.includes(k) && !codes.includes(c)) codes.push(c);
  return codes;
}

/** The error sentence of field `name`, if any. */
export const fieldError = (state: FormState, name: string): string | undefined => {
  const c = state.fieldErrors?.[name];
  return c ? errorMessage(c) : undefined;
};

/** The form's own error box (the shared forms' style), one line per message. */
export function FormAlert({ state, fields }: { state: FormState; fields: readonly string[] }) {
  const codes = formLevelCodes(state, fields);
  if (codes.length === 0) return null;
  return (
    <div role="alert" className="m-0 flex flex-col gap-1 rounded-control border border-line bg-pill-bg px-3 py-2 font-semibold text-pill-fg">
      {codes.map((c) => (
        <p key={c} className="m-0">
          {errorMessage(c)}
        </p>
      ))}
    </div>
  );
}

/** The hidden fields every load form posts: the load, its version, where to go back, and the room the form was opened in. */
export function LoadFormIds({ loadId, version, returnTo }: { loadId: string; version: string; returnTo: string }) {
  return (
    <>
      <input type="hidden" name="id" value={loadId} />
      <input type="hidden" name="updated_at" value={version} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <RoomIdField />
    </>
  );
}
