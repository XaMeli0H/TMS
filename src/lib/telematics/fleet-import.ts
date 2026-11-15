// "Add trucks from the provider": which of the provider's unmatched vehicles
// become new trucks, and which are left out and why. Pure, so the screen and
// the server action plan the same way (the action re-plans from a list it
// reads itself; it never takes one from the browser).
//
// Rules: only vehicles that match no truck and are not ambiguous (match.ts)
// are planned, in the provider's order. The unit number is the vehicle name's
// unit (splitVehicleName); a name without one is skipped. A unit an existing
// non-archived truck has, or one an earlier vehicle in the list already took,
// is skipped. A VIN is kept only when it is a valid VIN that no other provider
// vehicle carries; one an existing truck carries skips the vehicle (that is
// most likely the same truck under another link); any other unusable VIN just
// leaves the new truck without one.

import { matchTrucks, type MatchTruck } from "./match";
import type { TelematicsVehicle } from "./types";
import { splitVehicleName } from "./vehicle-name";

/** The trucks table's checks (migration 0002). */
const UNIT_RE = /^[A-Z0-9-]{1,20}$/;
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
const TEXT_MAX = 60;
const NOTES_MAX = 2000;
const YEAR_MIN = 1980;
const YEAR_MAX = 2100;
/** trucks.external_vehicle_id is at most 64 characters. */
const EXTERNAL_ID_MAX = 64;

export interface PlannedTruck {
  externalId: string;
  /** The provider's full name of the vehicle. */
  name: string;
  unit: string;
  vin: string | null;
  make: string | null;
  model: string | null;
  year: number | null;
  /** The name without its unit number, or null. */
  label: string | null;
}

export type SkipReason = "no_unit" | "unit_taken" | "vin_taken";

export interface SkippedVehicle {
  externalId: string;
  name: string;
  reason: SkipReason;
}

export interface FleetImportPlan {
  create: PlannedTruck[];
  skipped: SkippedVehicle[];
}

export const SKIP_REASON_TEXT: Record<SkipReason, string> = {
  no_unit: "No number in the name",
  unit_taken: "Unit number already used",
  vin_taken: "VIN already used",
};

function vinKey(vin: string | null | undefined): string | null {
  const v = vin?.trim().toUpperCase() ?? "";
  return v === "" ? null : v;
}

function text(v: string | null | undefined): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  return s === "" ? null : s.slice(0, TEXT_MAX).trim();
}

function yearOf(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= YEAR_MIN && v <= YEAR_MAX ? v : null;
}

/** The new truck's notes: where it came from, within the column's limit. */
export function importNotes(name: string): string {
  return `Provider name: ${name}`.slice(0, NOTES_MAX);
}

/**
 * The plan for the room's non-archived `trucks` and the provider's `vehicles`
 * (in the provider's order). Stable: the same input gives the same plan, and
 * both lists keep the provider's order.
 */
export function planFleetImport(vehicles: readonly TelematicsVehicle[], trucks: readonly MatchTruck[]): FleetImportPlan {
  const seen = new Set<string>();
  const list = vehicles.filter((v) => !seen.has(v.externalId) && seen.add(v.externalId));
  const unmatched = new Set(matchTrucks(trucks, list).unknownVehicles.map((v) => v.externalId));

  const unitsTaken = new Set(trucks.map((t) => t.unit_number.trim().toUpperCase()));
  const truckVins = new Set(trucks.map((t) => vinKey(t.vin)).filter((v): v is string => v !== null));
  const vinCount = new Map<string, number>();
  for (const v of list) {
    const k = vinKey(v.vin);
    if (k) vinCount.set(k, (vinCount.get(k) ?? 0) + 1);
  }

  const create: PlannedTruck[] = [];
  const skipped: SkippedVehicle[] = [];
  for (const v of list) {
    if (!unmatched.has(v.externalId) || v.externalId.length > EXTERNAL_ID_MAX) continue;
    const { unit, label } = splitVehicleName(v.name);
    if (unit === null || !UNIT_RE.test(unit)) {
      skipped.push({ externalId: v.externalId, name: v.name, reason: "no_unit" });
      continue;
    }
    if (unitsTaken.has(unit)) {
      skipped.push({ externalId: v.externalId, name: v.name, reason: "unit_taken" });
      continue;
    }
    const vin = vinKey(v.vin);
    if (vin !== null && truckVins.has(vin)) {
      skipped.push({ externalId: v.externalId, name: v.name, reason: "vin_taken" });
      continue;
    }
    unitsTaken.add(unit);
    create.push({
      externalId: v.externalId,
      name: v.name,
      unit,
      vin: vin !== null && VIN_RE.test(vin) && vinCount.get(vin) === 1 ? vin : null,
      make: text(v.make),
      model: text(v.model),
      year: yearOf(v.year),
      label,
    });
  }
  return { create, skipped };
}

/** The columns of the truck a planned row becomes (status active, ownership the table's default). */
export function plannedTruckValues(p: PlannedTruck): Record<string, string | number | null> {
  return {
    unit_number: p.unit,
    status: "active",
    vin: p.vin,
    make: p.make,
    model: p.model,
    year: p.year,
    external_vehicle_id: p.externalId,
    notes: importNotes(p.name),
  };
}
