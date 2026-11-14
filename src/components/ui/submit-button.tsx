"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button, type ButtonSize, type ButtonVariant } from "./button";
import { Spinner } from "./spinner";

/** Submit button of a form with a server action: disabled and showing a spinner while the action is pending. */
export function SubmitButton({ children, variant = "primary", size = "md" }: { children: ReactNode; variant?: ButtonVariant; size?: ButtonSize }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant={variant} size={size} disabled={pending} aria-busy={pending || undefined}>
      {pending ? <Spinner label="Saving" /> : null}
      {children}
    </Button>
  );
}
