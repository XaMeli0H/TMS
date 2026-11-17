"use client";

// The live screen's frame: on a desktop the 300px list beside the map, as it always was (the sheet's
// wrapper is `display: contents` there, so the list is the grid's first cell and nothing moves). On a
// phone (docs/mobile.md) the map fills the frame and the list is a bottom sheet over it with three
// heights (sheet-snap.ts): peek (the handle and the heading), half and full. The handle is a button:
// a tap moves to the next height, a drag moves the sheet and lets it settle on the nearest height (a
// flick moves one on). Only the handle drags, so the map pans and zooms under the fingers as before
// and the list scrolls inside the sheet. The map's own area ends at the peek line, so Apple's logo and
// legal link and the map controls stay visible; the trip strip rides above the sheet (--strip-b).
//
// Choosing in the list on a phone: the sheet drops to peek so the map shows what was chosen; a load
// is shown on the map (`?view=map`: its route and trip strip, the card closed) and the map centres on
// its truck (LIVE_FOCUS_EVENT), the strip's Open load opens the full card, whose Back returns here.
// A truck (`?truck=`) is centred by the map as on a desktop. A desktop click is left alone.

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FocusEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import { LIVE_FOCUS_EVENT, type LiveFocusDetail } from "./events";
import { clampHeight, handleLabel, nextSnap, PEEK_PX, settleSnap, snapHeights, type SheetSnap } from "./sheet-snap";

/** The phone range of docs/mobile.md (Tailwind's max-md). */
const PHONE_QUERY = "(max-width: 767.98px)";
const isPhone = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches;

/** A pointer that moves less than this between down and up is a tap of the handle. */
const TAP_SLOP_PX = 6;

/** The `view=map` URL of a list link: the load shown on the map, its card closed (phone only). */
export function mapViewHref(href: string): string {
  const u = new URL(href, "https://tms.internal");
  u.searchParams.set("view", "map");
  return `${u.pathname}?${u.searchParams.toString()}`;
}

/** The load id a list link opens (`?id=`), or null. */
export function loadIdOf(href: string): string | null {
  return new URL(href, "https://tms.internal").searchParams.get("id");
}

export function LiveSheetFrame({ list, map, initialSnap = "half" }: { list: ReactNode; map: ReactNode; initialSnap?: SheetSnap }): ReactNode {
  const router = useRouter();
  const [snap, setSnap] = useState<SheetSnap>(initialSnap);
  const frame = useRef<HTMLDivElement>(null);
  const sheetId = useId();
  const drag = useRef<{ startY: number; startH: number; frameH: number; lastY: number; lastT: number; velocity: number; moved: boolean; from: SheetSnap } | null>(null);
  /** A drag just ended on the handle: the click that follows it is not a tap. */
  const swallowClick = useRef(false);

  const setDragHeight = (h: number | null) => {
    const el = frame.current;
    if (!el) return;
    if (h === null) {
      el.style.removeProperty("--sheet-h");
      el.style.removeProperty("--strip-b");
      el.removeAttribute("data-dragging");
      return;
    }
    el.setAttribute("data-dragging", "");
    el.style.setProperty("--sheet-h", `${h}px`);
    el.style.setProperty("--strip-b", `${h - PEEK_PX + 8}px`);
  };

  // A layout change to a desktop width mid-drag (a rotation) leaves no inline heights behind.
  useEffect(() => () => setDragHeight(null), []);

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !frame.current) return;
    const frameH = frame.current.clientHeight;
    const startH = snapHeights(frameH)[snap];
    drag.current = { startY: e.clientY, startH, frameH, lastY: e.clientY, lastT: e.timeStamp, velocity: 0, moved: false, from: snap };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientY - d.startY) < TAP_SLOP_PX) return;
    d.moved = true;
    const dt = e.timeStamp - d.lastT;
    // Upwards (the sheet growing) is positive.
    if (dt > 0) d.velocity = (d.lastY - e.clientY) / dt;
    d.lastY = e.clientY;
    d.lastT = e.timeStamp;
    setDragHeight(clampHeight(d.startH - (e.clientY - d.startY), d.frameH));
  };

  const endDrag = (e: PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    if (!d.moved) return;
    swallowClick.current = true;
    const height = clampHeight(d.startH - (e.clientY - d.startY), d.frameH);
    setDragHeight(null);
    setSnap(cancelled ? d.from : settleSnap({ height, frame: d.frameH, velocity: d.velocity, from: d.from }));
  };

  const onHandleClick = () => {
    if (swallowClick.current) {
      swallowClick.current = false;
      return;
    }
    setSnap((s) => nextSnap(s));
  };

  // Choosing in the list on a phone (see the file's head). Capture: before the link's own navigation.
  const onListClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !isPhone()) return;
    const a = (e.target as Element).closest?.("a[data-live-item], a[data-free-truck]");
    const href = a?.getAttribute("href");
    if (!a || !href || href === "#") return;
    setSnap("peek");
    if (!a.hasAttribute("data-live-item")) return;
    e.preventDefault();
    const loadId = loadIdOf(href);
    if (loadId) window.dispatchEvent(new CustomEvent<LiveFocusDetail>(LIVE_FOCUS_EVENT, { detail: { loadId } }));
    router.push(mapViewHref(href), { scroll: false });
  };

  // Keyboard focus moving into a sheet at peek (a Tab into the list) opens it to half.
  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    if (snap === "peek" && isPhone() && !(e.target as Element).hasAttribute?.("data-sheet-handle")) setSnap("half");
  };

  return (
    <div
      ref={frame}
      data-snap={snap}
      data-live-frame=""
      className={cx(
        "group/live grid min-h-0 min-w-0 flex-1 grid-cols-[300px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)]",
        "max-md:relative max-md:block max-md:overflow-hidden max-md:[--peek:52px]",
        "max-md:data-[snap=peek]:[--sheet-h:var(--peek)] max-md:data-[snap=peek]:[--strip-b:8px]",
        "max-md:data-[snap=half]:[--sheet-h:50%] max-md:data-[snap=half]:[--strip-b:calc(50%_-_var(--peek)/2_+_8px)]",
        "max-md:data-[snap=full]:[--sheet-h:calc(100%_-_64px)] max-md:data-[snap=full]:[--strip-b:8px]",
      )}
    >
      <div
        id={sheetId}
        data-live-sheet=""
        onClickCapture={onListClick}
        onFocusCapture={onFocus}
        className={cx(
          "md:contents",
          "max-md:absolute max-md:inset-x-0 max-md:bottom-0 max-md:z-20 max-md:flex max-md:h-[var(--sheet-h)] max-md:flex-col max-md:overflow-hidden max-md:rounded-t-[14px] max-md:border-t max-md:border-line max-md:bg-bg max-md:shadow-pop",
          "max-md:motion-safe:transition-[height] max-md:motion-safe:duration-200 max-md:motion-safe:ease-out max-md:group-data-[dragging]/live:transition-none",
        )}
      >
        <button
          type="button"
          data-sheet-handle=""
          aria-controls={sheetId}
          aria-label={handleLabel(snap)}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => endDrag(e, false)}
          onPointerCancel={(e) => endDrag(e, true)}
          onClick={onHandleClick}
          className="absolute inset-x-0 top-0 z-10 flex h-[52px] touch-none justify-center bg-transparent pt-2 [-webkit-tap-highlight-color:transparent] md:hidden"
        >
          <span aria-hidden="true" className="h-[5px] w-10 rounded-pill bg-line" />
        </button>
        {list}
      </div>
      {map}
    </div>
  );
}
