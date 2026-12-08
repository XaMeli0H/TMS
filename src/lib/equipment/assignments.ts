// Equipment assignments: the error codes of assign_equipment / release_equipment
// and the period label of a history row. Pure (client components import it).
import { safeNextPath } from "@/lib/auth/safe-next";
import { formatDate } from "@/lib/format/datetime";
import { parseForm, savedRecordHref, type FieldSpec } from "@/lib/masterdata/form";
import type { AssetType } from "@/types/database";
import { SEATS } from "./seat";

export type AssignmentErrorCode = "asset_taken" | "driver_inactive" | "asset_archived" | "not_found" | "assignment_conflict" | "seat_primary_required";

export const ASSET_TYPES: readonly AssetType[] = ["truck", "trailer"];
/** "truck" → "Truck". */
export const assetTypeLabel = (t: AssetType): string => (t === "truck" ? "Truck" : "Trailer");

/** The open-row indexes of migration 0005: a duplicate there is another writer's open row, i.e. the unit is taken. */
const UNIT_PERIOD_EXCL = ["equipment_assignments_truck_period_excl", "equipment_assignments_trailer_period_excl"];
const DRIVER_PERIOD_EXCL = "equipment_assignments_driver_type_period_excl";
const OPEN_KEYS = ["equipment_assignments_driver_open_key", "equipment_assignments_truck_open_key", "equipment_assignments_trailer_open_key"];

/**
 * The stable code of a database error from the assignment functions, or null
 * for anything else (the caller then shows a generic failure). The functions
 * raise their codes as the whole message with SQLSTATE P0001; `already_closed`
 * (the guard, for a row closed meanwhile) reads as not_found, which is what
 * release_equipment itself says about a closed row. A unique violation on an
 * open-row index, or an overlap on a unit's period constraint (23P01), is
 * asset_taken; an overlap on the driver/type period constraint is
 * assignment_conflict.
 */
export function assignmentErrorCode(err: { code?: string; message: string }): AssignmentErrorCode | null {
  if (err.code === "P0001") {
    switch (err.message) {
      case "asset_taken":
      case "driver_inactive":
      case "asset_archived":
      case "not_found":
      case "seat_primary_required":
        return err.message;
      case "already_closed":
        return "not_found";
      default:
        return null;
    }
  }
  if (err.code === "23505" && OPEN_KEYS.some((k) => err.message.includes(`"${k}"`))) return "asset_taken";
  // The period exclusion constraints (fix round 2): an overlap on a unit means another driver got
  // it at the same moment; an overlap in the driver's own history means their equipment changed meanwhile.
  if (err.code === "23P01") {
    if (UNIT_PERIOD_EXCL.some((k) => err.message.includes(`"${k}"`))) return "asset_taken";
    if (err.message.includes(`"${DRIVER_PERIOD_EXCL}"`)) return "assignment_conflict";
  }
  return null;
}

/** The assign dialog's fields (driver and type are hidden inputs; the unit is the select). */
export const ASSIGN_FORM_SCHEMA = {
  driver_id: { kind: "uuid", required: true },
  asset_type: { kind: "enum", values: ASSET_TYPES, required: true },
  asset_id: { kind: "uuid", required: true },
  take_over: { kind: "bool" },
  note: { kind: "text", max: 500 },
  // 0042: the truck seat; absent means primary, and a trailer is always primary.
  seat: { kind: "enum", values: SEATS },
} as const satisfies Record<string, FieldSpec>;

export function parseAssignForm(input: FormData | Record<string, string>) {
  return parseForm(input, ASSIGN_FORM_SCHEMA);
}

/** The card pages a driver can be assigned from besides /drivers (trailer hooks, Task 4): they stay put. */
const STAY_PATHS = new Set(["/trucks", "/trailers", "/fleet"]);
/** The search params that open a dialog on a card or the Fleet board (`hook_truck`: the board's "Change trailer"). */
const DIALOG_PARAMS = ["assign", "hook", "hook_truck"] as const;

/**
 * Where a dialog's form goes after it saved: the posted page (same origin only,
 * else `fallback`) with the dialog params dropped, so the dialog closes and the
 * person stays where they were.
 */
export function dialogClosedHref(returnTo: unknown, fallback: string): string {
  const u = new URL(safeNextPath(returnTo, fallback), "https://tms.internal");
  for (const k of DIALOG_PARAMS) u.searchParams.delete(k);
  const q = u.searchParams.toString();
  return q ? `${u.pathname}?${q}` : u.pathname;
}

/**
 * Where a successful assign goes: back to the drivers list with the driver's
 * panel open, the dialog closed (`assign` dropped); from a truck or trailer card
 * or the Fleet board, back to that page with the dialog closed.
 */
export function assignedHref(returnTo: unknown, driverId: string): string {
  if (STAY_PATHS.has(new URL(safeNextPath(returnTo, "/drivers"), "https://tms.internal").pathname)) return dialogClosedHref(returnTo, "/drivers");
  const href = savedRecordHref(returnTo, "/drivers", driverId);
  const u = new URL(href, "https://tms.internal");
  u.searchParams.delete("assign");
  return `${u.pathname}?${u.searchParams.toString()}`;
}

/** "Mar 3, 2026 – Nov 2, 2026", or "Mar 3, 2026 – now" for an open row; days in the room's zone. */
export function periodLabel(a: { started_at: string; ended_at: string | null }, tz: string): string {
  return `${formatDate(a.started_at, tz)} – ${a.ended_at === null ? "now" : formatDate(a.ended_at, tz)}`;
}
