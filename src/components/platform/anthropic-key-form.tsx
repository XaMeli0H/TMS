"use client";

import { useState } from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { removeAnthropicKey, saveAnthropicKey, type KeyFormState } from "@/lib/actions/platform-settings";
import { errorMessage } from "@/lib/errors/messages";
import type { RefusalOptions } from "@/lib/forms/refusal";

/** A guard refusal as the form's error; never the posted key (it would go back to the browser). */
const REFUSAL: RefusalOptions<KeyFormState> = { refused: (code) => ({ error: code }) };

/**
 * The platform's Anthropic API key (group 3, point 5): set or not set, a
 * password field that is always empty (the key is never shown back), Save or
 * Replace, and Remove.
 */
export function AnthropicKeyForm({ isSet }: { isSet: boolean }) {
  const [state, save] = useFormAction(saveAnthropicKey, {} as KeyFormState, REFUSAL);
  const [removed, remove] = useFormAction(removeAnthropicKey, {} as KeyFormState, REFUSAL);
  // The message is the latest action's: each keeps its own last answer.
  const [last, setLast] = useState<"save" | "remove">("save");
  const shown = last === "save" ? state : removed;
  return (
    <section className="flex max-w-xl flex-col gap-3" aria-labelledby="anthropic-key">
      <h2 id="anthropic-key" className="m-0 flex items-center gap-2 text-base font-semibold text-text">
        Anthropic API key <Pill tone={isSet ? "ok" : "neutral"}>{isSet ? "Set" : "Not set"}</Pill>
      </h2>
      <p className="m-0 text-secondary text-muted">Used by every room to read rate confirmations. The key is never shown again after saving.</p>
      <form action={save} onSubmit={() => setLast("save")} className="flex flex-col gap-3" noValidate>
        <Field label={isSet ? "New key" : "Key"} name="key" error={state.fieldErrors?.key ? errorMessage(state.fieldErrors.key) : undefined}>
          <Input type="password" name="key" autoComplete="off" data-1p-ignore="" data-lpignore="true" data-bwignore="" spellCheck={false} defaultValue="" maxLength={4096} />
        </Field>
        <div className="flex gap-2">
          <SubmitButton>{isSet ? "Replace" : "Save"}</SubmitButton>
        </div>
      </form>
      {isSet ? (
        <form action={remove} onSubmit={() => setLast("remove")}>
          <SubmitButton variant="danger">Remove</SubmitButton>
        </form>
      ) : null}
      {shown.error ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {errorMessage(shown.error)}
        </p>
      ) : shown.done === "set" ? (
        <p role="status" className="m-0 text-secondary text-ok">Key saved</p>
      ) : shown.done === "removed" ? (
        <p role="status" className="m-0 text-secondary text-ok">Key removed</p>
      ) : null}
    </section>
  );
}
