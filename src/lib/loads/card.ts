// What the load card shows and offers (Task 6). Pure: the card (server) and
// its dialogs (client islands) import it. Every offer is checked against the
// same pure rules the database functions apply step for step
// (status-machine.ts, billing.ts), so the card never offers what the server
// can never accept.
import { US_TIMEZONES } from "@/lib/format/datetime";
import type { BillingStatus, LoadStatus } from "@/types/database";
import { BILLING_TRANSITIONS } from "./billing";
import { LOAD_STATUSES } from "./model";
import { canCancel, crewProblem, nextStep, routeIsValid, stepBack, type MachineLoad, type Step } from "./status-machine";
import type { LoadDetail } from "./types";

/** What the signed-in member may do on the card: loads edit, and accounting edit (billing). */
export interface CardRights {
  edit: boolean;
  bill: boolean;
}

/** The load as the status machine sees it. */
export function machineLoad(d: LoadDetail): MachineLoad {
  const l = d.load;
  return {
    status: l.status,
    billing_status: l.billing_status,
    driver_id: l.driver_id,
    truck_id: l.truck_id,
    delivered_at: l.delivered_at,
    stops: d.stops.map((s) => ({ id: s.id, stop_type: s.stop_type, arrived_at: s.arrived_at, departed_at: s.departed_at })),
  };
}

export const statusLabel = (s: LoadStatus | BillingStatus | string): string => LOAD_STATUSES.find((x) => x.value === s)?.label ?? s;

/** Billed or paid: the load's money, stops and crew are frozen for everyone (the server answers billing_started / charges_locked). */
export const billingLocked = (b: BillingStatus): boolean => b === "billed" || b === "paid";

export interface CardOffers {
  /** The next step (nextStep); null when there is none. Offered only with `edit`. */
  next: Step | null;
  /** Why the next step cannot be taken now: the crew's problem (the button is disabled). */
  nextBlocked: "driver_inactive" | "asset_archived" | null;
  /** The route is not "a pickup first … a delivery last": the load does not move until its stops are fixed. */
  routeBroken: boolean;
  /** The status a step back leads to; null when there is none. Offered only with `edit`. */
  back: LoadStatus | null;
  /** Why a step back is refused although the load has moved (billing has started); shown as a line in the status dialog. */
  backRefusal: "billing_started" | null;
  /** Billing targets (BILLING_TRANSITIONS of the current one), only with `bill` on a delivered load. */
  billing: readonly BillingStatus[];
  /** The status dialog has something to offer (the "Update status" button). */
  status: boolean;
  cancel: boolean;
  edit: boolean;
  /** Assign or change the crew: not on a cancelled load, nor while billed or paid. */
  assign: boolean;
}

/** Everything the card offers to a member with `can`. Without `edit` and `bill` nothing is offered. */
export function cardOffers(d: LoadDetail, can: CardRights): CardOffers {
  const l = d.load;
  const m = machineLoad(d);
  const step = can.edit ? nextStep(m) : null;
  const b = can.edit ? stepBack(m) : null;
  const billing = can.bill && l.status === "delivered" ? BILLING_TRANSITIONS[l.billing_status] : [];
  const back = b && b.ok ? b.to : null;
  return {
    next: step,
    nextBlocked: step ? crewProblem(l) : null,
    routeBroken: l.status !== "delivered" && l.status !== "cancelled" && !routeIsValid(d.stops),
    back,
    backRefusal: b && !b.ok && b.code === "billing_started" ? "billing_started" : null,
    billing,
    status: step !== null || back !== null || billing.length > 0,
    cancel: can.edit && canCancel(l.status),
    edit: can.edit && l.status !== "cancelled",
    assign: can.edit && l.status !== "cancelled" && !billingLocked(l.billing_status),
  };
}

/** The zone a step's time is entered in: the place of the stop it acts on; the first stop for "Mark assigned" and "Start trip"; else the room's. */
export function stepZone(d: LoadDetail, step: Step, roomTz: string): string {
  const stop = step.stopId ? d.stops.find((s) => s.id === step.stopId) : d.stops[0];
  return stop?.place_timezone ?? d.load.current_stop_tz ?? roomTz;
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
