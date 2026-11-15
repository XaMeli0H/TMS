"use client";

import { useActionState, useState } from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { signIn } from "@/lib/actions/auth";

export function LoginForm({ next, notice }: { next: string; notice?: string }) {
  const [state, action] = useActionState(signIn, undefined);
  // Controlled, so it survives React's form reset after a failed attempt; the password does not.
  const [email, setEmail] = useState("");
  const message = state?.error ?? notice;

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
      <div className="mt-1 flex flex-col [&>button]:w-full">
        <SubmitButton>Sign in</SubmitButton>
      </div>
    </form>
  );
}
