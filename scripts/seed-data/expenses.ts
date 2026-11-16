// Fictional truck expenses (Phase 11): eight weeks of fuel, DEF, tolls,
// scales and parking for the demo trucks 1031–1039, each bought by the
// driver who holds the truck now (D-101..D-109) once he held it; and a few
// for the other room's own truck 1041, so a screen that mixed the rooms would
// show it. Every vendor, price and gallon count is invented. Expenses only:
// no loads, trucks or drivers are added. Pure: the seed step and its test
// import it.
import type { UnitExpenseKind } from "@/types/database";
import type { RoomKey } from "./foundation";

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

/** How many weeks back the demo expenses go. */
export const EXPENSE_WEEKS = 8;

const FUEL_STOPS: readonly [string, string][] = [
  ["Prairie Fuel Stop #12", "IL"],
  ["Lakeshore Travel Center", "IN"],
  ["Badger Fuel Plaza", "WI"],
  ["Cornbelt Diesel #4", "IA"],
  ["Great River Truck Stop", "MO"],
  ["Buckeye Fuel Depot", "OH"],
];
const TOLL_ROADS: readonly [string, string][] = [
  ["Illinois Tollway", "IL"],
  ["Indiana Toll Road", "IN"],
  ["Ohio Turnpike", "OH"],
];

/** Integer cents as dollars typed in a form ("412.35"). */
const dollars = (cents: number) => `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
/** Thousandths of a gallon as typed ("118.250"). */
const gallons = (milli: number) => `${Math.trunc(milli / 1000)}.${String(milli % 1000).padStart(3, "0")}`;

/** The demo room's expenses: per truck and week two fuel purchases and a toll, DEF every other week, a scale, parking or a wash now and then. */
function demoExpenses(): SeedExpense[] {
  const out: SeedExpense[] = [];
  for (let t = 0; t < 9; t++) {
    const truck = String(1031 + t);
    const heldFor = 40 + 17 * t;
    const driver = (daysAgo: number) => (daysAgo <= heldFor ? `D-${101 + t}` : null);
    for (let w = 0; w < EXPENSE_WEEKS; w++) {
      const base = w * 7;
      for (let k = 0; k < 2; k++) {
        const daysAgo = base + 1 + ((t + 3 * k) % 6);
        const milli = 95_000 + ((t * 37 + w * 53 + k * 29) % 60) * 1000 + ((t + w + k) % 4) * 250;
        const ppg = 349 + ((t * 7 + w * 13 + k * 5) % 46);
        const [vendor, state] = FUEL_STOPS[(t + w + k) % FUEL_STOPS.length];
        out.push({ truck, driver: driver(daysAgo), kind: "fuel", daysAgo, dollars: dollars(Math.round((milli * ppg) / 1000)), gallons: gallons(milli), state, vendor });
      }
      const tollDay = base + 2 + (t % 5);
      const [road, roadState] = TOLL_ROADS[(t + w) % TOLL_ROADS.length];
      out.push({ truck, driver: driver(tollDay), kind: "toll", daysAgo: tollDay, dollars: dollars(1250 + ((t * 11 + w * 17) % 30) * 85), gallons: null, state: roadState, vendor: road });
      if ((t + w) % 2 === 0) {
        const day = base + 3;
        const [vendor, state] = FUEL_STOPS[(t + 2 * w) % FUEL_STOPS.length];
        out.push({ truck, driver: driver(day), kind: "def", daysAgo: day, dollars: dollars(2200 + ((t + w) % 5) * 150), gallons: gallons(5000 + ((t + w) % 3) * 1000), state, vendor });
      }
      if ((t + w) % 3 === 0) {
        const day = base + 4;
        out.push({ truck, driver: driver(day), kind: "scale", daysAgo: day, dollars: "13.50", gallons: null, state: "IL", vendor: "Certified scale, Joliet" });
      }
      if ((t * 3 + w) % 5 === 0) {
        const day = base + 5;
        out.push({ truck, driver: driver(day), kind: "parking", daysAgo: day, dollars: "25.00", gallons: null, state: "IN", vendor: "Secure Truck Parking, Gary" });
      }
      if ((t + w) % 4 === 1) {
        const day = base + 6;
        out.push({ truck, driver: driver(day), kind: "other", daysAgo: day, dollars: "65.00", gallons: null, state: "IL", vendor: "Lakeside Truck Wash" });
      }
    }
  }
  return out;
}

/** The other room's own truck 1041 and driver D-101: a fuel purchase a week and a toll. */
function otherExpenses(): SeedExpense[] {
  return Array.from({ length: EXPENSE_WEEKS }, (_, w): SeedExpense[] => [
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
