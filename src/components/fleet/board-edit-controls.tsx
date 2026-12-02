"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useRoomId } from "@/components/shell/room-scope";
import { errorCode } from "@/lib/actions/action-error";
import { moveBoardUnit, setBoardHidden } from "@/lib/actions/fleet-board";
import { errorMessage } from "@/lib/errors/messages";

interface Props {
  id: string;
  /** The row is off the working tabs (by hand or by its status). */
  hidden: boolean;
  /** Someone chose hide or show by hand for this truck. */
  byHand: boolean;
  /** The order buttons are offered only under the board's own order, never under a column sort. */
  boardOrder: boolean;
}

const btn = "inline-flex h-7 min-w-7 items-center justify-center rounded-sm px-1.5 text-sm text-muted hover:bg-hover hover:text-text disabled:opacity-60";

function Eye({ off }: { off: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      {off ? <path d="M3 3l18 18" /> : null}
    </svg>
  );
}

/**
 * The first cell of a board row in edit mode: the eye, the order buttons and "Follow status". Each click saves at
 * once and refreshes the board; a refusal shows next to the row.
 */
export function BoardEditControls({ id, hidden, byHand, boardOrder }: Props) {
  const router = useRouter();
  const roomId = useRoomId();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const run = (action: () => Promise<void>) => {
    setError(null);
    start(async () => {
      try {
        await action();
      } catch (e) {
        setError(errorMessage(errorCode(e)));
        return;
      }
      router.refresh();
    });
  };

  return (
    <span className="relative inline-flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
      <button type="button" className={btn} disabled={pending} aria-pressed={hidden} aria-label={hidden ? "Show on board" : "Hide from board"} onClick={() => run(() => setBoardHidden(roomId, id, !hidden))}>
        <Eye off={hidden} />
      </button>
      {byHand ? (
        <button type="button" className={btn} disabled={pending} onClick={() => run(() => setBoardHidden(roomId, id, null))}>
          <span className="text-xs">Follow status</span>
        </button>
      ) : null}
      {boardOrder ? (
        <>
          <button type="button" className={btn} disabled={pending} aria-label="Move up" onClick={() => run(() => moveBoardUnit(roomId, id, "up"))}>
            <span aria-hidden="true">↑</span>
          </button>
          <button type="button" className={btn} disabled={pending} aria-label="Move down" onClick={() => run(() => moveBoardUnit(roomId, id, "down"))}>
            <span aria-hidden="true">↓</span>
          </button>
          <button type="button" className={btn} disabled={pending} aria-label="Move to top" onClick={() => run(() => moveBoardUnit(roomId, id, "top"))}>
            <span aria-hidden="true">⤒</span>
          </button>
        </>
      ) : null}
      {error ? (
        <span role="alert" className="absolute left-0 top-full z-20 mt-1 w-64 rounded-md border border-line bg-raised px-3 py-2 text-sm text-bad shadow-lg">
          {error}{" "}
          <button type="button" className="text-muted hover:text-text" onClick={() => setError(null)}>
            Dismiss
          </button>
        </span>
      ) : null}
    </span>
  );
}
