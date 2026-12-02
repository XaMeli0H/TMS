// The time zone of a place from its state (spec 10а.1). Pure: used by the
// place form, the seed and the loads form.
//
// A state split between two zones gets the zone of most of its people and
// freight; the form lets the user pick the other one (El Paso, TX is Mountain).

const ET = "America/New_York";
const CT = "America/Chicago";
const MT = "America/Denver";
const AZ = "America/Phoenix";
const PT = "America/Los_Angeles";
const AK = "America/Anchorage";
const HI = "Pacific/Honolulu";

/** Every state and DC; each value is one of US_TIMEZONES. Two-zone states are marked with their other zone. */
const STATE_TZ: Record<string, string> = {
  AL: CT,
  AK: AK, // the western Aleutians are Hawaii-Aleutian
  AZ: AZ, // the Navajo Nation keeps daylight time (Mountain)
  AR: CT,
  CA: PT,
  CO: MT,
  CT: ET,
  DE: ET,
  DC: ET,
  FL: ET, // the Panhandle west of the Apalachicola is Central
  GA: ET,
  HI: HI,
  ID: MT, // the northern Panhandle is Pacific
  IL: CT,
  IN: ET, // the Chicago and Evansville corners are Central
  IA: CT,
  KS: CT, // four western counties are Mountain
  KY: ET, // the western half is Central
  LA: CT,
  ME: ET,
  MD: ET,
  MA: ET,
  MI: ET, // four Upper Peninsula counties are Central
  MN: CT,
  MS: CT,
  MO: CT,
  MT: MT,
  NE: CT, // the western Panhandle is Mountain
  NV: PT, // West Wendover is Mountain
  NH: ET,
  NJ: ET,
  NM: MT,
  NY: ET,
  NC: ET,
  ND: CT, // the southwest is Mountain
  OH: ET,
  OK: CT,
  OR: PT, // most of Malheur County is Mountain
  PA: ET,
  RI: ET,
  SC: ET,
  SD: CT, // west of the Missouri is Mountain
  TN: CT, // East Tennessee is Eastern
  TX: CT, // El Paso and Hudspeth counties are Mountain
  UT: MT,
  VT: ET,
  VA: ET,
  WA: PT,
  WV: ET,
  WI: CT,
  WY: MT,
};

/** "IL" → "America/Chicago"; case and surrounding spaces ignored; an unknown code → null. */
export function timezoneForState(state: string): string | null {
  const code = state.trim().toUpperCase();
  return Object.hasOwn(STATE_TZ, code) ? STATE_TZ[code] : null;
}

/** States with places in a second zone (the notes in STATE_TZ): the form offers to change a place's zone there. */
export const TWO_ZONE_STATES: ReadonlySet<string> = new Set(["AK", "AZ", "FL", "ID", "IN", "KS", "KY", "MI", "NE", "NV", "ND", "OR", "SD", "TN", "TX"]);
