// What a Planner bar shows inside itself (Phase 9, readable short bars), from
// its span in day fractions alone, never by measuring the page: the board is
// at least BOARD_MIN_PX wide (it scrolls sideways below that), so a day is at
// least MIN_DAY_PX and the text chosen here fits at that width; a wider board
// only adds room. Every bar keeps its full accessible name (board.ts); this is
// only the visible text. Pure.
import { MIN_BAR_DAYS } from "./span";
import { WEEK_DAYS } from "./week";

/** The board's narrowest width and its driver column, in CSS px (the screen draws them from these). */
export const BOARD_MIN_PX = 960;
export const NAME_COL_PX = 208;
/** The narrowest a day column gets. */
export const MIN_DAY_PX = (BOARD_MIN_PX - NAME_COL_PX) / WEEK_DAYS;

/** The gap between a bar and its column edges (2px each side), its tone edge, and its padding (full and compact). */
export const BAR_GUTTER_PX = 4;
export const BAR_EDGE_PX = 3;
export const BAR_PAD_PX = { full: 16, compact: 8 } as const;
/** A continuation hint ("‹" or "›") with its gap. */
export const HINT_PX = 10;
/** A digit or dash of the load number (tabular, semibold, 12px), rounded up. */
export const CHAR_PX = 7.5;
/** The smallest clickable bar. */
export const MIN_BAR_PX = 24;
/** A tail shorter than this does not tell loads apart: the bar shows its tone alone. */
export const MIN_TAIL_CHARS = 3;
/** At most this many characters of the tail. */
export const MAX_TAIL_CHARS = 5;

/** The bar's width on the narrowest board, in px (the column gutter taken off). */
export function barPx(days: number): number {
  return days * MIN_DAY_PX - BAR_GUTTER_PX;
}

/**
 * "full": the whole number, then the route (cut by the browser);
 * "tail": the number's distinguishing end ("00013" of "2611-00013");
 * "none": a tone-coloured block, the name only in its title and label.
 */
export type BarFace = { mode: "full"; text: string } | { mode: "tail"; text: string } | { mode: "none"; text: "" };

/** The part after the last dash ("2611-00013" → "00013"); the whole number without a dash. */
export function numberTail(loadNumber: string): string {
  const at = loadNumber.lastIndexOf("-");
  return at >= 0 && at < loadNumber.length - 1 ? loadNumber.slice(at + 1) : loadNumber;
}

/**
 * The bar's visible text for a span of `days` (to − from) with `hints`
 * continuation marks (0–2, which always stay): the whole number when it fits
 * with the full padding; else up to MAX_TAIL_CHARS of its tail, its last
 * characters, when at least MIN_TAIL_CHARS (or the whole tail, if shorter)
 * fit with the compact padding; else nothing.
 */
export function barFace(loadNumber: string, days: number, hints: number): BarFace {
  const room = barPx(days) - BAR_EDGE_PX - hints * HINT_PX;
  if (room - BAR_PAD_PX.full >= loadNumber.length * CHAR_PX) return { mode: "full", text: loadNumber };
  const tail = numberTail(loadNumber);
  const fits = Math.floor((room - BAR_PAD_PX.compact) / CHAR_PX);
  const n = Math.min(fits, MAX_TAIL_CHARS, tail.length);
  if (n >= Math.min(MIN_TAIL_CHARS, tail.length) && n > 0) return { mode: "tail", text: tail.slice(-n) };
  return { mode: "none", text: "" };
}

/** True when the narrowest bar placeOnWeek draws is still a clickable target. */
export const MIN_BAR_IS_CLICKABLE = barPx(MIN_BAR_DAYS) >= MIN_BAR_PX;
