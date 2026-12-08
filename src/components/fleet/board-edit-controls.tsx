"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState, useTransition } from "react";
import { useRoomId } from "@/components/shell/room-scope";
import { AnchoredPopover } from "@/components/ui/anchored-popover";
import { errorCode } from "@/lib/actions/action-error";
import { RowDragHandle } from "@/components/grid/sortable-rows";
import { setBoardHidden } from "@/lib/actions/fleet-board";
import { errorMessage } from "@/lib/errors/messages";

interface Props {
  id: string;
  /** The truck's unit number, named by the drag handle. */
  label?: string;
  /** The row is off the working tabs (by hand or by its status). */
  hidden: boolean;
  /** Someone chose hide or show by hand for this truck. */
  byHand: boolean;
  /** The drag handle is offered only under the board's own order, never under a column sort. */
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
 * The first cell of a board row in edit mode: the drag handle, the eye and "Follow status". Each click saves at
 * once and refreshes the board; a refusal opens over the page under the button that was pressed (the table
 * cell clips anything that leaves it).
 */
export function BoardEditControls({ id, label, hidden, byHand, boardOrder }: Props) {
  const router = useRouter();
  const roomId = useRoomId();
  const [error, setError] = useState<{ text: string; at: HTMLElement } | null>(null);
  const [pending, start] = useTransition();
  const dismiss = useCallback(() => setError(null), []);

  const run = (at: HTMLElement, action: () => Promise<void>) => {
    setError(null);
    start(async () => {
      try {
        await action();
      } catch (e) {
        setError({ text: errorMessage(errorCode(e)), at });
        return;
      }
      router.refresh();
    });
  };

  return (
    // The message stays inside this span in the DOM, so its clicks stop here too and never open the row.
    <span className="inline-flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
      {boardOrder ? <RowDragHandle id={id} label={label ?? id} /> : null}
      <button type="button" className={btn} disabled={pending} aria-pressed={hidden} aria-label={hidden ? "Show on board" : "Hide from board"} onClick={(e) => run(e.currentTarget, () => setBoardHidden(roomId, id, !hidden))}>
        <Eye off={hidden} />
      </button>
      {byHand ? (
        <button type="button" className={btn} disabled={pending} onClick={(e) => run(e.currentTarget, () => setBoardHidden(roomId, id, null))}>
          <span className="text-xs">Follow status</span>
        </button>
      ) : null}
      {error ? (
        <AnchoredPopover anchor={error.at} onClose={dismiss} role="alert" className="w-64 rounded-md border border-line bg-raised px-3 py-2 text-sm text-bad shadow-lg">
          {error.text}{" "}
          <button type="button" className="text-muted hover:text-text" onClick={dismiss}>
            Dismiss
          </button>
        </AnchoredPopover>
      ) : null}
    </span>
  );
}
