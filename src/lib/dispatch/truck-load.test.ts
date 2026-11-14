// Which load a truck is on (final review B-I2). The same fixture is checked
// against live_truck_list.active_load_id in scripts/qa-rls.cases.mjs
// (liveTruckLoadRuleCase) and in the 0009 self-test.
import { compareTruckLoads, IN_TRANSIT_STATUSES, truckLoadOf, truckLoads, type TruckLoadCandidate } from "./truck-load";

type L = TruckLoadCandidate & { truckId: string | null };
const load = (id: string, truckId: string | null, status: L["status"], firstPickupAt: string | null): L => ({ id, truckId, status, firstPickupAt });

// The shared fixture (ids sort as written: a… < b… < c…).
const FIXTURE: L[] = [
  // Truck A: one load in transit, a second one planned with an EARLIER first pickup (and created later).
  load("a2-planned", "TA", "assigned", "2026-11-13T08:00:00Z"),
  load("a1-transit", "TA", "en_route_to_receiver", "2026-11-14T08:00:00Z"),
  // Truck B: two planned loads, none in transit: the earliest first pickup.
  load("b1-later", "TB", "assigned", "2026-11-18T08:00:00Z"),
  load("b2-earlier", "TB", "assigned", "2026-11-17T08:00:00Z"),
  // Truck C: two planned loads with the same first pickup: the smaller load id.
  load("c2-tie", "TC", "assigned", "2026-11-17T08:00:00Z"),
  load("c1-tie", "TC", "assigned", "2026-11-17T08:00:00Z"),
  // Truck D: only delivered and cancelled loads (and a booked one, which is not under way either): free.
  load("d1-delivered", "TD", "delivered", "2026-11-10T08:00:00Z"),
  load("d2-cancelled", "TD", "cancelled", "2026-11-11T08:00:00Z"),
  load("d3-booked", "TD", "booked", "2026-11-12T08:00:00Z"),
];

describe("the one rule for the load a truck is on", () => {
  it("prefers the load in transit over a planned one, whatever their pickups", () => {
    expect(truckLoadOf(FIXTURE.filter((l) => l.truckId === "TA"))?.id).toBe("a1-transit");
  });

  it("without a load in transit takes the planned load with the earliest first pickup", () => {
    expect(truckLoadOf(FIXTURE.filter((l) => l.truckId === "TB"))?.id).toBe("b2-earlier");
  });

  it("breaks a tie by the load id (uuid order, which is the order of its lowercase text)", () => {
    expect(truckLoadOf(FIXTURE.filter((l) => l.truckId === "TC"))?.id).toBe("c1-tie");
  });

  it("a truck with only delivered, cancelled or booked loads has none (free)", () => {
    expect(truckLoadOf(FIXTURE.filter((l) => l.truckId === "TD"))).toBeNull();
    expect(truckLoadOf([])).toBeNull();
  });

  it("maps every truck of a list at once, and the input order never matters", () => {
    const want = { TA: "a1-transit", TB: "b2-earlier", TC: "c1-tie" };
    for (const order of [FIXTURE, [...FIXTURE].reverse()]) {
      const m = truckLoads(order);
      expect(Object.fromEntries([...m].map(([t, l]) => [t, l.id]))).toEqual(want);
    }
  });

  it("every status after assigned and before delivered counts as in transit", () => {
    expect(IN_TRANSIT_STATUSES).toEqual(["en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver"]);
    for (const s of IN_TRANSIT_STATUSES) {
      expect(truckLoadOf([load("x-planned", "T", "assigned", "2026-01-01T00:00:00Z"), load("y-moving", "T", s, "2027-01-01T00:00:00Z")])?.id).toBe("y-moving");
    }
  });

  it("a load without a first pickup comes after one with; never by updated_at (not an input at all)", () => {
    expect(truckLoadOf([load("a-none", "T", "assigned", null), load("b-some", "T", "assigned", "2030-01-01T00:00:00Z")])?.id).toBe("b-some");
    expect(truckLoadOf([load("b-none", "T", "assigned", null), load("a-none", "T", "assigned", "not a time")])?.id).toBe("a-none");
    // Two loads in transit (not expected, but possible): the same order applies.
    expect(truckLoadOf([load("b", "T", "loaded", "2026-11-14T08:00:00Z"), load("a", "T", "at_shipper", "2026-11-15T08:00:00Z")])?.id).toBe("b");
  });

  it("compareTruckLoads is a total order: antisymmetric, and 0 only for the same id", () => {
    const xs = FIXTURE.filter((l) => l.status === "assigned" || (IN_TRANSIT_STATUSES as readonly string[]).includes(l.status));
    for (const a of xs) for (const b of xs) expect(Math.sign(compareTruckLoads(a, b))).toBe(a.id === b.id ? 0 : -Math.sign(compareTruckLoads(b, a)));
  });
});
