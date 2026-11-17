// The live map's list as a bottom sheet on a phone (docs/mobile.md, "Live map"): three heights and
// what a tap or a drag of its handle chooses. Pure; the sheet itself is live-sheet.tsx.

export type SheetSnap = "peek" | "half" | "full";

/** Peek: the handle and the list's heading, in px (the --peek of live-sheet.tsx). */
export const PEEK_PX = 52;
/** Full leaves this much of the map above the sheet: the layer bar stays in reach. */
export const FULL_GAP_PX = 64;

/** Tapping the handle: peek → half → full → peek. */
export function nextSnap(s: SheetSnap): SheetSnap {
  return s === "peek" ? "half" : s === "half" ? "full" : "peek";
}

/** The handle's accessible name: what a tap does next. */
export function handleLabel(s: SheetSnap): string {
  return s === "peek" ? "Show the list" : s === "half" ? "Show the whole list" : "Lower the list";
}

/** Each height in px for a frame (the area under the top bar) `frame` px tall. */
export function snapHeights(frame: number): Record<SheetSnap, number> {
  const peek = PEEK_PX;
  const full = Math.max(peek, frame - FULL_GAP_PX);
  const half = Math.min(full, Math.max(peek, Math.round(frame / 2)));
  return { peek, half, full };
}

/** A drag's height kept between peek and full. */
export function clampHeight(h: number, frame: number): number {
  const { peek, full } = snapHeights(frame);
  return Math.min(full, Math.max(peek, h));
}

/** A release faster than this (px per ms, upwards positive) is a flick: the sheet goes on to the next height that way. */
export const FLICK_PX_PER_MS = 0.5;

/**
 * The height a released drag settles on: a flick moves one height on in its direction from where the
 * drag started; otherwise the nearest height to where the sheet was let go.
 */
export function settleSnap(i: { height: number; frame: number; velocity: number; from: SheetSnap }): SheetSnap {
  const h = snapHeights(i.frame);
  const order: SheetSnap[] = ["peek", "half", "full"];
  if (Math.abs(i.velocity) >= FLICK_PX_PER_MS) {
    const at = order.indexOf(i.from);
    return order[Math.min(order.length - 1, Math.max(0, at + (i.velocity > 0 ? 1 : -1)))];
  }
  let best: SheetSnap = "peek";
  for (const s of order) if (Math.abs(h[s] - i.height) < Math.abs(h[best] - i.height)) best = s;
  return best;
}
