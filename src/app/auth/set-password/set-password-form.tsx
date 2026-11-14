"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState } from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { errorCode } from "@/lib/actions/action-error";
import { setInitialPassword } from "@/lib/actions/auth";
import { errorMessage } from "@/lib/errors/messages";

type State = { error?: string } | undefined;

/** The action throws ActionError("link_expired") on a stale session: show it in the form instead of an error page. */
async function submit(prev: State, form: FormData): Promise<State> {
  try {
    return await setInitialPassword(prev, form);
  } catch (e) {
    unstable_rethrow(e);
    return { error: errorMessage(errorCode(e)) };
  }
}

export function SetPasswordForm({ email }: { email: string }) {
  const [state, action] = useActionState(submit, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      {/* Lets a password manager file the new password under the right account. */}
      <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
      {state?.error ? (
        <p role="alert" className="m-0 rounded-control bg-pill-bg px-2.5 py-2 text-pill-fg">
          {state.error}
        </p>
      ) : null}
      <Field label="New password" name="password" hint="At least 10 characters. Very long passwords are not accepted.">
        <Input name="password" type="password" autoComplete="new-password" required minLength={10} autoFocus />
      </Field>
      <Field label="Repeat password" name="confirm">
        <Input name="confirm" type="password" autoComplete="new-password" required minLength={10} />
      </Field>
      <div className="mt-1 flex flex-col [&>button]:w-full">
        <SubmitButton>Set password</SubmitButton>
      </div>
    </form>
  );
}
