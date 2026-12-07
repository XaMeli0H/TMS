// The Planner on a phone (docs/mobile.md): a seven-day matrix cannot be read at 393px, so the phone
// opens on one day of the same board: each driver with what he does that day, the week matrix and
// the unassigned loads one tap away. The view and the day live in the URL (`?view=week|unassigned`,
// `?day=YYYY-MM-DD`) beside `week`. Only a reading of buildBoard's board: no new rules. Pure.
import type { PlannerBar, PlannerBoard, PlannerChip, PlannerHomeBar, PlannerRow } from "./board";
import type { Span } from "./span";
import { WEEK_DAYS, type PlannerWeek } from "./week";

export type PlannerView = "day" | "week" | "unassigned";
export const PLANNER_VIEWS: readonly PlannerView[] = ["day", "week", "unassigned"];

/** `?view=`: "week" or "unassigned", anything else the day view (the phone's default). */
export function plannerView(value: string | undefined): PlannerView {
  return value === "week" || value === "unassigned" ? value : "day";
}

/** The day `instant` (ms) falls on in the week (`boundaries`: plannerWeek's eight midnights), or null outside it. */
export function dayOfInstant(instant: number, boundaries: readonly number[]): number | null {
  if (instant < boundaries[0] || instant >= boundaries[WEEK_DAYS]) return null;
  let i = 0;
  while (i < WEEK_DAYS - 1 && instant >= boundaries[i + 1]) i++;
  return i;
}

/**
 * The day shown (0 Monday … 6 Sunday): `?day=` when it is a day of this week, else `fallback` (the
 * pickup day of a load being assigned) when given, else today when today is in the week, else Monday.
 */
export function plannerDay(value: string | undefined, week: Pick<PlannerWeek, "days" | "todayIndex">, fallback: number | null = null): number {
  const at = value === undefined ? -1 : week.days.indexOf(value);
  if (at >= 0) return at;
  if (fallback !== null && fallback >= 0 && fallback < WEEK_DAYS) return fallback;
  return week.todayIndex ?? 0;
}

/** Whether a trip span touches day `i`: it starts before the day ends and ends after it starts; a point counts on its own day. */
export function onDay(span: Span, i: number, boundaries: readonly number[]): boolean {
  const from = boundaries[i];
  const to = boundaries[i + 1];
  if (span.start === span.end) return span.start >= from && span.start < to;
  return span.start < to && span.end > from;
}

export interface DayRow {
  row: PlannerRow;
  /** The driver's loads on that day, in the board's order (lanes, then number). */
  bars: PlannerBar[];
  /** His loads without dates: they belong to no day, so every day lists them. */
  undated: PlannerChip[];
  /** Colleague point 6: the driver's home period on that day (read only here), or null. */
  home: PlannerHomeBar | null;
  /** Nothing on that day, no undated load and no home time. */
  free: boolean;
}

/** The board's rows for day `i`: every driver (the board's order), each with the loads he has that day. */
export function dayAgenda(board: Pick<PlannerBoard, "rows">, i: number, boundaries: readonly number[]): DayRow[] {
  return board.rows.map((row) => {
    const bars = row.bars.filter((b) => onDay({ start: b.start, end: b.end }, i, boundaries));
    const home = row.homeBars.find((h) => h.from <= i && i < h.to) ?? null;
    return { row, bars, undated: row.undated, home, free: bars.length === 0 && row.undated.length === 0 && home === null };
  });
}

/** How many drivers have nothing that day (the day chip's quiet count). */
export function freeOnDay(agenda: readonly DayRow[]): number {
  return agenda.filter((d) => d.free).length;
}
