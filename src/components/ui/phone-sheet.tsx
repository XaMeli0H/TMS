"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { Dialog } from "./dialog";

/** The phone range of docs/mobile.md (Tailwind's `max-md:`), as a media query. */
export const PHONE_QUERY = "(width < 48rem)";

function subscribe(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const mq = window.matchMedia(PHONE_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/**
 * Whether the screen is a phone's right now: the one check for a decision taken at a tap or in an
 * effect (Undo's question as a sheet, the live list's sheet, the week strip's scroll). False on the server.
 */
export function isPhoneScreen(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches;
}

/**
 * Whether the screen is a phone's (narrower than 768px). For BEHAVIOUR only (docs/mobile.md): layout is
 * CSS. The server and the first render after hydration say false, so use it for something that only
 * appears after a tap (a form opened by a button), never for what the page shows on load.
 */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribe, isPhoneScreen, () => false);
}

/**
 * A small form opened in place by a button (Mark paid under an invoice, Add amount on a settlement):
 * on a desktop its children render where they are, exactly as before; on a phone they open in a sheet
 * (`Dialog`, closing calls `onClose`), so the form is not squeezed into a card row or a record view.
 * Give the form's button row `DIALOG_FOOTER_PHONE` so it sticks above the keyboard in the sheet.
 */
export function SheetOnPhone({ title, onClose, sheet = "auto", children }: { title: string; onClose: () => void; sheet?: "auto" | "full"; children: ReactNode }) {
  const phone = useIsPhone();
  if (!phone) return <>{children}</>;
  return (
    <Dialog open title={title} onClose={onClose} sheet={sheet} focusFirstField>
      {children}
    </Dialog>
  );
}
