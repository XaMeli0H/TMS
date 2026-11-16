"use client";

import { useState } from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { requestPasswordReset } from "@/lib/actions/auth";
import { FORGOT_ADMIN_TEXT, FORGOT_SENT_TEXT, type ForgotState } from "@/lib/auth/forgot";
import { errorMessage } from "@/lib/errors/messages";

/**
 * The address and "Send link". The answer is the same screen for every
 * well-formed address (requestPasswordReset): it never says whether an
 * account exists. The action has no guard, so a refusal cannot happen; the
 * hook's handler only turns one into the form's error, should that change.
 */
export function ForgotForm() {
  const [state, action] = useFormAction<ForgotState>(requestPasswordReset, undefined, {
    refused: (code) => ({ status: "invalid", error: errorMessage(code) }),
  });
  // Controlled, so it survives React's form reset after a refused address.
  const [email, setEmail] = useState("");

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
      <Field label="Email" name="email" error={state?.status === "invalid" ? state.error : undefined}>
        <Input name="email" type="email" autoComplete="username" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
      </Field>
      <div className="mt-1 flex flex-col [&>button]:w-full">
        <SubmitButton>Send link</SubmitButton>
      </div>
    </form>
  );
}
