// What may be newly put on a load (company rules, 2026-11-16): the database's
// rule of sync_load_assignment and check_load_stop_place (migration 0008,
// rule e), for the screens, so a picker or the Planner does not offer what the
// server will refuse. The server still decides; this only says why not.
//
//   * a driver: not terminated or archived (driver_inactive), status active
//     (driver_not_active: pre-hire, lead, suspended), CDL and medical card not
//     expired (driver_cdl_expired, driver_medical_card_expired), in that order;
//   * a truck or trailer: not in a status that takes it off the road
//     (decision 11, 2026-11-17, widened 2026-11-17 by migration 0029: a truck
//     or trailer out of service, inactive or for sale, unit_out_of_service /
//     unit_inactive / unit_for_sale), then annual inspection and registration
//     not expired (unit_inspection_expired, unit_registration_expired);
//   * a stop's place: not banned (place_banned).
//
// Expired: a date before today in the room's zone; a missing date is not
// expired. load_form_options sends each option's expired papers already
// (`expired`, by the same rule), so the options are judged from that; a row
// with dates (the Planner) goes through expiredDriverPapers first. A truck on
// hold, a unit that needs repair or has an open repair (unitWarning) and the
// Safety papers stay warnings. Pure.
import type { DriverPaper, UnitPaper } from "./types";

export type AssignRefusal =
  | "driver_inactive"
  | "driver_not_active"
  | "driver_cdl_expired"
  | "driver_medical_card_expired"
  | "unit_inspection_expired"
  | "unit_registration_expired"
  | "unit_out_of_service"
  | "unit_for_sale"
  | "unit_inactive"
  | "place_banned"
  // 0051: the driver or co-driver is on home time on a trip day (home-time.ts; decided by trip days, not by the driver row).
  | "driver_home_time";

/** Every refusal code, for the error plumbing (db-errors.ts). */
export const ASSIGN_REFUSALS: readonly AssignRefusal[] = [
  "driver_inactive",
  "driver_not_active",
  "driver_cdl_expired",
  "driver_medical_card_expired",
  "unit_inspection_expired",
  "unit_registration_expired",
  "unit_out_of_service",
  "unit_for_sale",
  "unit_inactive",
  "place_banned",
  "driver_home_time",
];

export interface Refusal {
  code: AssignRefusal;
  /** The one short reason, lower case ("not active", "CDL expired", "banned"). */
  reason: string;
}

const REASONS: Record<AssignRefusal, string> = {
  driver_inactive: "terminated",
  driver_not_active: "not active",
  driver_cdl_expired: "CDL expired",
  driver_medical_card_expired: "medical card expired",
  unit_inspection_expired: "annual inspection expired",
  unit_registration_expired: "registration expired",
  unit_out_of_service: "out of service",
  unit_for_sale: "for sale",
  unit_inactive: "inactive",
  place_banned: "banned",
  driver_home_time: "on home time",
};

const refusal = (code: AssignRefusal): Refusal => ({ code, reason: REASONS[code] });

/** True when `date` ("YYYY-MM-DD") is before `today`; a missing date never is. */
export function isExpired(date: string | null | undefined, today: string): boolean {
  return typeof date === "string" && date !== "" && date < today;
}

/** The driver's papers expired on `today` ("cdl", "medical_card"), in that order: load_form_options' `expired`. */
export function expiredDriverPapers(d: { cdl_expires_on?: string | null; medical_card_expires_on?: string | null }, today: string): DriverPaper[] {
  const out: DriverPaper[] = [];
  if (isExpired(d.cdl_expires_on, today)) out.push("cdl");
  if (isExpired(d.medical_card_expires_on, today)) out.push("medical_card");
  return out;
}

/** The unit's papers expired on `today` ("inspection", "registration"), in that order. */
export function expiredUnitPapers(u: { annual_inspection_expires_on?: string | null; registration_expires_on?: string | null }, today: string): UnitPaper[] {
  const out: UnitPaper[] = [];
  if (isExpired(u.annual_inspection_expires_on, today)) out.push("inspection");
  if (isExpired(u.registration_expires_on, today)) out.push("registration");
  return out;
}

const has = (expired: unknown, paper: string) => Array.isArray(expired) && expired.includes(paper);

/**
 * Why this driver cannot be put on a load, or null when he can. `status`
 * absent reads as active (fixtures, as the pickers read it); `archived` true
 * for an archived driver; `expired` as load_form_options sends it.
 */
export function driverRefusal(d: { status?: unknown; archived?: boolean; expired?: unknown }): Refusal | null {
  const status = typeof d.status === "string" && d.status !== "" ? d.status : "active";
  if (status === "terminated" || d.archived === true) return refusal("driver_inactive");
  if (status !== "active") return refusal("driver_not_active");
  if (has(d.expired, "cdl")) return refusal("driver_cdl_expired");
  if (has(d.expired, "medical_card")) return refusal("driver_medical_card_expired");
  return null;
}

/** The statuses that keep a unit off a new load, by kind (decision 11, widened by 0029; the models' keys). */
export const BLOCKING_UNIT_STATUSES: Record<"truck" | "trailer", Partial<Record<string, AssignRefusal>>> = {
  truck: { out_of_service: "unit_out_of_service", inactive: "unit_inactive", for_sale: "unit_for_sale" },
  trailer: { out_of_service: "unit_out_of_service", inactive: "unit_inactive", for_sale: "unit_for_sale" },
};

/**
 * Why this truck or trailer cannot be put on a load, or null when it can (an
 * archived unit is not offered at all): its status (BLOCKING_UNIT_STATUSES of
 * `kind`; absent or unknown never blocks), then its papers.
 */
export function unitRefusal(u: { expired?: unknown; status?: unknown }, kind: "truck" | "trailer" = "truck"): Refusal | null {
  const byStatus = typeof u.status === "string" ? BLOCKING_UNIT_STATUSES[kind][u.status] : undefined;
  if (byStatus) return refusal(byStatus);
  if (has(u.expired, "inspection")) return refusal("unit_inspection_expired");
  if (has(u.expired, "registration")) return refusal("unit_registration_expired");
  return null;
}

/** Why this place cannot be a new or moved stop, or null when it can (an archived place is not offered at all). */
export function placeRefusal(p: { is_banned?: boolean | null }): Refusal | null {
  return p.is_banned === true ? refusal("place_banned") : null;
}

// ── The driver's own units (QA ops, OPS-1) ──
// The assign dialog fills in the chosen driver's truck and trailer, and an
// empty one is filled by the server from the driver's own: a driver whose own
// unit the server would refuse cannot be assigned as he stands. The Planner
// says so on his row instead of "Assign here".

const UNIT_SHORT: Partial<Record<AssignRefusal, string>> = {
  unit_inspection_expired: "inspection expired",
  unit_registration_expired: "registration expired",
};

type PaperUnit = { id: string; unit_number: string; expired?: unknown; status?: unknown };

/**
 * "Can't assign: truck 1031 inspection expired": the first of the driver's
 * own truck and trailer (`truck_id`, `trailer_id`, as load_form_options sends
 * them) that unitRefusal refuses, truck first; null when neither is.
 */
export function ownUnitBlocked(d: { truck_id: string | null; trailer_id: string | null }, units: { trucks: readonly PaperUnit[]; trailers: readonly PaperUnit[] }): string | null {
  const check = (kind: "truck" | "trailer", id: string | null, list: readonly PaperUnit[]) => {
    const u = id ? list.find((x) => x.id === id) : undefined;
    const r = u ? unitRefusal(u, kind) : null;
    return u && r ? `Can't assign: ${kind} ${u.unit_number} ${UNIT_SHORT[r.code] ?? r.reason}` : null;
  };
  return check("truck", d.truck_id, units.trucks) ?? check("trailer", d.trailer_id, units.trailers);
}

// ── Decision 11: what a unit's pickers and dialogs warn about (assignment allowed) ──

/** The longest repair problem a warning quotes; longer ones end in "…". */
const PROBLEM_MAX = 60;

/**
 * "On hold", "In repair: Air leak at the left brake chamber", "Needs repair",
 * joined with " · " when several apply: what the picker option, the field's
 * warning line and the dialog say about a unit that may be assigned but should
 * be looked at. A truck on hold; an open repair (with its problem when the
 * caller may read it); a needs-repair status without an open repair. Null for
 * none. Trailers have no "on hold".
 */
export function unitWarning(u: { status?: unknown; in_repair?: boolean; repair_problem?: unknown }, kind: "truck" | "trailer" = "truck"): string | null {
  const out: string[] = [];
  if (kind === "truck" && u.status === "on_hold") out.push("On hold");
  if (u.in_repair === true) {
    const p = typeof u.repair_problem === "string" ? u.repair_problem.trim() : "";
    out.push(p === "" ? "In repair" : `In repair: ${p.length > PROBLEM_MAX ? `${p.slice(0, PROBLEM_MAX - 1).trimEnd()}…` : p}`);
  } else if (u.status === "needs_repair") out.push("Needs repair");
  return out.length ? out.join(" · ") : null;
}
