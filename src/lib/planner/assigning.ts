// Assigning a driver from the Planner board (click, not drag): the board's
// "assigning" state, kept in the URL as `?assigning=<load id>` beside
// `week`. The write itself is the load card's assign dialog and its
// assignLoad action; this only says which load is being placed and which
// drivers already have a load over its trip. Pure.
import { ownUnitBlocked } from "@/lib/loads/assign-rules";
import type { LoadFormOptions } from "@/lib/loads/types";
import type { PlannerLoadRow } from "@/types/database";
import { BOARD_STATUSES, type PlannerBoard, type PlannerHomeRow } from "./board";
import { homeTimeRefusal, tripDays } from "./home-time";
import { tripSpan, type Span } from "./span";

/** The URL key of the assigning state (`assign` is the card's dialog). */
export const ASSIGNING_PARAM = "assigning";

export interface AssigningState {
  loadId: string;
  loadNumber: string;
  route: string;
  /** The first pickup's window, or null without dates. */
  pickup: string | null;
  /** Drivers with a load on the board whose trip overlaps this load's trip. */
  busyDriverIds: string[];
}

/** Two spans overlap when each starts before the other ends: touching ends do not (as on the lanes). */
export function spansOverlap(a: Span, b: Span): boolean {
  return a.start < b.end && b.start < a.end;
}

/**
 * The drivers (driver or co-driver) who have a load drawn on the board (BOARD_STATUSES) whose trip
 * overlaps `span`, other than `loadId` itself; sorted, each once. Only the
 * loads read for the week count: a trip that reaches beyond the week may meet
 * loads that are not on it (the dialog's own warnings still name them).
 */
export function busyDrivers(loads: readonly PlannerLoadRow[], loadId: string, span: Span | null): string[] {
  if (span === null) return [];
  const out = new Set<string>();
  for (const l of loads) {
    if (l.id === loadId || l.driver_id === null || !BOARD_STATUSES.includes(l.status)) continue;
    const s = tripSpan(l);
    if (s === null || !spansOverlap(s, span)) continue;
    out.add(l.driver_id);
    if (l.co_driver_id) out.add(l.co_driver_id); // a team load keeps both drivers busy
  }
  return [...out].sort();
}

/** What the board says for an `?assigning=` value that names no load of this week's board (OPS-8). */
export const ASSIGNING_MISSING_TEXT = "This load is not on this week's board. It may be on another week, or it was not found.";

/**
 * The assigning state `value` (the URL's) names: a load in the board's
 * Unassigned list, for a member who may edit loads. A load of this week's
 * board that is no longer unassigned (assigned since: the dialog's success
 * lands here), an empty value or no edit right is `drop: true`, so the page
 * removes it quietly. A value that names no load read for this week (an
 * unknown, another room's or a malformed id, or a load of another week) is
 * `missing: true` (QA ops, OPS-8): the board says so, the same words for
 * each, and its Cancel removes it.
 */
export function readAssigning(i: { value: string | undefined; canEdit: boolean; board: PlannerBoard; loads: readonly PlannerLoadRow[] }): {
  assigning: AssigningState | null;
  drop: boolean;
  missing: boolean;
} {
  if (i.value === undefined) return { assigning: null, drop: false, missing: false };
  if (!i.canEdit || i.value === "") return { assigning: null, drop: true, missing: false };
  const u = i.board.unassigned.find((x) => x.loadId === i.value);
  const row = u ? i.loads.find((l) => l.id === u.loadId) : undefined;
  if (!u || !row) {
    const known = i.loads.some((l) => l.id === i.value);
    return { assigning: null, drop: known, missing: !known };
  }
  return {
    assigning: { loadId: u.loadId, loadNumber: u.loadNumber, route: u.route, pickup: u.pickup, busyDriverIds: busyDrivers(i.loads, u.loadId, tripSpan(row)) },
    drop: false,
    missing: false,
  };
}

/**
 * Why each driver cannot be assigned because of his own truck or trailer
 * ("Can't assign: truck 1031 inspection expired"), by driver id; drivers
 * whose units are fine are left out. From load_form_options, the same list
 * the assign dialog's pickers use (QA ops, OPS-1: the planner_driver_list
 * view has no unit papers).
 */
export function unitBlocks(options: Pick<LoadFormOptions, "drivers" | "trucks" | "trailers">): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of options.drivers) {
    const why = ownUnitBlocked(d, options);
    if (why !== null) out[d.id] = why;
  }
  return out;
}

/**
 * The drivers the server would refuse for home time on the placed load's own trip days (0051; both ends
 * count, days in the room's zone), as the row's note. A driver home today but free on those days is offered.
 */
export function homeBlocks(homes: readonly PlannerHomeRow[], load: { trip_start: string | null; trip_end: string | null }, tz: string): Record<string, string> {
  const days = tripDays(load, tz);
  const byDriver = new Map<string, PlannerHomeRow[]>();
  for (const h of homes) byDriver.set(h.driver_id, [...(byDriver.get(h.driver_id) ?? []), h]);
  const out: Record<string, string> = {};
  for (const [driverId, periods] of byDriver) {
    const refusal = homeTimeRefusal(periods, days);
    if (refusal) out[driverId] = `Can't assign: ${refusal.reason}`;
  }
  return out;
}
