import { errorCode } from "@/lib/actions/action-error";
import { errorMessage } from "@/lib/errors/messages";
import { isGuardRefusal, type RefusalOptions } from "@/lib/forms/refusal";

/**
 * What a tag form posted. React resets a form after its action, so a failed
 * answer carries these and the fields take them as their defaults again.
 */
export type TagFormValues = { name?: string; color?: string; tags: string[] };

/** The answer of a tag form: `round` makes every answer a new object; `ok` closes the form and refreshes the board; a failed answer keeps `values`. */
export type TagFormState = { round: number; ok?: boolean; error?: string; values?: TagFormValues };
export const TAG_FORM_INITIAL: TagFormState = { round: 0 };

/** The name, colour and ticked tags a tag form posted (each form posts only its own fields). */
export function tagFormValues(form: FormData): TagFormValues {
  const text = (key: string) => {
    const v = form.get(key);
    return typeof v === "string" ? v : undefined;
  };
  return { name: text("name"), color: text("color"), tags: form.getAll("tag").filter((v): v is string => typeof v === "string") };
}

/**
 * A guard refusal becomes the form's own error (useFormAction), with the
 * code's sentence. Every failed answer, thrown or returned, keeps what was
 * posted, so the person does not type it again.
 */
export const TAG_FORM_REFUSAL: RefusalOptions<TagFormState> = {
  refused: (code, form, prev) => ({ round: prev.round + 1, error: errorMessage(code), values: tagFormValues(form) }),
  keep: (next, form) => (next.error !== undefined && next.values === undefined ? { ...next, values: tagFormValues(form) } : next),
};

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
