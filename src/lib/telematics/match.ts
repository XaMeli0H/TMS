// Linking the room's trucks to the provider's vehicles.
//
// Order: (1) a truck's stored `external_vehicle_id` equal to a vehicle id;
// (2) among the rest, the vehicle name read as a unit number, unless both
// sides carry a VIN and the VINs differ; (3) the VIN, unless another vehicle
// carries it too.
// Anything that could point two ways is reported as ambiguous and matches
// nothing: a wrong link would put one truck's position on another, which is
// worse than no position. A truck with a stored id is never re-matched by
// unit or VIN; only an admin changes that link.

import type { TelematicsVehicle } from "./types";

/** A non-archived truck of the room, as much of it as matching needs. */
export interface MatchTruck {
  id: string;
  unit_number: string;
  vin: string | null;
  external_vehicle_id: string | null;
}

export type MatchVia = "external_id" | "unit_number" | "vin";

export interface TruckMatch {
  truckId: string;
  externalId: string;
  via: MatchVia;
}

/**
 * - `duplicate_vehicle_name`: two provider vehicles carry the name of this unit.
 * - `duplicate_truck_unit`: more than one truck claims the vehicle (the same unit
 *   number, or the same stored vehicle id).
 * - `unit_vin_conflict`: the name and the VIN point at different trucks, the
 *   name matches a truck whose VIN differs from the vehicle's, or two vehicles
 *   (one by unit, one by VIN) point at the same truck.
 * - `duplicate_vehicle_vin`: another provider vehicle carries the same VIN; such
 *   a vehicle is matched neither by unit nor by VIN. `truckIds` holds the trucks
 *   its unit or VIN would point at, and may be empty.
 */
export interface AmbiguousVehicle {
  externalId: string;
  name: string;
  reason: "duplicate_vehicle_name" | "duplicate_truck_unit" | "unit_vin_conflict" | "duplicate_vehicle_vin";
  truckIds: string[];
}

export interface MatchSummary {
  matched: TruckMatch[];
  ambiguous: AmbiguousVehicle[];
  unknownVehicles: TelematicsVehicle[];
  trucksWithoutVehicle: { truckId: string; unit: string }[];
}

const PREFIX = /^(?:(?:TRUCK|UNIT)(?![A-Z])|#)\s*/;

/**
 * "Unit 10-41" → "10-41": trim, uppercase, strip a leading TRUCK, UNIT or number
 * sign (repeatedly, so "truck, number sign, 1041" → "1041"), collapse spaces.
 */
export function normalizeUnit(name: string): string {
  let s = name.trim().toUpperCase();
  for (let prev = ""; prev !== s; ) {
    prev = s;
    s = s.replace(PREFIX, "");
  }
  return s.replace(/\s+/g, " ").trim();
}

function vinKey(vin: string | null): string | null {
  const v = vin?.trim().toUpperCase() ?? "";
  return v === "" ? null : v;
}

/** A stored vehicle id, or null when it is absent or blank. */
function storedId(t: MatchTruck): string | null {
  return t.external_vehicle_id && t.external_vehicle_id.trim() !== "" ? t.external_vehicle_id : null;
}

const COLLATOR = new Intl.Collator("en", { numeric: true });

/** Natural order ("999" before "1041"), code-point order as the tie-break so the result is total. */
function compare(a: string, b: string): number {
  return COLLATOR.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

function group<T>(items: readonly T[], key: (t: T) => string | null): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    if (k === null) continue;
    const list = out.get(k);
    if (list) list.push(it);
    else out.set(k, [it]);
  }
  return out;
}

export function matchTrucks(trucks: readonly MatchTruck[], allVehicles: readonly TelematicsVehicle[]): MatchSummary {
  // A provider list that repeats an id would yield duplicate rows: keep the first.
  const seen = new Set<string>();
  const vehicles = allVehicles.filter((v) => !seen.has(v.externalId) && seen.add(v.externalId));

  const unitOf = new Map(trucks.map((t) => [t.id, t.unit_number]));
  const matched: TruckMatch[] = [];
  const ambiguous: AmbiguousVehicle[] = [];
  const unknownVehicles: TelematicsVehicle[] = [];

  const ambiguousAs = (v: TelematicsVehicle, reason: AmbiguousVehicle["reason"], ts: readonly MatchTruck[]) => {
    const truckIds = [...new Set(ts.map((t) => t.id))].sort(compare);
    ambiguous.push({ externalId: v.externalId, name: v.name, reason, truckIds });
  };

  // (1) Stored vehicle ids.
  const byStored = group(trucks, storedId);
  const rest: TelematicsVehicle[] = [];
  for (const v of vehicles) {
    const owners = byStored.get(v.externalId);
    if (!owners) rest.push(v);
    else if (owners.length === 1) matched.push({ truckId: owners[0].id, externalId: v.externalId, via: "external_id" });
    else ambiguousAs(v, "duplicate_truck_unit", owners);
  }

  // (2) and (3) only among trucks without a stored id.
  const free = trucks.filter((t) => storedId(t) === null);
  const byUnit = group(free, (t) => normalizeUnit(t.unit_number) || null);
  const byVin = group(free, (t) => vinKey(t.vin));
  const namesInUse = group(rest, (v) => normalizeUnit(v.name) || null);
  // Counted over the whole provider list: one physical VIN on two vehicles is broken data.
  const vinsInUse = group(vehicles, (v) => vinKey(v.vin));

  const claims = new Map<string, { v: TelematicsVehicle; via: MatchVia }[]>();
  const claim = (t: MatchTruck, v: TelematicsVehicle, via: MatchVia) => {
    const list = claims.get(t.id);
    if (list) list.push({ v, via });
    else claims.set(t.id, [{ v, via }]);
  };

  for (const v of rest) {
    const unit = normalizeUnit(v.name);
    const unitTrucks = unit ? (byUnit.get(unit) ?? []) : [];
    const vin = vinKey(v.vin);
    const vinTrucks = vin ? (byVin.get(vin) ?? []) : [];

    if (vin && (vinsInUse.get(vin)?.length ?? 0) > 1) {
      // Matched neither by VIN nor by unit: the provider's data for this VIN is broken.
      ambiguousAs(v, "duplicate_vehicle_vin", [...unitTrucks, ...vinTrucks]);
    } else if (unitTrucks.length > 0) {
      const truckVin = vinKey(unitTrucks[0].vin);
      if ((namesInUse.get(unit)?.length ?? 0) > 1) ambiguousAs(v, "duplicate_vehicle_name", [...unitTrucks, ...vinTrucks]);
      else if (unitTrucks.length > 1) ambiguousAs(v, "duplicate_truck_unit", [...unitTrucks, ...vinTrucks]);
      else if (vinTrucks.some((t) => t.id !== unitTrucks[0].id)) ambiguousAs(v, "unit_vin_conflict", [...unitTrucks, ...vinTrucks]);
      // Both VINs present and different: another physical truck under a reused or renamed unit.
      else if (vin && truckVin && vin !== truckVin) ambiguousAs(v, "unit_vin_conflict", unitTrucks);
      else claim(unitTrucks[0], v, "unit_number");
    } else if (vinTrucks.length === 1) {
      claim(vinTrucks[0], v, "vin");
    } else {
      // No truck by unit, and no single truck by VIN (two trucks sharing a VIN is bad data, not a guess to make).
      unknownVehicles.push(v);
    }
  }

  // Two vehicles claiming one truck: neither wins.
  for (const [truckId, list] of claims) {
    if (list.length === 1) {
      matched.push({ truckId, externalId: list[0].v.externalId, via: list[0].via });
    } else {
      for (const { v } of list) ambiguous.push({ externalId: v.externalId, name: v.name, reason: "unit_vin_conflict", truckIds: [truckId] });
    }
  }

  const linked = new Set(matched.map((m) => m.truckId));
  const trucksWithoutVehicle = trucks
    .filter((t) => !linked.has(t.id))
    .map((t) => ({ truckId: t.id, unit: t.unit_number }))
    .sort((a, b) => compare(a.unit, b.unit) || compare(a.truckId, b.truckId));

  matched.sort(
    (a, b) => compare(unitOf.get(a.truckId) ?? "", unitOf.get(b.truckId) ?? "") || compare(a.externalId, b.externalId),
  );
  ambiguous.sort((a, b) => compare(a.externalId, b.externalId));
  unknownVehicles.sort((a, b) => compare(a.externalId, b.externalId));

  return { matched, ambiguous, unknownVehicles, trucksWithoutVehicle };
}
