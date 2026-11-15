"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { useRoomId } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { errorCode } from "@/lib/actions/action-error";
import { releaseEquipment } from "@/lib/actions/equipment";
import { errorMessage } from "@/lib/errors/messages";

/** Release an open assignment (driver, truck and trailer panels); the panel re-renders from the server afterwards. */
export function ReleaseButton({ assignmentId, label }: { assignmentId: string; label: string }) {
  const roomId = useRoomId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const click = () => {
    setError(null);
    start(async () => {
      try {
        await releaseEquipment(roomId, assignmentId);
      } catch (e) {
        unstable_rethrow(e);
        setError(errorMessage(errorCode(e)));
      }
    });
  };
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button size="sm" onClick={click} disabled={pending} aria-busy={pending || undefined} aria-label={label}>
        {pending ? <Spinner label="Releasing" /> : null}
        Release
      </Button>
      {error ? (
        <span role="alert" className="text-secondary font-semibold text-bad">
          {error}
        </span>
      ) : null}
    </span>
  );
}
