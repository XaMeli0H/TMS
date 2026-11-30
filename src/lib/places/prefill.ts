// What the New place form starts with when another screen opens it with a
// point (the live map's "Create place here": `/places?new=1&lat=…&lng=…&label=…`).
// Pure. Only values the form would accept are taken; the server still
// validates everything on save (parsePlaceForm).
import { isUsState } from "@/lib/format/us";
import { LAT_RANGE, LNG_RANGE } from "./model";

type SearchParams = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The form's longest name and street line (PLACE_FORM_SCHEMA: 200 characters). */
const TEXT_MAX = 200;

// "1200 W Main St, Joliet, IL 60431", "Joliet, IL, 60431", "Joliet, IL", optionally ", USA".
const ADDRESS = /^(?:(.*?)\s*,\s*)?([^,]+?)\s*,\s*([A-Z]{2})(?:\s*,?\s*(\d{5})(?:-\d{4})?)?(?:\s*,\s*(?:USA|US))?\s*$/;

function coordinate(raw: string | undefined, range: { min: number; max: number }): string | null {
  const s = raw?.trim() ?? "";
  if (!/^-?\d{1,3}(?:\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= range.min && n <= range.max ? String(Number(n.toFixed(6))) : null;
}

/**
 * The form's starting values from `?lat=`, `?lng=` and `?label=`: both
 * coordinates or neither (each in the form's range, 6 decimals at most); the
 * label as the name, and its street, city, state and ZIP when it ends in
 * "City, ST" (a US state; a leading "near" is not part of the city).
 * Nothing for parameters that are missing or wrong.
 */
export function placePrefill(sp: SearchParams): Record<string, string> {
  const out: Record<string, string> = {};
  const lat = coordinate(first(sp.lat), LAT_RANGE);
  const lng = coordinate(first(sp.lng), LNG_RANGE);
  if (lat !== null && lng !== null) {
    out.lat = lat;
    out.lng = lng;
  }
  const label = (first(sp.label) ?? "").trim().replace(/\s+/g, " ");
  if (label === "" || label.length > TEXT_MAX) return out;
  out.name = label;
  const m = ADDRESS.exec(label);
  if (m && isUsState(m[3])) {
    if (m[1]) out.address_line1 = m[1];
    // "I-80 W, near Joliet, IL" and "I-90 W near Chicago, IL": the city is what follows "near".
    const near = /^(.*?)\s*\bnear\s+(.+)$/i.exec(m[2]);
    out.city = near ? near[2] : m[2];
    if (near && near[1] && !m[1]) out.address_line1 = near[1];
    out.state = m[3];
    if (m[4]) out.zip = m[4];
  }
  return out;
}
