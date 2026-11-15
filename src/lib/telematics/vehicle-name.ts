// Reading a provider's free-text vehicle name ("024 - 8530 Rafael", "Dmytro 074")
// as a unit number plus a leftover label. Fleets put the unit, a driver's name
// and sometimes a second number in one field, in no fixed order.
//
// Rule: the first run of letters and digits that contains a digit is the unit
// number; everything else, in its original order, is the label. A name without
// a digit has no unit number: guessing one would link the wrong truck.

/** Longest unit number the trucks table accepts. */
const UNIT_MAX = 20;

export interface VehicleNameParts {
  /** Upper-case unit number, or null when the name holds no digit. */
  unit: string | null;
  /** The rest of the name with single spaces, or null when nothing is left. */
  label: string | null;
}

export function splitVehicleName(name: unknown): VehicleNameParts {
  if (typeof name !== "string") return { unit: null, label: null };
  const tokens = name.split(/[^\p{L}\p{N}]+/u).filter((t) => t !== "");
  const at = tokens.findIndex((t) => /\d/.test(t) && /^[A-Za-z0-9]+$/.test(t) && t.length <= UNIT_MAX);
  const rest = at === -1 ? tokens : [...tokens.slice(0, at), ...tokens.slice(at + 1)];
  return { unit: at === -1 ? null : tokens[at].toUpperCase(), label: rest.length > 0 ? rest.join(" ") : null };
}
