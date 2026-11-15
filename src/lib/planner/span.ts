// Where a load sits on the Planner week (Phase 9). The trip span itself is
// the database's (planner_load_list.trip_start / trip_end, migration 0014:
// actual stamps first, then the appointments, load_list's first pickup and
// last delivery); this file only reads it and places it on the week's
// columns. Pure.
import { WEEK_DAYS } from "./week";

/** A trip span in ms, start ≤ end; start = end for a one-sided span. */
export interface Span {
  start: number;
  end: number;
}

const ms = (iso: string | null | undefined): number | null => {
  if (typeof iso !== "string") return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};

/** The load's span, or null when it has no usable date (no stops). One known end is a point; reversed ends are put in order. */
export function tripSpan(r: { trip_start: string | null; trip_end: string | null }): Span | null {
  const s = ms(r.trip_start);
  const e = ms(r.trip_end);
  if (s === null && e === null) return null;
  const a = s ?? e!;
  const b = e ?? s!;
  return a <= b ? { start: a, end: b } : { start: b, end: a };
}

/**
 * Whether the span shows on the week (`boundaries`: the eight midnights of
 * plannerWeek): it starts before the week ends and ends after it starts; a
 * point counts from the first midnight up to, not including, the last.
 */
export function inWeek(span: Span, boundaries: readonly number[]): boolean {
  const first = boundaries[0];
  const last = boundaries[WEEK_DAYS];
  if (span.start === span.end) return span.start >= first && span.start < last;
  return span.start < last && span.end > first;
}

/** The instant as a column position, 0 (Monday 00:00) … 7 (next Monday 00:00), each day its own width; outside the week it is clamped. */
export function weekPosition(t: number, boundaries: readonly number[]): number {
  if (t <= boundaries[0]) return 0;
  if (t >= boundaries[WEEK_DAYS]) return WEEK_DAYS;
  let i = 0;
  while (i < WEEK_DAYS - 1 && t >= boundaries[i + 1]) i++;
  return i + (t - boundaries[i]) / (boundaries[i + 1] - boundaries[i]);
}

/** The narrowest a bar is drawn, in days, so its number stays readable. */
export const MIN_BAR_DAYS = 0.5;

/** A bar on the week: its columns (from < to, both in 0…7) and whether the trip goes on before the week or after it. */
export interface Placement {
  from: number;
  to: number;
  before: boolean;
  after: boolean;
}

/**
 * The span clipped to the week, as columns; null when it is not on the week.
 * A bar narrower than MIN_BAR_DAYS is widened to it, to the right unless the
 * week ends first.
 */
export function placeOnWeek(span: Span, boundaries: readonly number[]): Placement | null {
  if (!inWeek(span, boundaries)) return null;
  let from = weekPosition(span.start, boundaries);
  let to = weekPosition(span.end, boundaries);
  if (to - from < MIN_BAR_DAYS) {
    to = Math.min(WEEK_DAYS, from + MIN_BAR_DAYS);
    from = Math.max(0, to - MIN_BAR_DAYS);
  }
  return { from, to, before: span.start < boundaries[0], after: span.end > boundaries[WEEK_DAYS] };
}
