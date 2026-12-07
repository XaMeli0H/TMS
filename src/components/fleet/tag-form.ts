import { errorCode } from "@/lib/actions/action-error";
import { errorMessage } from "@/lib/errors/messages";
import { isGuardRefusal, numberedRefusal } from "@/lib/forms/refusal";

/** The answer of a tag form: `round` makes every answer a new object; `ok` closes the form and refreshes the board. */
export type TagFormState = { round: number; ok?: boolean; error?: string };
export const TAG_FORM_INITIAL: TagFormState = { round: 0 };

/** A guard refusal becomes the form's own error (useFormAction), with the code's sentence. */
export const TAG_FORM_REFUSAL = numberedRefusal<TagFormState>((code) => errorMessage(code));

/**
 * Runs one tag action for a form. Any code the action throws becomes the form's error sentence;
 * a guard refusal goes on to useFormAction (same sentence, through TAG_FORM_REFUSAL).
 */
export async function runTagAction(prev: TagFormState, work: () => Promise<void>): Promise<TagFormState> {
  try {
    await work();
    return { round: prev.round + 1, ok: true };
  } catch (e) {
    const code = errorCode(e);
    if (isGuardRefusal(code)) throw e;
    return { round: prev.round + 1, error: errorMessage(code) };
  }
}
