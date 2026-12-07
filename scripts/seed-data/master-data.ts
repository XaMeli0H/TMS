// Fictional master data of the two demo rooms (Phase 1, Task 7): trucks,
// trailers, teams, drivers, who holds which unit, customers and places.
//
// Every person, facility, street, VIN, plate, CDL and docket number here is
// invented; street names are made up on purpose (no real industrial street). The customers carry the names of well-known freight brokers (the
// owner's real counterparties look like these), with made-up MC and DOT
// numbers of eight digits, above any number the FMCSA has issued, and made-up
// contacts; the one "Do not use" customer has a made-up name. Phones are in
// the reserved 555-01xx range, e-mail addresses on `.test` domains.
//
// Each row is the form the screens post, as strings, so the seed runs it
// through the same parse*Form as a user's save. A date is a number: days from
// the room's today (negative = past), so expiry tones stay current whenever
// the seed runs. scripts/seed-steps/master-data.ts writes these; the
// end-to-end checks (e2e/master-data.spec.ts) rely on the numbers below.
import type { CUSTOMER_FORM_SCHEMA } from "@/lib/customers/form";
import { optionChoice, type FleetOptionKind } from "@/lib/fleet/options";
import type { DRIVER_FORM_SCHEMA } from "@/lib/drivers/form";
import type { PLACE_FORM_SCHEMA } from "@/lib/places/form";
import type { trailerFormSchema } from "@/lib/trailers/form";
import type { truckFormSchema } from "@/lib/trucks/form";

type TruckFormField = keyof ReturnType<typeof truckFormSchema>;
type TrailerFormField = keyof ReturnType<typeof trailerFormSchema>;
type DriverFormField = keyof typeof DRIVER_FORM_SCHEMA;
type CustomerFormField = keyof typeof CUSTOMER_FORM_SCHEMA;
type PlaceFormField = keyof typeof PLACE_FORM_SCHEMA;

/** A form row: field → posted string, or a date as days from today. */
export type SeedRow<F extends string, D extends F = never> = { readonly [K in Exclude<F, D>]?: string } & { readonly [K in D]?: number };

type TruckDates = "annual_inspection_expires_on" | "registration_expires_on";
type DriverDates = "cdl_expires_on" | "medical_card_expires_on" | "hired_on" | "terminated_on";

/**
 * The room's own names a unit uses (0032), by label: the seed puts the
 * option's id in the picker. The row's own field is what the unit gets when
 * the room no longer has that name live (someone archived it).
 */
export type SeedOwnNames = { readonly own?: Partial<Record<"equipment_type" | "ownership", string>> };
export type SeedTruck = SeedRow<TruckFormField, TruckDates> & { readonly unit_number: string; readonly status: string } & SeedOwnNames;
/** `home_yard` is a place name of the same room; not a form field, the seed sets it after the places exist. */
export type SeedTrailer = SeedRow<TrailerFormField, TruckDates> & { readonly unit_number: string; readonly status: string; readonly home_yard?: string } & SeedOwnNames;
/** A name of the room's own fleet lists (Settings › Fleet lists). */
export type SeedFleetOption = { readonly kind: FleetOptionKind; readonly label: string };
export type SeedTeam = { readonly name: string; readonly managerEmail: string | null };
export type SeedDriver = {
  /** The form without its two references, which the seed resolves. */
  readonly fields: SeedRow<Exclude<DriverFormField, "team_id" | "fleet_manager_member_id">, DriverDates> & { readonly driver_number: string; readonly status: string };
  /** A team of the same data, by name. */
  readonly team: string | null;
  /** A member of the room, by sign-in email. */
  readonly fleetManagerEmail: string | null;
};
export type SeedCustomer = SeedRow<CustomerFormField> & { readonly name: string; readonly status: string };
export type SeedPlace = SeedRow<PlaceFormField> & { readonly name: string; readonly city: string; readonly state: string };
/** One equipment period: from `startedDaysAgo` to `endedDaysAgo` (null: still held). 0 days ago is the seed's now. */
export type SeedAssignment = {
  readonly driverNumber: string;
  readonly assetType: "truck" | "trailer";
  readonly unitNumber: string;
  readonly startedDaysAgo: number;
  readonly endedDaysAgo: number | null;
  /** A truck's seat (dispatchers, 2026-11-30); default primary. A co seat sits next to another driver's open primary seat. */
  readonly seat?: "primary" | "co";
};

/** A trailer hooked to a truck from `startedDaysAgo` to `endedDaysAgo` (null: still hooked). 0 days ago is the seed's now. */
export type SeedHook = {
  readonly truckUnit: string;
  readonly trailerUnit: string;
  readonly startedDaysAgo: number;
  readonly endedDaysAgo: number | null;
};

export type SeedMasterData = {
  /** Written before the units that name them. */
  readonly fleetOptions?: readonly SeedFleetOption[];
  readonly trucks: readonly SeedTruck[];
  readonly trailers: readonly SeedTrailer[];
  readonly teams: readonly SeedTeam[];
  readonly drivers: readonly SeedDriver[];
  readonly assignments: readonly SeedAssignment[];
  /** Which trailer is hooked to which truck (trailers belong to trucks, not to drivers). */
  readonly hooks: readonly SeedHook[];
  readonly customers: readonly SeedCustomer[];
  readonly places: readonly SeedPlace[];
};

/**
 * `today` ("YYYY-MM-DD", the room's todayIn(tz)) plus `days` calendar days.
 * Pure calendar arithmetic on that date: the UTC getters read back the
 * calendar date that Date.UTC built, never the current moment's UTC day.
 */
export function addDays(today: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  if (!m) throw new Error(`addDays: not a calendar date: ${today}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(d.getUTCFullYear()).padStart(4, "0")}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** The strings a form would post for `row`: day offsets become dates from `today`. */
export function formFields(row: Readonly<Record<string, string | number | undefined>>, today: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(row)) {
    if (v === undefined) continue;
    out[k] = typeof v === "number" ? addDays(today, v) : v;
  }
  return out;
}

/** The key of a room's own name as the database keeps it unique among live ones: its kind and its label in lower case. */
export function fleetOptionKey(kind: FleetOptionKind, label: string): string {
  return `${kind}:${label.trim().toLowerCase()}`;
}

/** The list each picker of a unit takes its own names from. */
const PICKER_KIND: Record<"equipment_type" | "ownership", FleetOptionKind> = { equipment_type: "trailer_type", ownership: "ownership" };

/**
 * A unit's form strings: formFields of its row without `own`, each own name
 * put in its picker as the option's id from `ids` (fleetOptionKey → id), or
 * the row's own field when the room has no live option of that kind and label.
 */
export function unitFormFields(row: SeedTruck | SeedTrailer, today: string, ids: Readonly<Record<string, string>>): Record<string, string> {
  const { own, ...rest } = row;
  const fields: Record<string, unknown> = { ...rest };
  delete fields.home_yard;
  const out = formFields(fields as Readonly<Record<string, string | number | undefined>>, today);
  for (const [field, label] of Object.entries(own ?? {}) as ["equipment_type" | "ownership", string | undefined][]) {
    const key = label ? fleetOptionKey(PICKER_KIND[field], label) : null;
    if (key && Object.hasOwn(ids, key)) out[field] = optionChoice(ids[key]);
  }
  return out;
}

const DAY_MS = 86_400_000;

/** The moments of each assignment, counted back from `now` (offset 0 is `now` itself, never later). */
export function assignmentPeriods(assignments: readonly SeedAssignment[], now: Date): (SeedAssignment & { startedAt: Date; endedAt: Date | null })[] {
  return assignments.map((a) => ({
    ...a,
    startedAt: new Date(now.getTime() - a.startedDaysAgo * DAY_MS),
    endedAt: a.endedDaysAgo === null ? null : new Date(now.getTime() - a.endedDaysAgo * DAY_MS),
  }));
}

/** The moments of each hook, counted back from `now` (offset 0 is `now` itself, never later). */
export function hookPeriods(hooks: readonly SeedHook[], now: Date): (SeedHook & { startedAt: Date; endedAt: Date | null })[] {
  return hooks.map((h) => ({
    ...h,
    startedAt: new Date(now.getTime() - h.startedDaysAgo * DAY_MS),
    endedAt: h.endedDaysAgo === null ? null : new Date(now.getTime() - h.endedDaysAgo * DAY_MS),
  }));
}

// ── Demo Carrier ────────────────────────────────────────────────────────────

/** A VIN of 17 valid characters that no maker issued: "7TMS" + kind + year digit + zeros + the unit number. */
const vin = (kind: "DMC" | "TRL", year: number, unit: string) => `7TMS${kind}${year % 10}`.padEnd(17 - unit.length, "0") + unit;

const truck = (
  unit: string,
  status: string,
  make: string,
  model: string,
  year: number,
  ownership: string,
  odometer: number,
  inspection: number,
  registration: number,
  vendor?: string,
): SeedTruck => ({
  unit_number: unit,
  status,
  vin: vin("DMC", year, unit),
  make,
  model,
  year: String(year),
  plate_number: `P${unit}TM`,
  plate_state: "IL",
  ownership,
  vendor,
  odometer_mi: String(odometer),
  annual_inspection_expires_on: inspection,
  registration_expires_on: registration,
});

const DEMO_TRUCKS: SeedTruck[] = [
  // 1031: inspection expired; 1033 and 1035: due within 30 days.
  truck("1031", "active", "Freightliner", "Cascadia", 2021, "owned", 412_380, -12, 212),
  truck("1032", "active", "Freightliner", "Cascadia", 2022, "financed", 318_904, 96, 98, "Lakefront Truck Finance"),
  truck("1033", "active", "Volvo", "VNL 760", 2023, "owned", 201_455, 18, 265),
  // 0040: a safety note, shown on the Fleet board.
  { ...truck("1034", "active", "Volvo", "VNL 860", 2020, "operating_lease", 498_120, 210, 143, "Prairie Fleet Leasing"), safety_notes: "Left rear brake chamber replaced; recheck at the next service." },
  truck("1035", "active", "Kenworth", "T680", 2024, "owned", 96_310, 25, 301),
  truck("1036", "active", "Kenworth", "T680", 2022, "owned", 287_640, 155, 77),
  truck("1037", "active", "Peterbilt", "579", 2021, "financed", 366_215, 178, 188, "Lakefront Truck Finance"),
  // 0032: a permanent registration (no date), an ELD and a toll transponder; the MAC is a locally administered (02:…) one and the number made up.
  { ...truck("1038", "active", "Peterbilt", "579", 2025, "owned", 41_870, 302, 329), registration_expires_on: undefined, registration_no_expiry: "on", eld_mac_address: "02:54:4D:53:10:38", toll_device_number: "TMS-0001038" },
  truck("1039", "active", "International", "LT", 2023, "owned", 188_402, 244, 156),
  truck("1040", "active", "International", "LT", 2019, "owned", 612_955, 61, 240),
  truck("1041", "needs_repair", "Freightliner", "Cascadia", 2019, "owned", 702_118, 88, 118),
  truck("1042", "out_of_service", "Volvo", "VNL 760", 2019, "owned", 688_430, 120, 62),
  // 0032: the room's own ownership name; operating lease if the room has archived it.
  { ...truck("1043", "on_hold", "Kenworth", "T680", 2020, "operating_lease", 455_760, 190, 275, "Prairie Fleet Leasing"), own: { ownership: "Lease to own" } },
  truck("1044", "for_sale", "International", "LT", 2019, "owned", 731_002, 47, 171),
];

const trailer = (unit: string, status: string, type: string, make: string, year: number, lengthFt: number, inspection: number): SeedTrailer => ({
  unit_number: unit,
  status,
  equipment_type: type,
  vin: vin("TRL", year, unit),
  make,
  year: String(year),
  plate_number: `T${unit}`,
  plate_state: "IL",
  ownership: "owned",
  length_ft: String(lengthFt),
  annual_inspection_expires_on: inspection,
  registration_expires_on: 100 + (Number(unit) % 9) * 29,
});

/** Where each listed trailer is based: a place name of the demo room. */
const HOME_YARDS: Record<string, string> = {
  "27730": "Demo Carrier Yard",
  "27731": "Demo Carrier Yard",
  "27732": "Demo Carrier Yard",
  "27733": "Demo Carrier Yard",
  "27734": "Demo Carrier Yard FL",
  "27735": "Demo Carrier Yard FL",
  "27736": "Demo Carrier Yard FL",
};

const DEMO_TRAILERS: SeedTrailer[] = [
  trailer("27721", "active", "dry_van", "Utility", 2021, 53, 150),
  trailer("27722", "active", "dry_van", "Utility", 2021, 53, 162),
  trailer("27723", "active", "dry_van", "Wabash", 2022, 53, 201),
  trailer("27724", "active", "dry_van", "Wabash", 2022, 53, 88),
  trailer("27725", "active", "dry_van", "Great Dane", 2020, 53, 230),
  trailer("27726", "active", "dry_van", "Great Dane", 2020, 53, 74),
  trailer("27727", "active", "dry_van", "Hyundai Translead", 2023, 53, 275),
  trailer("27728", "active", "dry_van", "Hyundai Translead", 2023, 53, 133),
  trailer("27729", "active", "dry_van", "Stoughton", 2019, 53, 59),
  trailer("27730", "active", "dry_van", "Stoughton", 2019, 53, 104),
  trailer("27731", "active", "dry_van", "Wabash", 2024, 53, 318),
  trailer("27732", "needs_repair", "dry_van", "Utility", 2018, 53, 41),
  { ...trailer("27733", "inactive", "dry_van", "Great Dane", 2017, 53, 190), own: { ownership: "Lease to own" } },
  trailer("27734", "for_sale", "dry_van", "Wabash", 2016, 53, 66),
  trailer("27735", "active", "reefer", "Utility", 2022, 53, 222),
  // 0032: the room's own trailer type; a flatbed if the room has archived it.
  { ...trailer("27736", "active", "flatbed", "Fontaine", 2021, 48, 175), own: { equipment_type: "Conestoga" } },
].map((t) => (HOME_YARDS[t.unit_number] ? { ...t, home_yard: HOME_YARDS[t.unit_number] } : t));

const DEMO_TEAMS: SeedTeam[] = [
  { name: "Team North", managerEmail: "dispatch@demo.tms.local" },
  { name: "Team South", managerEmail: "owner@demo.tms.local" },
];

const driver = (
  n: number,
  first: string,
  last: string,
  status: string,
  team: string | null,
  rest: { type?: string; cdl?: number; medical?: number; hired?: number; terminated?: number; home: [string, string]; cdlState?: string; notes?: string },
): SeedDriver => ({
  fields: {
    driver_number: `D-${n}`,
    first_name: first,
    last_name: last,
    status,
    driver_type: rest.type ?? "company",
    phone: `(312) 555-01${String(n - 100).padStart(2, "0")}`,
    email: `${first}.${last}`.toLowerCase().replace(/[^a-z.]/g, "") + "@drivers.demo-carrier.test",
    cdl_number: `TMS${n}${String(n * 7919).slice(-5)}`,
    cdl_state: rest.cdlState ?? rest.home[1],
    cdl_expires_on: rest.cdl ?? 400 + n,
    medical_card_expires_on: rest.medical ?? 200 + n,
    hired_on: rest.hired,
    terminated_on: rest.terminated,
    home_city: rest.home[0],
    home_state: rest.home[1],
    notes: rest.notes,
  },
  team,
  fleetManagerEmail: team === "Team North" ? "dispatch@demo.tms.local" : team === "Team South" ? "owner@demo.tms.local" : null,
});

const DEMO_DRIVERS: SeedDriver[] = [
  driver(101, "Marcus", "Delaney", "active", "Team North", { hired: -1460, home: ["Joliet", "IL"] }),
  driver(102, "Terrence", "Holloway", "active", "Team North", { hired: -980, home: ["Gary", "IN"] }),
  driver(103, "Angela", "Ruiz", "active", "Team North", { hired: -720, home: ["Aurora", "IL"] }),
  // Medical card due within 30 days.
  driver(104, "Victor", "Okafor", "active", "Team North", { hired: -610, medical: 21, home: ["Rockford", "IL"] }),
  driver(105, "Dmitri", "Volkov", "active", "Team North", { hired: -540, home: ["Kenosha", "WI"] }),
  driver(106, "Kevin", "Brandt", "active", "Team South", { hired: -1200, home: ["Peoria", "IL"] }),
  driver(107, "Rosa", "Jimenez", "active", "Team South", { hired: -455, home: ["Hammond", "IN"] }),
  driver(108, "Curtis", "Pell", "active", "Team South", { type: "owner_operator", hired: -390, home: ["Elgin", "IL"] }),
  driver(109, "Andre", "Whitlock", "active", "Team South", { type: "owner_operator", hired: -300, home: ["Waukegan", "IL"] }),
  driver(110, "Brian", "Kowalski", "pre_hire", "Team North", { home: ["Naperville", "IL"], notes: "Road test booked; starts after orientation." }),
  // CDL expired: suspended until renewed.
  driver(111, "Hector", "Salinas", "suspended", "Team South", { hired: -830, cdl: -9, home: ["Cicero", "IL"], notes: "CDL renewal pending." }),
  driver(112, "Wayne", "Tibbs", "terminated", null, { hired: -900, terminated: -40, home: ["Evanston", "IL"] }),
  // Company rules (2026-11-16): active, but the CDL ran out three days ago, so no load may be given to him
  // (the load form lists him as not choosable). No team, no units, never on a load. D-113–D-115 are the live demo's.
  driver(116, "Nolan", "Prewitt", "active", null, { hired: -260, cdl: -3, home: ["Tinley Park", "IL"], notes: "CDL renewal at the DMV is booked." }),
  // Dispatchers (2026-11-30): D-101's team partner, in the co seat of truck 1031 for 30 days (one team load in the history).
  driver(120, "Lena", "Ortiz", "active", "Team North", { hired: -200, home: ["Joliet", "IL"] }),
];

const DEMO_ASSIGNMENTS: SeedAssignment[] = [
  // Who holds what today: D-101..D-109 hold trucks 1031..1039. Drivers hold trucks only; trailers are hooked to trucks (DEMO_HOOKS).
  ...Array.from({ length: 9 }, (_, i): SeedAssignment => ({ driverNumber: `D-${101 + i}`, assetType: "truck", unitNumber: String(1031 + i), startedDaysAgo: 40 + 17 * i, endedDaysAgo: null })),
  // History: D-101 drove 1041 before it broke down; D-112 held 1040 until he left.
  { driverNumber: "D-101", assetType: "truck", unitNumber: "1041", startedDaysAgo: 700, endedDaysAgo: 41 },
  { driverNumber: "D-112", assetType: "truck", unitNumber: "1040", startedDaysAgo: 400, endedDaysAgo: 40 },
  // Dispatchers (2026-11-30): D-120 rides in the co seat of D-101's truck 1031.
  { driverNumber: "D-120", assetType: "truck", unitNumber: "1031", startedDaysAgo: 30, endedDaysAgo: null, seat: "co" },
];

const DEMO_HOOKS: SeedHook[] = [
  // Today: trucks 1031..1039 pull trailers 27721..27729, each hooked after its driver took the truck, so loads keep the same trailers.
  ...Array.from({ length: 9 }, (_, i): SeedHook => ({ truckUnit: String(1031 + i), trailerUnit: String(27721 + i), startedDaysAgo: 12 + 9 * i, endedDaysAgo: null })),
  // History: truck 1033 pulled 27731 until 31 days ago; truck 1040 pulled 27730 until 40 days ago. Both trailers are free now.
  { truckUnit: "1033", trailerUnit: "27731", startedDaysAgo: 300, endedDaysAgo: 31 },
  { truckUnit: "1040", trailerUnit: "27730", startedDaysAgo: 400, endedDaysAgo: 40 },
];

const customer = (name: string, status: string, n: number, contact: string, city: string, state: string, terms?: number, notes?: string): SeedCustomer => {
  const slug = name.toLowerCase().replace(/[^a-z]+/g, "");
  return {
    name,
    status,
    mc_number: `MC-${91_000_100 + n * 37}`,
    dot_number: `${93_000_200 + n * 41}`,
    contact_name: contact,
    phone: `(312) 555-01${String(20 + n).padStart(2, "0")}`,
    email: `loads@${slug}.test`,
    billing_email: `ap@${slug}.test`,
    city,
    state,
    payment_terms_days: terms === undefined ? "" : String(terms),
    notes,
  };
};

const DEMO_CUSTOMERS: SeedCustomer[] = [
  customer("TQL", "active", 1, "Megan Fortier", "Cincinnati", "OH"),
  customer("C.H. Robinson", "active", 2, "Derek Haskins", "Eden Prairie", "MN"),
  customer("Coyote Logistics", "active", 3, "Lauren Pike", "Chicago", "IL", 45),
  customer("Echo Global Logistics", "active", 4, "Nate Szabo", "Chicago", "IL"),
  customer("RXO", "active", 5, "Tamika Shaw", "Charlotte", "NC", 21),
  customer("Uber Freight", "active", 6, "Owen Lindqvist", "Chicago", "IL", 15),
  customer("Landstar", "active", 7, "Carla Benning", "Jacksonville", "FL"),
  customer("J.B. Hunt", "active", 8, "Ray Mercado", "Lowell", "AR"),
  customer("Schneider", "active", 9, "Holly Strand", "Green Bay", "WI"),
  customer("Arrive Logistics", "prospect", 10, "Gabe Torrance", "Austin", "TX", undefined, "Rate confirmations requested for Chicago to Dallas lanes."),
  customer("Werner", "inactive", 11, "Jill Amesbury", "Omaha", "NE"),
  customer("Example Freight Brokers", "do_not_use", 12, "Vance Doyle", "Hammond", "IN", undefined, "Two unpaid invoices over 90 days. Do not book."),
  // Point 9's warning: an invented broker, credit declined and rated 1, still bookable.
  { ...customer("Redline Freight Partners", "active", 13, "Corey Valdane", "Gary", "IN", 60), credit_status: "declined", factoring_status: "pending", rating: "1" },
];

const place = (
  name: string,
  address: string,
  city: string,
  state: string,
  zip: string,
  lat: number,
  lng: number,
  extra: { tags?: string; parking?: string; banned?: boolean; timezone?: string; notes?: string; zone?: string; radius?: number } = {},
): SeedPlace => ({
  name,
  address_line1: address,
  city,
  state,
  zip,
  lat: String(lat),
  lng: String(lng),
  timezone: extra.timezone ?? "",
  tags: extra.tags ?? "",
  overnight_parking: extra.parking ?? "unknown",
  is_banned: extra.banned ? "on" : "",
  notes: extra.notes,
  ...(extra.zone ? { zone_kind: extra.zone } : {}),
  ...(extra.radius ? { geofence_radius_m: String(extra.radius) } : {}),
});

const DEMO_PLACES: SeedPlace[] = [
  place("Lakeshore Grocers DC", "100 Larkspur Dock Rd", "Chicago", "IL", "60609", 41.8781, -87.6298, { tags: "shipper, receiver", parking: "no" }),
  place("Demo Carrier Yard", "200 Tallgrass Yard Ln", "Joliet", "IL", "60436", 41.525, -88.0817, { tags: "drop yard", parking: "yes", zone: "yard", radius: 400 }),
  place("Buckeye Home Goods", "300 Quillfeather Pkwy", "Groveport", "OH", "43125", 39.8784, -82.8838, { tags: "receiver" }),
  place("Circle City Paper Co", "400 Bramblewood Ct", "Indianapolis", "IN", "46221", 39.7684, -86.1581, { tags: "shipper" }),
  place("Bluegrass Appliance Plant", "500 Thistlecrest Dr", "Louisville", "KY", "40218", 38.2527, -85.7585, { tags: "shipper", parking: "yes" }),
  place("Riverbend Fulfillment", "600 Pebblemoor Way", "Memphis", "TN", "38118", 35.1495, -90.049, { tags: "receiver", parking: "no" }),
  place("Peachtree Beverage DC", "700 Windlass Hollow Rd", "Atlanta", "GA", "30336", 33.749, -84.388, { tags: "receiver" }),
  place("Queen City Retail DC", "800 Copperfinch Ln", "Charlotte", "NC", "28273", 35.2271, -80.8431, { tags: "receiver" }),
  place("First Coast Cold Storage", "900 Saltmarsh Spur", "Jacksonville", "FL", "32226", 30.3322, -81.6557, { tags: "cold storage, receiver" }),
  place("Raritan Consumer Goods", "110 Gullwing Terminal Rd", "Edison", "NJ", "08837", 40.5187, -74.4121, { tags: "receiver", notes: "Appointments only. Check in at gate 3." }),
  place("Keystone Crossdock", "120 Ironvale Spur", "Harrisburg", "PA", "17112", 40.2732, -76.8867, { tags: "cross-dock" }),
  place("Motor City Parts Depot", "130 Gearwright Ave", "Detroit", "MI", "48209", 42.3314, -83.0458, { tags: "shipper" }),
  place("Northwoods Paper Mill", "140 Birchpulp Rd", "Green Bay", "WI", "54303", 44.5133, -88.0133, { tags: "shipper", parking: "yes" }),
  place("North Star Foods", "150 Lodestar Ln", "Minneapolis", "MN", "55413", 44.9778, -93.265, { tags: "shipper, receiver" }),
  place("Heartland Distribution", "160 Prairiehaven Dr", "Kansas City", "MO", "64161", 39.0997, -94.5786, { tags: "receiver" }),
  place("Trinity Building Supply", "170 Mortarbrook Way", "Dallas", "TX", "75247", 32.7767, -96.797, { tags: "receiver" }),
  place("Border Gateway Warehouse", "180 Nowhere Dock Rd", "Laredo", "TX", "78045", 27.5306, -99.4803, {
    tags: "cross-dock",
    banned: true,
    notes: "Detention over six hours on every visit. Do not book.",
  }),
  place("Franklin Mountain Logistics", "190 Ridgelark Rd", "El Paso", "TX", "79925", 31.7619, -106.485, { tags: "receiver", timezone: "America/Denver" }),
  place("Front Range Grocery DC", "210 Aspenquill Ct", "Denver", "CO", "80216", 39.7392, -104.9903, { tags: "receiver" }),
  place("Wasatch Outdoor Supply", "220 Trailmoss Way", "Salt Lake City", "UT", "84120", 40.7608, -111.891, { tags: "shipper" }),
  place("Sonoran Solar Components", "230 Sunwhistle Rd", "Phoenix", "AZ", "85041", 33.4484, -112.074, { tags: "shipper" }),
  place("Inland Empire Fulfillment", "240 Orangewick Ave", "Ontario", "CA", "91761", 34.0633, -117.6509, { tags: "receiver", parking: "no" }),
  place("Delta Valley Produce", "250 Tulefen Ln", "Stockton", "CA", "95206", 37.9577, -121.2908, { tags: "shipper, cold storage" }),
  place("Columbia River Lumber", "260 Cedarlode Rd", "Portland", "OR", "97203", 45.5152, -122.6784, { tags: "shipper", parking: "yes" }),
  place("Green River Distribution", "270 Fernwater Way", "Kent", "WA", "98032", 47.3809, -122.2348, { tags: "receiver" }),
  place("Demo Carrier Yard FL", "280 Larkmeadow Yard Rd", "Lakeland", "FL", "33805", 28.0895, -81.9598, { tags: "drop yard", parking: "yes", zone: "yard", radius: 400 }),
  place("Demo Carrier Shop", "205 Wrenchwood Ln", "Joliet", "IL", "60436", 41.5282, -88.0765, { tags: "shop", zone: "shop", radius: 200 }),
  place("Low clearance underpass", "290 Cindergate Underpass", "Chicago", "IL", "60608", 41.8527, -87.6547, {
    zone: "restricted",
    radius: 150,
    notes: "Clearance 12 ft 6 in. Trucks must not enter.",
  }),
];

/** Demo Carrier: a small dry-van carrier out of the Chicago area. */
export const DEMO_MASTER_DATA: SeedMasterData = {
  fleetOptions: [
    { kind: "trailer_type", label: "Conestoga" },
    { kind: "ownership", label: "Lease to own" },
  ],
  trucks: DEMO_TRUCKS,
  trailers: DEMO_TRAILERS,
  teams: DEMO_TEAMS,
  drivers: DEMO_DRIVERS,
  assignments: DEMO_ASSIGNMENTS,
  hooks: DEMO_HOOKS,
  customers: DEMO_CUSTOMERS,
  places: DEMO_PLACES,
};

// ── Other Carrier ───────────────────────────────────────────────────────────

/**
 * Other Carrier: two trucks with the demo room's numbers 1041 and 1042 and a
 * driver D-101, on purpose (numbers are unique per room only). Different makes
 * and names, so a screen that mixed the rooms would show it.
 */
export const OTHER_ROOM_MASTER_DATA: SeedMasterData = {
  trucks: [
    { ...truck("1041", "active", "Mack", "Anthem", 2023, "owned", 158_200, 133, 210), vin: "7TMSXTH3000001041" },
    { ...truck("1042", "active", "Mack", "Pinnacle", 2022, "financed", 244_910, 96, 210), vin: "7TMSXTH2000001042" },
  ],
  trailers: [],
  teams: [],
  drivers: [
    {
      fields: {
        driver_number: "D-101",
        first_name: "Glenn",
        last_name: "Harwick",
        status: "active",
        driver_type: "company",
        phone: "(312) 555-0190",
        email: "glenn.harwick@drivers.other-carrier.test",
        hired_on: -500,
        cdl_expires_on: 600,
        medical_card_expires_on: 300,
        home_city: "Bloomington",
        home_state: "IL",
      },
      team: null,
      fleetManagerEmail: null,
    },
  ],
  assignments: [{ driverNumber: "D-101", assetType: "truck", unitNumber: "1041", startedDaysAgo: 90, endedDaysAgo: null }],
  hooks: [],
  // One customer and two places for the other room's three loads (Phase 2), all invented.
  customers: [{ ...customer("Kestrel Lane Brokerage", "active", 40, "Ivy Marchetti", "Peoria", "IL"), email: "loads@kestrellane.test", billing_email: "ap@kestrellane.test" }],
  places: [
    place("Prairie Junction Grain", "310 Haybale Spur", "Bloomington", "IL", "61704", 40.4842, -88.9937, { tags: "shipper" }),
    place("Riverside Can Co", "420 Tinplate Landing", "St. Louis", "MO", "63147", 38.627, -90.1994, { tags: "receiver, shipper" }),
  ],
};
