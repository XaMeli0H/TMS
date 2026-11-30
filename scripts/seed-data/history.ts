// Fictional load history of the two demo rooms: twelve weeks of delivered
// loads before the week of scripts/seed-data/loads.ts, so the weekly charts of
// Reports › Stats, the Reports tables, Accounting and Payroll have a past.
//
// Pure and deterministic: the loads are built here from the master data's
// places (scripts/seed-data/master-data.ts) by a fixed rule, never a random
// number. Each driver runs a chain of loads inside the windows below: a
// window lies between the driver's own loads of loads.ts (never over them),
// inside the period the driver held the truck (master data, assignments), and
// ends near the pickup of the driver's next load there, so the empty miles
// stay those of a carrier that plans its backhauls. One load at a time, the
// next pickup the day after a delivery, a day off after six days on the road.
//
// What a load gets: a lane of its network (pickup and delivery among the
// master data's places), a broker of the master data with that broker's own
// kind of reference (a number range no load of loads.ts, the Planner or the
// live demo uses), a rate that falls with the distance, a fuel surcharge on
// most, now and then detention or a lumper, now and then a late delivery.
// Billing as an office would have it: invoiced the morning after delivery,
// paid on the broker's terms; a few recent ones still in Ready to bill, a
// few old ones still unpaid. Dates are day offsets from the room's today, as
// in loads.ts; the seed writes these loads with the others (loadsForRoom),
// their papers (scripts/seed-steps/documents.ts), invoices
// (scripts/seed-steps/invoices.ts) and the drivers' settlements
// (scripts/seed-steps/payroll.ts); the fuel of the trucks
// (scripts/seed-data/expenses.ts) follows the miles driven here.
//
// Every reference, commodity and amount is invented.
import { greatCircleMiles, ROAD_FACTOR } from "@/lib/dispatch/distance";
import type { ChargeKind, LoadType } from "@/types/database";
import type { RoomKey } from "./foundation";
import type { SeedLoad, SeedStop } from "./loads";
import { DEMO_MASTER_DATA, type SeedMasterData } from "./master-data";

/** How many weeks of history the demo room gets. */
export const HISTORY_WEEKS = 12;
/** The first pickup day of the history (both rooms): far enough back to fill the 12 weekly bars on any weekday. */
export const HISTORY_FIRST_DAY = -84;

// ── Places and networks ─────────────────────────────────────────────────────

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

type Network = "east" | "west" | "all";

const EAST = [LAKESHORE, BUCKEYE, CIRCLE, BLUEGRASS, RIVERBEND, PEACHTREE, QUEEN, FIRST_COAST, RARITAN, KEYSTONE, MOTOR, NORTHWOODS, NORTH_STAR, HEARTLAND, TRINITY];
const WEST = [FRONT_RANGE, WASATCH, SONORAN, INLAND, DELTA, COLUMBIA, GREEN_RIVER, FRANKLIN];
const NETWORKS: Record<Network, readonly string[]> = { east: EAST, west: WEST, all: [...EAST, ...WEST] };
/** The farthest a truck runs empty to its next pickup, by network. */
const MAX_EMPTY: Record<Network, number> = { east: 360, west: 470, all: 470 };
/** How much a planner avoids reloading where the truck just unloaded (the West has few places, so less there). */
const RELOAD_PENALTY: Record<Network, number> = { east: 450, west: 160, all: 300 };

/** What each place ships (the commodity of a load picked up there), invented. */
const GOODS: Record<string, readonly string[]> = {
  [LAKESHORE]: ["Dry groceries", "Canned vegetables", "Bottled water"],
  [BUCKEYE]: ["Housewares", "Ready-to-assemble furniture"],
  [CIRCLE]: ["Paper towels", "Copy paper", "Corrugated boxes"],
  [BLUEGRASS]: ["Refrigerators", "Washing machines", "Ranges and cooktops"],
  [RIVERBEND]: ["Mixed retail freight", "Palletized parcels"],
  [PEACHTREE]: ["Canned soft drinks", "Bottled tea"],
  [QUEEN]: ["Store returns", "Mixed retail freight"],
  [FIRST_COAST]: ["Shelf-stable juice", "Canned citrus"],
  [RARITAN]: ["Household cleaners", "Personal care products"],
  [KEYSTONE]: ["Consolidated retail freight", "Paper goods"],
  [MOTOR]: ["Auto parts", "Brake assemblies", "Wheel hubs"],
  [NORTHWOODS]: ["Kraft paper rolls", "Paperboard"],
  [NORTH_STAR]: ["Breakfast cereal", "Packaged snacks"],
  [HEARTLAND]: ["Pet food", "Lawn and garden supplies"],
  [TRINITY]: ["Ceramic tile", "Bagged mortar"],
  [FRANKLIN]: ["Appliance parts", "Electronics"],
  [FRONT_RANGE]: ["Dry groceries", "Bottled water"],
  [WASATCH]: ["Camping gear", "Coolers and camp chairs"],
  [SONORAN]: ["Solar panels", "Inverters"],
  [INLAND]: ["Mixed retail freight", "Patio furniture"],
  [DELTA]: ["Canned tomatoes", "Canned fruit", "Dried beans"],
  [COLUMBIA]: ["Cedar fence boards", "New wood pallets"],
  [GREEN_RIVER]: ["Paper goods", "Household goods"],
};

// ── Brokers ─────────────────────────────────────────────────────────────────

type Broker = {
  name: string;
  type: LoadType;
  /** Reference of the i-th history load of this broker: the same length as the broker's references in loads.ts, a range they do not use. */
  ref: (i: number) => string;
  /** Days the broker takes to pay (its terms, give or take). */
  paysAfter: number;
  /** Share of its loads with a separate fuel surcharge line, out of 10. */
  fuelLine: number;
};

const digits = (n: number, width: number) => String(n).padStart(width, "0");

const BROKERS: readonly Broker[] = [
  { name: "TQL", type: "spot", ref: (i) => `313${digits(1207 + i * 37, 4)}`, paysAfter: 31, fuelLine: 6 },
  { name: "C.H. Robinson", type: "spot", ref: (i) => `4728${digits(10331 + i * 53, 5)}`, paysAfter: 30, fuelLine: 7 },
  { name: "Coyote Logistics", type: "spot", ref: (i) => `CY-551${digits(1043 + i * 29, 4)}`, paysAfter: 44, fuelLine: 7 },
  { name: "Echo Global Logistics", type: "contract", ref: (i) => `E110${digits(2215 + i * 41, 4)}`, paysAfter: 30, fuelLine: 10 },
  { name: "RXO", type: "spot", ref: (i) => `RXO-75${digits(1180 + i * 31, 4)}`, paysAfter: 22, fuelLine: 6 },
  { name: "Uber Freight", type: "spot", ref: (i) => `UF-219${digits(1450 + i * 43, 4)}`, paysAfter: 16, fuelLine: 5 },
  { name: "Landstar", type: "spot", ref: (i) => `LS87${digits(1022 + i * 47, 4)}`, paysAfter: 32, fuelLine: 7 },
  { name: "J.B. Hunt", type: "contract", ref: (i) => `JBH-58${digits(104 + i * 7, 3)}`, paysAfter: 30, fuelLine: 10 },
  { name: "Schneider", type: "dedicated", ref: (i) => `SNI-43${digits(1205 + i * 23, 4)}`, paysAfter: 30, fuelLine: 10 },
];
/** How often each broker gets a load (out of the sum), by index into BROKERS. */
const BROKER_WEIGHTS = [5, 4, 4, 4, 3, 3, 3, 3, 3];

const OWNER = "owner@demo.tms.local";
const DISPATCH = "dispatch@demo.tms.local";

// ── Drivers' windows ────────────────────────────────────────────────────────

/**
 * Where a driver's history may run: pickups from day `from`, deliveries by
 * day `to` (offsets from today), on `truck`, starting at `start` (a place, or
 * "chain": where the driver's previous window ended) and ending near `end`
 * (the pickup of the driver's next load in loads.ts), on `network`.
 */
export type HistoryWindow = { driver: string; truck: string; from: number; to: number; start: string | "chain"; end: string | null; network: Network };

/**
 * Demo Carrier's windows, around the loads of loads.ts and inside the
 * assignments of the master data, booking included (a load is booked and
 * assigned three days before its pickup, and its crew is the units the driver
 * held from then on): D-101 drove 1041 until 41 days ago and has had 1031
 * for 40; D-102 has had 1032 for 57 days, D-103 1033 for 74; D-112 had 1040
 * until he left 40 days ago. D-105, D-107 and D-109 haul in the West
 * (their loads of loads.ts are out there), the others east of the Rockies.
 */
export const DEMO_WINDOWS: readonly HistoryWindow[] = [
  { driver: "D-101", truck: "1041", from: -84, to: -43, start: LAKESHORE, end: null, network: "east" },
  { driver: "D-101", truck: "1031", from: -36, to: -6, start: LAKESHORE, end: CIRCLE, network: "east" },
  { driver: "D-102", truck: "1032", from: -53, to: -7, start: CIRCLE, end: BLUEGRASS, network: "east" },
  { driver: "D-103", truck: "1033", from: -70, to: -9, start: BLUEGRASS, end: LAKESHORE, network: "east" },
  { driver: "D-104", truck: "1034", from: -84, to: -13, start: MOTOR, end: null, network: "east" },
  { driver: "D-104", truck: "1034", from: -9, to: -7, start: "chain", end: MOTOR, network: "east" },
  { driver: "D-104", truck: "1034", from: -4, to: -3, start: KEYSTONE, end: MOTOR, network: "east" },
  { driver: "D-105", truck: "1035", from: -84, to: -12, start: FRONT_RANGE, end: WASATCH, network: "west" },
  { driver: "D-105", truck: "1035", from: -8, to: -3, start: FRONT_RANGE, end: CIRCLE, network: "all" },
  { driver: "D-106", truck: "1036", from: -84, to: -5, start: NORTHWOODS, end: LAKESHORE, network: "east" },
  { driver: "D-107", truck: "1037", from: -84, to: -8, start: INLAND, end: SONORAN, network: "west" },
  { driver: "D-107", truck: "1037", from: -4, to: -3, start: INLAND, end: DELTA, network: "west" },
  { driver: "D-108", truck: "1038", from: -84, to: -14, start: HEARTLAND, end: BLUEGRASS, network: "east" },
  { driver: "D-108", truck: "1038", from: -9, to: -4, start: TRINITY, end: NORTH_STAR, network: "east" },
  { driver: "D-109", truck: "1039", from: -84, to: -38, start: FRONT_RANGE, end: DELTA, network: "west" },
  { driver: "D-109", truck: "1039", from: -33, to: -4, start: GREEN_RIVER, end: COLUMBIA, network: "west" },
  { driver: "D-112", truck: "1040", from: -84, to: -46, start: NORTH_STAR, end: NORTHWOODS, network: "east" },
];

// ── The rule ────────────────────────────────────────────────────────────────

/** A fixed number 0..n-1 from a key and a salt: the same on every run. */
function hash(key: string, salt: number, n: number): number {
  let h = 2166136261 ^ salt;
  for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
  return (h >>> 0) % n;
}

function placeOf(data: SeedMasterData, name: string): { lat: number; lng: number } {
  const p = data.places.find((x) => x.name === name);
  if (!p) throw new Error(`history: no place ${name}`);
  return { lat: Number(p.lat), lng: Number(p.lng) };
}

/** Road miles between two places as the load form estimates them (great circle × 1.2), rounded to a mile. */
export function laneMiles(data: SeedMasterData, a: string, b: string): number {
  return a === b ? 0 : Math.round(greatCircleMiles(placeOf(data, a), placeOf(data, b)) * ROAD_FACTOR);
}

/** Days from pickup to delivery for a run of `miles`. */
export function transitDays(miles: number): number {
  return miles <= 320 ? 0 : miles <= 820 ? 1 : miles <= 1320 ? 2 : 3;
}

/** One planned run of the history, before it becomes a SeedLoad. */
export type HistoryRun = { driver: string; truck: string; from: string; to: string; pickupDay: number; deliveryDay: number; loadedMi: number; emptyMi: number };

/**
 * The runs of one window: from its start, each next lane chosen by a fixed
 * score (short empty, a long enough loaded run, near the window's end place
 * when the window closes, a fixed jitter for variety), until no lane fits
 * before the window's last day.
 */
function chainOf(w: HistoryWindow, startAt: string, data: SeedMasterData): HistoryRun[] {
  const nodes = NETWORKS[w.network];
  const runs: HistoryRun[] = [];
  let at = startAt;
  let day = w.from;
  let onSince = w.from;
  for (let guard = 0; guard < 100; guard++) {
    let best: { from: string; to: string; loaded: number; empty: number; delivery: number; score: number } | null = null;
    for (const from of nodes) {
      const empty = laneMiles(data, at, from);
      if (empty > MAX_EMPTY[w.network]) continue;
      for (const to of nodes) {
        if (to === from) continue;
        const loaded = laneMiles(data, from, to);
        // A paid run worth the trip: never more empty than 60% of the loaded miles.
        if (loaded < 180 || loaded > 1320 || empty > 0.6 * loaded) continue;
        const delivery = day + transitDays(loaded);
        if (delivery > w.to) continue;
        const left = w.to - delivery;
        const homing = w.end === null ? 0 : laneMiles(data, to, w.end) * (left <= 1 ? 4 : left <= 3 ? 1.5 : left <= 5 ? 0.4 : 0);
        // The same lane again within the driver's last three runs is a dull week.
        const repeat = runs.slice(-3).some((r) => r.from === from && r.to === to) ? 200 : 0;
        const score = 0.8 * empty + (from === at ? RELOAD_PENALTY[w.network] : 0) - 0.45 * Math.min(loaded, 800) + homing + repeat + hash(`${w.driver}:${day}:${from}:${to}`, 7, 320);
        if (best === null || score < best.score) best = { from, to, loaded, empty, delivery, score };
      }
    }
    if (best === null) break;
    runs.push({ driver: w.driver, truck: w.truck, from: best.from, to: best.to, pickupDay: day, deliveryDay: best.delivery, loadedMi: best.loaded, emptyMi: best.empty });
    at = best.to;
    day = best.delivery + 1;
    // A day off after six days on the road (the 34-hour restart, home time now and then).
    if (day - onSince >= 6) {
      day += 1 + (hash(`${w.driver}:${day}`, 3, 5) === 0 ? 1 : 0);
      onSince = day;
    }
  }
  return runs;
}

/** Every run of a room's windows, in window order (a "chain" window starts where the one before it ended). */
export function historyRuns(windows: readonly HistoryWindow[], data: SeedMasterData): HistoryRun[] {
  const out: HistoryRun[] = [];
  const lastDrop = new Map<string, string>();
  for (const w of windows) {
    const start = w.start === "chain" ? lastDrop.get(w.driver) : w.start;
    if (start === undefined) throw new Error(`history: ${w.driver} has no window before a chained one`);
    const runs = chainOf(w, start, data);
    if (runs.length) lastDrop.set(w.driver, runs.at(-1)!.to);
    out.push(...runs);
  }
  return out;
}

const dollars = (cents: number) => {
  const whole = Math.trunc(cents / 100);
  return `${whole.toLocaleString("en-US")}.${digits(cents % 100, 2)}`;
};

/** The appointment windows of a run: same-day runs in the morning and afternoon; longer ones a morning or afternoon pickup and a morning delivery. */
function windowsOf(r: HistoryRun, key: string): { pickup: [string, string]; delivery: [string, string] } {
  if (r.deliveryDay === r.pickupDay) return { pickup: ["06:00", "09:00"], delivery: r.loadedMi > 200 ? ["15:00", "19:00"] : ["13:00", "17:00"] };
  if (r.deliveryDay === r.pickupDay + 1) {
    const afternoon = hash(key, 11, 3) === 0;
    return { pickup: afternoon ? ["13:00", "16:00"] : ["07:00", "11:00"], delivery: hash(key, 12, 2) === 0 ? ["07:00", "11:00"] : ["08:00", "12:00"] };
  }
  return { pickup: ["08:00", "12:00"], delivery: ["08:00", "12:00"] };
}

/** All-in dollars per loaded mile (cents) for a run of `miles`: short runs pay more a mile. */
function ratePerMile(miles: number, key: string, type: LoadType): number {
  const base = miles < 350 ? 340 : miles < 600 ? 296 : miles < 900 ? 268 : 244;
  return base + hash(key, 21, 31) - 15 - (type === "spot" ? 0 : 8);
}

/** Billing of a load delivered on `deliveryDay`: paid when the broker's terms have run out (a few slow payers excepted), else billed. */
function billingOf(deliveryDay: number, paysAfter: number, key: string): { billing: SeedLoad["billing"]; paidAfterDays?: number } {
  const after = paysAfter - 3 + hash(key, 31, 8);
  const slow = hash(key, 32, 14) === 0;
  // The payment lands the morning after the invoice + `after` days; never later than the day before yesterday.
  if (!slow && deliveryDay + 1 + after <= -2) return { billing: "paid", paidAfterDays: after };
  return { billing: "billed" };
}

/** The SeedLoad of each run: broker, reference, charges, billing, dispatcher. */
export function historyLoadsOf(runs: readonly HistoryRun[], opts: { readyToBill: number }): SeedLoad[] {
  const weights = BROKER_WEIGHTS.flatMap((w, i) => Array<number>(w).fill(i));
  const used = new Map<string, number>();
  // The most recent deliveries stay in Ready to bill (papers in, invoice not yet made).
  const ready = new Set(
    [...runs]
      .map((r, i) => ({ r, i }))
      .sort((a, b) => b.r.deliveryDay - a.r.deliveryDay || a.i - b.i)
      .slice(0, opts.readyToBill)
      .map((x) => x.i),
  );
  return runs.map((r, i): SeedLoad => {
    const key = `${r.driver}:${r.pickupDay}:${r.from}:${r.to}`;
    const broker = BROKERS[weights[hash(key, 1, weights.length)]];
    const n = used.get(broker.name) ?? 0;
    used.set(broker.name, n + 1);
    const goods = GOODS[r.from] ?? ["Mixed freight"];
    const perMile = ratePerMile(r.loadedMi, key, broker.type);
    const fuelLine = hash(key, 22, 10) < broker.fuelLine;
    const fscPerMile = 38 + hash(key, 23, 9);
    const allIn = r.loadedMi * perMile;
    const fsc = fuelLine ? Math.round((r.loadedMi * fscPerMile) / 100) * 100 : 0;
    // Linehaul in whole $5, at least $750 for a short run.
    const linehaul = Math.max(75_000, Math.round((allIn - fsc) / 500) * 500);
    const charges: { kind: ChargeKind; dollars: string; description?: string }[] = [{ kind: "linehaul", dollars: dollars(linehaul) }];
    if (fsc > 0) charges.push({ kind: "fuel_surcharge", dollars: dollars(fsc) });
    const extra = hash(key, 24, 25);
    if (extra < 2) {
      const hours = 2 + hash(key, 25, 3);
      charges.push({ kind: "detention", dollars: dollars(hours * 7_500), description: `${hours} h at receiver` });
    } else if (extra === 2) {
      charges.push({ kind: "lumper", dollars: dollars(15_000 + hash(key, 26, 5) * 2_500), description: "Lumper at receiver" });
    }
    const late = hash(key, 27, 16) === 0;
    const w = windowsOf(r, key);
    const deliveryStop: SeedStop = { place: r.to, type: "delivery", day: r.deliveryDay, start: w.delivery[0], end: w.delivery[1] };
    if (late) {
      deliveryStop.arriveLateMin = 35 + hash(key, 28, 8) * 15;
      deliveryStop.notes = "Arrived after the window: traffic on the interstate.";
    }
    const billing = ready.has(i) ? { billing: "ready_to_bill" as const } : billingOf(r.deliveryDay, broker.paysAfter, key);
    const teamSouth = ["D-106", "D-107", "D-108", "D-109"].includes(r.driver);
    return {
      ref: broker.ref(n),
      customer: broker.name,
      type: broker.type,
      driver: r.driver,
      target: "delivered",
      ...billing,
      commodity: goods[hash(key, 2, goods.length)],
      weightLb: 18_000 + hash(key, 5, 27) * 1_000,
      dispatcher: teamSouth && hash(key, 6, 3) !== 0 ? OWNER : DISPATCH,
      stops: [{ place: r.from, type: "pickup", day: r.pickupDay, start: w.pickup[0], end: w.pickup[1] }, deliveryStop],
      charges,
    };
  });
}

// ── The rooms ───────────────────────────────────────────────────────────────

/** Demo Carrier's history runs (for the loads and the trucks' fuel). */
export const DEMO_HISTORY_RUNS: readonly HistoryRun[] = historyRuns(DEMO_WINDOWS, DEMO_MASTER_DATA);

/**
 * The other room's little history: its own D-101 on its truck 1041 between
 * its two places, about every two weeks, the first on the demo room's first
 * day (so both rooms' first load numbers are equal, as before), none near its
 * loads of loads.ts.
 */
const OTHER_RUNS: readonly { day: number; from: string; to: string }[] = [
  { day: HISTORY_FIRST_DAY, from: "Prairie Junction Grain", to: "Riverside Can Co" },
  { day: -70, from: "Riverside Can Co", to: "Prairie Junction Grain" },
  { day: -57, from: "Prairie Junction Grain", to: "Riverside Can Co" },
  { day: -29, from: "Riverside Can Co", to: "Prairie Junction Grain" },
  { day: -15, from: "Prairie Junction Grain", to: "Riverside Can Co" },
];

function otherHistory(): SeedLoad[] {
  return OTHER_RUNS.map((r, i) => {
    const late = i === 3;
    return {
      ref: `KLB-19${digits(804 + i * 17, 3)}`,
      customer: "Kestrel Lane Brokerage",
      type: "spot",
      driver: "D-101",
      target: "delivered",
      ...(r.day + 1 + 30 <= -2 ? { billing: "paid" as const, paidAfterDays: 30 } : { billing: "billed" as const }),
      commodity: r.from === "Prairie Junction Grain" ? "Bagged feed" : "Steel drums",
      weightLb: r.from === "Prairie Junction Grain" ? 43_500 : 14_000,
      dispatcher: "owner@other.tms.local",
      stops: [
        { place: r.from, type: "pickup", day: r.day, start: "07:00", end: "10:00" },
        { place: r.to, type: "delivery", day: r.day, start: "14:00", end: "17:00", ...(late ? { arriveLateMin: 40 } : {}) },
      ],
      charges: [{ kind: "linehaul", dollars: dollars(90_000 + i * 2_500) }, { kind: "fuel_surcharge", dollars: dollars(9_500 + i * 300) }],
    };
  });
}

/** The team load (dispatchers, 2026-11-30): D-120 rode in the co seat of D-101's truck 1031 on one run. */
export const TEAM_LOAD = { driver: "D-101", coDriver: "D-120", firstDay: -27, lastDay: -14 } as const;

/** Makes D-101's first delivered run picked up and delivered between days -27 and -14 a team load: inside a settled payroll week, after D-120 took the co seat. */
export function withTeamLoad(loads: SeedLoad[]): SeedLoad[] {
  const i = loads.findIndex((l) => l.driver === TEAM_LOAD.driver && l.target === "delivered" && l.stops[0].day >= TEAM_LOAD.firstDay && l.stops.at(-1)!.day <= TEAM_LOAD.lastDay);
  if (i < 0) throw new Error(`no delivered run of ${TEAM_LOAD.driver} between days ${TEAM_LOAD.firstDay} and ${TEAM_LOAD.lastDay} for the team load`);
  return loads.map((l, j) => (j === i ? { ...l, coDriver: TEAM_LOAD.coDriver } : l));
}

/** The history loads of each room. */
export const HISTORY_LOADS: Record<RoomKey, readonly SeedLoad[]> = {
  demo: withTeamLoad(historyLoadsOf(DEMO_HISTORY_RUNS, { readyToBill: 3 })),
  other: otherHistory(),
};
