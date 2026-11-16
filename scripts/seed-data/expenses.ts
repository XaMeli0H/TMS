// Fictional truck expenses (Phase 11): twelve weeks of fuel, DEF, tolls,
// scales, parking and washes for the demo trucks, following the miles they
// drove: the history's runs (scripts/seed-data/history.ts) and the loads of
// this week (scripts/seed-data/loads.ts) already delivered, each bought by the driver on the
// run, in the state the truck was in. Fuel is the miles at 6.0 to 6.6 miles
// a gallon, a fill every 900 to 1,300 miles; so a truck's fuel is about a
// third of what it earns, and a truck that stood still bought nothing. And a
// few for the other room's own truck 1041, so a screen that mixed the rooms
// would show it. Every vendor, price and gallon count is invented. Expenses
// only: no loads, trucks or drivers are added. Pure: the seed step and its
// test import it.
import type { UnitExpenseKind } from "@/types/database";
import type { RoomKey } from "./foundation";
import { DEMO_HISTORY_RUNS, HISTORY_WEEKS } from "./history";
import { DEMO_LOADS } from "./loads";
import { DEMO_MASTER_DATA } from "./master-data";
import { estimateLoadedMiles } from "@/lib/loads/miles";

/** An expense as the form would type it: dollars, gallons and the day as days before today. */
export type SeedExpense = {
  truck: string;
  /** The driver's number, or null. */
  driver: string | null;
  kind: UnitExpenseKind;
  daysAgo: number;
  dollars: string;
  gallons: string | null;
  state: string;
  vendor: string;
};

/** How many weeks back the demo expenses go: the weeks of the load history. */
export const EXPENSE_WEEKS = HISTORY_WEEKS;

/** Invented truck stops by state; a state without one gets the generic name. */
const FUEL_STOPS: Readonly<Record<string, string>> = {
  IL: "Prairie Fuel Stop #12",
  IN: "Lakeshore Travel Center",
  WI: "Badger Fuel Plaza",
  IA: "Cornbelt Diesel #4",
  MO: "Great River Truck Stop",
  OH: "Buckeye Fuel Depot",
  KY: "Bluegrass Diesel Stop #3",
  TN: "Riverbend Truck Plaza",
  GA: "Peach State Fuel Center",
  NC: "Piedmont Diesel #9",
  FL: "First Coast Fuel Stop",
  NJ: "Turnpike Fuel Plaza #5",
  PA: "Ironvale Diesel Depot",
  MI: "Great Lakes Fuel Stop",
  MN: "North Woods Fuel #2",
  TX: "Mesquite Truck Plaza",
  CO: "High Plains Fuel Stop",
  UT: "Saltflat Diesel #6",
  AZ: "Desert Sun Truck Stop",
  CA: "Golden Valley Fuel Center",
  OR: "Cascade Fuel Stop #8",
  WA: "Evergreen Truck Plaza",
};
/** Toll roads of the states the trucks run through. */
const TOLL_ROADS: Readonly<Record<string, string>> = {
  IL: "Illinois Tollway",
  IN: "Indiana Toll Road",
  OH: "Ohio Turnpike",
  PA: "Pennsylvania Turnpike",
  NJ: "New Jersey Turnpike",
  FL: "Florida Turnpike",
};

/** Integer cents as dollars typed in a form ("412.35"). */
const dollars = (cents: number) => `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
/** Thousandths of a gallon as typed ("118.250"). */
const gallons = (milli: number) => `${Math.trunc(milli / 1000)}.${String(milli % 1000).padStart(3, "0")}`;

/** A fixed number 0..n-1 from a key and a salt: the same on every run. */
function fixed(key: string, salt: number, n: number): number {
  let h = 2166136261 ^ salt;
  for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
  return (h >>> 0) % n;
}

const stateOf = (place: string) => DEMO_MASTER_DATA.places.find((p) => p.name === place)?.state ?? "IL";
const coordsOf = (place: string) => {
  const p = DEMO_MASTER_DATA.places.find((x) => x.name === place);
  return { lat: p ? Number(p.lat) : null, lng: p ? Number(p.lng) : null };
};

/** One day of a truck on the road: who drove it, how far, and in which state it ended up. */
export type TruckDay = { truck: string; driver: string; daysAgo: number; miles: number; state: string };

/** The truck `driver` held `daysAgo` days ago (the master data's assignments), or null. */
function truckOf(driver: string, daysAgo: number): string | null {
  const a = DEMO_MASTER_DATA.assignments.find((x) => x.driverNumber === driver && x.assetType === "truck" && x.startedDaysAgo >= daysAgo && (x.endedDaysAgo ?? 0) <= daysAgo);
  return a?.unitNumber ?? null;
}

/**
 * The demo trucks' driving, day by day, up to today: each history run's
 * empty and loaded miles spread over its days, and the delivered loads of
 * loads.ts (loaded miles and an eighth more for the empty run to them), on
 * the truck the driver held then. Trips still under way are left out: their
 * receipts come in with the trip's papers, after delivery.
 */
export function demoTruckDays(): TruckDay[] {
  const out: TruckDay[] = [];
  const spread = (truck: string, driver: string, first: number, last: number, miles: number, states: [string, string]) => {
    const days = last - first + 1;
    for (let d = first; d <= last; d++) {
      if (d > 0) continue;
      out.push({ truck, driver, daysAgo: -d, miles: Math.round(miles / days), state: d === first ? states[0] : states[1] });
    }
  };
  for (const r of DEMO_HISTORY_RUNS) spread(r.truck, r.driver, r.pickupDay, r.deliveryDay, r.loadedMi + r.emptyMi, [stateOf(r.from), stateOf(r.to)]);
  for (const l of DEMO_LOADS) {
    // Delivered trips only: a trip under way has its receipts on the truck still.
    if (l.driver === null || l.target !== "delivered") continue;
    const first = l.stops[0].day;
    if (first > 0) continue;
    const truck = truckOf(l.driver, -first);
    if (truck === null) continue;
    const loaded = estimateLoadedMiles(l.stops.map((s) => coordsOf(s.place))).miles ?? 0;
    spread(truck, l.driver, first, Math.min(0, l.stops.at(-1)!.day), Math.round(loaded * 1.125), [stateOf(l.stops[0].place), stateOf(l.stops.at(-1)!.place)]);
  }
  return out.sort((a, b) => (a.truck === b.truck ? b.daysAgo - a.daysAgo : a.truck < b.truck ? -1 : 1));
}

/**
 * The demo room's expenses, from the trucks' driving: a fill whenever 900 to
 * 1,300 miles have gone by since the last one, DEF every third fill, a toll
 * a week on a toll road's state, and now and then a scale, a night of paid
 * parking or a wash.
 */
function demoExpenses(): SeedExpense[] {
  const out: SeedExpense[] = [];
  const days = demoTruckDays();
  for (const truck of [...new Set(days.map((d) => d.truck))]) {
    const mine = days.filter((d) => d.truck === truck);
    const mpgTenths = 60 + fixed(truck, 1, 7);
    let since = 0;
    let fills = 0;
    let next = 900 + fixed(`${truck}:0`, 2, 400);
    const tolled = new Set<number>();
    for (const d of mine) {
      since += d.miles;
      const key = `${truck}:${d.daysAgo}`;
      const week = Math.floor(d.daysAgo / 7);
      if (since >= next) {
        const milli = Math.round(((since * 10) / mpgTenths) * 1000 / 250) * 250;
        const ppg = 359 + ((week * 7 + fixed(d.state, 3, 9) * 3 + fixed(key, 4, 12)) % 61);
        out.push({ truck, driver: d.driver, kind: "fuel", daysAgo: d.daysAgo, dollars: dollars(Math.round((milli * ppg) / 1000)), gallons: gallons(milli), state: d.state, vendor: FUEL_STOPS[d.state] ?? "Interstate Fuel Plaza" });
        fills++;
        since = 0;
        next = 900 + fixed(`${truck}:${fills}`, 2, 400);
        if (fills % 3 === 0) {
          const def = 5000 + fixed(key, 5, 4) * 1000;
          out.push({ truck, driver: d.driver, kind: "def", daysAgo: d.daysAgo, dollars: dollars(Math.round((def * (389 + fixed(key, 6, 60))) / 1000)), gallons: gallons(def), state: d.state, vendor: FUEL_STOPS[d.state] ?? "Interstate Fuel Plaza" });
        }
      }
      const road = TOLL_ROADS[d.state];
      if (road && !tolled.has(week)) {
        tolled.add(week);
        const heavy = d.state === "PA" || d.state === "NJ";
        out.push({ truck, driver: d.driver, kind: "toll", daysAgo: d.daysAgo, dollars: dollars((heavy ? 6_500 : 1_250) + fixed(key, 7, 30) * (heavy ? 150 : 85)), gallons: null, state: d.state, vendor: road });
      }
      const extra = fixed(key, 8, 20);
      if (extra === 0) out.push({ truck, driver: d.driver, kind: "scale", daysAgo: d.daysAgo, dollars: "13.50", gallons: null, state: d.state, vendor: d.state === "IL" ? "Certified scale, Joliet" : "Certified scale" });
      else if (extra === 1) out.push({ truck, driver: d.driver, kind: "parking", daysAgo: d.daysAgo, dollars: "25.00", gallons: null, state: d.state, vendor: d.state === "IN" ? "Secure Truck Parking, Gary" : "Secure Truck Parking" });
      else if (extra === 2) out.push({ truck, driver: d.driver, kind: "other", daysAgo: d.daysAgo, dollars: "65.00", gallons: null, state: d.state, vendor: d.state === "IL" ? "Lakeside Truck Wash" : "Truck wash" });
    }
  }
  return out;
}

/** How many weeks back the other room's expenses go (a little, as its loads). */
const OTHER_EXPENSE_WEEKS = 8;

/** The other room's own truck 1041 and driver D-101: a fuel purchase a week and a toll. */
function otherExpenses(): SeedExpense[] {
  return Array.from({ length: OTHER_EXPENSE_WEEKS }, (_, w): SeedExpense[] => [
    { truck: "1041", driver: "D-101", kind: "fuel", daysAgo: w * 7 + 2, dollars: dollars(Math.round(((120_000 + w * 1000) * 379) / 1000)), gallons: gallons(120_000 + w * 1000), state: "IL", vendor: "Bloomington Fuel Co-op" },
    { truck: "1041", driver: "D-101", kind: "toll", daysAgo: w * 7 + 3, dollars: "18.40", gallons: null, state: "IL", vendor: "Illinois Tollway" },
  ]).flat();
}

export const EXPENSES_BY_ROOM: Record<RoomKey, readonly SeedExpense[]> = { demo: demoExpenses(), other: otherExpenses() };

/** The form's fields of a seeded expense (src/lib/expenses/form.ts parseExpense reads them), with the truck and driver ids. */
export function expenseFields(e: SeedExpense, day: string, truckId: string, driverId: string | null): Record<string, string> {
  return {
    kind: e.kind,
    occurred_on: day,
    truck_id: truckId,
    driver_id: driverId ?? "",
    amount: e.dollars,
    gallons: e.gallons ?? "",
    state: e.state,
    vendor: e.vendor,
    odometer_mi: "",
    notes: "",
    load_number: "",
  };
}
