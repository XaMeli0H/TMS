"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { errorCode } from "@/lib/actions/action-error";
import { errorMessage } from "@/lib/errors/messages";

/**
 * Archive (or Restore, for an archived record) in a detail panel's footer.
 * `action(id, archived)` is the entity's server action; `archived` there is the new state.
 */
export function ArchiveButton({ id, archived, action }: { id: string; archived: boolean; action: (id: string, archived: boolean) => Promise<void> }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const click = () => {
    setError(null);
    start(async () => {
      try {
        await action(id, !archived);
      } catch (e) {
        unstable_rethrow(e);
        setError(errorMessage(errorCode(e)));
      }
    });
  };
  return (
    <div className="flex flex-col gap-1">
      <Button variant={archived ? "secondary" : "danger"} onClick={click} disabled={pending} aria-busy={pending || undefined}>
        {pending ? <Spinner label={archived ? "Restoring" : "Archiving"} /> : null}
        {archived ? "Restore" : "Archive"}
      </Button>
      {error ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
