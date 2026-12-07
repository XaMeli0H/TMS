// Options of the load form's pickers (pure: the Combobox, the search actions
// and the form import it). Every option is plain data: options cross the
// server→client boundary.
import type { ComboEmpty, ComboOption } from "@/components/ui/combobox";
import { CUSTOMER_STATUSES } from "@/lib/customers/model";
import { customerRisk, type CustomerRiskInput } from "@/lib/customers/risk";
import { DRIVER_STATUSES } from "@/lib/drivers/model";
import { TRAILER_STATUSES } from "@/lib/trailers/model";
import { TRUCK_STATUSES } from "@/lib/trucks/model";
import type { LoadRef } from "@/types/database";
import { LOAD_STATUSES } from "./model";
import { paperInSentence } from "@/lib/safety/model"; // Safety (Phase 7)
import { BLOCKING_UNIT_STATUSES, driverRefusal, placeRefusal, unitRefusal, unitWarning, type AssignRefusal, type Refusal } from "./assign-rules";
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
// in the label itself so the field still shows it after the choice. What the
// server refuses to put on a load (company rules, assign-rules.ts: a driver who
// is not active, an expired CDL, medical card, inspection or registration, a
// banned place) is listed as not choosable with its reason (`blocked`); the
// server's rules still decide. The words are the master-data models' own
// labels in lower case. `status` is read defensively: the options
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

const marked = (label: string, ...notes: (string | null)[]) => [label, ...notes.filter((n): n is string => n !== null && n !== "")].join(" · ");

// ── Papers and other loads (fix wave D, D-1 and D-2) ──
// After the status: what has expired today in the room's zone ("CDL
// expired", "inspection expired"), then the other load the driver or unit is
// on ("on 2611-00016 · loaded", up to three by number, then "and N more"; under-way
// loads come first from load_form_options). Read defensively like `status`.

const PAPER_WORDS: Record<string, string> = {
  cdl: "CDL",
  medical_card: "medical card",
  inspection: "inspection",
  registration: "registration",
};

/**
 * "CDL expired · medical card expired": the known papers in `expired`, in
 * their order, except `omit` (the paper a blocked option's reason already
 * names); null for none.
 */
export function expiredNote(expired: unknown, omit: string | null = null): string | null {
  if (!Array.isArray(expired)) return null;
  const words = expired.filter((k): k is string => typeof k === "string" && k !== omit && Object.hasOwn(PAPER_WORDS, k)).map((k) => `${PAPER_WORDS[k]} expired`);
  return words.length ? words.join(" · ") : null;
}

// ── Safety (Phase 7): the Safety papers past their date (load_form_options `compliance_expired`) ──
/** "MVR expired · insurance expired": each well-formed {kind, title} in `expired`, in its order; null for none. */
export function complianceExpiredNote(expired: unknown): string | null {
  if (!Array.isArray(expired)) return null;
  const words = expired
    .filter((x): x is { kind: string; title?: unknown } => typeof x === "object" && x !== null && typeof (x as { kind?: unknown }).kind === "string")
    .map((x) => `${paperInSentence(x.kind, typeof x.title === "string" ? x.title : null)} expired`);
  return words.length ? words.join(" · ") : null;
}
// ── end Safety ──

/** "loaded", "en route to receiver": a load status in words. */
export function loadStatusWords(status: string): string {
  return (LOAD_STATUSES.find((o) => o.value === status)?.label ?? status.replace(/_/g, " ")).toLowerCase();
}

/** The well-formed load references of `busy`; [] for anything else. */
export function loadRefs(busy: unknown): LoadRef[] {
  if (!Array.isArray(busy)) return [];
  return busy.filter(
    (b): b is LoadRef => typeof b === "object" && b !== null && typeof (b as LoadRef).id === "string" && typeof (b as LoadRef).load_number === "string" && typeof (b as LoadRef).status === "string",
  );
}

/**
 * "on 2611-00016 · loaded", "on 2611-00016 · loaded, 2611-00021 · assigned":
 * up to three other loads by number, then "and N more" (fix wave 1115,
 * item 2: "+1 more" did not say which load); null for none.
 */
export function busyNote(busy: unknown): string | null {
  const refs = loadRefs(busy);
  if (refs.length === 0) return null;
  const named = refs.slice(0, 3).map((r) => `${r.load_number} · ${loadStatusWords(r.status)}`);
  const more = refs.length > 3 ? ` and ${refs.length - 3} more` : "";
  return `on ${named.join(", ")}${more}`;
}

const field = (row: object, key: string): unknown => (row as Record<string, unknown>)[key];

/** Active rows (and rows without a status) first, then the others; each group keeps its order. */
export function activeFirst<T extends object>(rows: readonly T[]): T[] {
  const active = (r: T) => {
    const s = statusOf(r);
    return s === null || s === "active";
  };
  return [...rows.filter(active), ...rows.filter((r) => !active(r))];
}

export function customerOption(c: { id: string; name: string; mc_number: string | null; status?: string } & Partial<Omit<CustomerRiskInput, "status"> & { open_cents: number }>): ComboOption {
  const label = marked(c.name, statusNote("customer", statusOf(c)));
  const o: ComboOption = c.mc_number ? { value: c.id, label, detail: `MC ${c.mc_number}` } : { value: c.id, label };
  // 0049: the risk lines travel with the option; the form shows them under the field once picked (warn, never block).
  if (c.credit_status === undefined || c.factoring_status === undefined) return o;
  const risk = customerRisk(
    { status: c.status ?? "active", credit_status: c.credit_status, factoring_status: c.factoring_status, rating: c.rating ?? null, credit_limit_cents: c.credit_limit_cents ?? null },
    c.open_cents ?? null,
  );
  return risk.length > 0 ? { ...o, warning: risk.join(" · "), data: { risk } } : o;
}

/** The refusal that blocks an option: `r`, unless the option is `keep` (the load's own, never judged). */
const blocking = (id: string, r: Refusal | null, keep: string | null | undefined): Refusal | null => (r === null || id === keep ? null : r);

/** The `blocked` text of an option the server would refuse ("Can't assign: CDL expired"). */
function blockedText(r: Refusal | null, verb: string): { blocked?: string } {
  return r === null ? {} : { blocked: `Can't ${verb}: ${r.reason}` };
}

/**
 * The paper a refusal names ("cdl" for CDL expired): a blocked option leaves
 * it out of its label, since the reason line under it says it (fix: the
 * reason was shown twice, "Nolan Prewitt · CDL expired" over "Can't assign:
 * CDL expired"). Other papers past their date stay in the label.
 */
const REFUSED_PAPER: Partial<Record<AssignRefusal, string>> = {
  driver_cdl_expired: "cdl",
  driver_medical_card_expired: "medical_card",
  unit_inspection_expired: "inspection",
  unit_registration_expired: "registration",
};
const refusedPaper = (r: Refusal | null): string | null => (r === null ? null : (REFUSED_PAPER[r.code] ?? null));

/**
 * "Chicago, IL 60607"; a banned place is in the bad tone and not choosable
 * for a new or moved stop, with the reason under it ("Can't use: banned"),
 * said once. `data` is the whole place (time zone, coordinates).
 */
/** The heading of Apple's suggestions in the Place field (0044). */
export const APPLE_GROUP = "Addresses from Apple Maps";
/** The value prefix of an Apple address option; the rest is its ref for placeFromSuggestion. */
export const APPLE_VALUE_PREFIX = "apple:";

/** An Apple suggestion as a Place option: an address resolves to a place when chosen; an area refines the search. */
export function appleSuggestionOption(a: { kind: "address" | "area"; label: string; detail: string; ref: string }): ComboOption {
  const base = { label: a.label, ...(a.detail ? { detail: a.detail } : {}), group: APPLE_GROUP };
  return a.kind === "area" ? { value: `apple-area:${a.label}`, ...base, refine: true } : { value: `${APPLE_VALUE_PREFIX}${a.ref}`, ...base };
}

export function placeOption(p: PlaceOption): ComboOption {
  const line = `${p.city}, ${p.state}${p.zip ? ` ${p.zip}` : ""}`;
  const r = placeRefusal(p);
  return r === null ? { value: p.id, label: p.name, detail: line, data: p } : { value: p.id, label: p.name, detail: line, tone: "bad", ...blockedText(r, "use"), data: p };
}

/**
 * A driver: name (with a non-active status, expired papers and the other load
 * the driver is on), driver number as detail; not choosable when the server
 * would refuse him (driverRefusal), except `keep`, the load's own driver
 * (an unchanged crew is never judged).
 */
export function driverOption(d: Omit<LoadFormOptions["drivers"][number], "status"> & { status?: string }, keep?: string | null): ComboOption {
  const r = blocking(d.id, driverRefusal({ status: statusOf(d), expired: field(d, "expired") }), keep);
  // The reason is said once, under the name: a terminated driver's status and the refused paper leave the label.
  const status = r?.code === "driver_inactive" ? null : statusNote("driver", statusOf(d));
  return {
    value: d.id,
    label: marked(d.name, status, expiredNote(field(d, "expired"), refusedPaper(r)), complianceExpiredNote(field(d, "compliance_expired")) /* Safety */, busyNote(field(d, "busy"))),
    detail: d.driver_number,
    ...blockedText(r, "assign"),
  };
}

/**
 * A truck or trailer: unit number (with a non-active status, expired papers
 * and the other load it is on), the driver who holds it as detail. Not
 * choosable when the server would refuse it (unitRefusal of `kind`: a status
 * that keeps it off the road, decision 11, or an expired annual inspection or
 * registration), except `keep`; the reason is said once, under it. A unit that
 * may be chosen but is on hold, in repair or needs repair carries `warning`
 * (unitWarning) in the warn tone, and those facts leave the label (said once).
 * `kind` defaults to what the status says (truck and trailer statuses share
 * their labels).
 */
export function unitOption(
  u: { id: string; unit_number: string; holder_name: string | null; status?: string; expired?: string[]; busy?: LoadRef[]; in_repair?: boolean; repair_problem?: string | null },
  keep?: string | null,
  kind?: "truck" | "trailer",
): ComboOption {
  const s = statusOf(u);
  const k = kind ?? (s !== null && TRUCK_STATUSES.some((o) => o.value === s) ? "truck" : "trailer");
  const r = blocking(u.id, unitRefusal(u, k), keep);
  const warning = r === null ? unitWarning(u, k) : null;
  // A status the reason or the warning already says is not repeated in the label.
  const statusSaid = (r !== null && Object.values(BLOCKING_UNIT_STATUSES[k]).includes(r.code)) || (warning !== null && (s === "on_hold" || s === "needs_repair"))
    // "Needs repair" beside an open repair is the same fact: "in repair" alone says it (QA ops).
    || (u.in_repair === true && s === "needs_repair");
  const base = marked(
    u.unit_number,
    statusSaid ? null : statusNote(k, s),
    // The refused paper is said once, in the reason under the unit.
    expiredNote(u.expired, refusedPaper(r)),
    complianceExpiredNote(field(u, "compliance_expired")) /* Safety */,
    busyNote(u.busy),
  );
  // Maintenance (Phase 8): an open repair is said by the warning; a blocked unit keeps the mark last: "1036 · in repair".
  const label = u.in_repair === true && warning === null ? marked(base, "in repair") : base;
  const blocked = blockedText(r, "assign");
  const warned = warning === null ? {} : { tone: "warn" as const, warning };
  return u.holder_name ? { value: u.id, label, detail: u.holder_name, ...blocked, ...warned } : { value: u.id, label, ...blocked, ...warned };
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

/**
 * The options without the busy marks of `loadIds` (the edited load's trip,
 * 0046): a crew on the trip's other loads is not busy elsewhere. The same
 * object when there is nothing to leave out.
 */
export function withoutBusyOn<T extends { drivers: { busy?: LoadRef[] }[]; trucks: { busy?: LoadRef[] }[]; trailers: { busy?: LoadRef[] }[] }>(options: T, loadIds: readonly string[]): T {
  if (loadIds.length === 0) return options;
  const skip = new Set(loadIds);
  const clean = <R extends { busy?: LoadRef[] }>(r: R): R => (r.busy === undefined ? r : { ...r, busy: r.busy.filter((b) => !skip.has(b.id)) });
  return { ...options, drivers: options.drivers.map(clean), trucks: options.trucks.map(clean), trailers: options.trailers.map(clean) };
}
