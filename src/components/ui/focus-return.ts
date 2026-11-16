"use client";

import { useEffect, type RefObject } from "react";

// Where focus goes when the control that had it is gone (FL-15): a dialog's
// opener replaced by the change the dialog made (Archive becomes Restore), a
// Release button that disappears with the assignment it ended, a wizard step
// that unmounts with its Cancel button. Keyboard and screen-reader users
// would otherwise be thrown back to the top of the page.

/** Focus is lost: on nothing, the body, or an element no longer in the page. */
export function focusIsLost(doc: Document = document): boolean {
  const a = doc.activeElement;
  return !a || a === doc.body || !a.isConnected;
}

/** `el` and its ancestors, nearest first, as they are now (kept, since they may be detached later). */
export function ancestorsOf(el: Element | null): Element[] {
  const out: Element[] = [];
  for (let x = el; x; x = x.parentElement) out.push(x);
  return out;
}

/** Focuses `el`, making a heading or other non-control focusable by script only (tabindex -1). */
export function focusElement(el: HTMLElement): void {
  if (el.tabIndex < 0 && !el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
  el.focus();
}

const HEADING = "h1, h2, h3";

/**
 * Moves focus somewhere sensible after the element that had it is gone: the
 * first heading of the nearest of `ancestors` still in the page (the record
 * panel's title, the card section's heading), else the page's heading, else
 * <main>. Returns the element focused, or null.
 */
export function focusFallback(ancestors: readonly Element[] = [], doc: Document = document): HTMLElement | null {
  for (const a of ancestors) {
    if (!a.isConnected) continue;
    const h = a instanceof HTMLElement && a.matches(HEADING) ? a : a.querySelector<HTMLElement>(HEADING);
    if (h) {
      focusElement(h);
      return h;
    }
  }
  const page = doc.querySelector<HTMLElement>("main h1") ?? doc.querySelector<HTMLElement>("h1") ?? doc.querySelector<HTMLElement>("main");
  if (page) focusElement(page);
  return page;
}

/**
 * When the component holding `ref` goes away while focus is lost with it,
 * focus moves to focusFallback of the element's ancestors as they were when it
 * mounted. Focus that is somewhere else is left alone.
 */
export function useFocusFallbackOnUnmount(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const chain = ancestorsOf(ref.current).slice(1);
    return () => {
      if (focusIsLost()) focusFallback(chain);
    };
  }, [ref]);
}
