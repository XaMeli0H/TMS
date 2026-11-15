// "Add trucks from the provider": which of the provider's unmatched vehicles
// become new trucks, and which are left out and why. Pure, so the screen and
// the server action plan the same way (the action re-plans from a list it
// reads itself; it never takes one from the browser).
//
// Rules: every provider vehicle (ids deduplicated) is exactly one of: matched
// to a truck (match.ts), offered (`create`), or listed in `skipped` with a
// reason, so matched + create + skipped = the provider's vehicle count.
// Vehicles the matcher finds ambiguous are skipped with its reason (the other
// vehicle named where there is one), except a VIN shared by several provider
// vehicles (often a placeholder): such a vehicle is planned like an unmatched
// one, without a VIN (the new truck is linked by its vehicle id, which is
// unambiguous), and the row says which vehicle shares it. Unmatched vehicles
// are planned in the provider's order. The unit number is the vehicle name's unit
// (splitVehicleName); a name without one is skipped. A unit an existing
// non-archived truck has is skipped; one an earlier vehicle in the list already
// took is skipped naming that vehicle. A VIN is kept only when it is a valid
// VIN that no other provider vehicle carries; one an existing truck carries
// skips the vehicle (most likely the same truck under another link); any other
// unusable VIN just leaves the new truck without one.

import { matchTrucks, normalizeUnit, type AmbiguousVehicle, type MatchTruck } from "./match";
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
  /** The provider name of another vehicle reporting the same VIN (the truck is then added without one), or null. */
  sharedVinWith: string | null;
}

export type SkipReason =
  /** The name holds no unit number. */
  | "no_unit"
  /** A truck of the room already has the unit number. */
  | "unit_taken"
  /** A truck of the room (linked to another vehicle) already has the VIN. */
  | "vin_taken"
  /** Another provider vehicle has the same number (`other` names it). */
  | "same_unit"
  /** The matcher: more than one truck claims the vehicle. */
  | "trucks_claim"
  /** The matcher: the number and the VIN point at different trucks. */
  | "unit_vin_conflict"
  /** The provider's id does not fit trucks.external_vehicle_id. */
  | "id_too_long";

export interface SkippedVehicle {
  externalId: string;
  name: string;
  reason: SkipReason;
  /** The provider's name of the other vehicle, for same_unit; else null. */
  other: string | null;
}

export interface FleetImportPlan {
  create: PlannedTruck[];
  skipped: SkippedVehicle[];
  /** The provider's vehicles (distinct ids): matched + create + skipped. */
  vehicles: number;
  /** Of them, matched to a truck of the room. */
  matched: number;
}

/** The reason in words a person can act on. */
export function skipReasonText(s: Pick<SkippedVehicle, "reason" | "other">): string {
  const other = s.other ? ` (${s.other})` : "";
  switch (s.reason) {
    case "no_unit":
      return "No number in the name";
    case "unit_taken":
      return "Unit number already used";
    case "vin_taken":
      return "VIN already used";
    case "same_unit":
      return `Same number as another vehicle${other}`;
    case "trucks_claim":
      return "More than one truck claims this vehicle";
    case "unit_vin_conflict":
      return "Unit number and VIN point to different trucks";
    case "id_too_long":
      return "Provider vehicle id is too long";
  }
}

/** The matcher's ambiguities that skip a vehicle; a shared VIN (duplicate_vehicle_vin) does not. */
const AMBIGUITY: Record<Exclude<AmbiguousVehicle["reason"], "duplicate_vehicle_vin">, SkipReason> = {
  duplicate_vehicle_name: "same_unit",
  duplicate_truck_unit: "trucks_claim",
  unit_vin_conflict: "unit_vin_conflict",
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
  const summary = matchTrucks(trucks, list);
  // A vehicle whose only problem is a VIN another vehicle reports too is planned like an unmatched one.
  const unmatched = new Set([
    ...summary.unknownVehicles.map((v) => v.externalId),
    ...summary.ambiguous.filter((a) => a.reason === "duplicate_vehicle_vin").map((a) => a.externalId),
  ]);
  const ambiguous = new Map(
    summary.ambiguous.flatMap((a) => (a.reason === "duplicate_vehicle_vin" ? [] : [[a.externalId, AMBIGUITY[a.reason]] as const])),
  );

  /** The first other vehicle in provider order that `same` says is alike, by its name. */
  const otherName = (v: TelematicsVehicle, same: (w: TelematicsVehicle) => boolean): string | null => {
    const w = list.find((x) => x.externalId !== v.externalId && same(x));
    return w ? w.name || w.externalId : null;
  };

  const unitsTaken = new Set(trucks.map((t) => t.unit_number.trim().toUpperCase()));
  /** Unit → the provider name of the planned vehicle that took it. */
  const plannedUnits = new Map<string, string>();
  const truckVins = new Set(trucks.map((t) => vinKey(t.vin)).filter((v): v is string => v !== null));
  const vinCount = new Map<string, number>();
  for (const v of list) {
    const k = vinKey(v.vin);
    if (k) vinCount.set(k, (vinCount.get(k) ?? 0) + 1);
  }

  const create: PlannedTruck[] = [];
  const skipped: SkippedVehicle[] = [];
  const skip = (v: TelematicsVehicle, reason: SkipReason, other: string | null = null) => skipped.push({ externalId: v.externalId, name: v.name, reason, other });
  for (const v of list) {
    const reason = ambiguous.get(v.externalId);
    if (reason !== undefined) {
      const unit = normalizeUnit(v.name);
      skip(v, reason, reason === "same_unit" ? otherName(v, (w) => unit !== "" && normalizeUnit(w.name) === unit) : null);
      continue;
    }
    if (!unmatched.has(v.externalId)) continue; // matched to a truck
    if (v.externalId.length > EXTERNAL_ID_MAX) {
      skip(v, "id_too_long");
      continue;
    }
    const { unit, label } = splitVehicleName(v.name);
    if (unit === null || !UNIT_RE.test(unit)) {
      skip(v, "no_unit");
      continue;
    }
    if (unitsTaken.has(unit)) {
      skip(v, "unit_taken");
      continue;
    }
    const earlier = plannedUnits.get(unit);
    if (earlier !== undefined) {
      skip(v, "same_unit", earlier);
      continue;
    }
    const vin = vinKey(v.vin);
    if (vin !== null && truckVins.has(vin)) {
      skip(v, "vin_taken");
      continue;
    }
    plannedUnits.set(unit, v.name || v.externalId);
    const shared = vin !== null && (vinCount.get(vin) ?? 0) > 1;
    create.push({
      externalId: v.externalId,
      name: v.name,
      unit,
      vin: vin !== null && VIN_RE.test(vin) && !shared ? vin : null,
      make: text(v.make),
      model: text(v.model),
      year: yearOf(v.year),
      label,
      sharedVinWith: shared ? otherName(v, (w) => vinKey(w.vin) === vin) : null,
    });
  }
  return { create, skipped, vehicles: list.length, matched: summary.matched.length };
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
