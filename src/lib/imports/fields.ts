// The columns of each import section (Phase 12): which fields a file may
// carry, how a header names them (the visible label, the technical key and
// synonyms), how a cell is read, how the records are matched, and the form
// parser that checks a row (the same parser and codes as the section's form).
// Pure.
//
// Not imported, by design (no column, so a file cannot change them):
// statuses, a driver's team, fleet manager and termination date, telematics
// ids (Samsara links), documents, pay terms, crew assignments.
import { CUSTOMER_FIELDS, CUSTOMERS_TABLE } from "@/lib/customers/model";
import { CUSTOMER_FORM_SCHEMA, normalizeDotNumber, normalizeMcNumber, parseCustomerForm } from "@/lib/customers/form";
import { DRIVER_FIELDS, DRIVER_TYPES, DRIVERS_TABLE } from "@/lib/drivers/model";
import { DRIVER_FORM_SCHEMA, parseDriverForm } from "@/lib/drivers/form";
import { US_TIMEZONES } from "@/lib/format/datetime";
import { formatUsPhone } from "@/lib/format/us";
import type { ParseResult } from "@/lib/masterdata/form";
import type { EntityTable } from "@/lib/masterdata/types";
import { OVERNIGHT_PARKING, PLACE_FIELDS, PLACES_TABLE } from "@/lib/places/model";
import { parsePlaceForm, PLACE_FORM_SCHEMA } from "@/lib/places/form";
import { EQUIPMENT_TYPES, TRAILER_FIELDS, TRAILERS_TABLE } from "@/lib/trailers/model";
import { choiceOf } from "@/lib/fleet/options";
import { parseTrailerForm, trailerFormSchema } from "@/lib/trailers/form";
import { OWNERSHIP_OPTIONS, TRUCK_FIELDS, TRUCKS_TABLE } from "@/lib/trucks/model";
import { parseTruckForm, truckFormSchema } from "@/lib/trucks/form";
import type { MasterSection } from "./sections";
import type { Option, ValueKind } from "./values";

export interface ImportField {
  key: string;
  label: string;
  kind: ValueKind;
  options?: readonly Option[];
  /** Other header names people use for it ("Unit #", "Truck number"); compared without case, spaces or punctuation. */
  synonyms: readonly string[];
  /** Column width in the downloaded file, in characters. */
  width?: number;
  /** A number field's example in its error sentence ("Enter a whole number, for example 53."); else the message's own. */
  example?: string;
}

/** A field's value as the form reads it ("" when empty). */
export type Getter = (field: string) => string;

export interface MatchKey {
  name: string;
  label: string;
  fields: readonly string[];
  /**
   * A strong key is an identity (unit number, VIN): every strong key of a row
   * must point to the same record, and two rows of a file may not share one.
   * A fallback key (a name) is asked only when no strong key found any record.
   */
  strong: boolean;
  /**
   * A fallback key that names a person or a company (a driver's or a
   * customer's name): it never finds a stored record whose strong key the row
   * contradicts. A row with driver number D-300 is not the stored Ray Okafor
   * numbered D-104, however the names agree; it is a new record.
   */
  distinct?: boolean;
  /** The normalised key, or null when the row does not carry it. */
  of: (get: Getter) => string | null;
}

export interface SectionDef {
  section: MasterSection;
  table: EntityTable;
  /** The sheet's name in the downloaded file. */
  sheet: string;
  /** The columns of the file, in order. */
  fields: readonly ImportField[];
  /** Columns a file needs before its headers can name this section. */
  requiredColumns: readonly string[];
  keys: readonly MatchKey[];
  /** Every field of the section's form, imported or not: a record is read back into the form's strings with these. */
  formKeys: readonly string[];
  /** The form's values for a new record where the file says nothing (the form's own defaults). */
  defaults: Readonly<Record<string, string>>;
  /** The section's form parser; `today` is todayIn(room tz). */
  parse: (input: Record<string, string>, today: string) => ParseResult;
  /**
   * Pickers whose value also writes a room's option (0032, fleet lists): a
   * stored "custom" reads back as "option:<id>", and a written picker writes
   * its option column with it. A file holds presets only.
   */
  choices?: Readonly<Record<string, { optionColumn: string }>>;
  /**
   * A field whose value in the file turns a flag off (0032: a dated
   * registration cell means the registration expires, so a unit stored with
   * "No expiration date" takes the date and loses the flag). The flag is
   * written with the field; the file has no column of its own for it.
   */
  clears?: Readonly<Record<string, string>>;
  /** How a record is named on the screen ("1031", "D-104 · Ray Okafor"). */
  describe: (get: Getter) => string;
}

// ── Keys ──

/** Case, spaces and dashes do not count: "T-101", "t 101" and "T101" are one key. */
export function normKey(s: string): string | null {
  const k = s.toLowerCase().replace(/[\s-]+/g, "");
  return k === "" ? null : k;
}

/** First and last name in any order: "Ray Okafor" and "Okafor Ray" are one key. */
export function nameKey(first: string, last: string): string | null {
  const words = `${first} ${last}`
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean)
    .sort();
  return words.length === 0 ? null : words.join(" ");
}

/** An FMCSA docket's digits without leading zeros, or null. */
function docketKey(raw: string, normalize: (s: string) => string | null): string | null {
  if (raw.trim() === "") return null;
  const d = normalize(raw);
  return d === null ? null : d.replace(/^0+(?=\d)/, "");
}

const zip5 = (s: string) => (/^\d{5}/.test(s.trim()) ? s.trim().slice(0, 5) : null);

const one = (field: string, label: string, strong: boolean): MatchKey => ({ name: field, label, fields: [field], strong, of: (get) => normKey(get(field)) });

// ── Header names ──

/** A header compared with field names: lower case, "#" and "no." read as "number", nothing but letters and digits. */
export function headerKey(h: string): string {
  return h
    .toLowerCase()
    .replace(/#/g, " number")
    .replace(/\bno\./g, " number")
    .replace(/[^a-z0-9]/g, "");
}

const CORE = {
  notes: { key: "notes", label: "Notes", kind: "text", synonyms: ["Note", "Comments", "Comment", "Remarks"], width: 30 },
} as const satisfies Record<string, ImportField>;

function unitFields(kind: "truck" | "trailer"): ImportField[] {
  const T = kind === "truck" ? "Truck" : "Trailer";
  const extra = kind === "truck" ? ["Tractor", "Tractor #", "Tractor number", "Power unit"] : [];
  return [
    { key: "unit_number", label: "Unit number", kind: "code", synonyms: ["Unit", "Unit #", "Unit no", "Unit ID", T, `${T} #`, `${T} number`, `${T} no`, `${T} ID`, ...extra], width: 14 },
    { key: "vin", label: "VIN", kind: "vin", synonyms: ["VIN #", "VIN number", "Vehicle identification number", "Serial number"], width: 22 },
  ];
}

const plateFields: ImportField[] = [
  { key: "plate_number", label: "Plate number", kind: "text", synonyms: ["Plate", "Plate #", "License plate", "License plate number", "Tag", "Tag #", "Tag number"], width: 14 },
  { key: "plate_state", label: "Plate state", kind: "state", synonyms: ["Plate st", "Tag state", "License plate state", "Registration state"], width: 11 },
  { key: "ownership", label: "Ownership", kind: "enum", options: OWNERSHIP_OPTIONS, synonyms: ["Ownership type", "Owned or leased"], width: 16 },
  { key: "vendor", label: "Vendor", kind: "text", synonyms: ["Lessor", "Lender", "Leasing company", "Financed by", "Leased from"], width: 20 },
];

const unitDates: ImportField[] = [
  { key: "annual_inspection_expires_on", label: "Inspection expires", kind: "date", synonyms: ["Annual inspection", "Annual inspection expires", "Inspection", "Inspection due", "DOT inspection", "Inspection expiration"], width: 16 },
  { key: "registration_expires_on", label: "Registration expires", kind: "date", synonyms: ["Registration", "Registration due", "Registration expiration", "Plate expires"], width: 18 },
];

const phone: ImportField = { key: "phone", label: "Phone", kind: "phone", synonyms: ["Phone number", "Phone #", "Cell", "Cell phone", "Mobile", "Mobile phone", "Telephone"], width: 16 };
const email: ImportField = { key: "email", label: "Email", kind: "email", synonyms: ["E-mail", "Email address", "E-mail address"], width: 26 };

// ── Sections ──

const TRUCKS: SectionDef = {
  section: "trucks",
  table: TRUCKS_TABLE,
  sheet: "Trucks",
  fields: [
    ...unitFields("truck"),
    { key: "make", label: TRUCK_FIELDS.make.label, kind: "text", synonyms: ["Manufacturer"], width: 14 },
    { key: "model", label: TRUCK_FIELDS.model.label, kind: "text", synonyms: [], width: 14 },
    { key: "year", label: TRUCK_FIELDS.year.label, kind: "int", synonyms: ["Model year", "Yr"], width: 8 },
    ...plateFields,
    { key: "odometer_mi", label: "Odometer (mi)", kind: "miles", synonyms: ["Odometer", "Mileage", "Miles", "Odometer miles"], width: 14 },
    ...unitDates,
    CORE.notes,
  ],
  requiredColumns: ["unit_number"],
  keys: [one("unit_number", "unit number", true), one("vin", "VIN", true)],
  formKeys: Object.keys(truckFormSchema("2026-01-01")),
  defaults: { status: "active", ownership: "owned" },
  parse: (input, today) => parseTruckForm(input, today),
  choices: { ownership: { optionColumn: "ownership_option_id" } },
  clears: { registration_expires_on: "registration_no_expiry" },
  describe: (get) => get("unit_number"),
};

const TRAILERS: SectionDef = {
  section: "trailers",
  table: TRAILERS_TABLE,
  sheet: "Trailers",
  fields: [
    ...unitFields("trailer"),
    { key: "equipment_type", label: TRAILER_FIELDS.equipment_type.label, kind: "enum", options: EQUIPMENT_TYPES, synonyms: ["Equipment type", "Equipment", "Trailer type"], width: 12 },
    { key: "make", label: TRAILER_FIELDS.make.label, kind: "text", synonyms: ["Manufacturer"], width: 14 },
    { key: "year", label: TRAILER_FIELDS.year.label, kind: "int", synonyms: ["Model year", "Yr"], width: 8 },
    ...plateFields,
    { key: "length_ft", label: "Length (ft)", kind: "int", synonyms: ["Length", "Length ft", "Size", "Feet"], width: 11, example: "48" },
    ...unitDates,
    CORE.notes,
  ],
  requiredColumns: ["unit_number"],
  keys: [one("unit_number", "unit number", true), one("vin", "VIN", true)],
  formKeys: Object.keys(trailerFormSchema("2026-01-01")),
  defaults: { status: "active", equipment_type: "dry_van", ownership: "owned" },
  parse: (input, today) => parseTrailerForm(input, today),
  choices: { equipment_type: { optionColumn: "equipment_type_option_id" }, ownership: { optionColumn: "ownership_option_id" } },
  clears: { registration_expires_on: "registration_no_expiry" },
  describe: (get) => get("unit_number"),
};

const DRIVERS: SectionDef = {
  section: "drivers",
  table: DRIVERS_TABLE,
  sheet: "Drivers",
  fields: [
    { key: "driver_number", label: DRIVER_FIELDS.driver_number.label, kind: "code", synonyms: ["Driver #", "Driver no", "Driver ID", "Driver code", "Employee number", "Employee #", "Employee ID"], width: 14 },
    { key: "first_name", label: DRIVER_FIELDS.first_name.label, kind: "text", synonyms: ["First", "Given name", "Firstname"], width: 14 },
    { key: "last_name", label: DRIVER_FIELDS.last_name.label, kind: "text", synonyms: ["Last", "Surname", "Family name", "Lastname"], width: 14 },
    { key: "driver_type", label: DRIVER_FIELDS.driver_type.label, kind: "enum", options: DRIVER_TYPES, synonyms: ["Driver type", "Employment type"], width: 16 },
    phone,
    email,
    { key: "cdl_number", label: DRIVER_FIELDS.cdl_number.label, kind: "text", synonyms: ["CDL", "CDL #", "CDL no", "License number", "License #", "Driver license", "Driver license number", "DL number", "DL #"], width: 16 },
    { key: "cdl_state", label: DRIVER_FIELDS.cdl_state.label, kind: "state", synonyms: ["License state", "DL state", "CDL issuing state", "Issuing state"], width: 10 },
    { key: "cdl_expires_on", label: DRIVER_FIELDS.cdl_expires_on.label, kind: "date", synonyms: ["CDL expiration", "CDL expiry", "License expires", "License expiration", "DL expires"], width: 13 },
    { key: "medical_card_expires_on", label: DRIVER_FIELDS.medical_card_expires_on.label, kind: "date", synonyms: ["Medical card", "Medical card expiration", "Med card", "Med card expires", "Medical expires", "DOT medical", "Medical certificate expires"], width: 19 },
    { key: "hired_on", label: DRIVER_FIELDS.hired_on.label, kind: "date", synonyms: ["Hire date", "Hired on", "Date hired", "Start date"], width: 12 },
    { key: "home_city", label: DRIVER_FIELDS.home_city.label, kind: "text", synonyms: ["City"], width: 14 },
    { key: "home_state", label: DRIVER_FIELDS.home_state.label, kind: "state", synonyms: ["State"], width: 10 },
    CORE.notes,
  ],
  requiredColumns: ["driver_number", "first_name", "last_name"],
  keys: [
    one("driver_number", "driver number", true),
    {
      name: "cdl",
      label: "CDL number and state",
      fields: ["cdl_number", "cdl_state"],
      strong: true,
      of: (get) => {
        const n = normKey(get("cdl_number"));
        const st = get("cdl_state").trim().toUpperCase();
        return n && st ? `${n}|${st}` : null;
      },
    },
    { name: "name", label: "name", fields: ["first_name", "last_name"], strong: false, distinct: true, of: (get) => nameKey(get("first_name"), get("last_name")) },
  ],
  formKeys: Object.keys(DRIVER_FORM_SCHEMA),
  defaults: { status: "pre_hire", driver_type: "company" },
  parse: (input) => parseDriverForm(input),
  describe: (get) => [get("driver_number"), `${get("first_name")} ${get("last_name")}`.trim()].filter(Boolean).join(" · "),
};

const CUSTOMERS: SectionDef = {
  section: "customers",
  table: CUSTOMERS_TABLE,
  sheet: "Customers",
  fields: [
    { key: "name", label: CUSTOMER_FIELDS.name.label, kind: "text", synonyms: ["Customer", "Customer name", "Company", "Company name", "Broker", "Broker name", "Legal name", "Bill to"], width: 28 },
    { key: "mc_number", label: CUSTOMER_FIELDS.mc_number.label, kind: "docket", synonyms: ["MC", "MC #", "MC no", "Docket", "Docket number", "MC docket"], width: 12 },
    { key: "dot_number", label: CUSTOMER_FIELDS.dot_number.label, kind: "docket", synonyms: ["DOT", "DOT #", "USDOT", "USDOT #", "USDOT number", "US DOT"], width: 12 },
    { key: "contact_name", label: CUSTOMER_FIELDS.contact_name.label, kind: "text", synonyms: ["Contact", "Contact person", "Main contact"], width: 18 },
    phone,
    email,
    { key: "billing_email", label: CUSTOMER_FIELDS.billing_email.label, kind: "email", synonyms: ["Invoice email", "Invoicing email", "AP email", "Accounts payable email", "Billing e-mail"], width: 26 },
    { key: "address_line1", label: CUSTOMER_FIELDS.address_line1.label, kind: "text", synonyms: ["Street", "Street address", "Address line 1", "Address 1"], width: 26 },
    { key: "city", label: CUSTOMER_FIELDS.city.label, kind: "text", synonyms: ["Town"], width: 14 },
    { key: "state", label: CUSTOMER_FIELDS.state.label, kind: "state", synonyms: ["St", "Province"], width: 8 },
    { key: "zip", label: CUSTOMER_FIELDS.zip.label, kind: "zip", synonyms: ["ZIP code", "Zipcode", "Postal code", "Postcode"], width: 10 },
    { key: "payment_terms_days", label: "Payment terms (days)", kind: "terms", synonyms: ["Payment terms", "Terms", "Net days", "Net terms", "Days to pay"], width: 12 },
    CORE.notes,
  ],
  requiredColumns: ["name"],
  keys: [
    { name: "mc_number", label: "MC number", fields: ["mc_number"], strong: true, of: (get) => docketKey(get("mc_number"), normalizeMcNumber) },
    { name: "dot_number", label: "DOT number", fields: ["dot_number"], strong: true, of: (get) => docketKey(get("dot_number"), normalizeDotNumber) },
    { ...one("name", "name", false), distinct: true },
  ],
  formKeys: Object.keys(CUSTOMER_FORM_SCHEMA),
  defaults: { status: "active" },
  parse: (input) => parseCustomerForm(input),
  describe: (get) => get("name"),
};

const PLACES: SectionDef = {
  section: "places",
  table: PLACES_TABLE,
  sheet: "Places",
  fields: [
    { key: "name", label: PLACE_FIELDS.name.label, kind: "text", synonyms: ["Place", "Place name", "Facility", "Facility name", "Location", "Location name", "Site", "Shipper", "Receiver", "Consignee"], width: 28 },
    { key: "address_line1", label: PLACE_FIELDS.address_line1.label, kind: "text", synonyms: ["Street", "Street address", "Address line 1", "Address 1"], width: 26 },
    { key: "city", label: PLACE_FIELDS.city.label, kind: "text", synonyms: ["Town"], width: 14 },
    { key: "state", label: PLACE_FIELDS.state.label, kind: "state", synonyms: ["St", "Province"], width: 8 },
    { key: "zip", label: PLACE_FIELDS.zip.label, kind: "zip", synonyms: ["ZIP code", "Zipcode", "Postal code", "Postcode"], width: 10 },
    { key: "lat", label: PLACE_FIELDS.lat.label, kind: "decimal", synonyms: ["Lat"], width: 11, example: "41.8781" },
    { key: "lng", label: PLACE_FIELDS.lng.label, kind: "decimal", synonyms: ["Lng", "Lon", "Long"], width: 11, example: "-87.6298" },
    { key: "timezone", label: PLACE_FIELDS.timezone.label, kind: "enum", options: US_TIMEZONES, synonyms: ["Timezone", "TZ"], width: 11 },
    { key: "geofence_radius_m", label: "Geofence radius (m)", kind: "int", synonyms: ["Geofence radius", "Geofence", "Radius", "Geofence meters"], width: 12, example: "300" },
    { key: "is_banned", label: PLACE_FIELDS.is_banned.label, kind: "bool", synonyms: ["Is banned", "Blocked", "Do not use"], width: 9 },
    { key: "overnight_parking", label: PLACE_FIELDS.overnight_parking.label, kind: "enum", options: OVERNIGHT_PARKING, synonyms: ["Parking", "Overnight"], width: 12 },
    { key: "tags", label: PLACE_FIELDS.tags.label, kind: "tags", synonyms: ["Tag list", "Labels"], width: 18 },
    CORE.notes,
  ],
  requiredColumns: ["name", "address_line1", "city", "state"],
  keys: [
    {
      name: "name_zip",
      label: "name and ZIP",
      fields: ["name", "zip"],
      strong: true,
      of: (get) => {
        const n = normKey(get("name"));
        const z = zip5(get("zip"));
        return n && z ? `${n}|${z}` : null;
      },
    },
    {
      name: "address_zip",
      label: "address and ZIP",
      fields: ["address_line1", "zip"],
      strong: false,
      of: (get) => {
        const a = normKey(get("address_line1"));
        const z = zip5(get("zip"));
        return a && z ? `${a}|${z}` : null;
      },
    },
  ],
  formKeys: Object.keys(PLACE_FORM_SCHEMA),
  defaults: {},
  parse: (input) => parsePlaceForm(input),
  describe: (get) => [get("name"), [get("city"), get("state")].filter(Boolean).join(", ")].filter(Boolean).join(" · "),
};

export const SECTION_DEFS: Record<MasterSection, SectionDef> = { trucks: TRUCKS, trailers: TRAILERS, drivers: DRIVERS, customers: CUSTOMERS, places: PLACES };

/** The hidden column of the downloaded file that names the record a row came from. */
export const RECORD_ID_KEY = "record_id";
export const RECORD_ID_LABEL = "Record ID";

// ── Records as the form's strings, and as cells of the downloaded file ──

/** One stored value as the form's string: "" for null, "true"/"" for a flag, "a, b" for tags. */
export function formString(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "true" : "";
  if (Array.isArray(v)) return v.map(String).join(", ");
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  return String(v);
}

/** A stored record read back into its form's strings (every form field). */
export function recordInput(def: SectionDef, row: Record<string, unknown>): Record<string, string> {
  const input: Record<string, string> = Object.fromEntries(def.formKeys.map((k) => [k, formString(row[k])]));
  for (const [k, c] of Object.entries(def.choices ?? {})) input[k] = choiceOf(formString(row[k]), formString(row[c.optionColumn]) || null);
  return input;
}

/** The stored columns a record is read with: every form field, and each picker's option column (0032). */
export function recordColumns(def: SectionDef): string[] {
  return writtenColumns(def, def.formKeys);
}

/** The columns a write of `fields` touches: each picker with its option column, a field with the flag it clears (0032). */
export function writtenColumns(def: SectionDef, fields: readonly string[]): string[] {
  const out = [...fields];
  for (const f of fields) {
    const c = def.choices && Object.hasOwn(def.choices, f) ? def.choices[f] : undefined;
    if (c && !out.includes(c.optionColumn)) out.push(c.optionColumn);
    const flag = def.clears && Object.hasOwn(def.clears, f) ? def.clears[f] : undefined;
    if (flag && !out.includes(flag)) out.push(flag);
  }
  return out;
}

/** The form's input with each flag a filled field clears turned off (`clears`). */
export function withClears(def: SectionDef, input: Record<string, string>): Record<string, string> {
  let out = input;
  for (const [field, flag] of Object.entries(def.clears ?? {})) {
    if ((input[field] ?? "").trim() !== "" && input[flag] !== "") out = { ...out, [flag]: "" };
  }
  return out;
}

/** Empty as a record holds it: null, "", or no tags. A flag is never empty. */
export function isEmptyValue(v: unknown): boolean {
  return v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
}

/** Two stored or parsed values are the same (numbers by value; "" and null are both empty). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (isEmptyValue(a) && isEmptyValue(b)) return true;
  if (typeof a === "number" || typeof b === "number") return Number(a) === Number(b) && !isEmptyValue(a) && !isEmptyValue(b);
  return JSON.stringify(a) === JSON.stringify(b);
}

export type ExportCell = string | number | Date | null;

/** A stored value as a cell of the downloaded file: labels for choices, the phone as printed, dates as dates, Yes/No for a flag. */
export function exportCell(field: ImportField, v: unknown): ExportCell {
  if (isEmptyValue(v)) return field.kind === "bool" ? "No" : null;
  switch (field.kind) {
    case "enum":
      // A room's own type or ownership name (0032) is not a choice of the file: an empty cell, which keeps it on upload.
      if (v === "custom") return null;
      return field.options?.find((o) => o.value === v)?.label ?? String(v);
    case "phone":
      return formatUsPhone(String(v));
    case "date": {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
      return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : String(v);
    }
    case "bool":
      return v === true ? "Yes" : "No";
    case "tags":
      return Array.isArray(v) ? v.join(", ") : String(v);
    case "int":
    case "decimal":
    case "miles":
    case "terms":
      return typeof v === "number" ? v : Number.isFinite(Number(v)) ? Number(v) : String(v);
    default:
      return String(v);
  }
}

/** Cells that hold text in the downloaded file (numbers there would lose leading zeros or turn into 1.2E+16). */
export function isTextColumn(field: ImportField): boolean {
  return !["int", "decimal", "miles", "date", "terms"].includes(field.kind);
}
