"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button, type ButtonSize, type ButtonVariant } from "./button";
import { Spinner } from "./spinner";

/**
 * Submit button of a form with a server action: disabled and showing a spinner while the action is pending.
 * `blocked`: not ready to submit yet (the security check on a public form). The button stays focusable, so a
 * screen reader reaches it and reads why (`describedBy`, the id of the visible line that says so), but it
 * submits nothing: a click and the Enter key in a field are both cancelled.
 */
export function SubmitButton({
  children,
  variant = "primary",
  size = "md",
  blocked = false,
  describedBy,
  pendingLabel = "Saving",
}: {
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  blocked?: boolean;
  describedBy?: string;
  /** What a screen reader hears while the action is pending. */
  pendingLabel?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      variant={variant}
      size={size}
      disabled={pending}
      aria-busy={pending || undefined}
      aria-disabled={blocked || undefined}
      aria-describedby={describedBy}
      className={blocked ? "cursor-not-allowed opacity-60" : undefined}
      onClick={blocked ? (e) => e.preventDefault() : undefined}
    >
      {pending ? <Spinner label={pendingLabel} /> : null}
      {children}
    </Button>
  );
}
