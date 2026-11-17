"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { RoomIdField } from "@/components/shell/room-scope";
import { Dialog, DialogCloseLink, DIALOG_FOOTER } from "@/components/ui/dialog";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { fieldErrorMessage } from "@/lib/errors/field-message";
import { errorMessage } from "@/lib/errors/messages";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import type { FieldSpec, FormState } from "@/lib/masterdata/form";

const EMPTY: FormState = {};

/**
 * The create/edit dialog of a master-data record. Posts `id` and the row's raw
 * `updated_at` (optimistic locking), `returnTo` (where a successful save
 * goes) and the room the dialog was opened in (RoomIdField) with the fields;
 * a failed save keeps the dialog open with the posted
 * values and the errors. `children(state)` renders the fields: read defaults
 * and errors through formHelpers(state, row).
 *
 * `secondaryAction` (optional) is an extra footer control, such as a second
 * submit button with its own `name`/`value` intent. It comes after Save in tree
 * order, so Save stays the form's default button (Enter in a field always
 * saves), and is shown at the footer's left.
 *
 * After a refused save focus goes to the first control marked invalid
 * (`aria-invalid="true"`, as Field and Combobox mark them) in DOM order; with
 * none (a form-level error, or errors shown only as text) to the first alert
 * in the form. Only when a new answer arrives: never on the first render,
 * after a successful save or on another re-render.
 *
 * Opt-ins (fix wave E-1, E-4; the load form uses them): `confirmDiscard` is the
 * question asked before a changed form is closed by any way, Cancel included
 * (Dialog's confirmDiscard; a saved row counts as unchanged from then on);
 * `focusFirstField` opens the dialog with focus in the first field.
 */
export function EntityForm({
  action,
  title,
  closeHref,
  returnTo,
  id,
  updatedAt,
  secondaryAction,
  confirmDiscard,
  focusFirstField,
  children,
}: {
  action: (prev: FormState, form: FormData) => Promise<FormState>;
  title: string;
  closeHref: string;
  returnTo: string;
  id?: string;
  updatedAt?: string;
  secondaryAction?: ReactNode;
  confirmDiscard?: string;
  focusFirstField?: boolean;
  children: (s: FormState) => ReactNode;
}) {
  // A refused guard (rights reduced meanwhile) or room_changed keeps the dialog open with the typed values (B1, m10).
  const [state, formAction] = useFormAction(action, EMPTY, FORM_STATE_REFUSAL);
  // After "saved but not recorded" the row exists: until the form closes, post its id and
  // new updated_at, so a later Save is an edit of that row, also after a failed validation
  // in between (whose state carries no `saved`). Kept across states, updated when a newer one arrives.
  const [saved, setSaved] = useState(state.saved);
  if (state.saved && state.saved !== saved) setSaved(state.saved);
  const current = state.saved ?? saved;
  const postId = current?.id ?? id;
  const postUpdatedAt = current?.updatedAt ?? updatedAt;
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const form = formRef.current;
    if (!form || state === EMPTY) return;
    if (!state.error && !(state.fieldErrors && Object.keys(state.fieldErrors).length > 0)) return;
    const target = form.querySelector<HTMLElement>('[aria-invalid="true"]:not(:disabled)') ?? form.querySelector<HTMLElement>('[role="alert"]');
    if (!target) return;
    if (target.getAttribute("role") === "alert" && !target.hasAttribute("tabindex")) target.tabIndex = -1;
    target.focus();
  }, [state]);
  return (
    <Dialog open title={title} closeHref={closeHref} width="lg" confirmDiscard={confirmDiscard ? { question: confirmDiscard, baseline: postUpdatedAt } : undefined} focusFirstField={focusFirstField}>
      <form ref={formRef} action={formAction} noValidate className="flex flex-col gap-4">
        {postId ? <input type="hidden" name="id" value={postId} /> : null}
        {postUpdatedAt ? <input type="hidden" name="updated_at" value={postUpdatedAt} /> : null}
        <input type="hidden" name="returnTo" value={returnTo} />
        <RoomIdField />
        {state.error ? (
          <p role="alert" tabIndex={-1} className="m-0 rounded-control border border-line bg-pill-bg px-3 py-2 font-semibold text-pill-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-selbar">
            {errorMessage(state.error)}
          </p>
        ) : null}
        {/* Remounted with the posted values after a failed save, so every input (selects too) shows what was sent. */}
        <div key={JSON.stringify(state.values ?? null)} className="grid grid-cols-2 gap-x-4 gap-y-3 max-md:flex max-md:flex-col max-md:[&>.grid]:grid-cols-1 max-md:[&>.grid]:gap-y-3">
          {children(state)}
        </div>
        <div className={DIALOG_FOOTER}>
          <DialogCloseLink href={closeHref} className={buttonClass("secondary")}>
            Cancel
          </DialogCloseLink>
          <SubmitButton>Save</SubmitButton>
          {secondaryAction ? <div className="order-first mr-auto">{secondaryAction}</div> : null}
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Defaults and error sentences of a form: the posted values after a failed save, else the record (null or undefined → "").
 * With the form's field `rules`, a number field's sentence says what it expects (fieldErrorMessage).
 */
export function formHelpers(state: FormState, row?: object | null, rules?: Readonly<Record<string, FieldSpec>>) {
  const record = (row ?? {}) as Record<string, unknown>;
  return {
    value(name: string): string {
      if (state.values) return state.values[name] ?? "";
      const v = record[name];
      return v === null || v === undefined ? "" : String(v);
    },
    error(name: string): string | undefined {
      const code = state.fieldErrors?.[name];
      // The posted text tells a fraction in a whole-number field from something that is not a number.
      return code ? fieldErrorMessage(code, rules && Object.hasOwn(rules, name) ? rules[name] : undefined, state.values?.[name]) : undefined;
    },
  };
}
