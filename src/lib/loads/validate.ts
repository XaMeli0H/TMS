// The shape of a load as a person saves it (spec 5.6: at least one pickup and
// one delivery). Field errors are codes keyed like the form: "stops",
// "stops.<i>.<field>", "charges", "charges.<i>.amount". save_load() re-checks
// the stop shape in SQL (stops_invalid); the loads table checks the ranges.
import type { ChargeKind, LoadType, StopType } from "@/types/database";
import { MAX_CHARGES, MAX_STOPS } from "./model";
import { isIsoInstant } from "./status-machine";

export interface StopInput {
  id: string | null;
  stop_type: StopType;
  place_id: string;
  /** ISO instant (read from the place's zone by parseLoadForm). */
  appointment_start: string;
  appointment_end: string | null;
  /** First come, first served (0046): the window is opening hours, not an appointment. */
  fcfs: boolean;
  reference: string | null;
  notes: string | null;
}

export interface ChargeInput {
  id: string | null;
  kind: ChargeKind;
  amount_cents: number;
  description: string | null;
}

export interface LoadInput {
  customer_id: string;
  customer_ref: string | null;
  load_type: LoadType;
  dispatcher_member_id: string | null;
  sales_rep_member_id: string | null;
  driver_id: string | null;
  /** The team's second driver (0042). */
  co_driver_id: string | null;
  truck_id: string | null;
  trailer_id: string | null;
  commodity: string | null;
  weight_lb: number | null;
  loaded_mi: number | null;
  empty_mi: number | null;
  notes: string | null;
  stops: StopInput[];
  charges: ChargeInput[];
}

/** One charge is at most $10,000,000.00, so MAX_CHARGES of them always sum to a safe integer. */
export const MAX_CHARGE_CENTS = 1_000_000_000;

/** Text limits of the loads, load_stops and load_charges tables. */
export const TEXT_LIMITS = { customer_ref: 100, commodity: 200, notes: 2000, reference: 100, stop_notes: 2000, description: 200 } as const;

const tooLong = (v: string | null, max: number) => v !== null && v.length > max;

/** Milliseconds of an ISO instant with Z or an offset; null otherwise (a string without one would be read in the server's zone). */
function instant(v: string): number | null {
  if (!isIsoInstant(v)) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
}

/**
 * The crew pair of a load: a co-driver needs a driver and is someone else
 * (loads_co_driver_distinct and loads_co_driver_needs_driver in 0042).
 */
export function validateCrew(i: { driverId: string | null; coDriverId: string | null }): Record<string, string> {
  if (!i.coDriverId) return {};
  if (i.driverId === null) return { co_driver_id: "co_driver_needs_driver" };
  return i.coDriverId === i.driverId ? { co_driver_id: "co_driver_same" } : {};
}

/** Field error codes of `i`; {} when it can be saved. */
export function validateLoadInput(i: LoadInput): Record<string, string> {
  const e: Record<string, string> = { ...validateCrew({ driverId: i.driver_id, coDriverId: i.co_driver_id }) };

  if (!i.customer_id) e.customer_id = "required";
  if (tooLong(i.customer_ref, TEXT_LIMITS.customer_ref)) e.customer_ref = "too_long";
  if (tooLong(i.commodity, TEXT_LIMITS.commodity)) e.commodity = "too_long";
  if (tooLong(i.notes, TEXT_LIMITS.notes)) e.notes = "too_long";
  if (i.weight_lb !== null) {
    if (!Number.isInteger(i.weight_lb)) e.weight_lb = "invalid";
    else if (i.weight_lb < 0 || i.weight_lb > 100000) e.weight_lb = "out_of_range";
  }
  for (const k of ["loaded_mi", "empty_mi"] as const) {
    const v = i[k];
    if (v === null) continue;
    if (!Number.isFinite(v)) e[k] = "invalid";
    else if (v < 0 || v > 10000) e[k] = "out_of_range";
  }

  // Stops: their count and shape first; per-stop fields only when the list itself is readable.
  const stops = i.stops;
  if (stops.length > MAX_STOPS) e.stops = "too_many_stops";
  else if (!stops.some((s) => s.stop_type === "pickup")) e.stops = "pickup_required";
  else if (!stops.some((s) => s.stop_type === "delivery")) e.stops = "delivery_required";
  else {
    if (stops[0].stop_type !== "pickup") e["stops.0.stop_type"] = "first_stop_pickup";
    if (stops[stops.length - 1].stop_type !== "delivery") e[`stops.${stops.length - 1}.stop_type`] = "last_stop_delivery";
    let latestStart: number | null = null;
    stops.forEach((s, n) => {
      const k = `stops.${n}`;
      if (!s.place_id) e[`${k}.place_id`] = "required";
      if (tooLong(s.reference, TEXT_LIMITS.reference)) e[`${k}.reference`] = "too_long";
      if (tooLong(s.notes, TEXT_LIMITS.stop_notes)) e[`${k}.notes`] = "too_long";
      const start = s.appointment_start ? instant(s.appointment_start) : null;
      if (!s.appointment_start) e[`${k}.appointment_start`] = "required";
      else if (start === null) e[`${k}.appointment_start`] = "invalid";
      if (s.appointment_end !== null) {
        const end = instant(s.appointment_end);
        if (end === null) e[`${k}.appointment_end`] = "invalid";
        else if (start !== null && end < start) e[`${k}.appointment_end`] = "window_end_before_start";
      }
      // In time order: no stop starts before one listed earlier (equal is fine).
      if (start !== null) {
        if (latestStart !== null && start < latestStart) e[`${k}.appointment_start`] = "stops_out_of_order";
        latestStart = latestStart === null ? start : Math.max(latestStart, start);
      }
    });
  }

  if (i.charges.length > MAX_CHARGES) e.charges = "too_many_charges";
  else {
    i.charges.forEach((c, n) => {
      if (!Number.isSafeInteger(c.amount_cents) || c.amount_cents < 0) e[`charges.${n}.amount`] = "invalid_money";
      else if (c.amount_cents > MAX_CHARGE_CENTS) e[`charges.${n}.amount`] = "out_of_range";
      if (tooLong(c.description, TEXT_LIMITS.description)) e[`charges.${n}.description`] = "too_long";
    });
  }
  return e;
}
