// Road miles reach the pure estimate through a DistanceSource: the pairs are
// recorded from a dry run (only usable fixes and stops with coordinates), the
// lookup's miles are used per pair, the straight line otherwise.
import type { LoadListRow, LoadStopView, TruckPosition } from "@/types/database";
import { straightLineDistance } from "./distance";
import { loadEstimates } from "./load-estimate";
import { recordingDistance, roadDistanceFor, roadDistanceSource } from "./road-distance";

const A = { lat: 40, lng: -90 };
const B = { lat: 41, lng: -90 };
const C = { lat: 35, lng: -97 };

describe("recordingDistance", () => {
  it("answers the straight line and records each distinct pair once", () => {
    const r = recordingDistance();
    expect(r.source.miles(A, B)).toBe(straightLineDistance.miles(A, B));
    r.source.miles(A, B);
    r.source.miles(A, C);
    expect(r.pairs).toEqual([
      { from: A, to: B },
      { from: A, to: C },
    ]);
  });
});

describe("roadDistanceSource", () => {
  it("uses road miles where present and the straight line per pair otherwise", () => {
    const d = roadDistanceSource(
      [
        { from: A, to: B },
        { from: A, to: C },
      ],
      [80.5, null],
    );
    expect(d.miles(A, B)).toBe(80.5);
    expect(d.miles(A, C)).toBe(straightLineDistance.miles(A, C));
    expect(d.miles(B, C)).toBe(straightLineDistance.miles(B, C));
  });

  it("ignores values that are not usable miles", () => {
    for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY]) expect(roadDistanceSource([{ from: A, to: B }], [bad]).miles(A, B)).toBe(straightLineDistance.miles(A, B));
  });
});

describe("roadDistanceFor", () => {
  it("does not look anything up when no pair is measured", async () => {
    const lookup = vi.fn();
    expect(await roadDistanceFor(() => undefined, lookup)).toBeUndefined();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("is the plain straight line when nothing came back or the lookup fails", async () => {
    const run = (d: { miles: typeof straightLineDistance.miles }) => d.miles(A, B);
    expect(await roadDistanceFor(run, async () => [null])).toBeUndefined();
    expect(await roadDistanceFor(run, async () => Promise.reject(new Error("x")))).toBeUndefined();
    const d = await roadDistanceFor(run, async (pairs) => (expect(pairs).toEqual([{ from: A, to: B }]), [99]));
    expect(d?.miles(A, B)).toBe(99);
  });
});

describe("loadEstimates with a recording source: only usable fixes are looked up", () => {
  const NOW = new Date("2026-11-16T15:00:00Z");
  const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();
  const load = (id: string, o: Partial<LoadListRow> = {}) =>
    ({ id, load_number: id, status: "en_route_to_receiver", truck_id: `T-${id}`, driver_id: null, first_pickup_at: null, last_delivery_at: null, last_delivery_end: null, ...o }) as LoadListRow;
  const stop = (loadId: string, o: Partial<LoadStopView> = {}) =>
    ({ id: `${loadId}-S`, load_id: loadId, sequence: 1, stop_type: "delivery", appointment_start: at(600), appointment_end: null, arrived_at: null, departed_at: null, place_lat: 41, place_lng: -90, ...o }) as LoadStopView;
  const pos = (loadId: string, o: Partial<TruckPosition> = {}) => ({ truck_id: `T-${loadId}`, lat: 40, lng: -90, located_at: at(-1), ...o }) as TruckPosition;

  it("records the fresh fix and skips stale, zero, future, missing fixes, stops without coordinates, arrivals and queued loads", () => {
    const loads = [
      load("ok"),
      load("stale"),
      load("zero"),
      load("future"),
      load("nofix"),
      load("nocoords"),
      load("arrived"),
      load("queued", { status: "assigned", truck_id: "T-ok" }),
    ];
    const stops = loads.map((l) =>
      stop(l.id, l.id === "nocoords" ? { place_lat: null, place_lng: null } : l.id === "arrived" ? { arrived_at: at(-5) } : l.id === "ok" ? { place_lat: 41.5 } : {}),
    );
    const positions = [pos("ok"), pos("stale", { located_at: at(-31) }), pos("zero", { lat: 0, lng: 0 }), pos("future", { located_at: at(6) }), pos("nocoords"), pos("arrived")];
    const r = recordingDistance();
    const out = loadEstimates({ loads, stops, positions, clocks: [], now: NOW, distance: r.source });
    expect(r.pairs).toEqual([{ from: { lat: 40, lng: -90 }, to: { lat: 41.5, lng: -90 } }]);
    expect(out.get("queued")?.state).toBe("queued");
  });

  it("a road source changes only the miles and what follows from them", () => {
    const base = { loads: [load("a")], stops: [stop("a")], positions: [pos("a")], clocks: [], now: NOW };
    const plain = loadEstimates(base).get("a")!;
    const road = loadEstimates({ ...base, distance: roadDistanceSource([{ from: A, to: B }], [110]) }).get("a")!;
    expect(plain.state === "estimated" && plain.milesLeft).toBeCloseTo(straightLineDistance.miles(A, B), 1);
    expect(road).toMatchObject({ state: "estimated", milesLeft: 110, drivingMin: 120 });
  });
});
