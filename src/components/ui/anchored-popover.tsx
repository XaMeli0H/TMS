import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "./cx";
import { FADE_IN } from "./motion";

type Rect = { top: number; bottom: number; left: number };
type Size = { width: number; height: number };

/**
 * Where a popup of `box` size opens against its anchor in a `view` sized viewport: under the anchor, or above
 * it when it fits only there; never closer than 8px to the viewport's left, right and top edges.
 */
export function placeAnchored(anchor: Rect, box: Size, view: Size, gap = 4): { top: number; left: number } {
  const below = anchor.bottom + gap + box.height <= view.height || anchor.top - gap - box.height < 0;
  const top = below ? anchor.bottom + gap : anchor.top - gap - box.height;
  const left = Math.max(8, Math.min(anchor.left, view.width - box.width - 8));
  return { top: Math.max(8, top), left };
}

const supportsPopover = () => typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.showPopover === "function";

const isShown = (el: HTMLElement) => {
  try {
    return el.matches(":popover-open");
  } catch {
    // A DOM without the selector (tests) has no top layer either.
    return false;
  }
};

/**
 * A menu or a message over the page beside the element that opened it (production 2026-12-08: a status menu
 * inside a table cell with overflow: hidden showed as a thin strip). It sits in the Popover API's top layer,
 * placed with position: fixed from the anchor's rect, so no clipping or scrolling parent cuts it off and no
 * transformed parent moves it; without the Popover API it is a plain fixed box. The element stays where React
 * renders it, so its clicks still bubble through the anchor's parents.
 *
 * Escape and a press outside the popup and its anchor call onClose. The caller gives the look: border,
 * background, text colour and padding on both axes (a top-layer popover brings the browser's own).
 */
export function AnchoredPopover(p: {
  anchor: HTMLElement | null;
  onClose: () => void;
  role: "menu" | "alert";
  label?: string;
  className: string;
  children: ReactNode;
}) {
  const { anchor, onClose } = p;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof el.showPopover === "function" && !isShown(el)) el.showPopover();
    const place = () => {
      if (!anchor) return;
      const box = { width: el.offsetWidth, height: el.offsetHeight };
      setPos(placeAnchored(anchor.getBoundingClientRect(), box, { width: window.innerWidth, height: window.innerHeight }));
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      if (typeof el.hidePopover === "function" && isShown(el)) el.hidePopover();
    };
  }, [anchor]);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor?.contains(t)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // The popup closes first; a panel or dialog around it stays open.
      e.preventDefault();
      e.stopPropagation();
      // Focus inside the popup goes back to the anchor, not to the page's start.
      if (ref.current?.contains(document.activeElement)) anchor?.focus();
      onClose();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [anchor, onClose]);

  return (
    <div
      ref={ref}
      popover={supportsPopover() ? "manual" : undefined}
      role={p.role}
      aria-label={p.label}
      style={pos ? { top: pos.top, left: pos.left } : { visibility: "hidden" }}
      // A table cell's nowrap and alignment reach the popup through the DOM: a message wraps, text starts left.
      className={cx("fixed z-50 m-0 whitespace-normal text-left", FADE_IN, p.className)}
    >
      {p.children}
    </div>
  );
}
