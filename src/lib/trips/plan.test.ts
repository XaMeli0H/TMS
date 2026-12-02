import { defaultOrder, legShares, moveInOrder, orderProblem, splitTotal, tripTotals, withFrozen, withNewStops } from "./plan";
import type { Miles, TripLoad, TripStop } from "./types";

const stop = (stop_id: string, load_id: string, sequence: number, stop_type: TripStop["stop_type"], appointment_start: string, departed = false): TripStop => ({
  stop_id,
  load_id,
  sequence,
  stop_type,
  appointment_start,
  departed,
  lat: 45,
  lng: -122,
  name: stop_id,
});
const load = (id: string, o: Partial<TripLoad> = {}): TripLoad => ({
  id,
  load_number: id,
  frozen: false,
  loaded_mi: null,
  empty_mi: null,
  total_cents: 0,
  rate_basis_cents: 0,
  ...o,
});

const aPu = stop("a1", "A", 1, "pickup", "2026-12-01T08:00:00Z");
const aDel = stop("a2", "A", 2, "delivery", "2026-12-01T18:00:00Z");
const bPu = stop("b1", "B", 1, "pickup", "2026-12-01T10:00:00Z");
const bDel = stop("b2", "B", 2, "delivery", "2026-12-02T09:00:00Z");
const all = [aPu, aDel, bPu, bDel];

describe("splitTotal", () => {
  it("split sums exactly", () => {
    const s = splitTotal(100, new Map([["a", 1], ["b", 1], ["c", 1]]));
    expect([...s.values()]).toEqual([33.4, 33.3, 33.3]);
    expect(Math.round([...s.values()].reduce((x, y) => x + y, 0) * 10) / 10).toBe(100);
  });
  it("splits equally when every weight is 0", () => {
    expect([...splitTotal(10, new Map([["a", 0], ["b", 0]])).values()]).toEqual([5, 5]);
  });
  it("follows the weights", () => {
    expect(Object.fromEntries(splitTotal(70, new Map([["a", 0], ["b", 90]])))).toEqual({ a: 0, b: 70 });
  });
});

describe("defaultOrder", () => {
  it("orders by appointment start, keeping each load's sequence", () => {
    expect(defaultOrder(all)).toEqual(["a1", "b1", "a2", "b2"]);
  });
  it("puts departed stops first", () => {
    const late = stop("b1", "B", 1, "pickup", "2026-12-01T10:00:00Z", true);
    expect(defaultOrder([aPu, aDel, late, bDel])[0]).toBe("b1");
  });
});

describe("orderProblem", () => {
  it("accepts a valid order", () => {
    expect(orderProblem(all, ["a1", "b1", "a2", "b2"])).toBeNull();
  });
  it("refuses a delivery before its own pickup", () => {
    expect(orderProblem(all, ["a2", "a1", "b1", "b2"])).toBe("trip_order_invalid");
  });
  it("refuses a departed stop after a not-departed one", () => {
    const dep = stop("b1", "B", 1, "pickup", "2026-12-01T10:00:00Z", true);
    expect(orderProblem([aPu, aDel, dep, bDel], ["a1", "b1", "a2", "b2"])).toBe("trip_order_invalid");
  });
  it("refuses a missing stop", () => {
    expect(orderProblem(all, ["a1", "b1", "a2"])).toBe("trip_order_invalid");
  });
  it("refuses an unknown or repeated stop", () => {
    expect(orderProblem(all, ["a1", "b1", "a2", "a2"])).toBe("trip_order_invalid");
    expect(orderProblem(all, ["a1", "b1", "a2", "x"])).toBe("trip_order_invalid");
  });
});

describe("moveInOrder", () => {
  it("swaps with the neighbour", () => {
    expect(moveInOrder(all, ["a1", "b1", "a2", "b2"], "a2", -1)).toEqual(["a1", "a2", "b1", "b2"]);
  });
  it("is null when the move breaks a rule or leaves the list", () => {
    expect(moveInOrder(all, ["a1", "a2", "b1", "b2"], "a2", -1)).toBeNull();
    expect(moveInOrder(all, ["a1", "b1", "a2", "b2"], "a1", -1)).toBeNull();
    expect(moveInOrder(all, ["a1", "b1", "a2", "b2"], "b2", 1)).toBeNull();
  });
});

describe("withNewStops", () => {
  it("puts B's new delivery right after B's previous stop", () => {
    const b3 = stop("b3", "B", 3, "delivery", "2026-12-03T09:00:00Z");
    expect(withNewStops(["a1", "b1", "b2", "a2"], [aPu, aDel, bPu, bDel, b3])).toEqual(["a1", "b1", "b2", "b3", "a2"]);
  });
  it("puts a new first stop before the load's next one, after the departed prefix", () => {
    const b0 = stop("b0", "B", 0, "pickup", "2026-12-01T07:00:00Z");
    const dep = stop("a1", "A", 1, "pickup", "2026-12-01T08:00:00Z", true);
    expect(withNewStops(["a1", "b1", "a2", "b2"], [dep, aDel, b0, bPu, bDel])).toEqual(["a1", "b0", "b1", "a2", "b2"]);
  });
  it("drops stops no longer there", () => {
    expect(withNewStops(["a1", "b1", "a2", "b2", "gone"], all)).toEqual(["a1", "b1", "a2", "b2"]);
  });
});

describe("withNewStops keeps the order savable (final review, I1-I3)", () => {
  const at = (s: TripStop, departed_at: string): TripStop => ({ ...s, departed: true, departed_at });
  it("puts the departed stops first, in the order they were departed", () => {
    const order = withNewStops(["a1", "b1", "a2", "b2"], [at(aPu, "2026-12-01T11:00:00Z"), aDel, at(bPu, "2026-12-01T10:00:00Z"), bDel]);
    expect(order).toEqual(["b1", "a1", "a2", "b2"]);
  });
  it("moves the departed stops of a load added under way before the open ones", () => {
    const stops = [aPu, aDel, at(bPu, "2026-12-01T10:00:00Z"), bDel];
    const order = withNewStops(["a1", "a2", "b1", "b2"], stops);
    expect(order).toEqual(["b1", "a1", "a2", "b2"]);
    expect(orderProblem(stops, order)).toBeNull();
  });
  it("follows a load's own new sequence, in the places the load already has", () => {
    const stops = [aPu, { ...aDel, sequence: 3 }, stop("a3", "A", 2, "delivery", "2026-12-01T20:00:00Z"), bPu, bDel];
    expect(withNewStops(["a1", "b1", "a2", "a3", "b2"], stops)).toEqual(["a1", "b1", "a3", "a2", "b2"]);
  });
  it("does not offer to move a departed stop", () => {
    const stops = [at(aPu, "2026-12-01T09:00:00Z"), aDel, at(bPu, "2026-12-01T10:00:00Z"), bDel];
    expect(moveInOrder(stops, ["a1", "b1", "a2", "b2"], "b1", -1)).toBeNull();
  });
});

describe("legShares", () => {
  it("splits a shared leg equally and gives the deadhead to the first load", () => {
    const s = legShares([aPu, bPu, aDel, bDel], [
      { miles: 10, empty: true },
      { miles: 50, empty: false },
      { miles: 100, empty: false },
      { miles: 40, empty: false },
    ]);
    expect(s.get("A")).toEqual({ loaded_mi: 100, empty_mi: 10 });
    expect(s.get("B")).toEqual({ loaded_mi: 90, empty_mi: 0 });
  });
  it("gives a gap leg to the load picked up at its end", () => {
    const s = legShares([aPu, aDel, bPu, bDel], [
      { miles: 20, empty: false },
      { miles: 30, empty: false },
      { miles: 40, empty: false },
    ]);
    expect(s.get("A")).toEqual({ loaded_mi: 20, empty_mi: 0 });
    expect(s.get("B")).toEqual({ loaded_mi: 40, empty_mi: 30 });
  });
  it("is null for every load without legs", () => {
    const s = legShares([aPu, bPu, aDel, bDel], null);
    expect(s.get("A")).toEqual({ loaded_mi: null, empty_mi: null });
    expect(s.get("B")).toEqual({ loaded_mi: null, empty_mi: null });
  });
  it("is null when the legs do not match the stops", () => {
    const s = legShares([aPu, bPu, aDel, bDel], [{ miles: 50, empty: false }]);
    expect(s.get("A")).toEqual({ loaded_mi: null, empty_mi: null });
  });
});

describe("withFrozen", () => {
  it("frozen load keeps miles", () => {
    const shares = new Map<string, Miles>([
      ["A", { loaded_mi: 100, empty_mi: 10 }],
      ["B", { loaded_mi: 90, empty_mi: 0 }],
    ]);
    const out = withFrozen(shares, [load("A", { frozen: true, loaded_mi: 120, empty_mi: 10 }), load("B")]);
    expect(out.get("A")).toEqual({ loaded_mi: 120, empty_mi: 10 });
    expect(out.get("B")).toEqual({ loaded_mi: 70, empty_mi: 0 });
  });
  it("never gives a negative share", () => {
    const shares = new Map<string, Miles>([
      ["A", { loaded_mi: 100, empty_mi: 0 }],
      ["B", { loaded_mi: 90, empty_mi: 0 }],
    ]);
    expect(withFrozen(shares, [load("A", { frozen: true, loaded_mi: 250 }), load("B")]).get("B")).toEqual({ loaded_mi: 0, empty_mi: 0 });
  });
});

describe("tripTotals", () => {
  it("sums gross and miles; RPM is the rate basis over miles, rounded to the cent", () => {
    const loads = [load("A", { total_cents: 30000, rate_basis_cents: 27000 }), load("B", { total_cents: 20000, rate_basis_cents: 18000 })];
    const miles = new Map<string, Miles>([
      ["A", { loaded_mi: 100, empty_mi: 10 }],
      ["B", { loaded_mi: 90, empty_mi: 0 }],
    ]);
    // basis 45000 cents; 45000 / 190 = 236.84 → 237; 45000 / 200 = 225
    expect(tripTotals(loads, miles)).toEqual({ grossCents: 50000, loadedMi: 190, emptyMi: 10, rpmLoadedCents: 237, rpmAllCents: 225 });
  });
  it("has no RPM without miles", () => {
    const t = tripTotals([load("A", { total_cents: 100 })], new Map([["A", { loaded_mi: null, empty_mi: null }]]));
    expect(t).toEqual({ grossCents: 100, loadedMi: null, emptyMi: null, rpmLoadedCents: null, rpmAllCents: null });
  });
});
