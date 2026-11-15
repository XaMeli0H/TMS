import { AVG_SPEED_MPH, BREAK_MIN, DRIVE_LIMIT_MIN } from "@/lib/dispatch/eta";
import { greatCircleMiles, ROAD_FACTOR } from "@/lib/dispatch/distance";
import {
  createSimulatorDriver,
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
