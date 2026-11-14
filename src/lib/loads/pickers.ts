// Options of the load form's pickers (pure: the Combobox, the search actions
// and the form import it). Every option is plain data: options cross the
// server→client boundary.
import type { ComboOption } from "@/components/ui/combobox";
import type { LoadFormOptions, PlaceOption } from "./types";

/** At most this many options in a picker list (the search functions return 20 too). */
export const PICKER_LIMIT = 20;
/** A search query shorter than this (after normalizing) never reaches the server. */
export const PICKER_MIN_CHARS = 2;
const MAX_QUERY = 60;

/** Trimmed, inner whitespace collapsed to one space, at most 60 characters (no trailing space). */
export function normalizePickerQuery(q: string): string {
  if (typeof q !== "string") return "";
  return q.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY).trimEnd();
}

/** Options whose label or detail contains the query (case-insensitive, literal); the first PICKER_LIMIT. */
export function filterOptions(options: readonly ComboOption[], q: string): ComboOption[] {
  const needle = normalizePickerQuery(q).toLowerCase();
  const out: ComboOption[] = [];
  for (const o of options) {
    if (out.length >= PICKER_LIMIT) break;
    if (needle === "" || o.label.toLowerCase().includes(needle) || (o.detail ?? "").toLowerCase().includes(needle)) out.push(o);
  }
  return out;
}

export function customerOption(c: { id: string; name: string; mc_number: string | null }): ComboOption {
  return c.mc_number ? { value: c.id, label: c.name, detail: `MC ${c.mc_number}` } : { value: c.id, label: c.name };
}

/** "Chicago, IL 60607"; a banned place adds " · banned" in the bad tone. `data` is the whole place (time zone, coordinates). */
export function placeOption(p: PlaceOption): ComboOption {
  const line = `${p.city}, ${p.state}${p.zip ? ` ${p.zip}` : ""}`;
  return p.is_banned ? { value: p.id, label: p.name, detail: `${line} · banned`, tone: "bad", data: p } : { value: p.id, label: p.name, detail: line, data: p };
}

export function driverOption(d: LoadFormOptions["drivers"][number]): ComboOption {
  return { value: d.id, label: d.name, detail: d.driver_number };
}

/** A truck or trailer: unit number, the driver who holds it as detail. */
export function unitOption(u: { id: string; unit_number: string; holder_name: string | null }): ComboOption {
  return u.holder_name ? { value: u.id, label: u.unit_number, detail: u.holder_name } : { value: u.id, label: u.unit_number };
}
