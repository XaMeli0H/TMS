import { AVG_SPEED_MPH, BREAK_MIN, DRIVE_LIMIT_MIN } from "@/lib/dispatch/eta";
import { greatCircleMiles, ROAD_FACTOR } from "@/lib/dispatch/distance";
import { trailerView, type TrailerFix } from "@/lib/dispatch/trailer-pairing";
import {
  createSimulatorDriver,
  SIM_YARD,
  SIM_BREAK_MIN,
  SIM_DRIVE_MIN,
  simDrivingMinutes,
  simulateFleet,
  type SimLoad,
  type SimWorld,
} from "./simulator";

const CHI = { lat: 41.8781, lng: -87.6298 };
const IND = { lat: 39.7684, lng: -86.1581 };
const DAL = { lat: 32.7767, lng: -96.797 };
const COL = { lat: 39.9612, lng: -82.9988 };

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

describe("fix round 1: odometer and cycle never run backwards", () => {
  const open = (lat: number, lng: number) => ({ lat, lng, arrived_at: null, departed_at: null });
  const iso = (min: number) => at(min).toISOString();
  const twoLeg = (status: SimLoad["status"], stops: SimLoad["stops"]): SimWorld => single({ status, startedAt: T0, stops });
  const leg1 = (greatCircleMiles(CHI, IND) * ROAD_FACTOR * 60) / AVG_SPEED_MPH; // 215.77 min
  // CHI departed at T0 → IND (arrive 216, depart 360) → COL.
  const chi = { ...CHI, arrived_at: T0, departed_at: T0 };
  const ind = (arrived: boolean, departed: boolean) => ({ ...IND, arrived_at: arrived ? iso(216) : null, departed_at: departed ? iso(360) : null });
  const samples: [string, SimWorld, number][] = [
    ["moving on leg 1", twoLeg("en_route_to_shipper", [chi, ind(false, false), open(COL.lat, COL.lng)]), 60],
    ["arrived, still en route", twoLeg("en_route_to_shipper", [chi, ind(false, false), open(COL.lat, COL.lng)]), 240],
    ["at_shipper", twoLeg("at_shipper", [chi, ind(true, false), open(COL.lat, COL.lng)]), 300],
    ["loaded", twoLeg("loaded", [chi, ind(true, false), open(COL.lat, COL.lng)]), 330],
    ["moving on leg 2", twoLeg("en_route_to_receiver", [chi, ind(true, true), open(COL.lat, COL.lng)]), 420],
    ["arrived on leg 2", twoLeg("en_route_to_receiver", [chi, ind(true, true), open(COL.lat, COL.lng)]), 700],
    ["at_receiver", twoLeg("at_receiver", [chi, ind(true, true), { ...COL, arrived_at: iso(700), departed_at: null }]), 720],
  ];
  const free = simulateFleet(single(null, DAL), at(0));
  const base = free.positions[0].odometerMi!;
  const c0 = free.clocks[0].cycleRemainingMin!;

  it("counts every leg of the active load in every status", () => {
    let lastOdo = -Infinity;
    let lastCycle = Infinity;
    const seen: Record<string, { odo: number; cycle: number }> = {};
    for (const [name, w, min] of samples) {
      const odo = pos(w, min, "t1")!.odometerMi!;
      const cycle = simulateFleet(w, at(min)).clocks[0].cycleRemainingMin!;
      expect(odo, name).toBeGreaterThanOrEqual(lastOdo);
      expect(cycle, name).toBeLessThanOrEqual(lastCycle);
      lastOdo = odo;
      lastCycle = cycle;
      seen[name] = { odo, cycle };
    }
    expect(seen["moving on leg 1"]).toEqual({ odo: Math.round((base + 55) * 10) / 10, cycle: c0 - 60 });
    expect(seen["at_shipper"]).toEqual({ odo: Math.round((base + 197.789) * 10) / 10, cycle: c0 - Math.ceil(leg1) });
    expect(seen["moving on leg 2"].odo - seen["at_shipper"].odo).toBeCloseTo(55, 0);
    const leg2 = greatCircleMiles(IND, COL) * ROAD_FACTOR;
    expect(seen["at_receiver"].odo).toBeCloseTo(base + 197.789 + leg2, 0);
  });

  it("counts the empty leg from the last drop, and nothing while assigned", () => {
    const stops = [ind(true, false), open(COL.lat, COL.lng)];
    const withDrop = single({ status: "at_shipper", stops }, CHI);
    const freeAtChi = pos(single(null, CHI), 0, "t1")!.odometerMi!;
    expect(pos(withDrop, 300, "t1")!.odometerMi).toBeCloseTo(freeAtChi + 197.8, 1);
    expect(pos(single({ status: "assigned", stops }, CHI), 300, "t1")!.odometerMi).toBe(freeAtChi);
    // A leg with a missing coordinate adds nothing.
    const noCoords = single({ status: "at_shipper", stops: [{ lat: null, lng: null, arrived_at: T0, departed_at: null }, open(COL.lat, COL.lng)] }, CHI);
    expect(simulateFleet(noCoords, at(60)).clocks[0].cycleRemainingMin).toBe(c0);
  });

  it("adds odometerBaseMi, ignoring a missing or broken value", () => {
    const w = (b: unknown) => ({ ...single(null, DAL), odometerBaseMi: { t1: b as number } });
    expect(pos(w(1234.5), 0, "t1")!.odometerMi).toBeCloseTo(base + 1234.5, 1);
    expect(pos(single(null, DAL), 0, "t1")!.odometerMi).toBe(base);
    for (const bad of [Number.NaN, Infinity, -10, "12"]) expect(pos(w(bad), 0, "t1")!.odometerMi).toBe(base);
  });
});

describe("fix round 1: clocks follow the load's driver", () => {
  const d2 = { id: "d2", driver_number: "D-102", name: "Lee Park", truckId: null };

  it("gives the moving clock to the load's driver, a free clock to the truck's assigned driver", () => {
    const w = single({ driverId: "d2" });
    w.drivers.push(d2);
    const clocks = simulateFleet(w, at(60)).clocks;
    expect(clocks.find((c) => c.externalDriverId === "sim-d2")).toMatchObject({
      externalVehicleId: "sim-t1",
      dutyStatus: "driving",
      driveRemainingMin: 600,
    });
    expect(clocks.find((c) => c.externalDriverId === "sim-d1")).toMatchObject({
      externalVehicleId: null,
      dutyStatus: "off_duty",
      driveRemainingMin: 660,
      shiftRemainingMin: 840,
    });
    expect(clocks).toHaveLength(2);
  });

  it("gives the load's clock to a named driver without an assigned truck", () => {
    const w: SimWorld = { ...single({ driverId: "d2" }), drivers: [d2] };
    expect(simulateFleet(w, at(60)).clocks).toEqual([
      expect.objectContaining({ externalDriverId: "sim-d2", externalVehicleId: "sim-t1", dutyStatus: "driving" }),
    ]);
  });

  it("gives one clock to a driver named on two loads: the first", () => {
    const w = single({ driverId: "d2" });
    w.trucks.push({ id: "t2", unit_number: "1042", vin: null });
    w.drivers = [d2];
    w.loads.push({ truckId: "t2", driverId: "d2", status: "at_receiver", startedAt: null, stops: [{ ...DAL, arrived_at: T0, departed_at: null }] });
    const clocks = simulateFleet(w, at(60)).clocks;
    expect(clocks).toEqual([expect.objectContaining({ externalDriverId: "sim-d2", externalVehicleId: "sim-t1", dutyStatus: "driving" })]);
    // The second truck still has its position.
    expect(pos(w, 60, "t2")).toMatchObject({ lat: DAL.lat, lng: DAL.lng });
  });

  it("gives no clock for a load whose driver is unknown, but keeps the truck's position", () => {
    const w: SimWorld = { ...single({ driverId: "ghost" }), drivers: [] };
    const out = simulateFleet(w, at(60));
    expect(out.clocks).toEqual([]);
    expect(pos(w, 60, "t1")).toMatchObject({ speedMph: 55 });
  });
});

describe("fix round 1: drive clock boundary", () => {
  const long = single({ stops: [{ ...CHI, arrived_at: T0, departed_at: T0 }, { ...DAL, arrived_at: null, departed_at: null }] });
  const clock = (min: number) => simulateFleet(long, at(min)).clocks[0];

  it("never reports driving with 0 minutes left; stops moving when the clock runs out", () => {
    expect(clock(659)).toMatchObject({ dutyStatus: "driving", driveRemainingMin: 1 });
    expect(pos(long, 659, "t1")).toMatchObject({ speedMph: 55 });
    expect(clock(659.5)).toMatchObject({ dutyStatus: "driving", driveRemainingMin: 1 });
    expect(pos(long, 659.5, "t1")).toMatchObject({ lat: pos(long, 659, "t1")!.lat, speedMph: 55 });
    expect(clock(660)).toMatchObject({ dutyStatus: "sleeper_berth", driveRemainingMin: 0 });
    expect(pos(long, 660, "t1")).toMatchObject({ speedMph: 0, headingDeg: null });
    expect(pos(long, 660.5, "t1")!.lat).toBe(pos(long, 660, "t1")!.lat);
    expect(pos(long, 700, "t1")!.lat).toBe(pos(long, 660, "t1")!.lat);
    for (let s = 0; s < 120; s++) {
      const c = clock(600 + s / 2);
      if (c.dutyStatus === "driving") expect(c.driveRemainingMin).toBeGreaterThan(0);
    }
  });

  it("uses the ETA module's drive limit and break", () => {
    expect(SIM_DRIVE_MIN).toBe(DRIVE_LIMIT_MIN);
    expect(SIM_BREAK_MIN).toBe(BREAK_MIN);
  });
});

// ── Fix wave W3 (final review B-I2): a planned load never takes the truck ──
// The world is rebuilt at every step the way loadSimWorld builds it from the
// database: loads newest-first (as the old loader ordered them), ids and first
// pickups filled, a delivered load's miles moved into odometerBaseMi and its
// last drop into lastDrops.
describe("fix wave W3: one truck, a load under way and the next one planned", () => {
  const iso = (min: number) => at(min).toISOString();
  // L1 (Chicago → Indianapolis) is under way from T0. Its stored miles were typed lower than
  // the simulator's road miles (150 against ~198): the odometer must still never go back.
  const L1_DB_MI = 150;
  // Event times (minutes after T0).
  const PLANNED = 30; // L2 created on the same truck, with an earlier first pickup and a smaller id
  const ARRIVED = 240; // L1 at the receiver
  const DELIVERED = 300; // L1 delivered
  const STARTED = 330; // L2 en route to its shipper

  function worldAt(min: number): SimWorld {
    const l1: SimLoad = {
      id: "l1-under-way",
      truckId: "t1",
      driverId: "d1",
      status: min >= ARRIVED ? "at_receiver" : "en_route_to_receiver",
      startedAt: iso(-60),
      firstPickupAt: iso(-60),
      odometerMi: L1_DB_MI,
      stops: [
        { ...CHI, arrived_at: iso(-30), departed_at: T0 },
        { ...IND, arrived_at: min >= ARRIVED ? iso(ARRIVED) : null, departed_at: null },
      ],
    };
    const l2: SimLoad = {
      id: "l0-planned",
      truckId: "t1",
      driverId: "d2",
      status: min >= STARTED ? "en_route_to_shipper" : "assigned",
      startedAt: min >= STARTED ? iso(STARTED) : null,
      firstPickupAt: iso(-120),
      odometerMi: 400,
      stops: [
        { ...COL, arrived_at: null, departed_at: null },
        { ...DAL, arrived_at: null, departed_at: null },
      ],
    };
    const delivered = min >= DELIVERED;
    const loads = [...(min >= PLANNED ? [l2] : []), ...(delivered ? [] : [l1])];
    return {
      trucks: [{ id: "t1", unit_number: "1041", vin: null }],
      drivers: [
        { id: "d1", driver_number: "D-101", name: "Marcus Hill", truckId: "t1" },
        { id: "d2", driver_number: "D-102", name: "Lee Park", truckId: null },
      ],
      loads,
      lastDrops: delivered ? { t1: IND } : {},
      odometerBaseMi: delivered ? { t1: L1_DB_MI } : {},
    };
  }

  const miles = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => greatCircleMiles(a, b);

  it("keeps the position and the odometer continuous across planning, arrival, delivery and the next start", () => {
    let prev: { lat: number; lng: number; odometerMi: number | null; min: number } | null = null;
    for (let min = 0; min <= 600; min += 5) {
      const p = pos(worldAt(min), min, "t1")!;
      expect(p, `minute ${min}`).toBeDefined();
      if (prev) {
        // Never backwards.
        expect(p.odometerMi!, `odometer at minute ${min}`).toBeGreaterThanOrEqual(prev.odometerMi!);
        // No jump: at most the distance 55 mph covers in the step (plus a mile of slack).
        expect(miles(prev, p), `jump at minute ${min}`).toBeLessThanOrEqual((55 * (min - prev.min)) / 60 + 1);
      }
      // Until L2 starts, the truck is never at L2's first stop.
      if (min < STARTED) expect(miles(p, COL), `at L2's pickup at minute ${min}`).toBeGreaterThan(50);
      prev = { lat: p.lat, lng: p.lng, odometerMi: p.odometerMi, min };
    }
  });

  it("drives L1 while L2 is planned: moving, its driver's clock driving, the planned driver off duty", () => {
    const out = simulateFleet(worldAt(60), at(60));
    expect(out.positions[0]).toMatchObject({ speedMph: 55 });
    expect(out.positions[0].lat).toBeCloseTo(p(60).lat, 6);
    expect(out.clocks.find((c) => c.externalDriverId === "sim-d1")).toMatchObject({ dutyStatus: "driving", externalVehicleId: "sim-t1" });
    expect(out.clocks.find((c) => c.externalDriverId === "sim-d2")).toBeUndefined();
  });

  it("after L1 is delivered the truck waits at L1's drop, then drives L2 from there", () => {
    expect(pos(worldAt(DELIVERED + 10), DELIVERED + 10, "t1")).toMatchObject({ lat: IND.lat, lng: IND.lng, speedMph: 0 });
    const moving = pos(worldAt(STARTED + 30), STARTED + 30, "t1")!;
    expect(moving.speedMph).toBe(55);
    expect(miles(moving, IND)).toBeLessThan((55 * 30) / 60 / ROAD_FACTOR + 1);
  });

  it("caps a load's odometer at its stored miles, so delivery never takes miles back", () => {
    const base = pos(worldAt(0), 0, "t1")!.odometerMi!;
    expect(pos(worldAt(ARRIVED), ARRIVED, "t1")!.odometerMi).toBeCloseTo(base + L1_DB_MI, 1);
    expect(pos(worldAt(DELIVERED), DELIVERED, "t1")!.odometerMi).toBeCloseTo(base + L1_DB_MI, 1);
    // Without stored miles (a hand-built world) nothing is capped.
    const free = worldAt(ARRIVED);
    free.loads = free.loads.map((l) => ({ ...l, odometerMi: undefined }));
    expect(pos(free, ARRIVED, "t1")!.odometerMi!).toBeGreaterThan(base + 190);
  });
});

// ── Stream R (R-2): a parked truck's position names the stop it stands at ──
describe("a parked truck's label (R-2)", () => {
  const CHI_L = { ...CHI, label: "Chicago, IL" };
  const IND_L = { ...IND, label: "Indianapolis, IN" };
  const DAL_L = { ...DAL, label: "Dallas, TX" };

  it("a free truck at its last drop: the drop's city and state", () => {
    expect(pos(single(null, DAL_L), 60, "t1")).toMatchObject({ lat: DAL.lat, lng: DAL.lng, label: "Dallas, TX" });
  });

  it("parked at a stop (at the receiver, arrived, waiting to start): that stop's city and state", () => {
    const stops = [
      { ...CHI_L, arrived_at: T0, departed_at: T0 },
      { ...IND_L, arrived_at: null, departed_at: null },
    ];
    expect(pos(single({ status: "at_receiver", stops }), 60, "t1")!.label).toBe("Indianapolis, IN");
    // Reached the receiver (no arrival stamped): parked there.
    expect(pos(single({ stops, startedAt: T0 }), 240, "t1")!.label).toBe("Indianapolis, IN");
    // Assigned, no last drop: at the first stop.
    expect(pos(single({ status: "assigned", stops: [{ ...CHI_L, arrived_at: null, departed_at: null }, { ...IND_L, arrived_at: null, departed_at: null }] }), 60, "t1")!.label).toBe("Chicago, IL");
  });

  it("driving between stops: no label", () => {
    const stops = [
      { ...CHI_L, arrived_at: T0, departed_at: T0 },
      { ...IND_L, arrived_at: null, departed_at: null },
    ];
    expect(pos(single({ stops }), 60, "t1")!.label).toBeNull();
  });

  it("a stop without a label: none", () => {
    expect(pos(single(null, DAL), 60, "t1")!.label).toBeNull();
  });
});

// ── Fuel and engine state ──
describe("simulated vitals", () => {
  const vit = (w: SimWorld, min: number, truck: string) => simulateFleet(w, at(min)).vitals.find((x) => x.externalId === `sim-${truck}`);
  it("has the same vehicle ids as the positions, stamped with the simulator's now", () => {
    const out = simulateFleet(world, at(60));
    expect(out.vitals.map((v) => v.externalId)).toEqual(out.positions.map((x) => x.externalId));
    for (const v of out.vitals) {
      expect(v.fuel!.at).toBe(at(60).toISOString());
      expect(v.engine!.at).toBe(at(60).toISOString());
    }
    expect(simulateFleet(world, new Date(Number.NaN)).vitals).toEqual([]);
  });

  it("is deterministic and equal through the driver", async () => {
    expect(simulateFleet(world, at(60)).vitals).toEqual(simulateFleet(world, at(60)).vitals);
    const d = createSimulatorDriver(world, () => at(60));
    expect(await d.getVitals!()).toEqual(simulateFleet(world, at(60)).vitals);
  });

  it("engine is on while driving, idle at a stop of a load under way, off otherwise", () => {
    expect(vit(world, 60, "t1")!.engine!.state).toBe("on");
    expect(p(60).speedMph).toBeGreaterThan(0);
    expect(vit(single({ status: "at_shipper" }), 60, "t1")!.engine!.state).toBe("idle");
    expect(vit(single({ status: "at_receiver" }), 60, "t1")!.engine!.state).toBe("idle");
    // The 10-hour break on the road, no load, and a planned load: off. One world, one moment: Chicago to Dallas, 30 min into the break.
    const breakMin = SIM_DRIVE_MIN + 30;
    const road = single({ stops: [{ ...CHI, arrived_at: T0, departed_at: T0 }, { ...DAL, arrived_at: null, departed_at: null }], startedAt: T0, status: "en_route_to_receiver" });
    const parked = pos(road, breakMin, "t1")!;
    expect(parked.speedMph).toBe(0);
    // Really the road break: not still at the origin and not arrived at the destination.
    expect([parked.lat, parked.lng]).not.toEqual([CHI.lat, CHI.lng]);
    expect([parked.lat, parked.lng]).not.toEqual([DAL.lat, DAL.lng]);
    expect(vit(road, breakMin, "t1")!.engine!.state).toBe("off");
    expect(vit(single(null, DAL), 60, "t1")!.engine!.state).toBe("off");
    expect(vit(single({ status: "assigned" }, DAL), 60, "t1")!.engine!.state).toBe("off");
    expect(SIM_BREAK_MIN).toBeGreaterThan(30);
  });

  it("fuel is a whole percent within 5..100, falls while driving and refills when low", () => {
    const w = single({ stops: [{ ...CHI, arrived_at: T0, departed_at: T0 }, { ...DAL, arrived_at: null, departed_at: null }], startedAt: T0 });
    const levels: number[] = [];
    for (let min = 0; min <= 3 * 24 * 60; min += 30) {
      const f = vit(w, min, "t1")!.fuel!.percent;
      expect(Number.isInteger(f)).toBe(true);
      expect(f).toBeGreaterThanOrEqual(5);
      expect(f).toBeLessThanOrEqual(100);
      levels.push(f);
    }
    const falls = levels.filter((v, i) => i > 0 && v < levels[i - 1]).length;
    const refills = levels.filter((v, i) => i > 0 && v > levels[i - 1]).length;
    expect(falls).toBeGreaterThan(0);
    expect(refills).toBeGreaterThan(0);
    // Parked: the level holds.
    expect(vit(single(null, DAL), 60, "t1")!.fuel!.percent).toBe(vit(single(null, DAL), 600, "t1")!.fuel!.percent);
    // Differs by truck id.
    const levelsByTruck = new Set(["t1", "t2", "t3", "t4", "t5"].map((id) => vit({ ...world, trucks: [{ id, unit_number: id, vin: null }], loads: [], drivers: [], lastDrops: { [id]: DAL } }, 0, id)!.fuel!.percent));
    expect(levelsByTruck.size).toBeGreaterThan(1);
  });
});

describe("simulated trailers (phase C)", () => {
  const open = (c: { lat: number; lng: number }) => ({ ...c, arrived_at: null, departed_at: null });
  const run = (truckId: string, driverId: string, status: SimLoad["status"], id: string, startedAt = T0, to = IND): SimLoad => ({
    id,
    truckId,
    driverId,
    status,
    startedAt,
    stops: [{ ...CHI, arrived_at: T0, departed_at: startedAt }, open(to)],
  });
  const LATER = "2026-11-16T12:20:00Z";
  const story: SimWorld = {
    trucks: [
      { id: "tA", unit_number: "1001", vin: null },
      { id: "tB", unit_number: "1002", vin: null },
      // E: unheld, moving, higher unit number than C, listed before C.
      { id: "tE", unit_number: "1009", vin: null },
      { id: "tC", unit_number: "1003", vin: null },
      { id: "tD", unit_number: "1004", vin: null },
    ],
    drivers: [],
    loads: [
      run("tA", "dA", "en_route_to_receiver", "lA"),
      run("tE", "dE", "en_route_to_receiver", "lE", "2026-11-16T12:40:00Z", COL),
      run("tC", "dC", "en_route_to_receiver", "lC", LATER),
      run("tD", "dD", "loaded", "lD"),
    ],
    lastDrops: { tB: DAL },
    trailers: [
      // N: not active, no holder, lowest unit number, listed first.
      { id: "rN", unit_number: "27700", status: "needs_repair", holderTruckId: null },
      // Z2: active, no holder, higher unit number than Z, listed before Z.
      { id: "rZ2", unit_number: "27735", status: "active", holderTruckId: null },
      { id: "rW", unit_number: "27732", status: "needs_repair", holderTruckId: "tD" },
      { id: "rX", unit_number: "27721", status: "active", holderTruckId: "tA" },
      { id: "rY", unit_number: "27722", status: "active", holderTruckId: "tB" },
      { id: "rZ", unit_number: "27731", status: "active", holderTruckId: null },
    ],
  };
  const now = at(60);
  const stamp = now.toISOString();
  const at30 = new Date(now.getTime() - 30_000).toISOString();
  const out = simulateFleet(story, now);
  const trailerPos = (id: string) => out.trailerPositions.find((x) => x.externalId === `sim-${id}`)!;
  const truckPos = (id: string) => out.positions.find((x) => x.externalId === `sim-${id}`)!;

  it("lists every trailer as sim-<id> named by its unit number", () => {
    expect(out.trailers).toEqual([
      { externalId: "sim-rN", name: "27700" },
      { externalId: "sim-rZ2", name: "27735" },
      { externalId: "sim-rW", name: "27732" },
      { externalId: "sim-rX", name: "27721" },
      { externalId: "sim-rY", name: "27722" },
      { externalId: "sim-rZ", name: "27731" },
    ]);
  });

  /** A trailer rides 30 s behind its truck: the truck's heading, speed and label, a point speed x 30 s back along the heading. */
  const rides = (res: ReturnType<typeof simulateFleet>, trailerId: string, truckId: string) => {
    const t = res.positions.find((x) => x.externalId === `sim-${truckId}`)!;
    const r = res.trailerPositions.find((x) => x.externalId === `sim-${trailerId}`)!;
    expect(r).toMatchObject({ headingDeg: t.headingDeg, speedMph: t.speedMph, label: t.label, locatedAt: at30 });
    expect(greatCircleMiles(t, r)).toBeCloseTo(((t.speedMph ?? 0) * 30) / 3600, 2);
    return { t, r };
  };
  const fix = (p: { lat: number; lng: number; speedMph: number | null; headingDeg: number | null; locatedAt: string; label: string | null }): TrailerFix => ({
    lat: p.lat, lng: p.lng, speedMph: p.speedMph, headingDeg: p.headingDeg, at: p.locatedAt, label: p.label,
  });

  it("an active trailer rides with its holder's truck: its fix 30 s older, at the truck's current point carried back along the heading by speed x 30 s", () => {
    const { t, r } = rides(out, "rX", "tA");
    expect(t.speedMph).toBeGreaterThan(0);
    expect(r.lat).not.toBe(t.lat);
    expect(r.name).toBe("27721");
  });

  it("a trailer at a parked truck has the same point as the truck", () => {
    const parkedWorld: SimWorld = {
      trucks: [{ id: "tP", unit_number: "1010", vin: null }],
      drivers: [],
      loads: [{ ...run("tP", "dP", "loaded", "lP"), stops: [{ ...CHI, label: "Chicago, IL", arrived_at: T0, departed_at: T0 }, { ...IND, label: "Indianapolis, IN", arrived_at: T0, departed_at: null }] }],
      lastDrops: {},
      trailers: [{ id: "rP", unit_number: "27740", status: "active", holderTruckId: "tP" }],
    };
    const res = simulateFleet(parkedWorld, now);
    const t = res.positions.find((x) => x.externalId === "sim-tP")!;
    expect(t.speedMph).toBe(0);
    expect(res.trailerPositions[0]).toMatchObject({ lat: t.lat, lng: t.lng, speedMph: 0, label: "Indianapolis, IN", locatedAt: at30 });
  });

  it("a trailer whose holder is between loads, and one needing repair, stand at the yard", () => {
    for (const id of ["rY", "rW", "rN", "rZ2"]) {
      expect(trailerPos(id)).toMatchObject({ lat: SIM_YARD.lat, lng: SIM_YARD.lng, label: "Joliet, IL", speedMph: 0, headingDeg: null, locatedAt: stamp });
    }
  });

  it("the first free active trailer is hooked to the first moving truck nobody holds a trailer for", () => {
    const t = truckPos("tC");
    const { r } = rides(out, "rZ", "tC");
    expect(r.lat).not.toBe(t.lat);
    // The candidates' points differ, so the choice is visible.
    expect(truckPos("tC")).not.toMatchObject({ lat: truckPos("tA").lat, lng: truckPos("tA").lng });
    expect(truckPos("tC")).not.toMatchObject({ lat: truckPos("tE").lat, lng: truckPos("tE").lng });
  });

  it("the outcome does not depend on the order of trucks and trailers", () => {
    const shuffled = simulateFleet({ ...story, trucks: [...story.trucks].reverse(), trailers: [...story.trailers!].reverse() }, now);
    const byId = <T extends { externalId: string }>(xs: T[]) => [...xs].sort((a, b) => a.externalId.localeCompare(b.externalId));
    expect(byId(shuffled.trailerPositions)).toEqual(byId(out.trailerPositions));
  });

  it("a truck without a point is passed over: the trailer hooks to the next unheld truck on a moving load", () => {
    const noPoint: SimLoad = { ...run("tC", "dC", "en_route_to_receiver", "lC"), stops: [{ lat: null, lng: null, arrived_at: null, departed_at: null }] };
    const w: SimWorld = { ...story, loads: story.loads.map((l) => (l.truckId === "tC" ? noPoint : l)) };
    const res = simulateFleet(w, now);
    expect(res.positions.some((x) => x.externalId === "sim-tC")).toBe(false);
    const e = res.positions.find((x) => x.externalId === "sim-tE")!;
    expect(rides(res, "rZ", "tE").t).toBe(e);
  });

  it("the output is deterministic", () => {
    expect(simulateFleet(story, now)).toEqual(out);
  });

  it("through the card's rule: the hooked pair is moving_with and the held pair is with_truck, at every third second of the minute", () => {
    for (let sec = 0; sec < 60; sec += 3) {
      const res = simulateFleet(story, new Date(now.getTime() + sec * 1000));
      const stampNow = new Date(Date.parse(res.positions[0].locatedAt));
      const truckFix = (id: string) => fix(res.positions.find((x) => x.externalId === `sim-${id}`)!);
      const trailerFix = (id: string) => fix(res.trailerPositions.find((x) => x.externalId === `sim-${id}`)!);
      const hooked = trailerView({ truck: truckFix("tC"), assigned: null, others: [{ id: "rZ", unit_number: "27731", fix: trailerFix("rZ") }], now: stampNow });
      expect(hooked.movingWith, `hook at +${sec}s`).toMatchObject({ id: "rZ" });
      const held = trailerView({ truck: truckFix("tA"), assigned: { id: "rX", fix: trailerFix("rX") }, others: [], now: stampNow });
      expect(held.assigned, `held at +${sec}s`).toEqual({ state: "with_truck" });
    }
  });

  it("the driver serves both trailer methods; a world without trailers has none", async () => {
    const driver = createSimulatorDriver(story, () => now);
    expect(await driver.listTrailers!()).toEqual(out.trailers);
    expect(await driver.getTrailerPositions!()).toEqual(out.trailerPositions);
    expect(simulateFleet(world, now).trailers).toEqual([]);
  });

  it("every read of one driver answers from one instant, even when the clock advances on each call", async () => {
    let calls = 0;
    const driver = createSimulatorDriver(story, () => new Date(now.getTime() + 20_000 * calls++));
    const { positions } = await driver.getPositions({});
    const trailerPositions = await driver.getTrailerPositions!();
    expect(positions.every((x) => x.locatedAt === stamp)).toBe(true);
    expect(trailerPositions.find((x) => x.externalId === "sim-rX")!.locatedAt).toBe(at30);
    expect(trailerPositions.find((x) => x.externalId === "sim-rY")!.locatedAt).toBe(stamp);
    expect(await driver.getTrailerPositions!()).toEqual(trailerPositions);
    expect(calls).toBe(1);
  });

  it("all the driver's reads, listVehicles first as the sync does, answer from one instant: the clock is read once", async () => {
    // A driver on tA's load, so that there is a clock to stamp.
    const crewed: SimWorld = { ...story, drivers: [{ id: "dA", driver_number: "D-1", name: "Ana Diaz", truckId: "tA" }] };
    let calls = 0;
    const driver = createSimulatorDriver(crewed, () => new Date(now.getTime() + 20_000 * calls++));
    const vehicles = await driver.listVehicles({});
    const { positions } = await driver.getPositions({});
    const clocks = await driver.getHosClocks!({});
    const vitals = await driver.getVitals!({});
    const trailers = await driver.listTrailers!({});
    const trailerPositions = await driver.getTrailerPositions!({});
    const stills = await driver.getCameraStills!({ vehicleIds: vehicles.map((v) => v.externalId) });
    expect(calls).toBe(1);
    expect(vehicles.map((v) => v.externalId)).toEqual(story.trucks.map((t) => `sim-${t.id}`));
    expect(positions.length).toBeGreaterThan(0);
    expect(positions.map((p) => p.locatedAt)).toEqual(positions.map(() => stamp));
    expect(clocks.map((c) => [c.externalDriverId, c.capturedAt])).toEqual([["sim-dA", stamp]]);
    expect(vitals).toHaveLength(positions.length);
    for (const v of vitals) expect([v.fuel?.at, v.engine?.at]).toEqual([stamp, stamp]);
    expect(trailers).toEqual(out.trailers);
    expect(trailerPositions).toEqual(out.trailerPositions);
    expect(stills).toHaveLength(positions.length);
    for (const s of stills) expect(s.urlExpiresAt).toBe(new Date(now.getTime() + 60 * 60_000).toISOString());
  });
});

describe("simulated camera stills (phase D)", () => {
  const now = new Date("2026-11-29T12:00:00.000Z");
  /** An hour before `now`: t1 left Chicago then and is on the road to Indianapolis. */
  const HOUR_AGO = "2026-11-29T11:00:00.000Z";
  const w: SimWorld = {
    trucks: [
      { id: "t1", unit_number: "1041", vin: null },
      { id: "t2", unit_number: "1042", vin: null },
      { id: "t3", unit_number: "1043", vin: null },
    ],
    drivers: [{ id: "d1", driver_number: "D-101", name: "Marcus Hill", truckId: "t1" }],
    loads: [
      {
        truckId: "t1",
        driverId: "d1",
        status: "en_route_to_receiver",
        startedAt: null,
        stops: [
          { ...CHI, arrived_at: T0, departed_at: HOUR_AGO },
          { ...IND, arrived_at: null, departed_at: null },
        ],
      },
    ],
    lastDrops: { t2: DAL }, // t3 has no position
  };
  const ids = ["sim-t1", "sim-t2", "sim-t3"];
  const ageMin = (s: { takenAt: string }) => (now.getTime() - Date.parse(s.takenAt)) / 60_000;
  /** The truck's position and its still at `at`. */
  const pair = (world: SimWorld, truckId: string, at = now) => {
    const out = simulateFleet(world, at);
    return { p: out.positions.find((x) => x.externalId === `sim-${truckId}`)!, s: out.cameraStills.find((x) => x.externalId === `sim-${truckId}`)! };
  };

  it("by Samsara's trip meaning: a truck moving now has a trip start still, a stopped one a trip end still", async () => {
    const stills = await createSimulatorDriver(w, () => now).getCameraStills!({ vehicleIds: ids });
    const moving = pair(w, "t1");
    expect(moving.p.speedMph).toBeGreaterThan(0);
    expect(stills.find((s) => s.externalId === "sim-t1")!.kind).toBe("trip_start");
    const parked = pair(w, "t2");
    expect(parked.p.speedMph).toBe(0);
    expect(stills.find((s) => s.externalId === "sim-t2")!.kind).toBe("trip_end");
  });

  it("a stopped truck has a trip end still even with a load: only planned and parked, or standing at its stop", () => {
    const planned: SimWorld = { ...w, loads: [{ ...w.loads[0], status: "assigned" }], lastDrops: { t1: DAL } };
    const p1 = pair(planned, "t1");
    expect(p1.p).toMatchObject({ speedMph: 0, lat: DAL.lat, lng: DAL.lng });
    expect(p1.s.kind).toBe("trip_end");
    const atStop: SimWorld = { ...w, loads: [{ ...w.loads[0], status: "loaded" }] };
    const p2 = pair(atStop, "t1");
    expect(p2.p.speedMph).toBe(0);
    expect(p2.s.kind).toBe("trip_end");
  });

  it("a photo request: the driver answers a retrieval id, and the next read with the request's time adds a requested still taken after it", async () => {
    const asked = "2026-11-29T11:58:30.000Z";
    const first = createSimulatorDriver(w, () => now);
    const { retrievalId } = await first.requestCameraStill!({ vehicleId: "sim-t2", at: asked });
    expect(retrievalId).toMatch(/^sim-[0-9a-f-]{36}$/);
    const stills = await createSimulatorDriver(w, () => now).getCameraStills!({ vehicleIds: ids, requestedSince: { "sim-t2": asked } });
    const requested = stills.filter((s) => s.kind === "requested");
    expect(requested).toHaveLength(1);
    expect(requested[0]).toMatchObject({ externalId: "sim-t2", takenAt: now.toISOString() });
    expect(Date.parse(requested[0].takenAt)).toBeGreaterThanOrEqual(Date.parse(asked));
    // the trip still stays, and a truck without a request gets none
    expect(stills.filter((s) => s.externalId === "sim-t2")).toHaveLength(2);
    expect(stills.filter((s) => s.externalId === "sim-t1").map((s) => s.kind)).toEqual(["trip_start"]);
  });

  it("a request for a truck with no position, or one asked after the clock, adds no still", async () => {
    const later = new Date(now.getTime() + 60_000).toISOString();
    const stills = await createSimulatorDriver(w, () => now).getCameraStills!({ vehicleIds: ids, requestedSince: { "sim-t3": now.toISOString(), "sim-t2": later } });
    expect(stills.some((s) => s.kind === "requested")).toBe(false);
  });

  it("the same truck's still is the same age at every run: at now and three hours later", () => {
    const later = new Date(now.getTime() + 3 * 3_600_000);
    const ages = (at: Date) => Object.fromEntries(simulateFleet(w, at).cameraStills.map((s) => [s.externalId, (at.getTime() - Date.parse(s.takenAt)) / 60_000]));
    expect(Object.keys(ages(now)).sort()).toEqual(["sim-t1", "sim-t2"]);
    expect(ages(later)).toEqual(ages(now));
  });

  it("a clock inside a second gives whole-second stamps: the still's time and its link's expiry", () => {
    const out = simulateFleet(w, new Date("2026-11-29T12:00:00.750Z"));
    expect(out.cameraStills).toHaveLength(2);
    for (const s of out.cameraStills) {
      expect(Date.parse(s.takenAt) % 1000).toBe(0);
      expect(s.takenAt).toMatch(/:\d\d\.000Z$/);
      expect(s.urlExpiresAt).toBe("2026-11-29T13:00:00.000Z");
    }
  });

  it("answers only for asked trucks that have a position", async () => {
    const driver = createSimulatorDriver(w, () => now);
    expect((await driver.getCameraStills!({ vehicleIds: ids })).map((s) => s.externalId).sort()).toEqual(["sim-t1", "sim-t2"]);
    expect((await driver.getCameraStills!({ vehicleIds: ["sim-t2", "sim-zz"] })).map((s) => s.externalId)).toEqual(["sim-t2"]);
    expect(await driver.getCameraStills!({ vehicleIds: [] })).toEqual([]);
  });

  it("the age is a deterministic 5..120 minutes per truck", async () => {
    const a = await createSimulatorDriver(w, () => now).getCameraStills!({ vehicleIds: ids });
    const b = await createSimulatorDriver(w, () => now).getCameraStills!({ vehicleIds: ids });
    expect(b).toEqual(a);
    for (const s of a) {
      expect(ageMin(s)).toBeGreaterThanOrEqual(5);
      expect(ageMin(s)).toBeLessThanOrEqual(120);
      expect(Number.isInteger(ageMin(s))).toBe(true);
    }
  });

  it("carries the marker link and expires 60 minutes after the run's stamp", async () => {
    const stills = await createSimulatorDriver(w, () => now).getCameraStills!({ vehicleIds: ids });
    expect(stills).toHaveLength(2);
    for (const s of stills) {
      expect(s.url).toBe("sim:camera-still");
      expect(s.urlExpiresAt).toBe("2026-11-29T13:00:00.000Z");
    }
  });

  it("answers from one instant even when the clock advances", async () => {
    let calls = 0;
    const driver = createSimulatorDriver(w, () => new Date(now.getTime() + 20_000 * calls++));
    await driver.getPositions({});
    const stills = await driver.getCameraStills!({ vehicleIds: ids });
    expect(stills[0].urlExpiresAt).toBe(new Date(now.getTime() + 60 * 60_000).toISOString());
    expect(calls).toBe(1);
  });
});
