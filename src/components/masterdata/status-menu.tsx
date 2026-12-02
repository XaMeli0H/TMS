"use client";

import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { StatusLabel } from "@/components/masterdata/status-label";
import { useRoomId } from "@/components/shell/room-scope";
import { cx } from "@/components/ui/cx";
import { setRecordStatus } from "@/lib/actions/record-status";
import { errorMessage } from "@/lib/errors/messages";
import type { StatusOption } from "@/lib/masterdata/list";
import type { StatusEntity } from "@/lib/masterdata/status-entities";
import { withParams } from "@/lib/shell/params";

interface Props {
  entity: StatusEntity;
  id: string;
  /** The row's raw updated_at: the version the change is checked against. */
  updatedAt: string;
  value: string;
  options: readonly StatusOption[];
  /** The list's default tab, the one on screen when the URL names none. */
  defaultTab: string;
}

/**
 * A row's Status cell for someone who may edit (Group 2, A2): the status label that opens a menu of the
 * entity's statuses. A choice calls setRecordStatus; the list refreshes, or, when the row left the tab on
 * screen, goes to the same list with `moved` and `to` so the page names where the row went.
 */
export function StatusMenu({ entity, id, updatedAt, value, options, defaultTab }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const roomId = useRoomId();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
    if (status === value) return;
    setError(null);
    start(async () => {
      let r;
      try {
        r = await setRecordStatus(entity, roomId, id, status, updatedAt);
      } catch {
        setError(errorMessage("save_failed"));
        return;
      }
      if (!r.ok) {
        setError(errorMessage(r.error));
        return;
      }
      const current = params.get("tab") ?? defaultTab;
      const left = r.moved !== null && current !== "all" && current !== "archived" && current !== r.moved.to;
      if (left && r.moved) router.push(withParams(pathname, params, { id: null, moved: id, to: r.moved.to }));
      else router.refresh();
    });
  };

  return (
    <span ref={root} className="relative inline-block" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-busy={pending || undefined}
        disabled={pending}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1 rounded-sm px-1 py-0.5 hover:bg-hover disabled:opacity-60"
      >
        <StatusLabel value={value} options={options} />
        <span aria-hidden="true" className="text-muted">
          ▾
        </span>
      </button>
      {open ? (
        <ul role="menu" className="absolute left-0 top-full z-20 mt-1 min-w-40 rounded-md border border-line bg-raised py-1 shadow-lg">
          {options.map((o) => (
            <li key={o.value} role="none">
              <button
                type="button"
                role="menuitem"
                onClick={() => choose(o.value)}
                className={cx("flex w-full items-center px-3 py-1.5 text-left hover:bg-hover", o.value === value && "font-semibold")}
              >
                <StatusLabel value={o.value} options={options} />
              </button>
            </li>
          ))}
        </ul>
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

/** The Status cell of a list: the menu for an editor, the plain label for anyone else (and for the CSV's screen-less builders). */
export function StatusCell({ canEdit, ...p }: Props & { canEdit: boolean | undefined }) {
  return canEdit ? <StatusMenu {...p} /> : <StatusLabel value={p.value} options={p.options} />;
}
