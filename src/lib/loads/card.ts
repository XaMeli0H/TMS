// What the load card shows and offers (Task 6). Pure: the card (server) and
// its dialogs (client islands) import it. Every offer is checked against the
// same pure rules the database functions apply step for step
// (status-machine.ts, billing.ts), so the card never offers what the server
// can never accept.
import { errorMessage } from "@/lib/errors/messages";
import { formatDayTime, US_TIMEZONES } from "@/lib/format/datetime";
import type { BillingStatus, LoadStatus } from "@/types/database";
import { BILLING_TRANSITIONS } from "./billing";
import { LOAD_STATUSES } from "./model";
import { canCancel, crewProblem, isIsoInstant, nextStep, routeIsValid, statusEntry, stepBack, type MachineLoad, type Step } from "./status-machine";
import type { LoadDetail } from "./types";
import { accessLevel } from "@/lib/rights/access";
import type { ModuleAccess } from "@/lib/rights/modules";

/** What the signed-in member may do on the card: loads edit, and accounting edit (billing). */
export interface CardRights {
  edit: boolean;
  bill: boolean;
  /** The room's Accounting module is switched off: nobody can reset billing (A1-2). */
  accountingOff?: boolean;
}

/** The load as the status machine sees it, with the entry of its current status read from its history (statusEntry). */
export function machineLoad(d: LoadDetail): MachineLoad {
  const l = d.load;
  const stops = d.stops.map((s) => ({ id: s.id, stop_type: s.stop_type, arrived_at: s.arrived_at, departed_at: s.departed_at }));
  return {
    status: l.status,
    billing_status: l.billing_status,
    driver_id: l.driver_id,
    truck_id: l.truck_id,
    delivered_at: l.delivered_at,
    stops,
    entered_at: statusEntry({ status: l.status, stops }, d.events),
  };
}

export const statusLabel = (s: LoadStatus): string => LOAD_STATUSES.find((x) => x.value === s)?.label ?? s;

/** Billed or paid: the load's money, stops and crew are frozen for everyone (the server answers billing_started / charges_locked). */
export const billingLocked = (b: BillingStatus): boolean => b === "billed" || b === "paid";

export interface CardOffers {
  /** "Duplicate": a new load filled from this one (group 3, point 3). Any load, closed or imported too; only loads edit. */
  duplicate: boolean;
  /** The next step (nextStep); null when there is none. Offered only with `edit`. Never "Mark assigned" without a driver and a truck: see `assignCrew`. */
  next: Step | null;
  /**
   * A booked load without its driver or truck: the step would be "Mark
   * assigned", which the database refuses (crew_required) and which assigning
   * the crew does by itself (sync_load_assignment). The card leads with
   * "Assign crew" instead (fix round 1, ruling 1). Offered only with `edit`.
   */
  assignCrew: boolean;
  /** Why the next step cannot be taken now: the crew's problem (the button is disabled). */
  nextBlocked: "driver_inactive" | "asset_archived" | null;
  /** The route is not "a pickup first … a delivery last": the load does not move until its stops are fixed. */
  routeBroken: boolean;
  /** The status a step back leads to; null when there is none. Offered only with `edit`. */
  back: LoadStatus | null;
  /**
   * Why a step back is refused although the load has moved: billing has
   * started, or (a delivered load) its crew can no longer haul it — a
   * terminated or archived driver, an archived unit (fix round 2, ruling 1).
   * Shown as a line on the crew section and in the status dialog.
   */
  backRefusal: "billing_started" | "driver_inactive" | "asset_archived" | null;
  /** Billing targets (BILLING_TRANSITIONS of the current one), only with `bill` on a delivered load. */
  billing: readonly BillingStatus[];
  /** The status dialog has something to offer (the "Update status" button). */
  status: boolean;
  cancel: boolean;
  edit: boolean;
  /** Assign or change the crew: not on a cancelled load, nor while billed or paid. */
  assign: boolean;
}

/**
 * What a user can do when a delivered load cannot step back because of its
 * crew (fix round 2, ruling 1): make that crew usable again, or change the
 * crew — a crew change on a delivered load stays allowed (review 3, ruling 2).
 * Null for any other code. A refusal from the database in a race reads the
 * same (back_asset_archived, back_driver_inactive in messages.ts).
 */
export function backCrewHint(code: string | null): string | null {
  if (code === "asset_archived") return "Restore the archived truck or trailer, or change the crew, before stepping back.";
  if (code === "driver_inactive") return "Make the driver active again, or change the driver, before stepping back.";
  return null;
}

/**
 * Why the step back is refused, in words (A1-2): billing has started reads
 * "Reset billing to change it." for someone who can reset it (the billing
 * controls show), the one switched-off sentence while the room's Accounting
 * is off (nobody can reset it), else "Ask accounting …"; a crew refusal
 * with its way out (backCrewHint).
 */
export function backRefusalMessage(code: string, who: { canResetBilling: boolean; accountingOff: boolean }): string {
  if (code === "billing_started") {
    if (who.accountingOff) return errorMessage("billing_switched_off_locked");
    return errorMessage(who.canResetBilling ? "billing_started_can_reset" : "billing_started");
  }
  return [errorMessage(code), backCrewHint(code)].filter(Boolean).join(" ");
}

/**
 * The one muted billing line under the charges (A1-2), or null:
 *  - the room's Accounting is off and billing has started: nobody can reset
 *    it, so one sentence for everyone ("… Turn Accounting back on …");
 *  - billed or paid: the lock line;
 *  - a delivered load, Accounting off, for someone who would bill: "Billing is switched off …";
 *  - a delivered load, Accounting on, for someone who cannot bill: accounting takes it from here.
 */
export function billingNote(
  l: { status: LoadStatus; billing_status: BillingStatus },
  can: { bill: boolean; billingOff?: boolean; accountingOff?: boolean },
): string | null {
  if (l.status !== "delivered" && l.billing_status === "not_ready") return null;
  if (can.accountingOff && l.billing_status !== "not_ready") return errorMessage("billing_switched_off_locked");
  if (l.billing_status === "paid") return "Paid: charges, stops and crew are locked.";
  // Billed is undone only by voiding the invoice (Phase 5): who can do it reads how; the Billing section offers Void.
  if (l.billing_status === "billed") return can.bill ? "Billed: charges, stops and crew are locked. Void the invoice to change them." : "Billed: charges, stops and crew are locked until accounting voids the invoice.";
  if (l.status !== "delivered") return null;
  if (can.accountingOff) return !can.bill && can.billingOff ? "Billing is switched off for this company." : null;
  return can.bill ? null : "Delivered. Accounting handles billing from here.";
}

/**
 * The sentence of a time refusal on the step's time field (A1-1):
 * time_before_previous names its limit (`limit`, an ISO instant the server
 * returned) in the card's day-time format and in `zone`, the zone of the
 * field; without one, the plain sentence. Undefined without a code.
 */
export function stepTimeMessage(code: string | undefined, limit: string | null | undefined, zone: string): string | undefined {
  if (code === undefined) return undefined;
  if (code === "time_before_previous" && isIsoInstant(limit)) return `This time is earlier than the previous step (${formatDayTime(limit, zone)}).`;
  return errorMessage(code);
}

/** An imported load is closed history (migration 0031): the card offers no step, edit, crew or billing. */
export const isImported = (l: { imported_at?: string | null }): boolean => typeof l.imported_at === "string" && l.imported_at !== "";

/** 0044: whether the actual miles may be typed: not on imported history, not on a cancelled load (guard_load_row refuses it). */
export const actualMilesEditable = (l: { imported_at?: string | null; status: LoadStatus }): boolean => !isImported(l) && l.status !== "cancelled";

/** The card's line on an imported load: where it came from, and that it is history only. */
export function importedNote(l: { legacy_load_number?: string | null }): string {
  const was = l.legacy_load_number ? ` as ${l.legacy_load_number}` : "";
  return `Imported from your previous system${was}. History only: it counts in reports, and is not billed, paid or dispatched in TMS.`;
}

const NO_OFFERS: CardOffers = { duplicate: false, next: null, assignCrew: false, nextBlocked: null, routeBroken: false, back: null, backRefusal: null, billing: [], status: false, cancel: false, edit: false, assign: false };

/** Everything the card offers to a member with `can`. Without `edit` and `bill` nothing is offered; on imported history nothing either. */
export function cardOffers(d: LoadDetail, can: CardRights): CardOffers {
  const l = d.load;
  if (isImported(l)) return { ...NO_OFFERS, duplicate: can.edit };
  const m = machineLoad(d);
  const candidate = can.edit ? nextStep(m) : null;
  const assignCrew = candidate?.action === "assign" && (l.driver_id === null || l.truck_id === null);
  const step = assignCrew ? null : candidate;
  const b = can.edit ? stepBack(m, l) : null;
  const billing = can.bill && l.status === "delivered" ? BILLING_TRANSITIONS[l.billing_status] : [];
  const back = b && b.ok ? b.to : null;
  return {
    duplicate: can.edit,
    next: step,
    assignCrew,
    nextBlocked: step ? crewProblem(l) : null,
    routeBroken: l.status !== "delivered" && l.status !== "cancelled" && !routeIsValid(d.stops),
    back,
    backRefusal: b && !b.ok && b.code !== "no_previous_step" ? b.code : null,
    billing,
    status: step !== null || assignCrew || back !== null || billing.length > 0,
    cancel: can.edit && canCancel(l.status),
    // Billed or paid: everything but the notes is frozen; the lock line says why (fix round 1, ruling 5).
    edit: can.edit && l.status !== "cancelled" && !billingLocked(l.billing_status),
    assign: can.edit && l.status !== "cancelled" && !billingLocked(l.billing_status),
  };
}

/** The place zone of `stopId`, or of the first stop for "first"; null when there is no such stop. */
function stopZone(stops: LoadDetail["stops"], stopId: string | "first"): string | null {
  const stop = stopId === "first" ? stops[0] : stops.find((s) => s.id === stopId);
  return stop?.place_timezone ?? null;
}

/**
 * The zone a step's time is entered in: the place of the stop it acts on; the
 * first stop for "Mark assigned" and "Start trip"; else the room's. The
 * history shows each event in the same zone (`eventZone`).
 */
export function stepZone(d: LoadDetail, step: Step, roomTz: string): string {
  return stopZone(d.stops, step.stopId ?? "first") ?? d.load.current_stop_tz ?? roomTz;
}

/**
 * The zone a history line is shown in, by the rule of `stepZone` (fix round 1,
 * ruling 6): an event at a stop in that stop's zone; "Assigned" and the start
 * of the trip, which carry no stop, in the first stop's zone where they were
 * entered; everything else (creation, steps back without a stop, cancel,
 * billing) in `roomTz` — on the card, the reader's display zone
 * (SessionContext.displayTimezone: an event time, not a stop time).
 */
export function eventZone(
  stops: LoadDetail["stops"],
  e: { field: string; from_status: string | null; to_status: string; stop_id: string | null; note: string | null },
  roomTz: string,
): string {
  if (e.stop_id) return stopZone(stops, e.stop_id) ?? roomTz;
  const forward = e.field === "status" && !isStepBack(e);
  const assigned = forward && e.to_status === "assigned" && (e.from_status === null || e.from_status === "booked");
  const started = forward && e.to_status === "en_route_to_shipper" && e.from_status === "assigned";
  return (assigned || started ? stopZone(stops, "first") : null) ?? roomTz;
}

/** "Pacific time" for America/Los_Angeles; the zone's generic English name otherwise; the IANA name as a last resort. */
export function zoneLabel(tz: string): string {
  const known = US_TIMEZONES.find((z) => z.value === tz);
  if (known) return `${known.label} time`;
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longGeneric" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value;
    if (name) return name.replace(/ Time$/, " time");
  } catch {
    // fall through
  }
  return tz;
}

/** A recorded time is worth showing when it is more than this after the time the step happened. */
export const RECORDED_LATE_MS = 5 * 60_000;

export const isRecordedLate = (occurredAt: string, recordedAt: string): boolean => Date.parse(recordedAt) - Date.parse(occurredAt) > RECORDED_LATE_MS;

/**
 * Whether a status event is a step back. Not from the order of the statuses:
 * departing one pickup for the next goes from "Loaded" to "En route to
 * shipper", forward. A step back is the only status change other than a
 * cancel that carries a note (step_back_load requires one; advance_load
 * writes none).
 */
export function isStepBack(e: { field: string; to_status: string; note: string | null }): boolean {
  return e.field === "status" && e.to_status !== "cancelled" && e.note !== null;
}

/** The room's Accounting module is switched off (A1-2): nobody in the room can bill or reset billing. */
export function accountingSwitchedOff(s: { organization: { enabled_modules: readonly string[] } | null }): boolean {
  return s.organization !== null && !s.organization.enabled_modules.includes("accounting");
}

/**
 * Billing is switched off for the room (the Accounting module is not enabled)
 * while this session would otherwise bill: a platform administrator, or an
 * active member with accounting edit (owner and admin edit included). The
 * card then says so on a delivered load instead of showing nothing (only
 * when `can.bill` is false). A platform administrator meets the line once
 * `hasModuleAccess` makes a switched-off module unavailable to them too (stream
 * W1b); before that their `can.bill` stays true and they see the billing
 * controls instead.
 */
export function billingSwitchedOff(s: {
  isPlatformAdmin: boolean;
  organization: { enabled_modules: readonly string[] } | null;
  member: { is_owner: boolean; is_active: boolean; module_access: ModuleAccess } | null;
}): boolean {
  if (!s.organization || s.organization.enabled_modules.includes("accounting")) return false;
  if (s.isPlatformAdmin) return true;
  return s.member !== null && accessLevel(s.member, ["accounting"], "accounting") === "edit";
}
