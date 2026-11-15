"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, type ButtonVariant } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { errorCode } from "@/lib/actions/action-error";
import { errorMessage } from "@/lib/errors/messages";

/** A button that runs one bound server action and then shows the page again; a refusal is said under it. */
export function ActionButton({ label, pendingLabel, action, variant = "secondary" }: { label: string; pendingLabel: string; action: () => Promise<void>; variant?: ButtonVariant }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = () => {
    setError(null);
    start(async () => {
      try {
        await action();
        router.refresh();
      } catch (e) {
        unstable_rethrow(e);
        setError(errorMessage(errorCode(e)));
      }
    });
  };
  return (
    <div className="flex flex-col gap-1">
      <Button variant={variant} onClick={run} disabled={pending} aria-busy={pending || undefined}>
        {pending ? <Spinner label={pendingLabel} /> : null}
        {label}
      </Button>
      {error ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
