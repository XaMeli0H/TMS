// Fictional loads of the two demo rooms (Phase 2, Task 8) and the pure plan
// that turns one of them into rows: times, stamps, crew, miles, money and the
// replayed status history.
//
// Every reference number, commodity, weight and note here is invented. The
// customers are the master data's broker names (Phase 1) and one invented
// broker in the other room; the places are the master data's invented
// facilities. Nothing comes from a real document.
//
// Dates are day offsets from the room's today and wall-clock "HH:MM" in the
// stop place's own zone, so the demo is current on any day. No time falls in
// 02:00–02:59 (the hour a spring-forward night skips). What happened is
// replayed through the status machine's own `advance`: each step gets a time
// along the appointments, and every time is kept at or before "now" (planned
// times that would be later are pulled back, keeping their order). Steps are
// recorded when they happened, except the few listed in `recordedLate`.
//
// scripts/seed-steps/loads.ts writes the plans; src/lib/qa/seed-loads.test.ts
// checks them; the end-to-end checks (e2e/loads.spec.ts) count on the numbers
// below (DEMO_LOADS).
import { todayIn, zonedTimeToUtc } from "@/lib/format/datetime";
import { parseDollarsToCents } from "@/lib/format/money";
import { estimateEmptyMiles, estimateLoadedMiles } from "@/lib/loads/miles";
import { advance, type MachineLoad, type Step } from "@/lib/loads/status-machine";
import type { LoadInput } from "@/lib/loads/validate";
import type { BillingStatus, ChargeKind, LoadStatus, LoadType, StopType } from "@/types/database";
import { addDays } from "./master-data";

export interface SeedStop {
  /** A place of the room's master data, by name. */
  place: string;
  type: StopType;
  /** Days from the room's today. */
  day: number;
  /** Window start and end, "HH:MM" in the place's zone. */
  start: string;
  end: string | null;
  reference?: string;
  notes?: string;
  /** First come, first served (migration 0046): start is the opening time, end (if any) the closing time. */
  fcfs?: boolean;
  /** The truck arrived this many minutes after the window closed (a late delivery); default: shortly before the window opens. */
  arriveLateMin?: number;
}

export interface SeedLoad {
  /** The customer's reference: the load's natural key within the room. */
  ref: string;
  /** A customer of the room's master data, by name. */
  customer: string;
  type: LoadType;
  /** A driver number; null for a load without crew. The truck is the one the driver held at the time; the trailer is the one hooked to that truck then. */
  driver: string | null;
  /** The team's second driver (dispatchers, 2026-11-30): a driver number, never the driver. */
  coDriver?: string;
  target: LoadStatus;
  billing: BillingStatus;
  /** The reason a cancelled load was cancelled (its history note). */
  cancelNote?: string;
  stops: SeedStop[];
  charges: { kind: ChargeKind; dollars: string; description?: string }[];
  commodity?: string;
  weightLb?: number;
  notes?: string;
  /** Who dispatches it: a member's sign-in e-mail (default: the room's first dispatcher). */
  dispatcher?: string;
  /** Days between booking and the first pickup's day (default 3). */
  bookedDaysAhead?: number;
  /** For a cancelled load: how far it got before it was cancelled (default booked). */
  cancelFrom?: "booked" | "assigned";
  /** Step labels (as the card shows them) that were entered later than they happened. */
  recordedLate?: string[];
  /** For a paid load: days from the invoice to the payment (default 28). */
  paidAfterDays?: number;
}

// ── Builders ────────────────────────────────────────────────────────────────

const pu = (place: string, day: number, start: string, end: string | null, extra: Partial<SeedStop> = {}): SeedStop => ({ place, type: "pickup", day, start, end, ...extra });
const del = (place: string, day: number, start: string, end: string | null, extra: Partial<SeedStop> = {}): SeedStop => ({ place, type: "delivery", day, start, end, ...extra });
const lh = (dollars: string) => ({ kind: "linehaul" as const, dollars });
const fsc = (dollars: string) => ({ kind: "fuel_surcharge" as const, dollars });

const LAKESHORE = "Lakeshore Grocers DC";
const BUCKEYE = "Buckeye Home Goods";
const CIRCLE = "Circle City Paper Co";
const BLUEGRASS = "Bluegrass Appliance Plant";
const RIVERBEND = "Riverbend Fulfillment";
const PEACHTREE = "Peachtree Beverage DC";
const QUEEN = "Queen City Retail DC";
const FIRST_COAST = "First Coast Cold Storage";
const RARITAN = "Raritan Consumer Goods";
const KEYSTONE = "Keystone Crossdock";
const MOTOR = "Motor City Parts Depot";
const NORTHWOODS = "Northwoods Paper Mill";
const NORTH_STAR = "North Star Foods";
const HEARTLAND = "Heartland Distribution";
const TRINITY = "Trinity Building Supply";
const FRANKLIN = "Franklin Mountain Logistics";
const FRONT_RANGE = "Front Range Grocery DC";
const WASATCH = "Wasatch Outdoor Supply";
const SONORAN = "Sonoran Solar Components";
const INLAND = "Inland Empire Fulfillment";
const DELTA = "Delta Valley Produce";
const COLUMBIA = "Columbia River Lumber";
const GREEN_RIVER = "Green River Distribution";

const OWNER = "owner@demo.tms.local";

// ── Demo Carrier: 30 loads ──────────────────────────────────────────────────

/**
 * A week of a small dry-van carrier out of the Chicago area: 8 booked (no
 * crew yet), 7 on the road (D-101–D-107, one each; D-108 and D-109 stay free
 * for the end-to-end checks), 12 delivered at every billing stage (one hauled
 * by D-112 before he left) and 3 cancelled.
 */
export const DEMO_LOADS: SeedLoad[] = [
  // Booked: no crew yet.
  { ref: "3148201", customer: "TQL", type: "spot", driver: null, target: "booked", billing: "not_ready", commodity: "Canned vegetables", weightLb: 41_800,
    stops: [pu(LAKESHORE, 1, "08:00", "12:00", { reference: "PU 771204" }), del(PEACHTREE, 2, "15:00", "19:00")], charges: [lh("2,150.00"), fsc("285.00")] },
  { ref: "CY-5528190", customer: "Coyote Logistics", type: "spot", driver: null, target: "booked", billing: "not_ready", commodity: "Paper towels", weightLb: 38_500, bookedDaysAhead: 2,
    stops: [pu(CIRCLE, 1, "13:00", "15:00"), del(RARITAN, 3, "07:00", "11:00", { notes: "Appointment confirmed. Gate 3." })], charges: [lh("2,400.00"), fsc("320.00")] },
  { ref: "E1138207", customer: "Echo Global Logistics", type: "contract", driver: null, target: "booked", billing: "not_ready", commodity: "Kraft paper rolls", weightLb: 44_000,
    stops: [pu(NORTHWOODS, 2, "06:00", "10:00"), del(HEARTLAND, 3, "08:00", "12:00")], charges: [lh("1,650.00"), fsc("215.00")] },
  { ref: "UF-2210448", customer: "Uber Freight", type: "spot", driver: null, target: "booked", billing: "not_ready", commodity: "Water heaters", weightLb: 36_200,
    stops: [pu(BLUEGRASS, 2, "09:00", "13:00"), del(TRINITY, 4, "07:00", "11:00")], charges: [lh("2,350.00"), fsc("390.00")] },
  { ref: "JBH-60231", customer: "J.B. Hunt", type: "contract", driver: null, target: "booked", billing: "not_ready", commodity: "Auto parts", weightLb: 29_400,
    stops: [pu(MOTOR, 3, "06:00", "09:00"), del(RIVERBEND, 4, "08:00", "14:00")], charges: [lh("1,900.00")] },
  { ref: "SNI-447120", customer: "Schneider", type: "dedicated", driver: null, target: "booked", billing: "not_ready", commodity: "Breakfast cereal", weightLb: 33_000, dispatcher: OWNER,
    stops: [pu(NORTH_STAR, 3, "07:00", "10:00"), del(LAKESHORE, 4, "05:00", "08:00")], charges: [lh("1,150.00"), fsc("140.00")] },
  { ref: "RXO-771032", customer: "RXO", type: "spot", driver: null, target: "booked", billing: "not_ready", commodity: "New wood pallets", weightLb: 30_000,
    stops: [pu(COLUMBIA, 4, "08:00", "12:00"), del(FRONT_RANGE, 6, "08:00", "15:00", { fcfs: true })], charges: [lh("3,300.00"), fsc("520.00")] },
  { ref: "472910385", customer: "C.H. Robinson", type: "spot", driver: null, target: "booked", billing: "not_ready", commodity: "Camping gear", weightLb: 22_500,
    stops: [pu(WASATCH, 5, "10:00", "14:00"), del(GREEN_RIVER, 7, "07:00", "11:00")], charges: [lh("2,450.00"), fsc("360.00")] },

  // On the road: D-101–D-107, one load each.
  { ref: "LS884213", customer: "Landstar", type: "spot", driver: "D-101", target: "assigned", billing: "not_ready", commodity: "Housewares", weightLb: 27_300, bookedDaysAhead: 2,
    stops: [pu(LAKESHORE, 1, "06:00", "09:00"), del(BUCKEYE, 1, "17:00", "21:00")], charges: [lh("1,250.00"), fsc("165.00")] },
  { ref: "RXO-771488", customer: "RXO", type: "spot", driver: "D-102", target: "en_route_to_shipper", billing: "not_ready", commodity: "Paper plates and cups", weightLb: 31_000, bookedDaysAhead: 2,
    stops: [pu(CIRCLE, 0, "11:00", "14:00"), del(QUEEN, 1, "08:00", "12:00")], charges: [lh("1,600.00"), fsc("210.00")] },
  { ref: "472911204", customer: "C.H. Robinson", type: "spot", driver: "D-103", target: "at_shipper", billing: "not_ready", commodity: "Refrigerators", weightLb: 34_800,
    stops: [pu(BLUEGRASS, 0, "07:00", "10:00", { reference: "BOL 88213" }), del(QUEEN, 1, "07:00", "11:00")], charges: [lh("1,450.00"), fsc("190.00")] },
  { ref: "E1140552", customer: "Echo Global Logistics", type: "contract", driver: "D-104", target: "loaded", billing: "not_ready", commodity: "Brake assemblies", weightLb: 39_000,
    stops: [pu(MOTOR, 0, "06:00", "08:00"), del(HEARTLAND, 1, "14:00", "18:00")], charges: [lh("2,100.00"), fsc("280.00")] },
  // The five-stop load, past its second pickup and on the way to the first delivery.
  { ref: "UF-2213907", customer: "Uber Freight", type: "spot", driver: "D-105", target: "en_route_to_receiver", billing: "not_ready", commodity: "Mixed retail freight", weightLb: 40_500,
    notes: "Three drops. Call each receiver an hour out.",
    stops: [
      pu(CIRCLE, -1, "07:00", "09:00", { reference: "PU 55102" }),
      pu(BLUEGRASS, -1, "13:00", "15:00", { reference: "PU 55103" }),
      del(RIVERBEND, 0, "14:00", "18:00"),
      del(TRINITY, 1, "10:00", "14:00"),
      del(FRANKLIN, 2, "12:00", "16:00", { notes: "Lift gate not needed. Dock 7." }),
    ],
    charges: [lh("4,850.00"), fsc("640.00"), { kind: "misc", dollars: "150.00", description: "Stop-off, 2 extra stops" }] },
  { ref: "SNI-448033", customer: "Schneider", type: "contract", driver: "D-106", target: "en_route_to_receiver", billing: "not_ready", commodity: "Tissue paper", weightLb: 25_500,
    stops: [pu(NORTHWOODS, -1, "08:00", "12:00"), del(RARITAN, 1, "07:00", "11:00")], charges: [lh("2,900.00"), fsc("410.00")] },
  { ref: "CY-5531207", customer: "Coyote Logistics", type: "spot", driver: "D-107", target: "at_receiver", billing: "not_ready", commodity: "Canned tomatoes", weightLb: 43_000,
    stops: [pu(DELTA, -1, "09:00", "12:00"), del(INLAND, 0, "06:00", "08:00")], charges: [lh("1,350.00"), fsc("180.00")] },

  // Delivered: not ready to bill yet (4).
  { ref: "JBH-60118", customer: "J.B. Hunt", type: "contract", driver: "D-108", target: "delivered", billing: "not_ready", commodity: "Packaged snacks", weightLb: 30_200,
    stops: [pu(NORTH_STAR, -2, "07:00", "10:00"), del(LAKESHORE, -1, "06:00", "09:00")], charges: [lh("1,150.00"), fsc("150.00")] },
  { ref: "LS883907", customer: "Landstar", type: "spot", driver: "D-109", target: "delivered", billing: "not_ready", commodity: "Cedar fence boards", weightLb: 42_000,
    stops: [pu(COLUMBIA, -2, "07:00", "09:00"), del(GREEN_RIVER, -2, "13:00", "16:00")], charges: [lh("900.00"), fsc("110.00")] },
  { ref: "3146630", customer: "TQL", type: "spot", driver: "D-101", target: "delivered", billing: "not_ready", commodity: "Corrugated boxes", weightLb: 18_700, recordedLate: ["Mark delivered"],
    stops: [pu(CIRCLE, -4, "08:00", "11:00"), del(NORTH_STAR, -3, "09:00", "13:00")], charges: [lh("1,700.00"), fsc("225.00")] },
  { ref: "CY-5524418", customer: "Coyote Logistics", type: "spot", driver: "D-106", target: "delivered", billing: "not_ready", commodity: "Bottled water", weightLb: 44_500,
    stops: [pu(LAKESHORE, -3, "06:00", "09:00"), del(NORTH_STAR, -2, "07:00", "10:00")], charges: [lh("1,200.00"), fsc("160.00")] },
  // Missing paperwork (2).
  { ref: "RXO-769925", customer: "RXO", type: "spot", driver: "D-102", target: "delivered", billing: "missing_paperwork", commodity: "Washing machines", weightLb: 33_600,
    stops: [pu(BLUEGRASS, -5, "08:00", "11:00"), del(QUEEN, -4, "07:00", "10:00")], charges: [lh("1,450.00"), fsc("190.00")] },
  { ref: "E1135871", customer: "Echo Global Logistics", type: "contract", driver: "D-104", target: "delivered", billing: "missing_paperwork", commodity: "Transmissions", weightLb: 41_000, recordedLate: ["Arrived at receiver"],
    stops: [pu(MOTOR, -6, "07:00", "10:00"), del(KEYSTONE, -5, "08:00", "10:00", { notes: "Unloaded three hours after the appointment." })],
    charges: [lh("1,400.00"), fsc("185.00"), { kind: "detention", dollars: "225.00", description: "3 h at receiver" }] },
  // Ready to bill (2).
  { ref: "3145102", customer: "TQL", type: "spot", driver: "D-103", target: "delivered", billing: "ready_to_bill", commodity: "Dry groceries", weightLb: 42_300,
    stops: [pu(LAKESHORE, -7, "07:00", "10:00"), del(FIRST_COAST, -5, "07:00", "11:00")], charges: [lh("2,600.00"), fsc("345.00")] },
  { ref: "472905562", customer: "C.H. Robinson", type: "spot", driver: "D-107", target: "delivered", billing: "ready_to_bill", commodity: "Solar panels", weightLb: 39_800,
    stops: [pu(SONORAN, -6, "06:00", "09:00"), del(INLAND, -5, "08:00", "12:00")], charges: [lh("1,050.00"), fsc("140.00")] },
  // Billed (2).
  { ref: "UF-2207731", customer: "Uber Freight", type: "spot", driver: "D-105", target: "delivered", billing: "billed", commodity: "Coolers and camp chairs", weightLb: 18_000,
    stops: [pu(WASATCH, -10, "08:00", "11:00"), del(FRONT_RANGE, -9, "07:00", "10:00")], charges: [lh("1,300.00"), fsc("170.00")] },
  { ref: "SNI-445812", customer: "Schneider", type: "dedicated", driver: "D-108", target: "delivered", billing: "billed", commodity: "Ranges and cooktops", weightLb: 35_000, dispatcher: OWNER,
    stops: [pu(BLUEGRASS, -12, "09:00", "12:00"), del(TRINITY, -10, "07:00", "11:00")], charges: [lh("2,250.00"), fsc("300.00")] },
  // Paid (2): the oldest loads, one hauled by D-112 before he left.
  { ref: "E1129044", customer: "Echo Global Logistics", type: "contract", driver: "D-112", target: "delivered", billing: "paid", commodity: "Paperboard", weightLb: 43_800, bookedDaysAhead: 2,
    stops: [pu(NORTHWOODS, -44, "07:00", "10:00"), del(HEARTLAND, -43, "08:00", "12:00")], charges: [lh("1,600.00"), fsc("210.00")] },
  { ref: "JBH-59877", customer: "J.B. Hunt", type: "contract", driver: "D-109", target: "delivered", billing: "paid", commodity: "Canned fruit", weightLb: 41_500,
    stops: [pu(DELTA, -36, "06:00", "09:00"), del(GREEN_RIVER, -34, "08:00", "12:00")], charges: [lh("2,350.00"), fsc("310.00")] },

  // Cancelled (3).
  { ref: "CY-5530044", customer: "Coyote Logistics", type: "spot", driver: null, target: "cancelled", billing: "not_ready", commodity: "Shelf-stable soup", weightLb: 40_000, bookedDaysAhead: 4,
    cancelNote: "Broker covered the load with another carrier.",
    stops: [pu(LAKESHORE, 2, "08:00", "12:00"), del(RIVERBEND, 3, "07:00", "11:00")], charges: [lh("1,500.00")] },
  { ref: "E1139310", customer: "Echo Global Logistics", type: "contract", driver: null, target: "cancelled", billing: "not_ready", commodity: "Pizza boxes, flat", weightLb: 12_000,
    cancelNote: "Shipper pushed the order to next month.",
    stops: [pu(NORTH_STAR, -3, "07:00", "10:00"), del(HEARTLAND, -2, "08:00", "12:00")], charges: [lh("1,350.00")] },
  { ref: "SNI-446201", customer: "Schneider", type: "contract", driver: "D-104", target: "cancelled", billing: "not_ready", commodity: "Axle housings", weightLb: 37_500, cancelFrom: "assigned",
    cancelNote: "Receiver closed for inventory; broker cancelled.",
    stops: [pu(MOTOR, -8, "07:00", "10:00"), del(RIVERBEND, -7, "08:00", "12:00")], charges: [lh("1,800.00"), fsc("240.00"), { kind: "tonu", dollars: "250.00", description: "Truck ordered, not used" }] },
];

// ── Other Carrier: 3 loads ──────────────────────────────────────────────────

/**
 * The other room's own three loads with its own driver D-101 (truck 1041, no
 * trailer). The delivered one is booked on the same day as the demo room's
 * oldest, so both rooms' first load numbers are equal on purpose (numbers
 * count per room).
 */
export const OTHER_ROOM_LOADS: SeedLoad[] = [
  { ref: "KLB-20417", customer: "Kestrel Lane Brokerage", type: "spot", driver: "D-101", target: "delivered", billing: "paid", commodity: "Bagged feed", weightLb: 44_000, bookedDaysAhead: 2, dispatcher: "owner@other.tms.local",
    stops: [pu("Prairie Junction Grain", -44, "07:00", "10:00"), del("Riverside Can Co", -44, "14:00", "17:00")], charges: [lh("900.00"), fsc("95.00")] },
  { ref: "KLB-20533", customer: "Kestrel Lane Brokerage", type: "spot", driver: "D-101", target: "en_route_to_receiver", billing: "not_ready", commodity: "Bagged feed", weightLb: 43_000, dispatcher: "owner@other.tms.local",
    stops: [pu("Prairie Junction Grain", -1, "13:00", "15:00"), del("Riverside Can Co", 0, "08:00", "12:00")], charges: [lh("925.00"), fsc("100.00")] },
  { ref: "KLB-20561", customer: "Kestrel Lane Brokerage", type: "spot", driver: null, target: "booked", billing: "not_ready", commodity: "Steel drums", weightLb: 12_000, dispatcher: "owner@other.tms.local",
    stops: [pu("Riverside Can Co", 2, "07:00", "10:00"), del("Prairie Junction Grain", 2, "14:00", "17:00")], charges: [lh("850.00")] },
];

// ── Stats charts (Phase 6b): who sold each customer's freight ───────────────

/**
 * The sales rep of a seeded load, by its customer (a member's sign-in e-mail),
 * so the Stats tab's Sales distribution has several people and a "No sales
 * rep" share (Uber Freight, Landstar and C.H. Robinson have none). Invented
 * like the rest of the demo.
 */
export const SALES_REP_BY_CUSTOMER: Readonly<Record<string, string>> = {
  TQL: "owner@demo.tms.local",
  "Coyote Logistics": "owner@demo.tms.local",
  RXO: "owner@demo.tms.local",
  "Echo Global Logistics": "dispatch@demo.tms.local",
  "J.B. Hunt": "dispatch@demo.tms.local",
  Schneider: "accounting@demo.tms.local",
  "Kestrel Lane Brokerage": "owner@other.tms.local",
};
// ── end Stats charts (Phase 6b) ──

// ── The plan of one load ────────────────────────────────────────────────────

/** What the planner needs to know about the room: its places and who held which unit when. */
export interface SeedFleet {
  /** A place by name: coordinates and zone. */
  place(name: string): { lat: number | null; lng: number | null; timezone: string } | null;
  /** The truck `driver` held over the whole period and the trailer hooked to that truck over it (unit numbers), or null when no truck. */
  unitsHeld(driver: string, from: Date, to: Date): { truck: string; trailer: string | null } | null;
}

export interface PlannedEvent {
  field: "status" | "billing_status";
  from: string | null;
  to: string;
  /** Index of the stop the step acted at, or null. */
  stop: number | null;
  occurredAt: string;
  recordedAt: string;
  note: string | null;
  /** The step's label (status steps), for recordedLate and the checks. */
  label: string;
}

export interface PlannedLoad {
  ref: string;
  status: LoadStatus;
  billing: BillingStatus;
  driver: string | null;
  truck: string | null;
  trailer: string | null;
  createdAt: string;
  updatedAt: string;
  deliveredAt: string | null;
  cancelledAt: string | null;
  loadedMi: number | null;
  emptyMi: number | null;
  stops: { place: string; type: StopType; start: string; end: string | null; arrivedAt: string | null; departedAt: string | null; fcfs?: boolean; reference: string | null; notes: string | null }[];
  charges: { sequence: number; kind: ChargeKind; cents: number; description: string | null }[];
  events: PlannedEvent[];
  /** The load as the dialog would post it (ids replaced by names), for validateLoadInput. */
  input: LoadInput;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Planned times later than this before now are pulled back to it. */
const LAST_STEP_MARGIN = 15 * MIN;
/** The gap kept between pulled-back steps. */
const PULLED_GAP = 20 * MIN;
/** How much later a step in `recordedLate` was entered. */
const LATE_BY = 95 * MIN;

const iso = (ms: number) => new Date(ms).toISOString();

/** "YYYY-MM-DD" + day offset + "HH:MM" in `tz` → ms. A skipped wall time moves an hour on (the data has none). */
function wall(today: string, day: number, hhmm: string, tz: string): number {
  const local = `${addDays(today, day)}T${hhmm}`;
  const t = zonedTimeToUtc(local, tz) ?? zonedTimeToUtc(`${addDays(today, day)}T${String(Number(hhmm.slice(0, 2)) + 1).padStart(2, "0")}${hhmm.slice(2)}`, tz);
  if (t === null) throw new RangeError(`seed time ${local} does not exist in ${tz}`);
  return Date.parse(t);
}

/** Small variety in when a driver shows up against the window: minutes, by stop position. */
const ARRIVAL_OFFSET = [-25, -10, 15, 5, -5];

/** A fixed small number (0..n-1) from the reference and a salt: the same on every run, different between loads. */
function jitter(ref: string, salt: number, n: number): number {
  let h = salt * 31 + 7;
  for (const ch of ref) h = (h * 33 + ch.charCodeAt(0)) % 1_000_003;
  return h % n;
}

/**
 * The rows of `load` in a room whose zone is `tz`, on the day `today` (the
 * room's), as of `now`. Throws on data the seed cannot write (an unknown
 * place, a driver without a truck, a target the machine cannot reach).
 */
export function planLoad(load: SeedLoad, today: string, tz: string, now: Date, fleet: SeedFleet, previousDrop: (truck: string, before: number) => string | null = () => null): PlannedLoad {
  const nowMs = now.getTime();
  const places = load.stops.map((s) => {
    const p = fleet.place(s.place);
    if (!p) throw new Error(`load ${load.ref}: no place ${s.place}`);
    return p;
  });
  const windows = load.stops.map((s, i) => ({
    start: wall(today, s.day, s.start, places[i].timezone),
    end: s.end === null ? null : wall(today, s.day, s.end, places[i].timezone),
  }));

  // 1. Which steps happen, by replaying the machine with placeholder times (the crew is a placeholder too).
  const target = load.target === "cancelled" ? (load.cancelFrom ?? "booked") : load.target;
  const crewed = load.driver !== null;
  const machineStops = load.stops.map((s, i) => ({ id: String(i), stop_type: s.type, arrived_at: null, departed_at: null }));
  let m: MachineLoad = { status: "booked", billing_status: "not_ready", driver_id: crewed ? "d" : null, truck_id: crewed ? "t" : null, delivered_at: null, stops: machineStops };
  const steps: Step[] = [];
  for (let k = 0; m.status !== target; k++) {
    const placeholder = iso(nowMs + k * MIN);
    const r = advance(m, placeholder, placeholder);
    if (!r.ok) throw new Error(`load ${load.ref}: cannot reach ${target} (${r.code} at ${m.status})`);
    steps.push(r.step);
    m = r.load;
    if (k > 100) throw new Error(`load ${load.ref}: no end`);
  }

  // 2. Planned times: booking, each step along the windows, billing, cancel.
  const firstDay = load.stops[0].day;
  // Booked a few days ahead (never later than yesterday unless the data says so), in office hours.
  const lead = load.bookedDaysAhead ?? Math.max(3, firstDay + 1);
  const bookedAt = `${String(8 + jitter(load.ref, 1, 8)).padStart(2, "0")}:${String(jitter(load.ref, 2, 12) * 5).padStart(2, "0")}`;
  const created = wall(today, firstDay - lead, bookedAt, tz);
  const arrivalPlan = (i: number) => {
    const late = load.stops[i].arriveLateMin;
    if (late !== undefined) return (windows[i].end ?? windows[i].start) + late * MIN;
    return windows[i].start + (ARRIVAL_OFFSET[i % ARRIVAL_OFFSET.length] + jitter(load.ref, 10 + i, 11) - 5) * MIN;
  };
  const times: number[] = [created];
  for (const step of steps) {
    const prev = times[times.length - 1];
    const stop = step.stopId === null ? null : Number(step.stopId);
    let t: number;
    switch (step.action) {
      case "assign":
        t = Math.min(created + 70 * MIN + jitter(load.ref, 3, 30) * 7 * MIN, arrivalPlan(0) - 6 * HOUR);
        break;
      case "start":
        t = arrivalPlan(0) - 2 * HOUR - jitter(load.ref, 4, 9) * 10 * MIN;
        break;
      case "arrive":
        t = Math.max(arrivalPlan(stop!), prev + 45 * MIN);
        break;
      case "load":
        t = prev + (70 + jitter(load.ref, 20 + stop!, 7) * 10) * MIN;
        break;
      case "depart":
        t = prev + (load.stops[stop!].type === "pickup" ? 15 + jitter(load.ref, 30 + stop!, 4) * 5 : 85 + jitter(load.ref, 30 + stop!, 6) * 10) * MIN;
        break;
    }
    times.push(Math.max(t, prev + PULLED_GAP));
  }
  type Extra = { field: "status" | "billing_status"; from: string; to: string; note: string | null; label: string };
  const extras: Extra[] = [];
  if (load.target === "cancelled") {
    extras.push({ field: "status", from: target, to: "cancelled", note: load.cancelNote ?? null, label: "Cancelled" });
    times.push(times[times.length - 1] + 22 * HOUR);
  }
  if (load.target === "delivered") {
    const path: Record<BillingStatus, BillingStatus[]> = {
      not_ready: [],
      missing_paperwork: ["missing_paperwork"],
      ready_to_bill: ["ready_to_bill"],
      billed: ["ready_to_bill", "billed"],
      paid: ["ready_to_bill", "billed", "paid"],
    };
    // Accounting works office hours in the room's zone: the next morning after delivery, billed later that day, paid on terms.
    const morningAfter = (t: number, days: number) => wall(todayIn(tz, new Date(t)), days, `${String(9 + jitter(load.ref, 40 + days, 3)).padStart(2, "0")}:${String(jitter(load.ref, 41, 12) * 5).padStart(2, "0")}`, tz);
    let from: BillingStatus = "not_ready";
    for (const to of path[load.billing]) {
      const prev = times[times.length - 1];
      times.push(to === "paid" ? morningAfter(prev, load.paidAfterDays ?? 28) : to === "billed" ? prev + 2 * HOUR + 10 * MIN : morningAfter(prev, 1));
      extras.push({ field: "billing_status", from, to, note: null, label: `Billing: ${to}` });
      from = to;
    }
  } else if (load.billing !== "not_ready") {
    throw new Error(`load ${load.ref}: billing moves only after delivery`);
  }

  // 3. Nothing after now: pull late times back, keeping order and a gap.
  const planned = [...times];
  times[times.length - 1] = Math.min(times[times.length - 1], nowMs - LAST_STEP_MARGIN);
  for (let i = times.length - 2; i >= 0; i--) times[i] = Math.min(times[i], times[i + 1] - PULLED_GAP);

  // 3b. Today's windows move with today's pulled-back steps (review minor 3): a
  //     day-0 stop the truck reached keeps its arrival where it was planned
  //     against the window (the arrival's pull-back moves the window too), and
  //     the day-0 stop the truck is heading for or standing at moves with the
  //     load's latest step. So an "at receiver" load is never shown hours away
  //     from its window, whatever the hour the seed runs. Later days and
  //     earlier days are not moved (nothing on them is pulled back that far).
  const onTheRoad = load.target !== "booked" && load.target !== "delivered" && load.target !== "cancelled";
  const currentStop = m.stops.findIndex((x) => x.departed_at === null);
  const shiftOf = (stop: number): number => {
    if (load.stops[stop].day !== 0) return 0;
    const arrive = steps.findIndex((st) => st.action === "arrive" && st.stopId === String(stop));
    // times[k] is the time of steps[k - 1]; times[steps.length] the latest status step.
    const k = arrive >= 0 ? arrive + 1 : onTheRoad && stop === currentStop ? steps.length : -1;
    return k < 0 ? 0 : Math.min(0, times[k] - planned[k]);
  };
  for (let i = 0; i < windows.length; i++) {
    const d = shiftOf(i);
    if (d === 0) continue;
    windows[i] = { start: windows[i].start + d, end: windows[i].end === null ? null : windows[i].end! + d };
  }

  // 4. Replay for real with those times: the machine checks order, the future and the 60 days.
  //    Each step is judged at the moment it was entered, which is when it
  //    happened (shortly after, at most): the 60-day limit binds a person who
  //    types an old time today, not a trip entered as it went (the history of
  //    scripts/seed-data/history.ts goes back 12 weeks). A step at or before
  //    now is stored exactly as planned either way.
  m = { ...m, status: "booked", billing_status: "not_ready", delivered_at: null, stops: machineStops };
  const events: PlannedEvent[] = [{ field: "status", from: null, to: "booked", stop: null, occurredAt: iso(times[0]), recordedAt: iso(times[0]), note: null, label: "Booked" }];
  steps.forEach((planned, k) => {
    const at = iso(times[k + 1]);
    const r = advance(m, at, iso(Math.min(nowMs, times[k + 1] + HOUR)));
    if (!r.ok) throw new Error(`load ${load.ref}: ${planned.label} at ${at}: ${r.code}`);
    events.push({ field: "status", from: m.status, to: r.load.status, stop: r.step.stopId === null ? null : Number(r.step.stopId), occurredAt: at, recordedAt: at, note: null, label: r.step.label });
    m = r.load;
  });
  extras.forEach((x, k) => {
    const at = iso(times[steps.length + 1 + k]);
    events.push({ field: x.field, from: x.from, to: x.to, stop: null, occurredAt: at, recordedAt: at, note: x.note, label: x.label });
  });
  for (const label of load.recordedLate ?? []) {
    const k = events.findIndex((x) => x.label === label);
    if (k < 0) throw new Error(`load ${load.ref}: no step ${label} to record late`);
    const e = events[k];
    // Entered later, but never after the next step happened (that one could not have been entered first).
    const next = events[k + 1] ? Date.parse(events[k + 1].occurredAt) : Infinity;
    const late = Math.min(Date.parse(e.occurredAt) + LATE_BY, next, nowMs);
    if (late - Date.parse(e.occurredAt) > 5 * MIN) e.recordedAt = iso(late);
  }

  // 5. Crew: the units the driver held from the first step after booking until the last step (or now, while on the road).
  const tripFrom = times.length > 1 ? times[1] : times[0];
  const tripTo = load.target === "delivered" || load.target === "cancelled" ? times[steps.length] : nowMs;
  let units: { truck: string; trailer: string | null } | null = null;
  if (load.driver !== null) {
    units = fleet.unitsHeld(load.driver, new Date(tripFrom), new Date(tripTo));
    if (!units) throw new Error(`load ${load.ref}: ${load.driver} held no truck then`);
  }

  // 6. Miles: loaded over the stops; empty from the truck's previous drop.
  const loaded = estimateLoadedMiles(places);
  let emptyMi: number | null = null;
  if (units) {
    // As the form estimates them: from the truck's last drop; unknown without one.
    const fromName = previousDrop(units.truck, tripFrom);
    const from = fromName ? fleet.place(fromName) : null;
    emptyMi = from ? estimateEmptyMiles(from, places[0]) : null;
  }

  const charges = load.charges.map((c, i) => {
    const cents = parseDollarsToCents(c.dollars);
    if (cents === null) throw new Error(`load ${load.ref}: amount ${c.dollars}`);
    return { sequence: i + 1, kind: c.kind, cents, description: c.description ?? null };
  });
  const stops = load.stops.map((s, i) => ({
    place: s.place,
    type: s.type,
    start: iso(windows[i].start),
    end: windows[i].end === null ? null : iso(windows[i].end!),
    arrivedAt: m.stops[i].arrived_at,
    departedAt: m.stops[i].departed_at,
    fcfs: s.fcfs === true,
    reference: s.reference ?? null,
    notes: s.notes ?? null,
  }));
  const lastStatus = events.filter((e) => e.field === "status").at(-1)!;
  return {
    ref: load.ref,
    status: load.target,
    billing: load.billing,
    driver: load.driver,
    truck: units?.truck ?? null,
    trailer: units?.trailer ?? null,
    createdAt: iso(times[0]),
    updatedAt: events.reduce((a, e) => (e.recordedAt > a ? e.recordedAt : a), events[0].recordedAt),
    deliveredAt: m.delivered_at,
    cancelledAt: load.target === "cancelled" ? lastStatus.occurredAt : null,
    loadedMi: loaded.miles,
    emptyMi,
    stops,
    charges,
    events,
    input: {
      customer_id: load.customer,
      customer_ref: load.ref,
      load_type: load.type,
      dispatcher_member_id: null,
      sales_rep_member_id: null,
      co_driver_id: load.coDriver ?? null,
      driver_id: load.driver,
      truck_id: units?.truck ?? null,
      trailer_id: units?.trailer ?? null,
      commodity: load.commodity ?? null,
      weight_lb: load.weightLb ?? null,
      loaded_mi: loaded.miles,
      empty_mi: emptyMi,
      notes: load.notes ?? null,
      stops: load.stops.map((s, i) => ({ id: null, stop_type: s.type, place_id: s.place, appointment_start: stops[i].start, appointment_end: stops[i].end, fcfs: s.fcfs === true, reference: s.reference ?? null, notes: s.notes ?? null })),
      charges: charges.map((c) => ({ id: null, kind: c.kind, amount_cents: c.cents, description: c.description })),
    },
  };
}

/**
 * Plans every load of a room in booking order (the order the seed inserts
 * them, so load numbers rise with the booking date), each truck's empty miles
 * counted from its previous load's last drop.
 */
export function planRoom(loads: readonly SeedLoad[], today: string, tz: string, now: Date, fleet: SeedFleet): PlannedLoad[] {
  // First pass without empty miles to learn each load's booking and drop.
  const first = loads.map((l) => planLoad(l, today, tz, now, fleet));
  const drops = first
    .filter((p) => p.truck !== null && p.status !== "cancelled")
    .map((p) => ({ truck: p.truck!, at: Date.parse(p.events[1]?.occurredAt ?? p.createdAt), place: p.stops.at(-1)!.place }));
  const previousDrop = (truck: string, before: number) => {
    const earlier = drops.filter((d) => d.truck === truck && d.at < before).sort((a, b) => b.at - a.at);
    return earlier[0]?.place ?? null;
  };
  return loads
    .map((l) => planLoad(l, today, tz, now, fleet, previousDrop))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.ref.localeCompare(b.ref));
}

/** The plan's end state as the status machine sees it (for the checks). */
export function plannedMachine(p: PlannedLoad): MachineLoad {
  return {
    status: p.status,
    billing_status: p.billing,
    driver_id: p.driver,
    truck_id: p.truck,
    delivered_at: p.deliveredAt,
    stops: p.stops.map((s, i) => ({ id: String(i), stop_type: s.type, arrived_at: s.arrivedAt, departed_at: s.departedAt })),
  };
}

