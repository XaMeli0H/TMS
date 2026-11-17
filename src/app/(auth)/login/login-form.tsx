"use client";

import { useId, useState } from "react";
import { captchaNote, TurnstileWidget, type CaptchaStatus } from "@/components/auth/turnstile-widget";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { signIn } from "@/lib/actions/auth";
import { errorMessage } from "@/lib/errors/messages";
import { withThrownCodes } from "@/lib/forms/refusal";

type SignInState = { error?: string } | undefined;

/** signIn's own refusal (the security check said no) becomes the form's message, like a wrong password. */
const signInChecked = withThrownCodes<SignInState>(signIn, ["captcha_failed"], (code) => ({ error: errorMessage(code) }));

/**
 * Email, password, Sign in. `captchaSiteKey`: the Turnstile widget above the
 * button (null: the feature is off, no widget, no script). Sign in waits for
 * the check, and says so under the button.
 */
export function LoginForm({ next, notice, captchaSiteKey }: { next: string; notice?: string; captchaSiteKey: string | null }) {
  // signIn has no guard; a refusal cannot happen, the handler only turns one into the message should that change.
  const [state, action] = useFormAction<SignInState>(signInChecked, undefined, { refused: (code) => ({ error: errorMessage(code) }) });
  // Controlled, so it survives React's form reset after a failed attempt; the password does not.
  const [email, setEmail] = useState("");
  const [captcha, setCaptcha] = useState<CaptchaStatus>("waiting");
  const noteId = useId();
  const message = state?.error ?? notice;
  const note = captchaSiteKey ? captchaNote(captcha) : null;

  return (
    <form action={action} className="flex flex-col gap-3" noValidate>
      <input type="hidden" name="next" value={next} />
      {message ? (
        <p role="alert" className="m-0 rounded-control bg-pill-bg px-2.5 py-2 text-pill-fg">
          {message}
        </p>
      ) : null}
      <Field label="Email" name="email">
        <Input name="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
      </Field>
      <Field label="Password" name="password">
        <Input name="password" type="password" autoComplete="current-password" required />
      </Field>
      {captchaSiteKey ? <TurnstileWidget siteKey={captchaSiteKey} resetKey={state} onStatus={setCaptcha} /> : null}
      <div className="mt-1 flex flex-col gap-2 [&>button]:w-full">
        <SubmitButton blocked={note !== null} describedBy={note ? noteId : undefined}>
          Sign in
        </SubmitButton>
        {note ? (
          <p id={noteId} className="m-0 text-secondary text-muted">
            {note}
          </p>
        ) : null}
      </div>
    </form>
  );
}
