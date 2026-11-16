// The repair order form (Phase 8): reported from a truck or trailer, edited
// later. Server-side parsing: every field gets its value or one error code
// (src/lib/errors/messages.ts). Money is typed in dollars and kept in integer
// cents; days are "YYYY-MM-DD" in the room's zone (`today` is todayIn of the
// room). Pure: the form component and the seed import it.
import { isCalendarDate } from "@/lib/accounting/dates";
import { plausibleDateError } from "@/lib/format/date-range";
import { parseDollarsToCents } from "@/lib/format/money";
import { isUuid } from "@/lib/shell/choices";
import type { AssetType, RepairKind, RepairStatus, RepairUrgency } from "@/types/database";
import {
  isRepairKind,
  isRepairUrgency,
  isUnitType,
  MAX_COST_CENTS,
  MAX_ODOMETER_MI,
  MAX_PROBLEM,
  MAX_REPAIR_NOTES,
  MAX_REPORTED_BY,
  MAX_VENDOR,
  MAX_VENDOR_INVOICE,
} from "./model";
import { plannedDayError } from "./status-machine";

/** The fields a person writes (never the number, state or completion day). */
export interface RepairFields {
  problem: string;
  kind: RepairKind;
  urgency: RepairUrgency;
  reported_by: string | null;
  reported_on: string;
  vendor: string | null;
  scheduled_on: string | null;
  odometer_mi: number | null;
  parts_cents: number | null;
  labor_cents: number | null;
  vendor_invoice_number: string | null;
  notes: string | null;
}

export type RepairUnit = { type: AssetType; id: string };

/** "truck:<id>" → the unit; null for anything else. */
export function parseUnitKey(v: unknown): RepairUnit | null {
  if (typeof v !== "string") return null;
  const i = v.indexOf(":");
  const type = v.slice(0, i);
  const id = v.slice(i + 1);
  return i > 0 && isUnitType(type) && isUuid(id) ? { type, id: id.toLowerCase() } : null;
}

/** The unit as the form posts it ("truck:<id>"). */
export const unitKey = (type: AssetType, id: string): string => `${type}:${id}`;

/** Characters as the database counts them (code points). */
const chars = (s: string) => [...s].length;

const ODOMETER = /^(\d{1,3}(,\d{3})+|\d+)(\.\d)?$/;

type Input = FormData | Record<string, string>;
const raw = (input: Input, key: string): string => {
  const v = input instanceof FormData ? input.get(key) : Object.hasOwn(input, key) ? input[key] : undefined;
  return typeof v === "string" ? v.trim() : "";
};

/**
 * Parses the form against the repair order it saves: `unitType` (a trailer
 * has no odometer), `status` (scheduled and later keep a planned day;
 * completed keeps both costs) and `today`. Field codes: required, too_long,
 * invalid, invalid_date, reported_date_invalid (after today),
 * scheduled_date_required, scheduled_date_before_report, invalid_money, cost_required, out_of_range,
 * odometer_truck_only, and a day outside its plausible range (reported: from
 * 1950; planned: 1990 to today + 30 years; src/lib/format/date-range.ts).
 */
export function parseRepairFields(
  input: Input,
  ctx: { unitType: AssetType; status: RepairStatus; today: string },
): { ok: true; value: RepairFields } | { ok: false; fieldErrors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const text = (key: string, max: number, required = false): string | null => {
    const v = raw(input, key);
    if (v === "") {
      if (required) errors[key] = "required";
      return null;
    }
    if (chars(v) > max) errors[key] = "too_long";
    return v;
  };
  const day = (key: string, required = false): string | null => {
    const v = raw(input, key);
    if (v === "") {
      if (required) errors[key] = "required";
      return null;
    }
    if (!isCalendarDate(v)) errors[key] = "invalid_date";
    return v;
  };
  const money = (key: string): number | null => {
    const v = raw(input, key);
    if (v === "") return null;
    const cents = parseDollarsToCents(v);
    if (cents === null) errors[key] = "invalid_money";
    else if (cents > MAX_COST_CENTS) errors[key] = "out_of_range";
    return cents;
  };

  const problem = text("problem", MAX_PROBLEM, true);
  const kindRaw = raw(input, "kind");
  if (!isRepairKind(kindRaw)) errors.kind = kindRaw === "" ? "required" : "invalid";
  const urgencyRaw = raw(input, "urgency");
  if (!isRepairUrgency(urgencyRaw)) errors.urgency = urgencyRaw === "" ? "required" : "invalid";
  const reportedBy = text("reported_by", MAX_REPORTED_BY);
  const reportedOn = day("reported_on", true);
  if (reportedOn !== null && !errors.reported_on) {
    // After today keeps its own sentence; the plausible range adds the lower bound (ACC-6).
    if (reportedOn > ctx.today) errors.reported_on = "reported_date_invalid";
    else {
      const range = plausibleDateError(reportedOn, "happened", ctx.today);
      if (range) errors.reported_on = range;
    }
  }
  const vendor = text("vendor", MAX_VENDOR);
  const scheduledOn = day("scheduled_on");
  if (scheduledOn === null && !errors.scheduled_on && ctx.status !== "reported" && ctx.status !== "cancelled") errors.scheduled_on = "scheduled_date_required";
  if (scheduledOn !== null && !errors.scheduled_on) {
    const range = plausibleDateError(scheduledOn, "planned", ctx.today);
    if (range) errors.scheduled_on = range;
  }
  // The planned day is not before the report (plannedDayError: the database's rule too).
  if (scheduledOn !== null && reportedOn !== null && !errors.scheduled_on && !errors.reported_on) {
    const code = plannedDayError({ reported_on: reportedOn, scheduled_on: scheduledOn });
    if (code) errors.scheduled_on = code;
  }

  let odometer: number | null = null;
  const odo = raw(input, "odometer_mi");
  if (odo !== "") {
    if (ctx.unitType !== "truck") errors.odometer_mi = "odometer_truck_only";
    else if (!ODOMETER.test(odo)) errors.odometer_mi = "invalid_miles";
    else {
      odometer = Number(odo.replace(/,/g, ""));
      if (odometer > MAX_ODOMETER_MI) errors.odometer_mi = "out_of_range";
    }
  }
  const parts = money("parts");
  const labor = money("labor");
  if (ctx.status === "completed") {
    if (raw(input, "parts") === "") errors.parts = "cost_required";
    if (raw(input, "labor") === "") errors.labor = "cost_required";
  }
  const invoice = text("vendor_invoice_number", MAX_VENDOR_INVOICE);
  const notes = text("notes", MAX_REPAIR_NOTES);

  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return {
    ok: true,
    value: {
      problem: problem!,
      kind: kindRaw as RepairKind,
      urgency: urgencyRaw as RepairUrgency,
      reported_by: reportedBy,
      reported_on: reportedOn!,
      vendor,
      scheduled_on: scheduledOn,
      odometer_mi: odometer,
      parts_cents: parts,
      labor_cents: labor,
      vendor_invoice_number: invoice,
      notes,
    },
  };
}

/**
 * The completion form: its day and the two costs in dollars, every field
 * judged in one pass (ACC-5: the day's rules no longer wait for the costs).
 * The day: completed_date_required, invalid_date, completed_date_in_future
 * (after `today`), a day before 1950 (src/lib/format/date-range.ts),
 * completed_date_before_report (before `reportedOn`): the same rules and
 * codes as repair_order_advance and status-machine.ts advance, which stay the
 * backstop. Each cost: cost_required, invalid_money, out_of_range.
 */
export function parseCompletion(
  input: Input,
  ctx: { today: string; reportedOn: string },
): { ok: true; value: { completed_on: string; parts_cents: number; labor_cents: number } } | { ok: false; fieldErrors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const day = raw(input, "completed_on");
  if (day === "") errors.completed_on = "completed_date_required";
  else if (!isCalendarDate(day)) errors.completed_on = "invalid_date";
  else if (day > ctx.today) errors.completed_on = "completed_date_in_future";
  else {
    const range = plausibleDateError(day, "happened", ctx.today);
    if (range) errors.completed_on = range;
    else if (day < ctx.reportedOn) errors.completed_on = "completed_date_before_report";
  }
  const cost = (key: string): number => {
    const v = raw(input, key);
    if (v === "") {
      errors[key] = "cost_required";
      return 0;
    }
    const cents = parseDollarsToCents(v);
    if (cents === null) errors[key] = "invalid_money";
    else if (cents > MAX_COST_CENTS) errors[key] = "out_of_range";
    return cents ?? 0;
  };
  const parts = cost("parts");
  const labor = cost("labor");
  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return { ok: true, value: { completed_on: day, parts_cents: parts, labor_cents: labor } };
}
