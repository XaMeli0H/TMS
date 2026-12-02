import type { TripLoad, TripStop } from "./types";
import { panelLoads, panelStops, tripRpmText } from "./view";

const stop = (stop_id: string, load_id: string, sequence: number, stop_type: TripStop["stop_type"], departed = false): TripStop => ({
  stop_id,
  load_id,
  sequence,
  stop_type,
  appointment_start: "2026-12-03T15:00:00Z",
  departed,
  lat: 41,
  lng: -88,
  name: stop_id,
});
const load = (id: string, o: Partial<TripLoad> = {}): TripLoad => ({
  id,
  load_number: `2612-${id}`,
  frozen: false,
  loaded_mi: 100,
  empty_mi: 10,
  total_cents: 100000,
  rate_basis_cents: 100000,
  ...o,
});

const stops = [stop("a1", "A", 1, "pickup"), stop("a2", "A", 2, "delivery"), stop("b1", "B", 1, "pickup"), stop("b2", "B", 2, "delivery")];
const loads = [load("A"), load("B")];

describe("panelStops", () => {
  it("lists the stops in the stored order, numbered, with the load's number", () => {
    const rows = panelStops(stops, ["a1", "b1", "a2", "b2"], loads);
    expect(rows.map((r) => `${r.position} ${r.stop_id} ${r.load_number}`)).toEqual(["1 a1 2612-A", "2 b1 2612-B", "3 a2 2612-A", "4 b2 2612-B"]);
  });

  it("offers a move only where moveInOrder allows it", () => {
    const rows = panelStops(stops, ["a1", "b1", "a2", "b2"], loads);
    // a1 first: no up; down swaps with b1 (fine). a2 up would go before b1 (fine), before a1 never.
    expect(rows.map((r) => [r.stop_id, r.canUp, r.canDown])).toEqual([
      ["a1", false, true],
      ["b1", true, true],
      ["a2", true, true],
      ["b2", true, false],
    ]);
    const tight = panelStops(stops, ["a1", "a2", "b1", "b2"], loads);
    // a2 up would put the delivery before its own pickup.
    expect(tight.find((r) => r.stop_id === "a2")).toMatchObject({ canUp: false, canDown: true });
  });

  it("puts a stop missing from the stored order where withNewStops would", () => {
    const rows = panelStops(stops, ["a1", "a2", "b1"], loads);
    expect(rows.map((r) => r.stop_id)).toEqual(["a1", "a2", "b1", "b2"]);
  });
});

describe("panelLoads", () => {
  it("gives each load its gross, miles share and loaded RPM", () => {
    const rows = panelLoads([load("A", { loaded_mi: 400, rate_basis_cents: 100000 }), load("B", { loaded_mi: null })]);
    expect(rows[0]).toMatchObject({ id: "A", grossCents: 100000, loadedMi: 400, emptyMi: 10, rpmLoadedCents: 250 });
    expect(rows[1].rpmLoadedCents).toBeNull();
  });
});

describe("tripRpmText", () => {
  it("reads the trip's loaded and all-mile RPM", () => {
    expect(tripRpmText({ rpmLoadedCents: 250, rpmAllCents: 227 })).toBe("Trip RPM $2.50 loaded · $2.27 all-mile");
  });
  it("is null without loaded miles", () => {
    expect(tripRpmText({ rpmLoadedCents: null, rpmAllCents: null })).toBeNull();
  });
});
