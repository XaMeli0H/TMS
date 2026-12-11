"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useGridSelection } from "@/components/grid/grid-selection";
import { StatusLabel } from "@/components/masterdata/status-label";
import { useRoomId } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { FADE_IN } from "@/components/ui/motion";
import { setStatusMany } from "@/lib/actions/record-status";
import { errorMessage } from "@/lib/errors/messages";
import type { StatusOption } from "@/lib/masterdata/list";
import { bulkStatusText, STATUS_ENTITIES } from "@/lib/masterdata/status-entities";

/**
 * The bulk bar of the Trucks and Trailers lists (Group 2, A3): "Set status" opens the entity's statuses; a
 * choice sets every checked unit, then the line says how many changed and which were not. Changed units may
 * leave the open tab and so the selection: the line holds the bar on screen until Dismiss.
 */
export function BulkStatusBar({ entity, options }: { entity: "trucks" | "trailers"; options: readonly StatusOption[] }) {
  const router = useRouter();
  const roomId = useRoomId();
  const { ids, clear, hold } = useGridSelection();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [pending, start] = useTransition();
  const root = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const choose = (status: string) => {
    setOpen(false);
    setMessage(null);
    const picked = [...ids];
    start(async () => {
      let r;
      try {
        r = await setStatusMany(entity, roomId, picked, status);
      } catch {
        hold();
        setMessage({ text: errorMessage("save_failed"), bad: true });
        return;
      }
      hold();
      const label = options.find((o) => o.value === status)?.label ?? status;
      setMessage({ text: bulkStatusText(STATUS_ENTITIES[entity].noun, label, r), bad: r.skipped.length > 0 });
      router.refresh();
    });
  };

  return (
    <span ref={root} className="relative inline-block">
      {ids.length > 0 ? (
        <Button type="button" variant="secondary" aria-haspopup="menu" aria-expanded={open} aria-busy={pending || undefined} disabled={pending} onClick={() => setOpen((o) => !o)}>
          Set status ▾
        </Button>
      ) : null}
      {open && ids.length > 0 ? (
        <ul role="menu" className={`absolute left-0 top-full z-20 mt-1 min-w-40 rounded-md border border-line bg-raised py-1 shadow-lg ${FADE_IN}`}>
          {options.map((o) => (
            <li key={o.value} role="none">
              <button type="button" role="menuitem" onClick={() => choose(o.value)} className="flex w-full items-center px-3 py-1.5 text-left hover:bg-hover">
                <StatusLabel value={o.value} options={options} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {message ? (
        <span role={message.bad ? "alert" : "status"} className={`${ids.length > 0 ? "absolute left-0 top-full z-20 mt-1" : "inline-block"} w-72 rounded-md border border-line bg-raised px-3 py-2 text-sm shadow-lg ${message.bad ? "text-bad" : ""}`}>
          {message.text}{" "}
          <button type="button" className="text-muted hover:text-text" onClick={() => {
              setMessage(null);
              clear();
            }}>
            Dismiss
          </button>
        </span>
      ) : null}
    </span>
  );
}
