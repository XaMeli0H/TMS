import { useActionState } from "react";
import { withGuardRefusal, type RefusalOptions } from "@/lib/forms/refusal";

/**
 * useActionState for every form (B1): a guard refusal the action throws
 * (forbidden, unauthenticated, no_room) becomes `options.refused(...)`, the
 * form's own error state, so the dialog stays open with what was typed
 * instead of the page turning into the error screen. Anything else is
 * rethrown untouched, so a save that redirects keeps working. A scanner
 * (src/lib/qa/form-action-hook.test.ts) keeps forms from calling
 * useActionState directly.
 */
export function useFormAction<S, P = FormData>(action: (prev: S, payload: P) => Promise<S>, initial: S, options: RefusalOptions<S, P>) {
  return useActionState<S, P>(withGuardRefusal(action, options), initial as Awaited<S>);
}
