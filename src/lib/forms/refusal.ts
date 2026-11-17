// A refused guard inside a form action (B1, exploratory fix wave).
//
// Every mutating action starts with its guard, which throws ActionError when
// the person is signed out, has no room or lost the right meanwhile. A form
// driven by useActionState has nothing that catches a throw, so the error
// boundary took the whole page and what was typed was lost. useFormAction
// (src/components/ui/use-form-action.ts) wraps every form's action with
// withGuardRefusal: those three codes become the form's own error state, and
// everything else (Next's redirect and not-found signals included) is
// rethrown untouched. Pure: no React, no Next.
import { errorCode } from "@/lib/actions/action-error";
import { formValues, type FormState } from "@/lib/masterdata/form";

/** The codes a guard (assertModule, requirePlatform, requireSession) throws when it refuses. */
export const GUARD_REFUSALS = ["forbidden", "unauthenticated", "no_room"] as const;
export type GuardRefusal = (typeof GUARD_REFUSALS)[number];

export function isGuardRefusal(code: string): code is GuardRefusal {
  return (GUARD_REFUSALS as readonly string[]).includes(code);
}

/** How one form shows a refusal, in its own state shape. */
export interface RefusalOptions<S, P = FormData> {
  /** The state for a guard refusal the action threw: the code's sentence where the form shows its errors, and the typed values if the state carries them. */
  refused: (code: GuardRefusal, payload: P, prev: S) => S;
  /** Optional: applied to every state the action returns (a refusal returned without values gets them back, m10). */
  keep?: (next: S, payload: P, prev: S) => S;
}

/** `action`, with a thrown guard refusal turned into `options.refused(...)`; any other throw goes on unchanged. */
export function withGuardRefusal<S, P = FormData>(action: (prev: S, payload: P) => Promise<S>, options: RefusalOptions<S, P>) {
  return async (prev: S, payload: P): Promise<S> => {
    let next: S;
    try {
      next = await action(prev, payload);
    } catch (e) {
      const code = errorCode(e);
      if (isGuardRefusal(code)) return options.refused(code, payload, prev);
      throw e;
    }
    return options.keep ? options.keep(next, payload, prev) : next;
  };
}

/**
 * For forms whose state is FormState (master data, loads, equipment): the
 * code as `error`, and the posted strings as `values`, so the fields are
 * refilled. A returned refusal without values (room_changed) gets the posted
 * ones too; a state with values or without an error stays as it is.
 */
export const FORM_STATE_REFUSAL: RefusalOptions<FormState> = {
  refused: (code, form) => ({ error: code, values: formValues(form) }),
  keep: (next, form) => {
    const failed = !!next.error || (!!next.fieldErrors && Object.keys(next.fieldErrors).length > 0);
    return failed && next.values === undefined ? { ...next, values: formValues(form) } : next;
  },
};

/**
 * For forms whose state is a numbered result (`round`: React resets the form
 * after every action, and keyed controls re-render from state; their inputs
 * are controlled, so what was typed stays): the refusal as `error`, written
 * by `text` (the code itself, or its sentence when the form shows text).
 */
export function numberedRefusal<S extends { error?: string; round: number } | undefined>(text: (code: GuardRefusal) => string = (code) => code): RefusalOptions<S> {
  return { refused: (code, _form, prev) => ({ error: text(code), round: (prev?.round ?? 0) + 1 }) as S };
}

/**
 * `action`, with a thrown error whose code is one of `codes` turned into
 * `toState(code, ...)`; any other throw (a guard refusal for useFormAction to
 * handle, Next's redirect) goes on unchanged. For a public form whose action
 * refuses with its own code before any session exists (captcha_failed on
 * sign-in and "Forgot password"): the form shows the sentence and keeps what
 * was typed.
 */
export function withThrownCodes<S, P = FormData>(action: (prev: S, payload: P) => Promise<S>, codes: readonly string[], toState: (code: string, payload: P, prev: S) => S) {
  return async (prev: S, payload: P): Promise<S> => {
    try {
      return await action(prev, payload);
    } catch (e) {
      const code = errorCode(e);
      if (codes.includes(code)) return toState(code, payload, prev);
      throw e;
    }
  };
}
