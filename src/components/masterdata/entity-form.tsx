"use client";

import Link from "next/link";
import { useActionState, useState, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { SubmitButton } from "@/components/ui/submit-button";
import { errorMessage } from "@/lib/errors/messages";
import type { FormState } from "@/lib/masterdata/form";

const EMPTY: FormState = {};

/**
 * The create/edit dialog of a master-data record. Posts `id` and the row's raw
 * `updated_at` (optimistic locking) and `returnTo` (where a successful save
 * goes) with the fields; a failed save keeps the dialog open with the posted
 * values and the errors. `children(state)` renders the fields: read defaults
 * and errors through formHelpers(state, row).
 *
 * `secondaryAction` (optional) is an extra footer control, such as a second
 * submit button with its own `name`/`value` intent. It comes after Save in tree
 * order, so Save stays the form's default button (Enter in a field always
 * saves), and is shown at the footer's left.
 */
export function EntityForm({
  action,
  title,
  closeHref,
  returnTo,
  id,
  updatedAt,
  secondaryAction,
  children,
}: {
  action: (prev: FormState, form: FormData) => Promise<FormState>;
  title: string;
  closeHref: string;
  returnTo: string;
  id?: string;
  updatedAt?: string;
  secondaryAction?: ReactNode;
  children: (s: FormState) => ReactNode;
}) {
  const [state, formAction] = useActionState(action, EMPTY);
  // After "saved but not recorded" the row exists: until the form closes, post its id and
  // new updated_at, so a later Save is an edit of that row, also after a failed validation
  // in between (whose state carries no `saved`). Kept across states, updated when a newer one arrives.
  const [saved, setSaved] = useState(state.saved);
  if (state.saved && state.saved !== saved) setSaved(state.saved);
  const current = state.saved ?? saved;
  const postId = current?.id ?? id;
  const postUpdatedAt = current?.updatedAt ?? updatedAt;
  return (
    <Dialog open title={title} closeHref={closeHref} width="lg">
      <form action={formAction} noValidate className="flex flex-col gap-4">
        {postId ? <input type="hidden" name="id" value={postId} /> : null}
        {postUpdatedAt ? <input type="hidden" name="updated_at" value={postUpdatedAt} /> : null}
        <input type="hidden" name="returnTo" value={returnTo} />
        {state.error ? (
          <p role="alert" className="m-0 rounded-control border border-line bg-pill-bg px-3 py-2 font-semibold text-pill-fg">
            {errorMessage(state.error)}
          </p>
        ) : null}
        {/* Remounted with the posted values after a failed save, so every input (selects too) shows what was sent. */}
        <div key={JSON.stringify(state.values ?? null)} className="grid grid-cols-2 gap-x-4 gap-y-3">
          {children(state)}
        </div>
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Link href={closeHref} className={buttonClass("secondary")}>
            Cancel
          </Link>
          <SubmitButton>Save</SubmitButton>
          {secondaryAction ? <div className="order-first mr-auto">{secondaryAction}</div> : null}
        </div>
      </form>
    </Dialog>
  );
}

/** Defaults and error sentences of a form: the posted values after a failed save, else the record (null or undefined → ""). */
export function formHelpers(state: FormState, row?: object | null) {
  const record = (row ?? {}) as Record<string, unknown>;
  return {
    value(name: string): string {
      if (state.values) return state.values[name] ?? "";
      const v = record[name];
      return v === null || v === undefined ? "" : String(v);
    },
    error(name: string): string | undefined {
      const code = state.fieldErrors?.[name];
      return code ? errorMessage(code) : undefined;
    },
  };
}
