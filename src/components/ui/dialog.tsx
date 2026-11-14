"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { safeNextPath } from "@/lib/auth/safe-next";
import { cx } from "./cx";
import { Icon } from "./icon";

/**
 * URL-driven modal: the page decides `open` from the URL; closing is navigation to `closeHref`
 * (close link, Esc, click on the backdrop, or the native dialog closing by itself).
 *
 * The server HTML is an open, non-modal dialog with its content and close link, so it reads and
 * closes as plain HTML before hydration or without JavaScript. On hydration it becomes a modal.
 * Focus moves into the dialog and returns to the element that had it when the dialog closes.
 */
export function Dialog({ open, title, closeHref, children, width = "md" }: { open: boolean; title: string; closeHref: string; children: ReactNode; width?: "md" | "lg" }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const titleId = useId();
  const href = safeNextPath(closeHref);
  // Close events that our own close()-then-showModal() swap will produce; they must not navigate.
  const ignoreClose = useRef(0);
  const pressedOnBackdrop = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (el.open) {
      ignoreClose.current += 1;
      el.close();
    }
    el.showModal();
    return () => {
      if (el.open) el.close();
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      open
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        router.push(href);
      }}
      onClose={(e) => {
        if (ignoreClose.current > 0) {
          ignoreClose.current -= 1;
          return;
        }
        // Closed natively without the URL changing: bring the URL along.
        if (!e.currentTarget.open) router.push(href);
      }}
      onMouseDown={(e) => {
        pressedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onMouseUp={(e) => {
        // A drag that starts inside the dialog and ends on the backdrop is not a backdrop click.
        if (pressedOnBackdrop.current && e.target === e.currentTarget) router.push(href);
        pressedOnBackdrop.current = false;
      }}
      className={cx(
        "m-auto max-h-[85vh] w-[calc(100%-32px)] overflow-hidden rounded-panel border border-line bg-raised p-0 text-text shadow-pop",
        width === "lg" ? "max-w-2xl" : "max-w-md",
      )}
    >
      <div className="flex items-center gap-3 border-b border-line px-4 py-3">
        <h2 id={titleId} className="m-0 mr-auto text-base font-semibold tracking-tight">
          {title}
        </h2>
        <Link href={href} aria-label="Close" className="inline-flex rounded-small p-1 text-muted hover:bg-hover hover:text-text">
          <Icon name="x" />
        </Link>
      </div>
      <div className="max-h-[calc(85vh-52px)] overflow-auto p-4">{children}</div>
    </dialog>
  );
}
