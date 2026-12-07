// Pure: the grid's client header and columns menu import it, and so does the server-only prefs.ts.

/** The narrowest and widest saved column width, in px. */
export const MIN_WIDTH = 40;
export const MAX_WIDTH = 1000;

/** `from` takes the place of `to` (the others shift). Unknown keys leave the order as it was. */
export function moveKey(order: string[], from: string, to: string): string[] {
  const i = order.indexOf(from);
  const j = order.indexOf(to);
  if (i < 0 || j < 0 || i === j) return [...order];
  const next = [...order];
  next.splice(i, 1);
  next.splice(j, 0, from);
  return next;
}

/** A dragged width, rounded and kept inside what the saved prefs accept (a bad value would blank the layout). */
export function clampWidth(px: number): number {
  if (!Number.isFinite(px)) return MIN_WIDTH;
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(px)));
}

/** The full column order after the visible columns were reordered: hidden keys keep their slots. */
export function mergeVisibleOrder(full: string[], visibleNext: string[]): string[] {
  const visible = new Set(visibleNext);
  let k = 0;
  return full.map((key) => (visible.has(key) ? visibleNext[k++] : key));
}
