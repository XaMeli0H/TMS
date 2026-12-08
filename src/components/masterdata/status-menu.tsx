"use client";

import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useCallback, useState, useTransition } from "react";
import { StatusLabel } from "@/components/masterdata/status-label";
import { useRoomId } from "@/components/shell/room-scope";
import { AnchoredPopover } from "@/components/ui/anchored-popover";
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
 *
 * The menu and a refusal open over the page (AnchoredPopover): the table cell around the label clips anything
 * that leaves it, and in production that left a thin strip of the menu that could not be used (2026-12-08).
 */
export function StatusMenu({ entity, id, updatedAt, value, options, defaultTab }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const roomId = useRoomId();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // The label's button, taken from the click that opens the menu: both popups open against it.
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  const dismiss = useCallback(() => setError(null), []);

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
    // The popups stay inside this span in the DOM, so their clicks stop here too and never open the row.
    <span className="inline-block" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-busy={pending || undefined}
        disabled={pending}
        onClick={(e) => {
          setAnchor(e.currentTarget);
          setError(null);
          setOpen((o) => !o);
        }}
        className="inline-flex items-center gap-1 rounded-sm px-1 py-0.5 hover:bg-hover disabled:opacity-60"
      >
        <StatusLabel value={value} options={options} />
        <span aria-hidden="true" className="text-muted">
          ▾
        </span>
      </button>
      {open ? (
        <AnchoredPopover anchor={anchor} onClose={close} role="menu" className="min-w-40 rounded-md border border-line bg-raised px-0 py-1 text-text shadow-lg">
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="menuitem"
              onClick={() => choose(o.value)}
              className={cx("flex w-full items-center px-3 py-1.5 text-left hover:bg-hover", o.value === value && "font-semibold")}
            >
              <StatusLabel value={o.value} options={options} />
            </button>
          ))}
        </AnchoredPopover>
      ) : null}
      {error ? (
        <AnchoredPopover anchor={anchor} onClose={dismiss} role="alert" className="w-64 rounded-md border border-line bg-raised px-3 py-2 text-sm text-bad shadow-lg">
          {error}{" "}
          <button type="button" className="text-muted hover:text-text" onClick={dismiss}>
            Dismiss
          </button>
        </AnchoredPopover>
      ) : null}
    </span>
  );
}

/** The Status cell of a list: the menu for an editor, the plain label for anyone else (and for the CSV's screen-less builders). */
export function StatusCell({ canEdit, ...p }: Props & { canEdit: boolean | undefined }) {
  return canEdit ? <StatusMenu {...p} /> : <StatusLabel value={p.value} options={p.options} />;
}
