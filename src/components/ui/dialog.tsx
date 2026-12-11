"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { safeNextPath } from "@/lib/auth/safe-next";
import { buttonClass } from "./button";
import { cx } from "./cx";
import { FADE_IN, POP_IN } from "./motion";
import { ancestorsOf, focusFallback, focusIsLost } from "./focus-return";
import { Icon } from "./icon";

/** The opt-in question before a changed form is thrown away (fix wave E-1). */
export interface ConfirmDiscard {
  /** "Discard this load?", "Discard your changes?". */
  question: string;
  /** When it changes, the form's values at that moment count as unchanged (a save went through and the dialog stays open). */
  baseline?: unknown;
}

/**
 * Called by a close control inside the dialog: prevents the navigation and asks when the form has changed.
 * A click with a modifier key or another button than the primary one is left to the browser (it opens the
 * link elsewhere; this dialog stays as it is).
 */
type CloseGuard = (e: { preventDefault(): void; button?: number; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean }) => void;
const CloseGuardContext = createContext<CloseGuard | null>(null);

/** Every form's values inside `el`, in order, as one comparable string. */
function formsSnapshot(el: HTMLElement): string {
  const out: [string, string][] = [];
  for (const form of el.querySelectorAll("form")) {
    for (const [k, v] of new FormData(form)) out.push([k, typeof v === "string" ? v : `file:${v.name}:${v.size}`]);
  }
  return JSON.stringify(out);
}

/** The key of the history entry a changed dialog pushes over its own URL, so Back asks first (QA ops, OPS-2). */
const BACK_GUARD_KEY = "__tmsDialogBackGuard";

const FIRST_FIELD = 'input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled)';

/**
 * The footer row of a dialog's form (Cancel, Save); DIALOG_FOOTER_PHONE is only its phone part, for a
 * footer whose desktop classes differ. On a phone it sticks to the bottom of the sheet,
 * above the home indicator and the keyboard, and its buttons share the width (docs/mobile.md).
 * Desktop: the row as it always was.
 */
export const DIALOG_FOOTER_PHONE =
  "max-md:sticky max-md:-bottom-4 max-md:z-10 max-md:-mx-4 max-md:-mb-4 max-md:mt-auto max-md:border-t max-md:border-line max-md:bg-raised max-md:px-4 max-md:pt-3 max-md:pb-[max(12px,env(safe-area-inset-bottom))] max-md:[&>*]:flex-1";
export const DIALOG_FOOTER = `flex justify-end gap-2 border-t border-line pt-3 ${DIALOG_FOOTER_PHONE}`;

/**
 * A link that closes the dialog it sits in (a form's Cancel). Inside a Dialog with confirmDiscard it
 * asks first when the form has changed; otherwise a plain Link.
 */
export function DialogCloseLink({ onClick, ...props }: ComponentProps<typeof Link>) {
  const guard = useContext(CloseGuardContext);
  return (
    <Link
      {...props}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented) guard?.(e);
      }}
    />
  );
}

/**
 * URL-driven modal: the page decides `open` from the URL; closing is navigation to `closeHref`
 * (close link, Esc, click on the backdrop, or the native dialog closing by itself).
 *
 * A dialog that is not in the URL (the What's new notice) passes `onClose` instead of `closeHref`:
 * every way of closing calls it, nothing navigates, and the close control is a button.
 *
 * The server HTML is an open, non-modal dialog with its content and close link, so it reads and
 * closes as plain HTML before hydration or without JavaScript. On hydration it becomes a modal.
 * Focus moves into the dialog (the first field with `focusFirstField`, else the browser's choice)
 * and returns to the element that had it when the dialog closes; when that element is gone (the
 * dialog's change replaced it: Archive became Restore), to the nearest heading around where it was,
 * else the page's heading (focusFallback, FL-15). A field inside must not take the
 * focus itself (`autoFocus` runs before this dialog notes the opener, which is then lost: R-8);
 * use `focusFirstField`.
 *
 * `confirmDiscard` (opt-in): once a form inside the dialog has changed since it opened (its values
 * compared with the ones it opened with), every way of closing — Esc, the Close link, a backdrop
 * click, a DialogCloseLink, the dialog closing natively — first asks `question`, with "Keep
 * editing" (focused; Esc too) and "Discard". Nothing is asked while nothing has changed.
 *
 * With `closeHref` (a URL-driven dialog) the browser's Back asks too (QA ops, OPS-2): on the first
 * edit inside the dialog an extra history entry with the same URL is pushed over the dialog's own,
 * so Back only pops that entry. Then, when the form has changed, the entry is pushed again and the
 * question comes up (Discard goes back for real, past the dialog's entry); when it has not, Back
 * carries on. A clean dialog never pushes anything: Back works as usual. Reload and closing the tab
 * ask through the browser's own beforeunload prompt while the form has changed.
 */
export function Dialog({
  open,
  title,
  closeHref,
  onClose,
  children,
  width = "md",
  sheet,
  confirmDiscard,
  focusFirstField = false,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  width?: "md" | "lg";
  /**
   * How it opens on a phone (narrower than 768px; desktop is unchanged): "full", a full-height sheet with
   * the header at the top and the form's footer (DIALOG_FOOTER) at the bottom; "auto", a bottom sheet as
   * tall as its content (a short confirmation). Default: "full" for width "lg", else "auto".
   */
  sheet?: "full" | "auto";
  confirmDiscard?: ConfirmDiscard;
  focusFirstField?: boolean;
} & ({ closeHref: string; onClose?: never } | { onClose: () => void; closeHref?: never })) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const titleId = useId();
  const href = safeNextPath(closeHref ?? "/");
  /** Closes for good: the caller's onClose, or navigation to closeHref. */
  const leave = () => {
    if (onClose) onClose();
    else router.push(href);
  };
  // Close events that our own close()-then-showModal() swap will produce; they must not navigate.
  const ignoreClose = useRef(0);
  const pressedOnBackdrop = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const questionId = useId();
  const keepRef = useRef<HTMLButtonElement>(null);
  // The forms' values when the dialog opened (or at the last baseline); null: nothing to compare.
  const opened = useRef<string | null>(null);
  // Where focus was when the question came up: it goes back there on Keep editing.
  const askedFrom = useRef<HTMLElement | null>(null);
  const [asking, setAsking] = useState(false);
  // The question came from Back: Discard goes back past the dialog's entry instead of to closeHref.
  const askedByBack = useRef(false);
  // The extra history entry of the Back guard, while it is the current one (its token), else null.
  const backGuard = useRef<string | null>(null);
  const question = confirmDiscard?.question;
  const baseline = confirmDiscard?.baseline;
  const urlDriven = closeHref !== undefined;
  const full = (sheet ?? (width === "lg" ? "full" : "auto")) === "full";

  useEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const around = ancestorsOf(previous).slice(1);
    if (el.open) {
      ignoreClose.current += 1;
      el.close();
    }
    el.showModal();
    if (focusFirstField) bodyRef.current?.querySelector<HTMLElement>(FIRST_FIELD)?.focus();
    return () => {
      if (el.open) el.close();
      if (previous?.isConnected) previous.focus();
      else if (focusIsLost()) focusFallback(around);
    };
    // focusFirstField is read when the dialog opens only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    const body = bodyRef.current;
    opened.current = open && question !== undefined && body ? formsSnapshot(body) : null;
  }, [open, question, baseline]);

  useEffect(() => {
    if (asking) keepRef.current?.focus();
  }, [asking]);

  // Back and reload while the form has changed (see the doc comment).
  useEffect(() => {
    const body = bodyRef.current;
    if (!open || question === undefined || !urlDriven || !body) return;
    const isChanged = () => opened.current !== null && formsSnapshot(body) !== opened.current;
    const push = () => {
      const token = Math.random().toString(36).slice(2);
      // No URL and no Next.js keys: the app router copies its own state into the entry (same page).
      window.history.pushState({ [BACK_GUARD_KEY]: token }, "");
      backGuard.current = token;
    };
    const onEdit = () => {
      if (backGuard.current === null && isChanged()) push();
    };
    const onPop = () => {
      const token = backGuard.current;
      if (token === null || (window.history.state as Record<string, unknown> | null)?.[BACK_GUARD_KEY] === token) return;
      // Our entry was popped: the user went back from the dialog.
      backGuard.current = null;
      if (opened.current !== null && isChanged()) {
        push();
        askedByBack.current = true;
        askedFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setAsking(true);
      } else {
        window.history.back();
      }
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!isChanged()) return;
      e.preventDefault();
      // Older browsers need returnValue set to show their prompt.
      e.returnValue = "";
    };
    body.addEventListener("input", onEdit);
    body.addEventListener("change", onEdit);
    window.addEventListener("popstate", onPop);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      body.removeEventListener("input", onEdit);
      body.removeEventListener("change", onEdit);
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [open, question, urlDriven]);

  if (!open) return null;

  const changed = () => opened.current !== null && bodyRef.current !== null && formsSnapshot(bodyRef.current) !== opened.current;
  const ask = () => {
    if (!asking) askedFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAsking(true);
  };
  /** Close, or ask first when the form has changed. */
  const requestClose = () => {
    if (asking) return;
    if (changed()) ask();
    else leave();
  };
  const guard: CloseGuard = (e) => {
    if ((e.button !== undefined && e.button !== 0) || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (asking || changed()) {
      e.preventDefault();
      ask();
    }
  };
  const keepEditing = () => {
    askedByBack.current = false;
    setAsking(false);
    const back = askedFrom.current;
    askedFrom.current = null;
    if (back?.isConnected && ref.current?.contains(back)) back.focus();
  };
  const discard = () => {
    opened.current = null;
    setAsking(false);
    if (askedByBack.current && backGuard.current !== null) {
      // Back was asked for: past the guard entry and the dialog's own.
      askedByBack.current = false;
      backGuard.current = null;
      window.history.go(-2);
      return;
    }
    leave();
  };

  return (
    <dialog
      ref={ref}
      open
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        // Esc while the question is up is Keep editing.
        if (asking) keepEditing();
        else requestClose();
      }}
      onClose={(e) => {
        if (ignoreClose.current > 0) {
          ignoreClose.current -= 1;
          return;
        }
        if (e.currentTarget.open) return;
        // Closed natively (a repeated Esc the browser does not let us cancel): a changed form stays and asks.
        if (asking || changed()) {
          e.currentTarget.showModal();
          ask();
          return;
        }
        // Closed natively without the URL changing: bring the URL along (or tell the caller).
        leave();
      }}
      onMouseDown={(e) => {
        pressedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onMouseUp={(e) => {
        // A drag that starts inside the dialog and ends on the backdrop is not a backdrop click.
        if (pressedOnBackdrop.current && e.target === e.currentTarget) requestClose();
        pressedOnBackdrop.current = false;
      }}
      data-sheet={full ? "full" : "auto"}
      className={cx(
        "m-auto max-h-[85vh] w-[calc(100%-32px)] overflow-hidden rounded-panel border border-line bg-raised p-0 text-text shadow-pop",
        width === "lg" ? "max-w-2xl" : "max-w-md",
        // Phone: a sheet (see `sheet`). --vvh, --vvt and --kb are the visible viewport above the keyboard (ViewportVars).
        "max-md:w-full max-md:max-w-none max-md:open:flex max-md:open:flex-col",
        full
          ? "max-md:mx-0 max-md:mt-[var(--vvt,0px)] max-md:mb-0 max-md:h-[var(--vvh,100dvh)] max-md:max-h-none max-md:rounded-none max-md:border-0 max-md:shadow-none max-md:motion-safe:animate-[sheet-full_180ms_ease-out]"
          : "max-md:mx-0 max-md:mt-auto max-md:mb-[var(--kb,0px)] max-md:max-h-[calc(var(--vvh,100dvh)-24px)] max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:motion-safe:animate-[sheet-up_200ms_ease-out]",
      )}
    >
      <div inert={asking} className={cx("flex items-center gap-3 border-b border-line px-4 py-3 max-md:flex-none max-md:py-1.5 max-md:pr-2", full && "max-md:pt-[max(6px,env(safe-area-inset-top))]")}>
        <h2 id={titleId} className="m-0 mr-auto text-base font-semibold tracking-tight max-md:min-w-0 max-md:truncate">
          {title}
        </h2>
        {onClose ? (
          <button type="button" aria-label="Close" onClick={requestClose} className="inline-flex rounded-small p-1 text-muted hover:bg-hover hover:text-text max-md:size-11 max-md:items-center max-md:justify-center">
            <Icon name="x" />
          </button>
        ) : (
          <Link href={href} aria-label="Close" onClick={guard} className="inline-flex rounded-small p-1 text-muted hover:bg-hover hover:text-text max-md:size-11 max-md:items-center max-md:justify-center">
            <Icon name="x" />
          </Link>
        )}
      </div>
      <div
        ref={bodyRef}
        inert={asking}
        className={cx(
          "max-h-[calc(85vh-52px)] overflow-auto p-4",
          "max-md:flex max-md:min-h-0 max-md:max-h-none max-md:flex-1 max-md:flex-col max-md:overscroll-contain max-md:[&>form]:flex-1 max-md:[&>:only-child]:flex-1",
          !full && "max-md:pb-[max(16px,env(safe-area-inset-bottom))]",
        )}
      >
        <CloseGuardContext.Provider value={guard}>{children}</CloseGuardContext.Provider>
      </div>
      {/* The question's containing block is the dialog itself: a modal <dialog> is position: fixed in the
          top layer (an open non-modal one is position: absolute), so no layout class is added to it (fix round 1). */}
      {asking ? (
        <div className={cx("absolute inset-0 flex items-center justify-center bg-raised/80 p-4 max-md:z-20 max-md:items-end max-md:pb-[max(16px,env(safe-area-inset-bottom))]", FADE_IN)}>
          <div role="alertdialog" aria-modal="true" aria-labelledby={questionId} className={cx("w-full max-w-sm rounded-panel border border-line bg-raised p-4 shadow-pop max-md:max-w-none", POP_IN)}>
            <p id={questionId} className="m-0 font-semibold">
              {question}
            </p>
            <div className="mt-4 flex justify-end gap-2 max-md:[&>*]:flex-1">
              <button ref={keepRef} type="button" onClick={keepEditing} className={buttonClass("secondary")}>
                Keep editing
              </button>
              <button type="button" onClick={discard} className={buttonClass("danger")}>
                Discard
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
