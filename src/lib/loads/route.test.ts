import { describe, expect, it } from "vitest";
import { straightLegMiles } from "./miles";
import { legPairs, plannedLegs, plannedMiles, type RouteStop } from "./route";

const CHI = { lat: 41.8781, lng: -87.6298 };
const STL = { lat: 38.627, lng: -90.1994 };
const DAL = { lat: 32.7767, lng: -96.797 };
const KC = { lat: 39.0997, lng: -94.5786 };

const stop = (p: { lat: number; lng: number } | null, stop_type: "pickup" | "delivery", sequence: number): RouteStop => ({
  lat: p?.lat ?? null,
  lng: p?.lng ?? null,
  stop_type,
  sequence,
  name: `Stop ${sequence}`,
});

describe("legPairs", () => {
  it("puts the empty leg first, then the stops in order", () => {
    const pairs = legPairs([stop(CHI, "pickup", 1), stop(STL, "delivery", 2), stop(DAL, "delivery", 3)], KC);
    expect(pairs).toEqual([
      { from: KC, to: CHI, empty: true },
      { from: CHI, to: STL, empty: false },
      { from: STL, to: DAL, empty: false },
    ]);
  });

  it("the empty leg goes to the first pickup", () => {
    const pairs = legPairs([stop(STL, "delivery", 1), stop(CHI, "pickup", 2), stop(DAL, "delivery", 3)], KC);
    expect(pairs[0]).toEqual({ from: KC, to: CHI, empty: true });
  });

  it("orders by sequence", () => {
    const pairs = legPairs([stop(DAL, "delivery", 2), stop(CHI, "pickup", 1)], null);
    expect(pairs).toEqual([{ from: CHI, to: DAL, empty: false }]);
  });

  it("a stop without coordinates breaks the leg on both sides", () => {
    const pairs = legPairs([stop(CHI, "pickup", 1), stop(null, "delivery", 2), stop(DAL, "delivery", 3)], null);
    expect(pairs).toEqual([]);
  });

  it("has no empty leg without a last drop or when the first pickup has no coordinates", () => {
    expect(legPairs([stop(null, "pickup", 1), stop(DAL, "delivery", 2)], KC)).toEqual([]);
  });
});

describe("plannedLegs", () => {
  it("falls back to straight miles for a null road leg", () => {
    const pairs = legPairs([stop(CHI, "pickup", 1), stop(DAL, "delivery", 2)], KC);
    const legs = plannedLegs(pairs, [null, { miles: 967.4, line: [[CHI.lat, CHI.lng], [DAL.lat, DAL.lng]] }]);
    expect(legs[0]).toEqual({ from: KC, to: CHI, miles: straightLegMiles(KC, CHI), line: null, road: false, empty: true });
    expect(legs[1]).toEqual({ from: CHI, to: DAL, miles: 967.4, line: [[CHI.lat, CHI.lng], [DAL.lat, DAL.lng]], road: true, empty: false });
  });
});

describe("plannedMiles", () => {
  const stops = [stop(CHI, "pickup", 1), stop(STL, "delivery", 2), stop(DAL, "delivery", 3)];
  const legs = plannedLegs(legPairs(stops, KC), [
    { miles: 85.04, line: [] },
    { miles: 297.1, line: [] },
    { miles: 634.25, line: [] },
  ]);

  it("sums the loaded legs only, rounded to 0.1", () => {
    expect(plannedMiles(legs, stops).loaded_mi).toBe(931.4);
  });

  it("takes the empty value from the empty leg", () => {
    expect(plannedMiles(legs, stops).empty_mi).toBe(85);
  });

  it("loaded is null when a stop has no coordinates", () => {
    const broken = [stop(CHI, "pickup", 1), stop(null, "delivery", 2)];
    expect(plannedMiles(plannedLegs(legPairs(broken, null), []), broken)).toEqual({ loaded_mi: null, empty_mi: null });
  });

  it("loaded is null with fewer than two stops", () => {
    const one = [stop(CHI, "pickup", 1)];
    expect(plannedMiles(plannedLegs(legPairs(one, KC), [null]), one)).toEqual({ loaded_mi: null, empty_mi: straightLegMiles(KC, CHI) });
  });

  it("a total above MAX_ESTIMATED_MI is unknown", () => {
    const two = [stop(CHI, "pickup", 1), stop(DAL, "delivery", 2)];
    expect(plannedMiles(plannedLegs(legPairs(two, null), [{ miles: 10000.1, line: [] }]), two).loaded_mi).toBeNull();
  });
});
