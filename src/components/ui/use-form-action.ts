import { useActionState, useCallback, useState } from "react";
import { withGuardRefusal, type RefusalOptions } from "@/lib/forms/refusal";

export interface FormActionOptions<S, P = FormData> extends RefusalOptions<S, P> {
  /**
   * The state to show once the person edits the form after an answer (ACC-7):
   * the server's messages dropped, everything else (refilled values, keys)
   * kept. A form whose browser checks (required, minlength) can block the next
   * submit would otherwise keep a stale server message under it. Wire the
   * hook's fourth value, `onEdit`, to the form's onChange.
   */
  clearOnEdit?: (state: Awaited<S>) => Awaited<S>;
}

/**
 * useActionState for every form (B1): a guard refusal the action throws
 * (forbidden, unauthenticated, no_room) becomes `options.refused(...)`, the
 * form's own error state, so the dialog stays open with what was typed
 * instead of the page turning into the error screen. Anything else is
 * rethrown untouched, so a save that redirects keeps working. A scanner
 * (src/lib/qa/form-action-hook.test.ts) keeps forms from calling
 * useActionState directly.
 *
 * Returns [state, action, pending, onEdit]. With `options.clearOnEdit`, an
 * edit of any field after an answer (`onEdit`, the form's onChange) shows
 * `clearOnEdit(state)` until the next answer arrives.
 */
export function useFormAction<S, P = FormData>(action: (prev: S, payload: P) => Promise<S>, initial: S, options: FormActionOptions<S, P>) {
  const [state, dispatch, pending] = useActionState<S, P>(withGuardRefusal(action, options), initial as Awaited<S>);
  // The answer the person has edited since: a new answer is a new object, so the mark lapses by itself.
  const [editedAfter, setEditedAfter] = useState<{ of: Awaited<S> } | null>(null);
  const clear = options.clearOnEdit;
  const onEdit = useCallback(() => {
    if (clear) setEditedAfter((prev) => (prev?.of === state ? prev : { of: state }));
  }, [clear, state]);
  const shown = clear && editedAfter !== null && editedAfter.of === state ? clear(state) : state;
  return [shown, dispatch, pending, onEdit] as const;
}
