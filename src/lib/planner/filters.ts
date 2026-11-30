// The Planner board's filters (dispatchers Task 7): which drivers' rows the
// board shows. They live in the URL (?dispatcher=, ?equipment=, ?state=,
// ?available_by=); the unassigned loads are never filtered. Pure.
import { todayIn } from "@/lib/format/datetime";
import { US_STATES } from "@/lib/format/us";
import { isUuid } from "@/lib/shell/choices";
import { EQUIPMENT_TYPES } from "@/lib/trailers/model";
import type { PlannerDriverDetails, PlannerDriverRow } from "@/types/database";

export type BoardFilters = {
  /** "me": my drivers; "all"; "none": drivers without a dispatcher; else a member id. */
  dispatcher: "me" | "all" | "none" | string;
  /** A trailer type preset (EQUIPMENT_TYPES), or null for any. */
  equipment: string | null;
  /** A two-letter state of the next availability, or null for any. */
  state: string | null;
  /** "YYYY-MM-DD": next available on or before that room-local day, or null for any. */
  availableBy: string | null;
};

export const BOARD_FILTER_PARAMS = ["dispatcher", "equipment", "state", "available_by"] as const;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The filters in `sp`; a missing dispatcher is "me" when the member is someone's dispatcher (`meIsDispatcher`), else "all". Malformed values read as absent. */
export function parseBoardFilters(sp: Record<string, string | string[] | undefined>, meIsDispatcher: boolean): BoardFilters {
  const d = first(sp.dispatcher);
  const dispatcher = d === "me" || d === "all" || d === "none" || isUuid(d) ? d : meIsDispatcher ? "me" : "all";
  const e = first(sp.equipment);
  const s = first(sp.state)?.toUpperCase();
  const a = first(sp.available_by);
  return {
    dispatcher,
    equipment: e && EQUIPMENT_TYPES.some((t) => t.value === e) ? e : null,
    state: s && US_STATES.some((x) => x.code === s) ? s : null,
    availableBy: a && DAY.test(a) && !Number.isNaN(Date.parse(`${a}T00:00:00Z`)) ? a : null,
  };
}

/** The rows `f` keeps; `meMemberId` is the signed-in member ("" without one), `tz` the room's zone for `availableBy`. */
export function applyBoardFilters<R extends PlannerDriverRow & PlannerDriverDetails>(rows: readonly R[], f: BoardFilters, meMemberId: string, tz: string): R[] {
  return rows.filter((r) => {
    if (f.dispatcher === "me" ? r.dispatcher_member_id !== meMemberId || !meMemberId : f.dispatcher === "none" ? r.dispatcher_member_id !== null : f.dispatcher !== "all" && r.dispatcher_member_id !== f.dispatcher) return false;
    if (f.equipment && r.equipment_type !== f.equipment) return false;
    if (f.state && r.next_available_state !== f.state) return false;
    if (f.availableBy && todayIn(tz, new Date(r.next_available_at)) > f.availableBy) return false;
    return true;
  });
}

/** The screen's title: "My board" for my drivers, else "Planner". */
export function boardTitle(f: BoardFilters): "My board" | "Planner" {
  return f.dispatcher === "me" ? "My board" : "Planner";
}
