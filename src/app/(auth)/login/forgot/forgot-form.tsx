"use client";

import { useId, useState } from "react";
import { captchaNote, TurnstileWidget, type CaptchaStatus } from "@/components/auth/turnstile-widget";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { requestPasswordReset } from "@/lib/actions/auth";
import { FORGOT_ADMIN_TEXT, FORGOT_SENT_TEXT, type ForgotState } from "@/lib/auth/forgot";
import { errorMessage } from "@/lib/errors/messages";
import { withThrownCodes } from "@/lib/forms/refusal";

/** The action's own refusal (the security check said no) becomes the form's message; the address stays. */
const requestChecked = withThrownCodes<ForgotState>(requestPasswordReset, ["captcha_failed"], (code) => ({ status: "refused", error: errorMessage(code) }));

/**
 * The address and "Send link". The answer is the same screen for every
 * well-formed address (requestPasswordReset): it never says whether an
 * account exists. The action has no guard, so a guard refusal cannot happen;
 * the hook's handler only turns one into the form's error, should that change.
 * `captchaSiteKey`: the Turnstile widget above the button (null: off).
 */
export function ForgotForm({ captchaSiteKey }: { captchaSiteKey: string | null }) {
  const [state, action] = useFormAction<ForgotState>(requestChecked, undefined, {
    refused: (code) => ({ status: "refused", error: errorMessage(code) }),
  });
  // Controlled, so it survives React's form reset after a refused address.
  const [email, setEmail] = useState("");
  const [captcha, setCaptcha] = useState<CaptchaStatus>("waiting");
  const noteId = useId();
  const note = captchaSiteKey ? captchaNote(captcha) : null;

  if (state?.status === "sent") {
    return (
      <p role="status" className="m-0 text-text2">
        {FORGOT_SENT_TEXT}
      </p>
    );
  }
  if (state?.status === "unavailable") return <p className="m-0 text-text2">{FORGOT_ADMIN_TEXT}</p>;

  return (
    <form action={action} className="flex flex-col gap-3" noValidate>
      <p className="m-0 text-text2">Enter the email you sign in with. We will send you a link to set a new password.</p>
      {state?.status === "refused" ? (
        <p role="alert" className="m-0 rounded-control bg-pill-bg px-2.5 py-2 text-pill-fg">
          {state.error}
        </p>
      ) : null}
      <Field label="Email" name="email" error={state?.status === "invalid" ? state.error : undefined}>
        <Input name="email" type="email" autoComplete="username" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
      </Field>
      {captchaSiteKey ? <TurnstileWidget siteKey={captchaSiteKey} resetKey={state} onStatus={setCaptcha} /> : null}
      <div className="mt-1 flex flex-col gap-2 [&>button]:w-full">
        <SubmitButton blocked={note !== null} describedBy={note ? noteId : undefined}>
          Send link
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
