// Fix wave C-1: a load that is not its truck's load (truck-load.ts) has no
// estimate of its own. It reads "After <the truck's load>" in the muted tone
// wherever an estimate would show, and is never on time, at risk or late.
import { riskPillText } from "@/components/live/risk-pill";
import type { DriverHos, LiveTruckRow, LoadListRow, LoadStopView, TruckPosition } from "@/types/database";
import { buildLiveModel } from "./live-model";
import { loadEstimate, loadEstimates, queueChain, queuedBehind } from "./load-estimate";
import { bufferLabel, tripStrip } from "./trip";

const NOW = new Date("2026-11-14T15:00:00Z");
const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();

const load = (id: string, number: string, status: LoadListRow["status"], firstPickupAt: string, o: Partial<LoadListRow> = {}) =>
  ({
    id,
    organization_id: "room",
    load_number: number,
    status,
    driver_id: "D1",
    driver_name: "Victor Okafor",
    truck_id: "T1034",
    truck_unit: "1034",
    first_pickup_at: firstPickupAt,
    first_pickup_city: "Detroit",
    first_pickup_state: "MI",
    last_delivery_city: "Kansas City",
    last_delivery_state: "MO",
    linehaul_cents: 100_000,
    ...o,
  }) as LoadListRow;

const stop = (loadId: string, sequence: number, o: Partial<LoadStopView> = {}) =>
  ({
    id: `${loadId}-S${sequence}`,
    organization_id: "room",
    load_id: loadId,
    sequence,
    stop_type: sequence === 1 ? "pickup" : "delivery",
    appointment_start: at(600),
    appointment_end: at(900),
    arrived_at: null,
    departed_at: null,
    place_city: "City",
    place_state: "IL",
    place_timezone: "America/Chicago",
    place_lat: 41,
    place_lng: -90,
    ...o,
  }) as LoadStopView;

// The tester's pair: 2611-00016 is loaded (in transit), 2611-00019 is assigned to the same truck.
const L16 = load("L16", "2611-00016", "loaded", at(-600));
const L19 = load("L19", "2611-00019", "assigned", at(300));
const STOPS = [
  stop("L16", 1, { arrived_at: at(-600), departed_at: at(-540) }),
  stop("L16", 2, { appointment_start: at(1380), appointment_end: at(1620) }),
  stop("L19", 1),
  stop("L19", 2, { appointment_start: at(3000), appointment_end: at(3200) }),
];
const POSITION = { truck_id: "T1034", lat: 40, lng: -90, located_at: at(-1) } as TruckPosition;
const HOS = { driver_id: "D1", drive_remaining_min: 600, captured_at: at(-2) } as DriverHos;
const QUEUED_19 = { state: "queued", risk: "unknown", afterLoadId: "L16", afterLoadNumber: "2611-00016" };

const one = (l: LoadListRow, mates: LoadListRow[]) =>
  loadEstimate({ load: l, stops: STOPS.filter((s) => s.load_id === l.id), position: POSITION, hos: HOS, mates, now: NOW });

describe("a load queued behind its truck's load", () => {
  it("the tester's pair: the assigned load waits behind the one in transit, which keeps its estimate", () => {
    expect(one(L19, [L16, L19])).toEqual(QUEUED_19);
    expect(one(L16, [L16, L19])).toMatchObject({ state: "estimated" });
    const all = loadEstimates({ loads: [L16, L19], stops: STOPS, positions: [POSITION], clocks: [HOS], now: NOW });
    expect(all.get("L19")).toEqual(QUEUED_19);
    expect(all.get("L16")).toMatchObject({ state: "estimated" });
  });

  it("two assigned loads, none in transit: the later first pickup is queued behind the earlier", () => {
    const early = load("L21", "2611-00021", "assigned", at(120));
    const late = load("L22", "2611-00022", "assigned", at(2000));
    expect(queuedBehind(late, [early, late])?.id).toBe("L21");
    expect(queuedBehind(early, [early, late])).toBeNull();
    const all = loadEstimates({ loads: [late], mates: [early], stops: [stop("L22", 1)], positions: [POSITION], clocks: [HOS], now: NOW });
    expect(all.get("L22")).toMatchObject({ state: "queued", afterLoadNumber: "2611-00021" });
  });

  it("is estimated again once the first is delivered", () => {
    const delivered = { ...L16, status: "delivered" as const };
    expect(one(L19, [delivered, L19])).toMatchObject({ state: "estimated" });
    expect(one(L19, [L19])).toMatchObject({ state: "estimated" });
  });

  it("loads on other trucks, or without a truck, never queue it", () => {
    expect(one(L19, [{ ...L16, truck_id: "T9" }, L19])).toMatchObject({ state: "estimated" });
    expect(queuedBehind({ ...L19, truck_id: null }, [L16])).toBeNull();
  });

  it("reads 'After 2611-00016', muted, with no buffer, no miles, no On time — in the buffer, the strip and the pill", () => {
    const e = QUEUED_19 as Parameters<typeof bufferLabel>[0];
    expect(bufferLabel(e)).toEqual({ text: "After 2611-00016", tone: "idle", uncertain: false });
    expect(tripStrip(e, "America/Chicago")).toEqual({ target: "Left", left: "—", driving: "—", rest: "—", etaLabel: "ETA", etaValue: null, tone: "idle", note: "After 2611-00016" });
    expect(riskPillText(e)).toEqual({ text: "After 2611-00016", tone: "neutral" });
  });

  it("on the map: not counted on time, at risk or late; listed under Queued; the truck's marker follows the load it hauls", () => {
    const truck = { truck_id: "T1034", organization_id: "room", unit_number: "1034", plate_number: null, truck_status: "active", driver_id: "D1", driver_name: "Victor Okafor", active_load_id: null, is_free: false, lat: 40, lng: -90, heading_deg: 0, speed_mph: 60, located_at: at(-1), location_label: null, duty_status: "driving", drive_remaining_min: 600, shift_remaining_min: 600, cycle_remaining_min: 3000, hos_captured_at: at(-2), co_driver_id: null, co_driver_name: null } satisfies LiveTruckRow;
    const m = buildLiveModel({ now: NOW, loads: [L19, L16], stops: STOPS, trucks: [truck], positions: [POSITION], clocks: [HOS], linehaulWeekCents: 0 });
    const counted = m.groups.filter((g) => g.key !== "queued").flatMap((g) => g.items.map((i) => i.loadId));
    expect(counted).toEqual(["L16"]);
    const queued = m.groups.find((g) => g.key === "queued")!;
    expect(queued.label).toBe("Queued");
    expect(queued.items.map((i) => [i.loadId, i.buffer.text, i.buffer.tone, i.milesText])).toEqual([["L19", "After 2611-00016", "idle", ""]]);
    const one16 = m.groups.flatMap((g) => g.items).find((i) => i.loadId === "L16")!;
    expect(m.kpis.late + m.kpis.atRisk).toBe(one16.estimate!.risk === "on_time" ? 0 : 1);
    expect(m.markers).toHaveLength(1);
    expect(m.markers[0].loadId).toBe("L16");
  });
});

// ── Stream R (R-4): several loads under way on one truck ──
// A truck can haul several loads at once: a load under way is never queued and
// keeps its own estimate. Only assigned loads queue, behind the under-way load
// whose last delivery window ends latest (ties: the lower load number); with
// none under way, behind the assigned load with the earliest first pickup
// (ties: the lower load number). Never by which load was touched last.
describe("several loads under way on one truck (R-4)", () => {
  const A = load("LA", "2611-00035", "at_shipper", at(-300), { last_delivery_at: at(2000), last_delivery_end: at(2400) });
  const B = load("LB", "2611-00031", "loaded", at(-600), { last_delivery_at: at(1000), last_delivery_end: at(1200) });
  const C = load("LC", "2611-00040", "assigned", at(3000), { last_delivery_at: at(5000), last_delivery_end: at(5200) });
  const stops = [
    stop("LA", 1, { arrived_at: at(-10) }),
    stop("LA", 2, { appointment_start: at(2000), appointment_end: at(2400) }),
    stop("LB", 1, { arrived_at: at(-600), departed_at: at(-540) }),
    stop("LB", 2, { appointment_start: at(1000), appointment_end: at(1200) }),
    stop("LC", 1),
    stop("LC", 2),
  ];
  const all = (loads: LoadListRow[]) => loadEstimates({ loads, stops, positions: [POSITION], clocks: [HOS], now: NOW });

  it("two under way plus one assigned: both under way are estimated; the assigned one waits behind the latest-ending", () => {
    const e = all([A, B, C]);
    expect(e.get("LA")?.state).not.toBe("queued");
    expect(e.get("LB")?.state).not.toBe("queued");
    expect(e.get("LC")).toEqual({ state: "queued", risk: "unknown", afterLoadId: "LA", afterLoadNumber: "2611-00035" });
  });

  it("the same after touching the other under-way load (a step, a newer updated_at, another order)", () => {
    const touched = { ...B, status: "en_route_to_receiver" as const, updated_at: at(0) } as LoadListRow;
    for (const loads of [[touched, A, C], [C, touched, A], [A, C, touched]]) {
      const e = all(loads);
      expect(e.get("LA")?.state).not.toBe("queued");
      expect(e.get("LB")?.state).not.toBe("queued");
      expect(e.get("LC")).toMatchObject({ state: "queued", afterLoadNumber: "2611-00035" });
    }
  });

  it("under-way windows ending together: the lower load number", () => {
    const same = { ...B, last_delivery_end: A.last_delivery_end };
    expect(all([A, same, C]).get("LC")).toMatchObject({ state: "queued", afterLoadNumber: "2611-00031" });
    // A window without an end reads by its start.
    const noEnd = { ...A, last_delivery_end: null, last_delivery_at: at(9000) };
    expect(all([noEnd, B, C]).get("LC")).toMatchObject({ afterLoadNumber: "2611-00035" });
  });

  it("two assigned with equal first pickups: the lower load number is the truck's load, the other waits behind it", () => {
    const x = load("LX", "2611-00051", "assigned", at(500));
    const y = load("LY", "2611-00050", "assigned", at(500));
    const st = [stop("LX", 1), stop("LX", 2), stop("LY", 1), stop("LY", 2)];
    for (const loads of [[x, y], [y, x]]) {
      const e = loadEstimates({ loads, stops: st, positions: [POSITION], clocks: [HOS], now: NOW });
      expect(e.get("LY")?.state).not.toBe("queued");
      expect(e.get("LX")).toMatchObject({ state: "queued", afterLoadNumber: "2611-00050" });
    }
  });
});

// ── Stream R, fix round 1 (ruling 1): the truck's marker never sits on a load the rule calls queued ──
describe("the map's marker follows the queue rule, not only the view's choice (R-4 fix round 1)", () => {
  const truck = (activeLoadId: string | null) =>
    ({ truck_id: "T1034", organization_id: "room", unit_number: "1034", plate_number: null, truck_status: "active", driver_id: "D1", driver_name: "Victor Okafor", active_load_id: activeLoadId, is_free: false, lat: 40, lng: -90, heading_deg: 0, speed_mph: 60, located_at: at(-1), location_label: null, duty_status: "driving", drive_remaining_min: 600, shift_remaining_min: 600, cycle_remaining_min: 3000, hos_captured_at: at(-2), co_driver_id: null, co_driver_name: null }) satisfies LiveTruckRow;

  it("two assigned loads with equal first pickups, the lower number on the higher id: the marker is on the lower number", () => {
    // The view breaks the tie by id (a-id), the rule by load number (2611-00050, id b-id).
    const a = load("a-id", "2611-00051", "assigned", at(500));
    const b = load("b-id", "2611-00050", "assigned", at(500));
    const st = [stop("a-id", 1), stop("a-id", 2), stop("b-id", 1), stop("b-id", 2)];
    const m = buildLiveModel({ now: NOW, loads: [a, b], stops: st, trucks: [truck("a-id")], positions: [POSITION], clocks: [HOS], linehaulWeekCents: 0 });
    const queued = m.groups.find((g) => g.key === "queued")!;
    expect(queued.items.map((i) => [i.loadId, i.buffer.text])).toEqual([["a-id", "After 2611-00050"]]);
    expect(m.markers).toHaveLength(1);
    expect(m.markers[0].loadId).toBe("b-id");
  });

  it("one load under way and one assigned: the marker is on the one under way, whatever the view names", () => {
    for (const named of ["L16", "L19", null]) {
      const m = buildLiveModel({ now: NOW, loads: [L19, L16], stops: STOPS, trucks: [truck(named)], positions: [POSITION], clocks: [HOS], linehaulWeekCents: 0 });
      expect(m.markers.map((x) => x.loadId), String(named)).toEqual(["L16"]);
    }
  });

  it("two loads under way and the view naming neither: the lower load number, in any input order (fix round 2)", () => {
    const u = load("U1", "2611-00062", "loaded", at(-600), { last_delivery_at: at(1000), last_delivery_end: at(1200) });
    const u2 = load("U2", "2611-00061", "en_route_to_receiver", at(-500), { last_delivery_at: at(2000), last_delivery_end: at(2200) });
    const st = [stop("U1", 1, { arrived_at: at(-600), departed_at: at(-540) }), stop("U1", 2), stop("U2", 1, { arrived_at: at(-500), departed_at: at(-450) }), stop("U2", 2)];
    for (const named of [null, "L19"]) {
      for (const loads of [[u, u2, L19], [L19, u2, u], [u2, L19, u]]) {
        const m = buildLiveModel({ now: NOW, loads, stops: [...st, ...STOPS.filter((x) => x.load_id === "L19")], trucks: [truck(named)], positions: [POSITION], clocks: [HOS], linehaulWeekCents: 0 });
        expect(m.markers.map((x) => x.loadId), `${named} ${loads.map((l) => l.id)}`).toEqual(["U2"]);
      }
    }
  });
});

describe("queueChain (fix wave 1115, item 2: chained work is not a conflict)", () => {
  it("names the load this one waits behind, and the loads waiting behind this one", () => {
    expect(queueChain(L19, [L16, L19])).toEqual(["L16"]);
    expect(queueChain(L16, [L16, L19])).toEqual(["L19"]);
  });

  it("two planned loads: the later one waits behind the earlier; another truck's load is never chained", () => {
    const A = load("LA", "2611-00030", "assigned", at(100));
    const B = load("LB", "2611-00031", "assigned", at(400));
    const other = load("LC", "2611-00032", "assigned", at(50), { truck_id: "T9" });
    expect(queueChain(B, [A, B, other])).toEqual(["LA"]);
    expect(queueChain(A, [A, B, other])).toEqual(["LB"]);
    expect(queueChain(other, [A, B, other])).toEqual([]);
  });

  it("nothing for a load without a truck or not active", () => {
    expect(queueChain(load("LX", "2611-00040", "assigned", at(10), { truck_id: null }), [L16])).toEqual([]);
    expect(queueChain(load("LY", "2611-00041", "delivered", at(10)), [L16, L19])).toEqual([]);
  });
});
