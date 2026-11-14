"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { errorCode } from "@/lib/actions/action-error";
import { signOut } from "@/lib/actions/auth";
import { errorMessage } from "@/lib/errors/messages";
import { CenteredCard } from "./centered-card";

/**
 * What an error boundary shows: one calm sentence for the error's code
 * (session_unavailable, forbidden, …; anything else gets the generic one),
 * Try again, and a way out.
 */
export function ErrorView({ error, retry, inShell = false }: { error: unknown; retry: () => void; inShell?: boolean }) {
  const code = errorCode(error);
  useEffect(() => {
    // The server already logged the cause; the digest ties this view to that line.
    console.error("[error boundary]", code, (error as { digest?: unknown } | null)?.digest ?? "");
  }, [code, error]);

  return (
    <CenteredCard title="Something went wrong" inShell={inShell}>
      <p role="alert" className="m-0 text-text2">
        {errorMessage(code)}
      </p>
      <div className="flex gap-2">
        <Button variant="primary" onClick={() => retry()}>
          Try again
        </Button>
        <form action={signOut}>
          <Button type="submit">Sign out</Button>
        </form>
      </div>
    </CenteredCard>
  );
}
