// How the live map names a truck: by its license plate, the unit number when
// it has none. Where there is room both are shown, the plate first and the
// unit number second (muted). Pure.

/** A plate worth showing: trimmed, or null when blank. */
function plateText(plate: string | null | undefined): string | null {
  const p = typeof plate === "string" ? plate.trim() : "";
  return p === "" ? null : p;
}

/** The truck's name on the map: its plate, else its unit number. */
export function truckName(t: { plate: string | null | undefined; unit: string }): string {
  return plateText(t.plate) ?? t.unit;
}

/** The name and, when the name is the plate, the unit number to show after it. */
export function truckNameParts(t: { plate: string | null | undefined; unit: string }): { primary: string; secondary: string | null } {
  const plate = plateText(t.plate);
  return plate === null ? { primary: t.unit, secondary: null } : { primary: plate, secondary: t.unit };
}

/** The name with the unit number spelled out when the name is the plate: "P1041TM · unit 1041", or "1041". */
export function truckNameLong(t: { plate: string | null | undefined; unit: string }): string {
  const { primary, secondary } = truckNameParts(t);
  return secondary === null ? primary : `${primary} · unit ${secondary}`;
}
