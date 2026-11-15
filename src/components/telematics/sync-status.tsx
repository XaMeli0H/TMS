"use client";

import { useEffect, useState, useTransition } from "react";
import { useRoomId } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { StatusDot } from "@/components/ui/status-dot";
import { errorCode } from "@/lib/actions/action-error";
import { syncTelematicsNow } from "@/lib/actions/telematics";
import { errorMessage } from "@/lib/errors/messages";
import { syncResultText } from "@/lib/telematics/settings";

/** The button rests this long after a run; the server's 20-second cooldown decides either way. */
const REST_MS = 20_000;

/** The connection's status line and "Sync now". */
export function SyncStatus({ tone, text, canEdit }: { tone: "ok" | "warn" | "bad" | "idle"; text: string; canEdit: boolean }) {
  const roomId = useRoomId();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [resting, setResting] = useState(false);

  useEffect(() => {
    if (!resting) return;
    const t = setTimeout(() => setResting(false), REST_MS);
    return () => clearTimeout(t);
  }, [resting]);

  function syncNow() {
    start(async () => {
      try {
        const r = await syncTelematicsNow(roomId);
        if (r.result) {
          setResting(true);
          // A failure the run stored as the last error is stated once, in the status line above (fix wave C-5).
          const stored = !r.result.ok && r.result.code !== "stale_claim";
          const line = stored ? "Sync failed." : syncResultText(r.result);
          setMessage({ text: r.error ? `${line} ${errorMessage(r.error)}` : line, bad: !r.result.ok || !!r.error });
        } else {
          setMessage({ text: errorMessage(r.error ?? "unknown"), bad: false });
        }
      } catch (e) {
        setMessage({ text: errorMessage(errorCode(e)), bad: true });
      }
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 flex items-center gap-2 text-text">
        <StatusDot tone={tone} />
        <span>{text}</span>
      </p>
      {canEdit ? (
        <div>
          <Button onClick={syncNow} disabled={pending || resting} aria-busy={pending || undefined}>
            {pending ? <Spinner label="Syncing" /> : null}
            Sync now
          </Button>
        </div>
      ) : null}
      {message ? (
        <p role={message.bad ? "alert" : "status"} className={message.bad ? "m-0 text-secondary font-semibold text-bad" : "m-0 text-secondary text-text2"}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
