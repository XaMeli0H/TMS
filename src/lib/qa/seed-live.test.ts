// The live demo (scripts/seed-data/live.ts): three trucks under the simulator
// that sit in the live map's three risk groups while they drive. Checked with
// the app's own pure functions (simulateFleet, estimateStop), at the seed's
// moment, 20 minutes, 3 hours and 6 hours later, on ordinary and
// daylight-saving days; plus that the people, units and references are new,
// fictional and leave the earlier phases' data alone.
import { HISTORY_LOADS } from "../../../scripts/seed-data/history";
import { DEMO_LOADS, OTHER_ROOM_LOADS } from "../../../scripts/seed-data/loads";
import {
  buildLiveSeed,
  isSeedsLiveLoad,
  LIVE_CREATED_BEFORE_DEPARTURE_MS,
  LIVE_FLEET,
  LIVE_LOADS,
  LIVE_REFRESH_AFTER_MS,
  liveDriverId,
  liveLoadAction,
  liveTruckId,
} from "../../../scripts/seed-data/live";
import { DEMO_MASTER_DATA, OTHER_ROOM_MASTER_DATA } from "../../../scripts/seed-data/master-data";
import { greatCircleMiles, ROAD_FACTOR } from "@/lib/dispatch/distance";
import { estimateStop, type StopEstimate } from "@/lib/dispatch/eta";
import { zonedTimeToUtc } from "@/lib/format/datetime";
import { ACTIVE_STATUSES } from "@/lib/loads/model";
import { latestStamp, nextStep } from "@/lib/loads/status-machine";
import { validateLoadInput } from "@/lib/loads/validate";
import { simulateFleet } from "@/lib/telematics/simulator";

const MIN = 60_000;
const HOUR = 60 * MIN;

/** The estimate of each live load at `t`, from the simulated truck at `t` and the clock the simulator gives its driver. */
function estimatesAt(seedNow: Date, t: Date): StopEstimate[] {
  const { loads, world } = buildLiveSeed(seedNow);
  const fleet = simulateFleet(world, t);
  return loads.map((l) => {
    const pos = fleet.positions.find((p) => p.externalId === `sim-${liveTruckId(l.truck!)}`);
    const clock = fleet.clocks.find((c) => c.externalDriverId === `sim-${liveDriverId(l.driver!)}`);
    const sim = world.loads.find((x) => x.truckId === liveTruckId(l.truck!))!;
    const d = l.stops[1];
    return estimateStop({
      now: t,
      position: pos ? { lat: pos.lat, lng: pos.lng, located_at: pos.locatedAt } : null,
      driveRemainingMin: clock?.driveRemainingMin ?? null,
      stop: { lat: sim.stops[1].lat, lng: sim.stops[1].lng, appointment_start: d.start, appointment_end: d.end, arrived_at: d.arrivedAt },
    });
  });
}

const now = new Date("2026-11-16T15:00:00Z");

/** Seed moments: an ordinary afternoon, the brief's moment, a late evening, both daylight-saving nights. */
const SEED_MOMENTS = [
  now,
  new Date("2026-11-14T18:37:12Z"),
  new Date(zonedTimeToUtc("2026-11-14T23:50", "America/Chicago")!),
  new Date(zonedTimeToUtc("2027-03-14T01:30", "America/Chicago")!),
  new Date(zonedTimeToUtc("2026-11-01T00:45", "America/Chicago")!),
];

describe("buildLiveSeed", () => {
  const { loads } = buildLiveSeed(now);

  it("plans the three live loads in group order", () => {
    expect(loads.map((l) => l.ref)).toEqual(["LIVE-LATE", "LIVE-RISK", "LIVE-ONTIME"]);
  });

  it("lands each load in its risk group at seed time, 20 minutes and 3 hours later", () => {
    for (const seedNow of SEED_MOMENTS) {
      for (const after of [0, 20 * MIN, 3 * HOUR]) {
        const risks = estimatesAt(seedNow, new Date(seedNow.getTime() + after)).map((e) => e.risk);
        expect(risks, `seeded ${seedNow.toISOString()}, +${after / MIN} min`).toEqual(["late", "at_risk", "on_time"]);
      }
    }
  });

  it("6 hours later each load is still in its group or its truck has legitimately reached the receiver", () => {
    for (const seedNow of SEED_MOMENTS) {
      const es = estimatesAt(seedNow, new Date(seedNow.getTime() + 6 * HOUR));
      es.forEach((e, i) => {
        const arrived = e.state === "estimated" && e.milesLeft === 0;
        expect(e.risk === LIVE_LOADS[i].group || arrived, `${LIVE_LOADS[i].ref} at +6 h: ${e.risk}`).toBe(true);
      });
    }
  });

  it("keeps the at-risk buffer near 30 minutes and the on-time buffer near 6 hours while the truck drives, with no break", () => {
    for (const after of [0, 20 * MIN, 3 * HOUR]) {
      const [late, risk, ontime] = estimatesAt(now, new Date(now.getTime() + after));
      for (const e of [late, risk, ontime]) {
        expect(e.state).toBe("estimated");
        if (e.state === "estimated") {
          expect(e.breaks).toBe(0);
          expect(e.positionAgeMin).toBe(0);
        }
      }
      if (risk.state === "estimated") expect(risk.bufferMin).toBeGreaterThanOrEqual(20);
      if (risk.state === "estimated") expect(risk.bufferMin).toBeLessThan(45);
      if (ontime.state === "estimated") expect(ontime.bufferMin).toBeGreaterThan(5 * 60);
    }
  });

  it("never opens a delivery window before its pickup departed (LIVE-LATE: a one-hour window from the departure)", () => {
    for (const seedNow of SEED_MOMENTS) {
      for (const p of buildLiveSeed(seedNow).loads) {
        expect(Date.parse(p.stops[1].start), `${p.ref} seeded ${seedNow.toISOString()}`).toBeGreaterThanOrEqual(Date.parse(p.stops[0].departedAt!));
      }
    }
    const late = loads.find((l) => l.ref === "LIVE-LATE")!;
    expect(late.stops[1].start).toBe(late.stops[0].departedAt);
    expect(Date.parse(late.stops[1].end!) - Date.parse(late.stops[1].start)).toBe(HOUR);
  });

  it("keeps LIVE-LATE late for 16 hours after the seed, and LIVE-RISK at risk for at least 5 h 30 min (the documented demo period)", () => {
    for (const seedNow of SEED_MOMENTS) {
      for (let after = 0; after <= 16 * HOUR; after += 30 * MIN) {
        const [late, risk] = estimatesAt(seedNow, new Date(seedNow.getTime() + after));
        expect(late.risk, `LIVE-LATE at +${after / MIN} min`).toBe("late");
        if (after <= 5.5 * HOUR) expect(risk.risk, `LIVE-RISK at +${after / MIN} min`).toBe("at_risk");
      }
    }
  });

  it("drives lanes of one driving day: 400 to 520 road miles", () => {
    const { world } = buildLiveSeed(now);
    for (const l of world.loads) {
      const [a, b] = l.stops as { lat: number; lng: number }[];
      const miles = greatCircleMiles(a, b) * ROAD_FACTOR;
      expect(miles).toBeGreaterThanOrEqual(400);
      expect(miles).toBeLessThanOrEqual(520);
    }
  });

  it("writes loads the app could have made: valid input, the machine's own steps, nothing after now, the pickup left 2 hours ago", () => {
    for (const p of loads) {
      expect(validateLoadInput(p.input)).toEqual({});
      expect(p.status).toBe("en_route_to_receiver");
      expect(p.events.map((e) => e.to)).toEqual(["booked", "assigned", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver"]);
      for (const e of p.events) expect(Date.parse(e.occurredAt)).toBeLessThanOrEqual(now.getTime());
      expect(p.stops[0].departedAt).toBe(new Date(now.getTime() - 2 * HOUR).toISOString());
      expect(p.stops[1].arrivedAt).toBeNull();
      const machine = {
        status: p.status,
        billing_status: p.billing,
        driver_id: p.driver,
        truck_id: p.truck,
        delivered_at: null,
        stops: p.stops.map((s, i) => ({ id: String(i), stop_type: s.type, arrived_at: s.arrivedAt, departed_at: s.departedAt })),
      };
      expect(nextStep(machine)?.label).toBe("Arrived at receiver");
      expect(latestStamp(machine)).toBe(p.stops[0].departedAt);
      expect(p.loadedMi).not.toBeNull();
    }
  });
});

describe("the live fleet", () => {
  const demoUnits = new Set([...DEMO_MASTER_DATA.trucks, ...OTHER_ROOM_MASTER_DATA.trucks].map((t) => t.unit_number));
  const demoDrivers = DEMO_MASTER_DATA.drivers.map((d) => d.fields);
  const demoRefs = new Set([...DEMO_LOADS, ...OTHER_ROOM_LOADS, ...HISTORY_LOADS.demo, ...HISTORY_LOADS.other].map((l) => l.ref));

  it("uses fictional people and units not used by Phases 1-2", () => {
    expect(LIVE_FLEET.trucks.map((t) => t.unit_number)).toEqual(["1045", "1046", "1047"]);
    expect(LIVE_FLEET.drivers.map((d) => d.fields.driver_number)).toEqual(["D-113", "D-114", "D-115"]);
    for (const t of LIVE_FLEET.trucks) {
      expect(demoUnits.has(t.unit_number)).toBe(false);
      expect(t.status).toBe("active");
      expect(t.vin).toMatch(/^7TMS[A-HJ-NPR-Z0-9]{13}$/);
    }
    for (const d of LIVE_FLEET.drivers) {
      expect(demoDrivers.some((x) => x.driver_number === d.fields.driver_number)).toBe(false);
      expect(demoDrivers.some((x) => x.first_name === d.fields.first_name || x.last_name === d.fields.last_name)).toBe(false);
      expect(d.fields.phone).toMatch(/^\(\d{3}\) 555-01\d\d$/);
      expect(d.fields.email).toMatch(/\.test$/);
    }
    for (const p of LIVE_FLEET.places) {
      expect(DEMO_MASTER_DATA.places.some((x) => x.name === p.name)).toBe(false);
      expect(p.zip).toMatch(/^\d{5}$/);
    }
    for (const l of LIVE_LOADS) expect(demoRefs.has(l.ref)).toBe(false);
  });

  it("gives each live truck exactly one load under way, driven by the driver who holds it", () => {
    for (const l of LIVE_LOADS) {
      const held = LIVE_FLEET.assignments.filter((a) => a.assetType === "truck" && a.endedDaysAgo === null && a.driverNumber === l.driver);
      expect(held.map((a) => a.unitNumber)).toEqual([l.truck]);
      expect(LIVE_LOADS.filter((x) => x.truck === l.truck)).toHaveLength(1);
    }
    // No earlier phase's load uses the live drivers (and through them their trucks).
    const liveDrivers = new Set(LIVE_LOADS.map((l) => l.driver));
    expect([...DEMO_LOADS, ...OTHER_ROOM_LOADS].filter((l) => l.driver !== null && liveDrivers.has(l.driver) && (ACTIVE_STATUSES as readonly string[]).includes(l.target))).toEqual([]);
    expect([...DEMO_LOADS, ...OTHER_ROOM_LOADS, ...HISTORY_LOADS.demo, ...HISTORY_LOADS.other].filter((l) => l.driver !== null && liveDrivers.has(l.driver))).toEqual([]);
  });
});

describe("liveLoadAction (what a seed run does about a live reference)", () => {
  const seeded = (agoMs: number) => new Date(now.getTime() - agoMs - 2 * HOUR).toISOString();

  it("creates a missing or finished load", () => {
    expect(liveLoadAction(null, now)).toBe("create");
    expect(liveLoadAction({ status: "delivered", pickupDepartedAt: seeded(5 * HOUR) }, now)).toBe("create");
    expect(liveLoadAction({ status: "cancelled", pickupDepartedAt: null }, now)).toBe("create");
  });

  it("keeps a fresh load: a second run the same hour creates nothing", () => {
    expect(liveLoadAction({ status: "en_route_to_receiver", pickupDepartedAt: seeded(0) }, now)).toBe("keep");
    expect(liveLoadAction({ status: "en_route_to_receiver", pickupDepartedAt: seeded(LIVE_REFRESH_AFTER_MS) }, now)).toBe("keep");
  });

  it("refreshes a load the seed left en route more than two hours ago (a day later: yesterday's trucks are re-created)", () => {
    expect(liveLoadAction({ status: "en_route_to_receiver", pickupDepartedAt: seeded(LIVE_REFRESH_AFTER_MS + MIN) }, now)).toBe("refresh");
    expect(liveLoadAction({ status: "en_route_to_receiver", pickupDepartedAt: seeded(24 * HOUR) }, now)).toBe("refresh");
  });

  it("leaves a load someone moved on while it is still under way", () => {
    for (const status of ["at_receiver", "assigned", "loaded"] as const) expect(liveLoadAction({ status, pickupDepartedAt: seeded(24 * HOUR) }, now)).toBe("leave");
  });
});

describe("isSeedsLiveLoad (which rows a seed run may refresh)", () => {
  const seedNow = new Date("2026-11-14T18:37:00Z");
  const plan = buildLiveSeed(seedNow).loads.find((l) => l.ref === "LIVE-RISK")!;
  const ids = { ref: "LIVE-RISK", driverId: "driver-114", truckId: "truck-1046" };
  const seedRow = { customer_ref: plan.ref, driver_id: ids.driverId, truck_id: ids.truckId, created_at: plan.createdAt, pickupDepartedAt: plan.stops[0].departedAt };

  it("the builder's rows carry its fixed offset between creation and the pickup's departure", () => {
    for (const p of buildLiveSeed(seedNow).loads) expect(Date.parse(p.stops[0].departedAt!) - Date.parse(p.createdAt)).toBe(LIVE_CREATED_BEFORE_DEPARTURE_MS);
  });

  it("recognises the seed's own row, as stored (timestamps in the database's own spelling too)", () => {
    expect(isSeedsLiveLoad(seedRow, ids)).toBe(true);
    const pg = (iso: string) => iso.replace("T", " ").replace(".000Z", "+00:00");
    expect(isSeedsLiveLoad({ ...seedRow, created_at: pg(seedRow.created_at), pickupDepartedAt: pg(seedRow.pickupDepartedAt!) }, ids)).toBe(true);
  });

  it("still recognises it after a user edited its notes or its delivery window (neither moves the identity; the refresh discards such edits)", () => {
    // Notes and windows are not part of the row passed here: an edit of them leaves every identifying field as it was.
    expect(isSeedsLiveLoad({ ...seedRow }, ids)).toBe(true);
  });

  it("never takes a user's load with the same reference", () => {
    const madeNow = new Date(seedNow.getTime() + 3 * HOUR).toISOString();
    // Created in the app: stamped when it was made, with whatever crew.
    expect(isSeedsLiveLoad({ ...seedRow, created_at: madeNow, pickupDepartedAt: null }, ids)).toBe(false);
    expect(isSeedsLiveLoad({ ...seedRow, created_at: madeNow }, ids)).toBe(false);
    expect(isSeedsLiveLoad({ ...seedRow, driver_id: "someone-else" }, ids)).toBe(false);
    expect(isSeedsLiveLoad({ ...seedRow, truck_id: "truck-1001" }, ids)).toBe(false);
    expect(isSeedsLiveLoad({ ...seedRow, truck_id: null }, ids)).toBe(false);
    expect(isSeedsLiveLoad({ ...seedRow, customer_ref: "LIVE-RISK " }, ids)).toBe(false);
    expect(isSeedsLiveLoad({ ...seedRow, customer_ref: "LIVE-LATE" }, ids)).toBe(false);
    // A pickup departure moved by a minute (someone corrected the stamp) is not the builder's.
    expect(isSeedsLiveLoad({ ...seedRow, pickupDepartedAt: new Date(Date.parse(seedRow.pickupDepartedAt!) + MIN).toISOString() }, ids)).toBe(false);
    expect(isSeedsLiveLoad({ ...seedRow, created_at: "not a time" }, ids)).toBe(false);
  });
});
