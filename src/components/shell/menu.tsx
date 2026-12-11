"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import { COLOR_EASE, FADE_IN } from "@/components/ui/motion";

const ITEMS = "a[href], button:not(:disabled)";

/** An input, textarea, select or contenteditable element: its keys are its own. */
export function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return true;
  // isContentEditable, with an attribute check for environments that lack it.
  return target.isContentEditable || target.closest('[contenteditable]:not([contenteditable="false"])') !== null;
}

/**
 * Small popup menu on a native <details>, opened and closed by React state.
 * - Opens with click, Enter or Space; ArrowDown/ArrowUp from the trigger opens it and focuses the first/last item.
 * - Inside: ArrowDown/ArrowUp move between items (wrapping), Home/End jump; Esc closes and returns focus.
 * - Closes on a click outside or on one of its items.
 * The panel is fixed-positioned next to its trigger (the sidebar's overflow
 * would clip it), and the position is computed before the panel is shown, in
 * the same render that opens it, so it never paints at its static spot.
 */
export function Menu({
  trigger,
  triggerClassName,
  label,
  placement,
  align = "start",
  children,
}: {
  trigger: ReactNode;
  triggerClassName?: string;
  /** Accessible name of the trigger (and of the panel). */
  label: string;
  /** "up": the panel opens above the trigger (foot of the sidebar); "down": below it. */
  placement: "up" | "down";
  /** "end": the panel's right edge lines up with the trigger's (a trigger at the right edge of the screen). */
  align?: "start" | "end";
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<CSSProperties>({});
  const [focusOnOpen, setFocusOnOpen] = useState<"first" | "last" | null>(null);

  // Document order, whatever order a selector list comes back in.
  const items = () => [...(panel.current?.querySelectorAll<HTMLElement>("*") ?? [])].filter((el) => el.matches(ITEMS));

  const show = (focus: "first" | "last" | null) => {
    const r = ref.current?.querySelector("summary")?.getBoundingClientRect();
    if (r) {
      const x = align === "end" ? { right: window.innerWidth - r.right } : { left: r.left };
      setPos(placement === "up" ? { ...x, bottom: window.innerHeight - r.top + 4 } : { ...x, top: r.bottom + 4 });
    }
    setFocusOnOpen(focus);
    setOpen(true);
  };
  const hide = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) ref.current?.querySelector("summary")?.focus();
  };

  useEffect(() => {
    if (!open || !focusOnOpen) return;
    const list = items();
    (focusOnOpen === "first" ? list[0] : list.at(-1))?.focus();
  }, [open, focusOnOpen]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent<HTMLDetailsElement>) => {
    // Typing inside a field in the menu keeps its own arrow, Home and End keys.
    if (isEditable(e.target) && e.key !== "Escape") return;
    const onTrigger = (e.target as HTMLElement).tagName === "SUMMARY";
    if (e.key === "Escape" && open) {
      e.preventDefault();
      hide(true);
      return;
    }
    if (onTrigger) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!open) show(e.key === "ArrowDown" ? "first" : "last");
        else (e.key === "ArrowDown" ? items()[0] : items().at(-1))?.focus();
      }
      return;
    }
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => {
      e.preventDefault();
      list[(n + list.length) % list.length]?.focus();
    };
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(list.length - 1);
  };

  return (
    <details ref={ref} open={open} className="min-w-0" onKeyDown={onKeyDown}>
      <summary
        aria-label={label}
        className={cx("cursor-pointer list-none [&::-webkit-details-marker]:hidden", triggerClassName)}
        onClick={(e: MouseEvent) => {
          // The browser must not toggle <details> itself: state does, after positioning.
          e.preventDefault();
          if (open) hide(false);
          else show(null);
        }}
      >
        {trigger}
      </summary>
      <div
        ref={panel}
        aria-label={label}
        role="group"
        style={pos}
        className={cx("fixed z-30 flex w-[232px] flex-col gap-px rounded-panel border border-line bg-raised p-1 text-text shadow-pop max-md:max-h-[70dvh] max-md:max-w-[calc(100vw-16px)] max-md:overflow-y-auto", FADE_IN)}
        onClick={(e) => {
          // A chosen item closes the menu; clicks on plain text inside do not.
          if ((e.target as HTMLElement).closest(ITEMS)) setOpen(false);
        }}
      >
        {children}
      </div>
    </details>
  );
}

/** Class of one row in a Menu (link or button). */
export const MENU_ITEM = `flex w-full items-center gap-2.5 rounded-small border-0 bg-transparent px-2.5 py-1.5 text-left text-text2 hover:bg-hover hover:text-text focus-visible:bg-hover disabled:opacity-60 max-md:min-h-11 ${COLOR_EASE}`;
