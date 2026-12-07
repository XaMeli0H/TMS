// Fictional live demo of the Demo Carrier room (Phase 3, Task 9): three trucks
// on the road under the simulator, one late, one at risk, one on time, so the
// live map has something to show the moment the seed is done.
//
// Every person, unit, VIN, plate, CDL, address and reference here is
// invented, in the same style as the master data (scripts/seed-data/
// master-data.ts): VINs that no maker issued, phones in 555-01xx, e-mail on
// `.test`. The trucks (1045–1047) and drivers (D-113–D-115) are not used by
// Phases 1–2, so the earlier end-to-end checks never move them.
//
// Unlike the loads of Phase 2 (day offsets and wall-clock windows), these
// windows are counted in minutes from the seed's "now": each truck left its
// pickup two hours ago, and the delivery window ends where the risk group
// needs it. Late: a one-hour window from the pickup's departure, closed an
// hour ago. At risk and on time: the estimated arrival of the simulated truck
// at seed time plus 30 minutes and plus 6 hours. The simulator (55 mph on the
// straight line × 1.2) and the ETA (the same speed and distance) agree, so the
// estimate barely moves while the truck drives and the buffer stays put; the
// lanes are one driving day long (400–520 road miles), so no 10-hour break
// falls inside the trip. How long the groups hold: LIVE-LATE stays Late;
// LIVE-RISK's truck reaches its receiver about 5 h 45 min after the seed and,
// with nobody stamping the arrival, the load turns Late about 6 h 15 min after
// it; LIVE-ONTIME's truck arrives about 7 h 20 min after it. Re-seed before
// showing the demo. src/lib/qa/seed-live.test.ts checks the groups at seed
// time, 20 minutes, 3 hours and 6 hours later (LIVE-RISK until 5 h 30 min);
// scripts/seed-steps/telematics.ts writes them and re-creates them when they
// are older than LIVE_REFRESH_AFTER_MS.
import { estimateStop } from "@/lib/dispatch/eta";
import { parseDollarsToCents } from "@/lib/format/money";
import { estimateLoadedMiles } from "@/lib/loads/miles";
import { advance, type MachineLoad } from "@/lib/loads/status-machine";
import { timezoneForState } from "@/lib/places/timezone";
import { simulateFleet, type SimWorld } from "@/lib/telematics/simulator";
import type { Risk } from "@/lib/dispatch/eta";
import type { LoadStatus } from "@/types/database";
import type { PlannedEvent, PlannedLoad } from "./loads";
import { DEMO_MASTER_DATA, type SeedMasterData, type SeedPlace } from "./master-data";

const MIN = 60_000;
const HOUR = 60 * MIN;

// ── The fleet ───────────────────────────────────────────────────────────────

/** A VIN of 17 valid characters that no maker issued (the master data's scheme). */
const vin = (year: number, unit: string) => `7TMSDMC${year % 10}`.padEnd(17 - unit.length, "0") + unit;

const truck = (unit: string, make: string, model: string, year: number, odometer: number) => ({
  unit_number: unit,
  status: "active",
  vin: vin(year, unit),
  make,
  model,
  year: String(year),
  plate_number: `P${unit}TM`,
  plate_state: "IL",
  ownership: "owned",
  odometer_mi: String(odometer),
  annual_inspection_expires_on: 160 + Number(unit) % 7 * 11,
  registration_expires_on: 200 + Number(unit) % 5 * 13,
});

const driver = (n: number, first: string, last: string, home: [string, string], hired: number) => ({
  fields: {
    driver_number: `D-${n}`,
    first_name: first,
    last_name: last,
    status: "active",
    driver_type: "company",
    phone: `(312) 555-01${String(n - 100).padStart(2, "0")}`,
    email: `${first}.${last}`.toLowerCase() + "@drivers.demo-carrier.test",
    cdl_number: `TMS${n}${String(n * 7919).slice(-5)}`,
    cdl_state: home[1],
    cdl_expires_on: 500 + n,
    medical_card_expires_on: 250 + n,
    hired_on: hired,
    home_city: home[0],
    home_state: home[1],
  },
  team: null,
  fleetManagerEmail: null,
});

const NASHVILLE: SeedPlace = {
  name: "Cumberland Bend Distribution",
  address_line1: "315 Hollowreed Pike",
  city: "Nashville",
  state: "TN",
  zip: "37210",
  lat: "36.1627",
  lng: "-86.7816",
  timezone: "",
  tags: "receiver",
  overnight_parking: "no",
  is_banned: "",
};

/**
 * The live demo's own units and people: trucks 1045–1047 (active), drivers
 * D-113–D-115, each holding one of them on an open assignment, and the one
 * place the lanes need that the master data lacks. Seeded through
 * seedMasterData, so they pass the same forms and natural keys.
 */
export const LIVE_FLEET: SeedMasterData = {
  trucks: [
    truck("1045", "Freightliner", "Cascadia", 2024, 118_420),
    truck("1046", "Volvo", "VNL 760", 2023, 164_905),
    truck("1047", "Kenworth", "T680", 2024, 102_377),
  ],
  trailers: [],
  teams: [],
  drivers: [
    driver(113, "Owen", "Castellano", ["Bolingbrook", "IL"], -820),
    driver(114, "Reggie", "Thornbury", ["Valparaiso", "IN"], -640),
    driver(115, "Nadia", "Petrakis", ["Oak Lawn", "IL"], -505),
  ],
  assignments: [
    { driverNumber: "D-113", assetType: "truck", unitNumber: "1045", startedDaysAgo: 60, endedDaysAgo: null },
    { driverNumber: "D-114", assetType: "truck", unitNumber: "1046", startedDaysAgo: 45, endedDaysAgo: null },
    { driverNumber: "D-115", assetType: "truck", unitNumber: "1047", startedDaysAgo: 30, endedDaysAgo: null },
  ],
  // The live fleet has no trailers of its own: nothing to hook.
  hooks: [],
  customers: [],
  places: [NASHVILLE],
};

// ── The loads ───────────────────────────────────────────────────────────────

export type LiveGroup = Extract<Risk, "late" | "at_risk" | "on_time">;

export interface LiveSeedLoad {
  /** The customer's reference: the natural key within the room. */
  ref: string;
  /** The risk group the load sits in while its truck drives. */
  group: LiveGroup;
  customer: string;
  driver: string;
  truck: string;
  /** Pickup and delivery, places by name (the master data's or LIVE_FLEET's). */
  from: string;
  to: string;
  commodity: string;
  weightLb: number;
  linehaul: string;
  fuel: string;
}

/** In the order the live list shows the groups: late, at risk, on time. */
export const LIVE_LOADS: readonly LiveSeedLoad[] = [
  { ref: "LIVE-LATE", group: "late", customer: "J.B. Hunt", driver: "D-113", truck: "1045", from: "Lakeshore Grocers DC", to: NASHVILLE.name,
    commodity: "Canned soup", weightLb: 40_200, linehaul: "1,550.00", fuel: "205.00" },
  // Every lane runs over land on the straight line the simulator draws (a Detroit to Harrisburg lane would cross Lake Erie).
  { ref: "LIVE-RISK", group: "at_risk", customer: "Schneider", driver: "D-114", truck: "1046", from: "North Star Foods", to: "Lakeshore Grocers DC",
    commodity: "Bagged flour", weightLb: 42_600, linehaul: "1,450.00", fuel: "190.00" },
  { ref: "LIVE-ONTIME", group: "on_time", customer: "Uber Freight", driver: "D-115", truck: "1047", from: "Circle City Paper Co", to: "Peachtree Beverage DC",
    commodity: "Copy paper", weightLb: 38_400, linehaul: "1,700.00", fuel: "230.00" },
];

/** A driver's name as the screens show it ("Owen Castellano"). */
export function liveDriverName(driverNumber: string): string {
  const d = LIVE_FLEET.drivers.find((x) => x.fields.driver_number === driverNumber);
  if (!d) throw new Error(`no live driver ${driverNumber}`);
  return `${d.fields.first_name} ${d.fields.last_name}`;
}

/** How long ago the truck left its pickup when the load is seeded. */
export const DEPARTED_AGO_MS = 2 * HOUR;
/**
 * A live load is booked exactly this long before its pickup's departure (46 h
 * 25 min): the builder's fixed signature, one of the marks by which a seed run
 * knows its own row (isSeedsLiveLoad). A load made in the app is stamped when
 * it is made, so it never has it.
 */
export const LIVE_CREATED_BEFORE_DEPARTURE_MS = 46 * HOUR + 25 * MIN;
/** The at-risk window closes this long after the estimated arrival at seed time. */
export const AT_RISK_MARGIN_MS = 30 * MIN;
/** The on-time window closes this long after it. */
export const ON_TIME_MARGIN_MS = 6 * HOUR;
/** The late window closed this long before the seed. */
export const LATE_BY_MS = 60 * MIN;
/**
 * A live load seeded longer ago than this is re-created by the next seed run
 * (when nobody moved it on): LIVE-RISK leaves At risk about 6 h 15 min after
 * the seed (its truck waits at the receiver, unstamped), so a run at any time
 * leaves the demo right for at least about 4 h 15 min more.
 */
export const LIVE_REFRESH_AFTER_MS = 2 * HOUR;

/** A place of the room as the builder needs it. */
function placeOf(name: string): { lat: number; lng: number; timezone: string } {
  const p = [...DEMO_MASTER_DATA.places, ...LIVE_FLEET.places].find((x) => x.name === name);
  if (!p) throw new Error(`live seed: no place ${name}`);
  const tz = p.timezone || timezoneForState(p.state);
  if (!tz) throw new Error(`live seed: no zone for ${name}`);
  return { lat: Number(p.lat), lng: Number(p.lng), timezone: tz };
}

const iso = (ms: number) => new Date(ms).toISOString();

/** The fake ids the pure world uses (the database's ids replace them). */
export const liveTruckId = (unit: string) => `live-truck-${unit}`;
export const liveDriverId = (number: string) => `live-driver-${number}`;

/**
 * The three live loads as rows (PlannedLoad, the shape the loads step writes)
 * and the simulator's world of their trucks, as of `now`. Pure.
 *
 * Steps (replayed through the status machine): booked two days ago, assigned
 * the next morning, trip started 6 h ago, at the shipper 3 h 50 min ago,
 * loaded 2 h 20 min ago, departed 2 h ago (en route to the receiver). The
 * delivery windows are set from the simulated position at `now` (see the
 * file's head).
 */
export function buildLiveSeed(now: Date): { loads: PlannedLoad[]; world: SimWorld } {
  const base = Math.floor(now.getTime() / MIN) * MIN;
  const departed = base - DEPARTED_AGO_MS;
  const far = iso(base + 72 * HOUR);

  const world: SimWorld = {
    trucks: LIVE_LOADS.map((l) => ({ id: liveTruckId(l.truck), unit_number: l.truck, vin: LIVE_FLEET.trucks.find((t) => t.unit_number === l.truck)!.vin ?? null })),
    drivers: LIVE_LOADS.map((l) => ({ id: liveDriverId(l.driver), driver_number: l.driver, name: liveDriverName(l.driver), truckId: liveTruckId(l.truck) })),
    loads: LIVE_LOADS.map((l) => {
      const a = placeOf(l.from);
      const b = placeOf(l.to);
      return {
        truckId: liveTruckId(l.truck),
        driverId: liveDriverId(l.driver),
        status: "en_route_to_receiver" as LoadStatus,
        startedAt: iso(base - 6 * HOUR),
        stops: [
          { lat: a.lat, lng: a.lng, arrived_at: iso(base - 230 * MIN), departed_at: iso(departed) },
          { lat: b.lat, lng: b.lng, arrived_at: null, departed_at: null },
        ],
      };
    }),
    lastDrops: {},
    odometerBaseMi: {},
  };

  // Where each truck is at `now`, and the arrival the ETA module estimates from there.
  const fleet = simulateFleet(world, new Date(base));
  const etaAt = (l: LiveSeedLoad): number => {
    const pos = fleet.positions.find((p) => p.externalId === `sim-${liveTruckId(l.truck)}`);
    const clock = fleet.clocks.find((c) => c.externalDriverId === `sim-${liveDriverId(l.driver)}`);
    if (!pos) throw new Error(`live seed: no simulated position for ${l.truck}`);
    const to = placeOf(l.to);
    const e = estimateStop({
      now: new Date(base),
      position: { lat: pos.lat, lng: pos.lng, located_at: pos.locatedAt },
      driveRemainingMin: clock?.driveRemainingMin ?? null,
      stop: { lat: to.lat, lng: to.lng, appointment_start: far, appointment_end: far, arrived_at: null },
    });
    if (e.state !== "estimated") throw new Error(`live seed: no estimate for ${l.ref}`);
    return Date.parse(e.eta);
  };

  const loads = LIVE_LOADS.map((l): PlannedLoad => {
    const a = placeOf(l.from);
    const b = placeOf(l.to);
    // Late: a one-hour window from the pickup's departure, closed LATE_BY_MS before the seed (it never opens before the
    // truck left the pickup, review Minor 4). At risk and on time: two and four hours ending at the margin after the ETA.
    const windowEnd = l.group === "late" ? base - LATE_BY_MS : etaAt(l) + (l.group === "at_risk" ? AT_RISK_MARGIN_MS : ON_TIME_MARGIN_MS);
    const windowStart = windowEnd - (l.group === "on_time" ? 4 : l.group === "at_risk" ? 2 : 1) * HOUR;
    const pickup = { start: base - 4 * HOUR, end: base - 2 * HOUR };

    // Replay: booked, assigned, start, arrive, load, depart. Booked LIVE_CREATED_BEFORE_DEPARTURE_MS before the departure.
    const times = [departed - LIVE_CREATED_BEFORE_DEPARTURE_MS, base - 26 * HOUR - 10 * MIN, base - 6 * HOUR, base - 230 * MIN, base - 140 * MIN, departed];
    let m: MachineLoad = {
      status: "booked",
      billing_status: "not_ready",
      driver_id: l.driver,
      truck_id: l.truck,
      delivered_at: null,
      stops: [
        { id: "0", stop_type: "pickup", arrived_at: null, departed_at: null },
        { id: "1", stop_type: "delivery", arrived_at: null, departed_at: null },
      ],
    };
    const events: PlannedEvent[] = [{ field: "status", from: null, to: "booked", stop: null, occurredAt: iso(times[0]), recordedAt: iso(times[0]), note: null, label: "Booked" }];
    for (const t of times.slice(1)) {
      const r = advance(m, iso(t), iso(base));
      if (!r.ok) throw new Error(`live seed: ${l.ref} at ${iso(t)}: ${r.code}`);
      events.push({ field: "status", from: m.status, to: r.load.status, stop: r.step.stopId === null ? null : Number(r.step.stopId), occurredAt: iso(t), recordedAt: iso(t), note: null, label: r.step.label });
      m = r.load;
    }
    if (m.status !== "en_route_to_receiver") throw new Error(`live seed: ${l.ref} ended ${m.status}`);

    const cents = (d: string) => {
      const c = parseDollarsToCents(d);
      if (c === null) throw new Error(`live seed: amount ${d}`);
      return c;
    };
    const charges = [
      { sequence: 1, kind: "linehaul" as const, cents: cents(l.linehaul), description: null },
      { sequence: 2, kind: "fuel_surcharge" as const, cents: cents(l.fuel), description: null },
    ];
    const loadedMi = estimateLoadedMiles([a, b]).miles;
    const stops = [
      { place: l.from, type: "pickup" as const, start: iso(pickup.start), end: iso(pickup.end), arrivedAt: m.stops[0].arrived_at, departedAt: m.stops[0].departed_at, reference: null, notes: null },
      { place: l.to, type: "delivery" as const, start: iso(windowStart), end: iso(windowEnd), arrivedAt: null, departedAt: null, reference: null, notes: null },
    ];
    return {
      ref: l.ref,
      status: "en_route_to_receiver",
      billing: "not_ready",
      driver: l.driver,
      truck: l.truck,
      trailer: null,
      createdAt: iso(times[0]),
      updatedAt: iso(departed),
      deliveredAt: null,
      cancelledAt: null,
      loadedMi,
      emptyMi: null,
      stops,
      charges,
      events,
      input: {
        customer_id: l.customer,
        customer_ref: l.ref,
        load_type: "spot",
        dispatcher_member_id: null,
        sales_rep_member_id: null,
        co_driver_id: null,
        driver_id: l.driver,
        truck_id: l.truck,
        trailer_id: null,
        commodity: l.commodity,
        weight_lb: l.weightLb,
        loaded_mi: loadedMi,
        empty_mi: null,
        notes: null,
        stops: stops.map((s) => ({ id: null, stop_type: s.type, place_id: s.place, appointment_start: s.start, appointment_end: s.end, fcfs: false, reference: null, notes: null })),
        charges: charges.map((c) => ({ id: null, kind: c.kind, amount_cents: c.cents, description: c.description })),
      },
    };
  });

  return { loads, world };
}

/** The seed's "now" of a live load as stored: its pickup's departure plus DEPARTED_AGO_MS. */
export function liveSeededAt(pickupDepartedAt: string | null): number | null {
  const t = pickupDepartedAt === null ? Number.NaN : Date.parse(pickupDepartedAt);
  return Number.isNaN(t) ? null : t + DEPARTED_AGO_MS;
}

/** A load of the room as the seed reads it to decide whether it is its own live load. */
export interface LiveLoadRow {
  customer_ref: string | null;
  driver_id: string | null;
  truck_id: string | null;
  created_at: string;
  /** The pickup's (stop 1's) departure. */
  pickupDepartedAt: string | null;
}

/**
 * Whether `row` is one the seed wrote for the live reference `ids.ref`, not
 * merely a load with that reference (a reference is not unique: anyone may
 * type "LIVE-RISK"). All of: the exact reference, the live driver and truck
 * the seed gave it, and the builder's fixed offset between the row's creation
 * and its pickup's departure (LIVE_CREATED_BEFORE_DEPARTURE_MS), which only
 * the builder produces. Edits that leave these alone (notes, windows,
 * commodity) keep it the seed's row, and a refresh discards them; a user who
 * changed its crew or a stamp made it theirs, and the seed leaves it alone.
 */
export function isSeedsLiveLoad(row: LiveLoadRow, ids: { ref: string; driverId: string; truckId: string }): boolean {
  if (row.customer_ref !== ids.ref || row.driver_id !== ids.driverId || row.truck_id !== ids.truckId) return false;
  if (row.pickupDepartedAt === null) return false;
  const created = Date.parse(row.created_at);
  const departed = Date.parse(row.pickupDepartedAt);
  if (Number.isNaN(created) || Number.isNaN(departed)) return false;
  return departed - created === LIVE_CREATED_BEFORE_DEPARTURE_MS;
}

/**
 * What the seed does about one live reference, given the newest non-archived
 * load with it (null: none): "create" when there is none or it is finished
 * (delivered or cancelled: the truck is free again); "keep" while it is
 * younger than LIVE_REFRESH_AFTER_MS; "refresh" (archive it and create a new
 * one) when it is older and still exactly where the seed left it, en route
 * to the receiver; "leave" when someone moved it on and it is still under
 * way, so the truck never gets a second load in progress.
 */
export function liveLoadAction(existing: { status: LoadStatus; pickupDepartedAt: string | null } | null, now: Date): "create" | "keep" | "refresh" | "leave" {
  if (existing === null || existing.status === "delivered" || existing.status === "cancelled") return "create";
  if (existing.status !== "en_route_to_receiver") return "leave";
  const seededAt = liveSeededAt(existing.pickupDepartedAt);
  if (seededAt === null) return "leave";
  return now.getTime() - seededAt > LIVE_REFRESH_AFTER_MS ? "refresh" : "keep";
}
