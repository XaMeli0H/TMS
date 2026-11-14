// Options of the load form's pickers (pure: the Combobox, the search actions
// and the form import it). Every option is plain data: options cross the
// server→client boundary.
import type { ComboEmpty, ComboOption } from "@/components/ui/combobox";
import { CUSTOMER_STATUSES } from "@/lib/customers/model";
import { DRIVER_STATUSES } from "@/lib/drivers/model";
import { TRAILER_STATUSES } from "@/lib/trailers/model";
import { TRUCK_STATUSES } from "@/lib/trucks/model";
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

// ── Statuses (fix wave W2, item 2) ──
// A driver, unit or customer that is not active carries its status in plain
// words after the label ("Marcus Hill · suspended", "1041 · out of service"),
// in the label itself so the field still shows it after the choice. Nothing is
// blocked here: the server's rules decide. The words are the master-data
// models' own labels in lower case. `status` is read defensively: the options
// function gains it in stream W1a, and an option without it counts as active.

const STATUS_LABELS = {
  driver: DRIVER_STATUSES,
  truck: TRUCK_STATUSES,
  trailer: TRAILER_STATUSES,
  customer: CUSTOMER_STATUSES,
} as const satisfies Record<string, readonly { value: string; label: string }[]>;

/** The `status` of a row when it is a non-empty string, else null (absent means active). */
function statusOf(row: object): string | null {
  const v = (row as { status?: unknown }).status;
  return typeof v === "string" && v !== "" ? v : null;
}

/** "suspended", "out of service", "potential": a non-active status in words; null for active or no status. */
export function statusNote(kind: keyof typeof STATUS_LABELS, status: unknown): string | null {
  if (typeof status !== "string" || status === "" || status === "active") return null;
  const known = (STATUS_LABELS[kind] as readonly { value: string; label: string }[]).find((o) => o.value === status);
  return (known?.label ?? status.replace(/_/g, " ")).toLowerCase();
}

const marked = (label: string, note: string | null) => (note ? `${label} · ${note}` : label);

/** Active rows (and rows without a status) first, then the others; each group keeps its order. */
export function activeFirst<T extends object>(rows: readonly T[]): T[] {
  const active = (r: T) => {
    const s = statusOf(r);
    return s === null || s === "active";
  };
  return [...rows.filter(active), ...rows.filter((r) => !active(r))];
}

export function customerOption(c: { id: string; name: string; mc_number: string | null; status?: string }): ComboOption {
  const label = marked(c.name, statusNote("customer", statusOf(c)));
  return c.mc_number ? { value: c.id, label, detail: `MC ${c.mc_number}` } : { value: c.id, label };
}

/** "Chicago, IL 60607"; a banned place adds " · banned" in the bad tone. `data` is the whole place (time zone, coordinates). */
export function placeOption(p: PlaceOption): ComboOption {
  const line = `${p.city}, ${p.state}${p.zip ? ` ${p.zip}` : ""}`;
  return p.is_banned ? { value: p.id, label: p.name, detail: `${line} · banned`, tone: "bad", data: p } : { value: p.id, label: p.name, detail: line, data: p };
}

/** A driver: name (with a non-active status), driver number as detail. */
export function driverOption(d: Omit<LoadFormOptions["drivers"][number], "status"> & { status?: string }): ComboOption {
  return { value: d.id, label: marked(d.name, statusNote("driver", statusOf(d))), detail: d.driver_number };
}

/** A truck or trailer: unit number (with a non-active status), the driver who holds it as detail. Truck and trailer statuses share their labels. */
export function unitOption(u: { id: string; unit_number: string; holder_name: string | null; status?: string }): ComboOption {
  const s = statusOf(u);
  const label = marked(u.unit_number, statusNote(s !== null && TRUCK_STATUSES.some((o) => o.value === s) ? "truck" : "trailer", s));
  return u.holder_name ? { value: u.id, label, detail: u.holder_name } : { value: u.id, label };
}

// ── Empty room (fix wave W2, item 4) ──

/** What each picker of the load form says when there is nothing to choose from at all; undefined where there is something. */
export interface PickerEmpties {
  customer?: ComboEmpty;
  place?: ComboEmpty;
  driver: ComboEmpty;
  truck: ComboEmpty;
  trailer: ComboEmpty;
}

type Creatable = "customers" | "places" | "drivers" | "trucks" | "trailers";

/**
 * "No customers yet. Add one under Customers. Your entries here are not
 * kept.": the link only for a user who may create one there (its list's
 * `?new=1` dialog), and the note with it, since leaving the load dialog
 * drops what was typed. Customers and places are searched on the server, so
 * the caller says whether the room has any; the crew pickers are fixed lists
 * and show theirs only while they are empty.
 */
export function pickerEmpties(p: { hasCustomers: boolean; hasPlaces: boolean; canCreate: Record<Creatable, boolean> }): PickerEmpties {
  const one = (what: Creatable, label: string): ComboEmpty =>
    p.canCreate[what] ? { text: `No ${what} yet.`, under: { label, href: `/${what}?new=1` }, note: "Your entries here are not kept." } : { text: `No ${what} yet.` };
  return {
    customer: p.hasCustomers ? undefined : one("customers", "Customers"),
    place: p.hasPlaces ? undefined : one("places", "Places"),
    driver: one("drivers", "Drivers"),
    truck: one("trucks", "Trucks"),
    trailer: one("trailers", "Trailers"),
  };
}
