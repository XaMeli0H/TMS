import { AVG_SPEED_MPH } from "@/lib/dispatch/eta";
import { greatCircleMiles, ROAD_FACTOR } from "@/lib/dispatch/distance";
import {
  createSimulatorDriver,
  simDrivingMinutes,
  simulateFleet,
  type SimLoad,
  type SimWorld,
} from "./simulator";

const CHI = { lat: 41.8781, lng: -87.6298 };
const IND = { lat: 39.7684, lng: -86.1581 };
const DAL = { lat: 32.7767, lng: -96.797 };

const T0 = "2026-11-16T12:00:00Z";
const at = (min: number) => new Date(Date.parse(T0) + min * 60_000);

const world: SimWorld = {
  trucks: [
    { id: "t1", unit_number: "1041", vin: null },
    { id: "t2", unit_number: "1042", vin: null },
    { id: "t3", unit_number: "1043", vin: null },
  ],
  drivers: [
    { id: "d1", driver_number: "D-101", name: "Marcus Hill", truckId: "t1" },
    { id: "d9", driver_number: "D-109", name: "Ana Diaz", truckId: null },
  ],
  loads: [
    {
      truckId: "t1",
      driverId: "d1",
      status: "en_route_to_receiver",
      startedAt: null,
      stops: [
        { ...CHI, arrived_at: T0, departed_at: T0 },
        { ...IND, arrived_at: null, departed_at: null },
      ],
    },
  ],
  lastDrops: { t2: DAL },
};

const pos = (w: SimWorld, min: number, truck: string) =>
  simulateFleet(w, at(min)).positions.find((x) => x.externalId === `sim-${truck}`);
const p = (min: number) => pos(world, min, "t1")!;

/** One truck, one load: the world the robustness cases vary. */
function single(load: Partial<SimLoad> | null, lastDrop?: { lat: number; lng: number }): SimWorld {
  return {
    trucks: [{ id: "t1", unit_number: "1041", vin: "1FUJGLDR0CLBP8834" }],
    drivers: [{ id: "d1", driver_number: "D-101", name: "Marcus Hill", truckId: "t1" }],
    loads: load
      ? [
          {
            truckId: "t1",
            driverId: "d1",
            status: "en_route_to_receiver",
            startedAt: null,
            stops: [
              { ...CHI, arrived_at: T0, departed_at: T0 },
              { ...IND, arrived_at: null, departed_at: null },
            ],
            ...load,
          },
        ]
      : [],
    lastDrops: lastDrop ? { t1: lastDrop } : {},
  };
}

describe("simulateFleet (brief)", () => {
  it("drives CHI → IND at 55 mph and parks on arrival", () => {
    expect(p(60)).toMatchObject({ speedMph: 55, headingDeg: 152 });
    expect(p(60).lat).toBeCloseTo(41.2914, 4);
    expect(p(60).lng).toBeCloseTo(-87.2206, 4);
    // Reached at 215.8 min, parked, no arrival stamped.
    expect(p(240)).toMatchObject({ lat: IND.lat, lng: IND.lng, speedMph: 0, headingDeg: null });
    expect(world.loads[0].stops[1].arrived_at).toBeNull();
  });

  it("parks a free truck at its last drop and gives no position without one", () => {
    expect(pos(world, 60, "t2")).toMatchObject({ lat: DAL.lat, lng: DAL.lng, speedMph: 0 });
    expect(simulateFleet(world, at(60)).positions.some((x) => x.externalId === "sim-t3")).toBe(false);
  });

  it("honours the 10-hour break", () => {
    expect(simDrivingMinutes(700)).toBe(660);
    expect(simDrivingMinutes(1300)).toBe(700);
    expect(simDrivingMinutes(0)).toBe(0);
    expect(simDrivingMinutes(1260)).toBe(660);
  });

  it("gives clocks only to drivers with a truck", () => {
    expect(simulateFleet(world, at(60)).clocks).toEqual([
      expect.objectContaining({
        externalDriverId: "sim-d1",
        externalVehicleId: "sim-t1",
        driverName: "Marcus Hill",
        dutyStatus: "driving",
        driveRemainingMin: 600,
        shiftRemainingMin: 780,
      }),
    ]);
  });

  it("is deterministic", () => {
    expect(simulateFleet(world, at(60))).toEqual(simulateFleet(world, at(60)));
  });

  it("lists every truck as a vehicle", () => {
    expect(simulateFleet(world, at(60)).vehicles).toEqual([
      { externalId: "sim-t1", name: "1041", vin: null, plate: null },
      { externalId: "sim-t2", name: "1042", vin: null, plate: null },
      { externalId: "sim-t3", name: "1043", vin: null, plate: null },
    ]);
  });

  it("parks a truck whose current stop has no coordinates nowhere", () => {
    const noCoords = { lat: null, lng: null, arrived_at: null, departed_at: null };
    const moving = single({ stops: [{ ...CHI, arrived_at: T0, departed_at: T0 }, noCoords] }, DAL);
    expect(pos(moving, 60, "t1")).toBeUndefined();
    const atStop = single({ status: "at_shipper", stops: [{ ...noCoords, arrived_at: T0 }] }, DAL);
    expect(pos(atStop, 60, "t1")).toBeUndefined();
    // The driver still has a clock: he is on a load.
    expect(simulateFleet(atStop, at(60)).clocks).toHaveLength(1);
  });

  it("starts the first leg at startedAt from the last drop", () => {
    const first = single(
      {
        status: "en_route_to_shipper",
        startedAt: T0,
        stops: [
          { ...IND, arrived_at: null, departed_at: null },
          { ...DAL, arrived_at: null, departed_at: null },
        ],
      },
      CHI,
    );
    // Same leg as CHI → IND above, so the same point at +60.
    expect(pos(first, 60, "t1")).toEqual(p(60));
    // Before startedAt it waits at the last drop.
    expect(pos(first, -30, "t1")).toMatchObject({ lat: CHI.lat, lng: CHI.lng, speedMph: 0, headingDeg: null });
    // Without a last drop the first leg starts at the first stop: parked there.
    const noDrop = single({ status: "en_route_to_shipper", startedAt: T0, stops: [{ ...IND, arrived_at: null, departed_at: null }] });
    expect(pos(noDrop, 60, "t1")).toMatchObject({ lat: IND.lat, lng: IND.lng, speedMph: 0 });
  });
});

describe("simulateFleet (statuses)", () => {
  it("parks an assigned truck at its last drop, else at the first stop", () => {
    expect(pos(single({ status: "assigned" }, DAL), 60, "t1")).toMatchObject({ lat: DAL.lat, lng: DAL.lng, speedMph: 0 });
    expect(pos(single({ status: "assigned" }), 60, "t1")).toMatchObject({ lat: CHI.lat, lng: CHI.lng, speedMph: 0 });
  });

  it("parks at the current stop for at_shipper, loaded and at_receiver, on duty", () => {
    for (const status of ["at_shipper", "loaded", "at_receiver"] as const) {
      const w = single({ status }, DAL);
      expect(pos(w, 60, "t1")).toMatchObject({ lat: IND.lat, lng: IND.lng, speedMph: 0, headingDeg: null });
      expect(simulateFleet(w, at(60)).clocks[0]).toMatchObject({ dutyStatus: "on_duty", driveRemainingMin: 660, shiftRemainingMin: 840 });
    }
  });

  it("treats booked, delivered and cancelled loads as no load", () => {
    for (const status of ["booked", "delivered", "cancelled"] as const) {
      const w = single({ status }, DAL);
      expect(pos(w, 60, "t1")).toMatchObject({ lat: DAL.lat, lng: DAL.lng, speedMph: 0 });
      expect(simulateFleet(w, at(60)).clocks[0]).toMatchObject({ dutyStatus: "off_duty", driveRemainingMin: 660, shiftRemainingMin: 840 });
    }
  });

  it("puts the driver in the sleeper berth after 11 hours of driving", () => {
    // A long leg: CHI → DAL is ~963 road miles, more than 11 hours.
    const long = single({ stops: [{ ...CHI, arrived_at: T0, departed_at: T0 }, { ...DAL, arrived_at: null, departed_at: null }] });
    const before = pos(long, 700, "t1")!;
    const after = pos(long, 900, "t1")!;
    expect(before).toMatchObject({ speedMph: 0, headingDeg: null });
    expect(after).toMatchObject({ lat: before.lat, lng: before.lng, speedMph: 0 });
    expect(simulateFleet(long, at(700)).clocks[0]).toMatchObject({ dutyStatus: "sleeper_berth", driveRemainingMin: 0, shiftRemainingMin: 0 });
    // After the 10-hour break it drives again with a fresh clock.
    expect(pos(long, 1300, "t1")).toMatchObject({ speedMph: 55 });
    expect(simulateFleet(long, at(1300)).clocks[0]).toMatchObject({ dutyStatus: "driving", driveRemainingMin: 620, shiftRemainingMin: 800 });
  });

  it("adds the leg's miles to the odometer and takes them off the cycle", () => {
    const start = pos(world, 0, "t1")!;
    const later = pos(world, 60, "t1")!;
    expect(later.odometerMi! - start.odometerMi!).toBeCloseTo(55, 1);
    expect(start.odometerMi).toBeGreaterThanOrEqual(200_000);
    expect(start.odometerMi).toBeLessThan(300_000);
    const c0 = simulateFleet(world, at(0)).clocks[0].cycleRemainingMin!;
    const c60 = simulateFleet(world, at(60)).clocks[0].cycleRemainingMin!;
    expect(c0 - c60).toBe(60);
    expect(c0).toBeLessThanOrEqual(4200 - 1200);
    expect(c0).toBeGreaterThan(4200 - 2400);
  });
});

describe("simulateFleet (sanitised output)", () => {
  it("stamps whole seconds and the same instant on positions and clocks", () => {
    const now = new Date(Date.parse(T0) + 60 * 60_000 + 12_345);
    const out = simulateFleet(world, now);
    for (const x of out.positions) expect(x.locatedAt).toBe("2026-11-16T13:00:12.000Z");
    for (const c of out.clocks) expect(c.capturedAt).toBe("2026-11-16T13:00:12.000Z");
  });

  it("emits only finite numbers, integer headings 0..359 and whole minutes", () => {
    for (const min of [0, 1, 37, 60, 215, 216, 700, 1300]) {
      const out = simulateFleet(world, at(min));
      for (const x of out.positions) {
        expect(Number.isFinite(x.lat) && Number.isFinite(x.lng)).toBe(true);
        expect(x.lat === 0 && x.lng === 0).toBe(false);
        if (x.headingDeg !== null) {
          expect(Number.isInteger(x.headingDeg)).toBe(true);
          expect(x.headingDeg).toBeGreaterThanOrEqual(0);
          expect(x.headingDeg).toBeLessThanOrEqual(359);
        }
        expect(Number.isFinite(x.speedMph!)).toBe(true);
        expect(Number.isFinite(x.odometerMi!)).toBe(true);
        expect(x.label).toBeNull();
      }
      for (const c of out.clocks) {
        for (const v of [c.driveRemainingMin, c.shiftRemainingMin, c.cycleRemainingMin]) expect(Number.isInteger(v)).toBe(true);
      }
    }
  });

  it("never emits a position at exactly 0,0", () => {
    const w = single({ status: "at_receiver", stops: [{ lat: 0, lng: 0, arrived_at: T0, departed_at: null }] });
    expect(pos(w, 60, "t1")).toBeUndefined();
    expect(pos(single(null, { lat: 0, lng: 0 }), 60, "t1")).toBeUndefined();
  });
});

describe("simulateFleet (robustness)", () => {
  it("ignores a load whose truck is not in the world", () => {
    const w = single(null, DAL);
    w.loads.push({ ...world.loads[0], truckId: "ghost" });
    const out = simulateFleet(w, at(60));
    expect(out.positions.map((x) => x.externalId)).toEqual(["sim-t1"]);
    expect(out.positions[0]).toMatchObject({ lat: DAL.lat, lng: DAL.lng, speedMph: 0 });
  });

  it("uses the first active load when a truck has two", () => {
    const w = single({ status: "at_shipper", stops: [{ ...DAL, arrived_at: T0, departed_at: null }] });
    w.loads.unshift({ ...world.loads[0], status: "delivered" }); // not active: skipped
    w.loads.push({ ...world.loads[0] }); // second active: ignored
    expect(pos(w, 60, "t1")).toMatchObject({ lat: DAL.lat, lng: DAL.lng, speedMph: 0 });
  });

  it("parks a load with zero stops at the last drop, else nowhere", () => {
    expect(pos(single({ stops: [] }, DAL), 60, "t1")).toMatchObject({ lat: DAL.lat, lng: DAL.lng, speedMph: 0 });
    expect(pos(single({ stops: [] }), 60, "t1")).toBeUndefined();
  });

  it("parks at the leg's origin when the leg start is missing, unparsable or in the future", () => {
    const missing = single({ status: "en_route_to_shipper", startedAt: null, stops: [{ ...IND, arrived_at: null, departed_at: null }] }, CHI);
    const garbage = single({ stops: [{ ...CHI, arrived_at: T0, departed_at: "not a date" }, { ...IND, arrived_at: null, departed_at: null }] });
    const future = single({ stops: [{ ...CHI, arrived_at: T0, departed_at: at(120).toISOString() }, { ...IND, arrived_at: null, departed_at: null }] });
    for (const w of [missing, garbage, future]) {
      expect(pos(w, 60, "t1")).toMatchObject({ lat: CHI.lat, lng: CHI.lng, speedMph: 0, headingDeg: null });
      expect(simulateFleet(w, at(60)).clocks[0]).toMatchObject({ driveRemainingMin: 660, shiftRemainingMin: 840 });
    }
  });

  it("parks at the stop when origin and destination are the same place", () => {
    const w = single({ stops: [{ ...IND, arrived_at: T0, departed_at: T0 }, { ...IND, arrived_at: null, departed_at: null }] });
    for (const min of [0, 1, 60]) {
      expect(pos(w, min, "t1")).toMatchObject({ lat: IND.lat, lng: IND.lng, speedMph: 0, headingDeg: null });
    }
  });

  it("returns no positions and no clocks for an invalid now", () => {
    const out = simulateFleet(world, new Date("nope"));
    expect(out.positions).toEqual([]);
    expect(out.clocks).toEqual([]);
  });

  it("gives no clock to a driver whose truck is not in the world", () => {
    const w = single(null);
    w.drivers.push({ id: "d2", driver_number: "D-102", name: "Lee Park", truckId: "ghost" });
    expect(simulateFleet(w, at(0)).clocks.map((c) => c.externalDriverId)).toEqual(["sim-d1"]);
  });
});

describe("simulateFleet and the ETA module agree", () => {
  it("arrives when the ETA arithmetic says it will", () => {
    const now = 60;
    const here = p(now);
    const clock = simulateFleet(world, at(now)).clocks[0];
    const remainingRoadMiles = greatCircleMiles(here, IND) * ROAD_FACTOR;
    // No break is due on this leg.
    expect((remainingRoadMiles / AVG_SPEED_MPH) * 60).toBeLessThan(clock.driveRemainingMin!);
    const expected = now + (remainingRoadMiles / AVG_SPEED_MPH) * 60;
    let arrival: number | null = null;
    for (let m = now; m <= 600; m++) {
      const x = p(m);
      if (x.lat === IND.lat && x.lng === IND.lng) {
        arrival = m;
        break;
      }
    }
    expect(arrival).not.toBeNull();
    expect(Math.abs(arrival! - expected)).toBeLessThanOrEqual(2);
  });
});

describe("createSimulatorDriver", () => {
  it("serves the fleet at the clock's time through the seam", async () => {
    const driver = createSimulatorDriver(world, () => at(60));
    expect(await driver.listVehicles()).toHaveLength(3);
    const page = await driver.getPositions({ after: "ignored", deadline: undefined });
    expect(page.cursor).toBeNull();
    expect(page.positions).toEqual(simulateFleet(world, at(60)).positions);
    expect(await driver.getHosClocks!({})).toEqual(simulateFleet(world, at(60)).clocks);
    expect(await driver.checkCapabilities()).toEqual({ vehicles: 3, gps: "available", hos: "available" });
  });
});
