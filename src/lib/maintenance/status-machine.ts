// Where a repair order is (Phase 8): reported → scheduled → in service →
// completed, one step at a time; one step back with a note; cancelled from
// any state before completed. Pure: "today" is always an argument (todayIn of
// the room). The database functions repair_order_advance,
// repair_order_step_back and repair_order_cancel (migration 0013) apply the
// same rules in the same order; scripts/qa-maintenance-parity.ts runs the
// same scenarios through both and compares. Change both together.
import type { RepairStatus, RepairUrgency } from "@/types/database";
import { MAX_REPAIR_NOTE } from "./model";

/** What the rule reads of a repair order. Days are YYYY-MM-DD; costs integer cents. */
export interface MachineRepair {
  status: RepairStatus;
  urgency: RepairUrgency;
  reported_on: string;
  scheduled_on: string | null;
  completed_on: string | null;
  parts_cents: number | null;
  labor_cents: number | null;
}

/** What a completion brings: its day and the costs (a missing cost takes the stored one). */
export interface Completion {
  completed_on?: string | null;
  parts_cents?: number | null;
  labor_cents?: number | null;
}

export type AdvanceCode =
  | "no_next_step"
  | "scheduled_date_required"
  | "completed_date_required"
  | "completed_date_in_future"
  | "completed_date_before_report"
  | "cost_required"
  | "invalid_input";
export type BackCode = "no_previous_step" | "note_required" | "note_too_long";
export type CancelCode = "cannot_cancel" | "note_too_long";
type Result<C> = { ok: true; repair: MachineRepair } | { ok: false; code: C };

const NEXT: Partial<Record<RepairStatus, { to: RepairStatus; label: string }>> = {
  reported: { to: "scheduled", label: "Schedule" },
  scheduled: { to: "in_service", label: "Start service" },
  in_service: { to: "completed", label: "Complete" },
};
const PREVIOUS: Partial<Record<RepairStatus, RepairStatus>> = { scheduled: "reported", in_service: "scheduled", completed: "in_service" };

/**
 * The planned day may not come before the reported day (fix wave 1115, item
 * 4): "scheduled_date_before_report", else null (no planned day is fine).
 * guard_repair_order and the table check repair_orders_scheduled_after_report
 * (migration 0013) hold the same rule; the parity script compares them.
 */
export function plannedDayError(r: { reported_on: string; scheduled_on: string | null }): "scheduled_date_before_report" | null {
  return r.scheduled_on !== null && r.scheduled_on < r.reported_on ? "scheduled_date_before_report" : null;
}

/** The next state and its button's label; null after completed or cancelled. */
export function nextStep(status: RepairStatus): { to: RepairStatus; label: string } | null {
  return NEXT[status] ?? null;
}

/** The state one step back; null from reported and cancelled. */
export function previousStatus(status: RepairStatus): RepairStatus | null {
  return PREVIOUS[status] ?? null;
}

/** Cancel is offered before completed (completed and cancelled are closed). */
export function canCancel(status: RepairStatus): boolean {
  return status === "reported" || status === "scheduled" || status === "in_service";
}

/** A note as stored: trimmed, null when blank. */
const noteOf = (note: string | null | undefined): string | null => {
  const t = (note ?? "").trim();
  return t === "" ? null : t;
};
/** Characters as the database counts them (code points). */
const chars = (s: string) => [...s].length;

/**
 * One step forward, checked in the database's order: no_next_step after
 * completed or cancelled; scheduling needs the planned day; completing needs
 * its day (completed_date_required), not after `today`
 * (completed_date_in_future) nor before the report
 * (completed_date_before_report), then both costs (the given one, else the
 * stored one: cost_required when either is missing; invalid_input when one
 * is negative).
 */
export function advance(r: MachineRepair, input: Completion, today: string): Result<AdvanceCode> {
  switch (r.status) {
    case "reported":
      if (r.scheduled_on === null) return { ok: false, code: "scheduled_date_required" };
      return { ok: true, repair: { ...r, status: "scheduled" } };
    case "scheduled":
      return { ok: true, repair: { ...r, status: "in_service" } };
    case "in_service": {
      const day = input.completed_on ?? null;
      if (day === null) return { ok: false, code: "completed_date_required" };
      if (day > today) return { ok: false, code: "completed_date_in_future" };
      if (day < r.reported_on) return { ok: false, code: "completed_date_before_report" };
      const parts = input.parts_cents ?? r.parts_cents;
      const labor = input.labor_cents ?? r.labor_cents;
      if (parts === null || labor === null) return { ok: false, code: "cost_required" };
      if (parts < 0 || labor < 0) return { ok: false, code: "invalid_input" };
      return { ok: true, repair: { ...r, status: "completed", completed_on: day, parts_cents: parts, labor_cents: labor } };
    }
    default:
      return { ok: false, code: "no_next_step" };
  }
}

/** One step back with a note: no_previous_step, then note_required (blank), then note_too_long. Completed → in service clears the day and keeps the costs. */
export function stepBack(r: MachineRepair, note: string | null | undefined): Result<BackCode> {
  const to = previousStatus(r.status);
  if (to === null) return { ok: false, code: "no_previous_step" };
  const n = noteOf(note);
  if (n === null) return { ok: false, code: "note_required" };
  if (chars(n) > MAX_REPAIR_NOTE) return { ok: false, code: "note_too_long" };
  return { ok: true, repair: { ...r, status: to, completed_on: null } };
}

/** Cancel with an optional note: cannot_cancel when completed or cancelled, then note_too_long. */
export function cancel(r: MachineRepair, note: string | null | undefined): Result<CancelCode> {
  if (!canCancel(r.status)) return { ok: false, code: "cannot_cancel" };
  const n = noteOf(note);
  if (n !== null && chars(n) > MAX_REPAIR_NOTE) return { ok: false, code: "note_too_long" };
  return { ok: true, repair: { ...r, status: "cancelled" } };
}

/**
 * An open repair, as the loads screens show it (unit_open_repair in 0013): a
 * repair order in service, or an urgent one not completed or cancelled.
 */
export function isOpenRepair(r: { status: RepairStatus; urgency: RepairUrgency }): boolean {
  return r.status === "in_service" || (r.urgency === "urgent" && (r.status === "reported" || r.status === "scheduled"));
}

/** The open repair a unit shows among `rows`: the one in service first, then the latest reported, then the higher number; null for none. */
export function openRepairOf<T extends { status: RepairStatus; urgency: RepairUrgency; reported_on: string; ro_number: string }>(rows: readonly T[]): T | null {
  let best: T | null = null;
  const key = (r: T) => [r.status === "in_service" ? 1 : 0, r.reported_on, r.ro_number] as const;
  for (const r of rows) {
    if (!isOpenRepair(r)) continue;
    if (best === null) {
      best = r;
      continue;
    }
    const [a, b] = [key(r), key(best)];
    if (a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2]) best = r;
  }
  return best;
}
