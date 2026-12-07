// Fictional loads for the Planner board (Phase 9) in the Demo Carrier room:
// the week after the seed's week, so it is always ahead whatever the weekday
// the seed runs on. Next to the loads of scripts/seed-data/loads.ts (which
// already fill this week: loads on the road, delivered ones, eight booked
// without a driver) they give the board's cases:
//
//   * an overlapping pair: D-103 double-booked on Tuesday (PLN-50101 still
//     at its receiver when PLN-50102's pickup window opens): two lanes;
//   * a load across the week's end: D-105 picks up on Sunday and delivers on
//     the next Monday (PLN-50103);
//   * an ordinary planned load: D-106 on Wednesday (PLN-50104);
//   * two booked loads without a driver (PLN-50105, PLN-50106);
//   * drivers with nothing that week: every other active driver (D-107,
//     D-108, D-109, pre-hire D-110, suspended D-111, D-113–D-115).
//
// Not here, on purpose: a team load (a load names one driver; there is no
// co-driver yet) and a load without dates (every load the app or the seed
// writes has a first pickup with an appointment; the board still handles
// one). D-101, D-102 and D-110 are left alone (the master-data checks move
// their units), D-108 and D-109 too (the loads checks need them free), and
// D-104 (the master-data checks' busy driver).
//
// Every reference, commodity and note is invented; customers and places are
// the master data's. Days are offsets from the room's today, as in loads.ts.
// Each lane (pickup city → delivery city) is unique in its row and in the
// Unassigned list, so e2e/planner.spec.ts finds a bar by its route.
import type { SeedLoad, SeedStop } from "./loads";

const pu = (place: string, day: number, start: string, end: string | null): SeedStop => ({ place, type: "pickup", day, start, end });
const del = (place: string, day: number, start: string, end: string | null): SeedStop => ({ place, type: "delivery", day, start, end });
const lh = (dollars: string) => ({ kind: "linehaul" as const, dollars });
const fsc = (dollars: string) => ({ kind: "fuel_surcharge" as const, dollars });

/** Days from `today` ("YYYY-MM-DD", the room's) to the Monday of the next week: 1 on a Sunday, 7 on a Monday. Calendar arithmetic on the date itself. */
export function daysToNextMonday(today: string): number {
  const [y, m, d] = today.split("-").map(Number);
  const sinceMonday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return 7 - sinceMonday;
}

/** The planner's loads, counted from `today` (the room's): all in the next week, one running into the week after. */
export function plannerLoads(today: string): SeedLoad[] {
  const M = daysToNextMonday(today);
  return [
    // The overlapping pair (D-103): Monday → Tuesday, and Tuesday → Wednesday.
    { ref: "PLN-50101", customer: "C.H. Robinson", type: "spot", driver: "D-103", target: "assigned", billing: "not_ready", commodity: "Dishwashers", weightLb: 31_400,
      stops: [pu("Bluegrass Appliance Plant", M, "08:00", "11:00"), del("Peachtree Beverage DC", M + 1, "10:00", "14:00")], charges: [lh("1,450.00"), fsc("190.00")] },
    { ref: "PLN-50102", customer: "Coyote Logistics", type: "spot", driver: "D-103", target: "assigned", billing: "not_ready", commodity: "Copy paper", weightLb: 39_000,
      notes: "Booked on top of PLN-50101: swap the driver or move the pickup.",
      stops: [pu("Circle City Paper Co", M + 1, "09:00", "12:00"), del("Raritan Consumer Goods", M + 2, "07:00", "11:00")], charges: [lh("2,400.00"), fsc("320.00")] },
    // Across the week's end (D-105): Sunday → the next Monday.
    { ref: "PLN-50103", customer: "Echo Global Logistics", type: "contract", driver: "D-105", target: "assigned", billing: "not_ready", commodity: "Newsprint rolls", weightLb: 43_200,
      stops: [pu("Northwoods Paper Mill", M + 6, "10:00", "14:00"), del("Heartland Distribution", M + 7, "08:00", "12:00")], charges: [lh("1,650.00"), fsc("215.00")] },
    // An ordinary day (D-106): Wednesday. Dispatched by D-106's own dispatcher, Dana Whitfield (dispatchers, 2026-11-30):
    // moving D-106 to another dispatcher with their open loads moves this one and keeps SNI-448033 (Luis Ortega's).
    { ref: "PLN-50104", customer: "Landstar", type: "spot", driver: "D-106", target: "assigned", billing: "not_ready", commodity: "Bath towels", weightLb: 21_800, dispatcher: "owner@demo.tms.local",
      stops: [pu("Lakeshore Grocers DC", M + 2, "06:00", "09:00"), del("Buckeye Home Goods", M + 2, "17:00", "21:00")], charges: [lh("1,250.00"), fsc("165.00")] },
    // Without a driver yet: Thursday → Friday, Friday → Saturday.
    { ref: "PLN-50105", customer: "J.B. Hunt", type: "contract", driver: null, target: "booked", billing: "not_ready", commodity: "Wheel hubs", weightLb: 36_500,
      stops: [pu("Motor City Parts Depot", M + 3, "06:00", "09:00"), del("Heartland Distribution", M + 4, "14:00", "18:00")], charges: [lh("2,100.00"), fsc("280.00")] },
    { ref: "PLN-50106", customer: "Schneider", type: "dedicated", driver: null, target: "booked", billing: "not_ready", commodity: "Paperboard cores", weightLb: 24_000,
      stops: [pu("Northwoods Paper Mill", M + 4, "07:00", "10:00"), del("Motor City Parts Depot", M + 5, "05:00", "08:00")], charges: [lh("1,150.00"), fsc("140.00")] },
  ];
}

/** A driver's home time on the Planner (0051, colleague point 6), days counted from the room's today. */
export interface SeedHomeTime {
  driver: string;
  startDay: number;
  endDay: number;
  note: string | null;
}

/**
 * The Planner's home time: two of the live demo's drivers (D-113, D-114) are home late next week,
 * after their live loads are long delivered and on days without a load of theirs. D-113's days
 * hold PLN-50105 (no driver yet), so the board says "Can't assign: on home time" on that row.
 */
export function plannerHomeTime(today: string): SeedHomeTime[] {
  const M = daysToNextMonday(today);
  return [
    { driver: "D-113", startDay: M + 3, endDay: M + 4, note: "Family visit" },
    { driver: "D-114", startDay: M + 5, endDay: M + 6, note: null },
  ];
}
