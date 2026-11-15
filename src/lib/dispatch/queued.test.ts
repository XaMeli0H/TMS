// Fix wave C-1: a load that is not its truck's load (truck-load.ts) has no
// estimate of its own. It reads "After <the truck's load>" in the muted tone
// wherever an estimate would show, and is never on time, at risk or late.
import { riskPillText } from "@/components/live/risk-pill";
import type { DriverHos, LiveTruckRow, LoadListRow, LoadStopView, TruckPosition } from "@/types/database";
import { buildLiveModel } from "./live-model";
import { loadEstimate, loadEstimates, queuedBehind } from "./load-estimate";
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
    expect(tripStrip(e, "America/Chicago")).toEqual({ left: "—", driving: "—", rest: "—", etaLabel: "ETA", etaValue: null, tone: "idle", note: "After 2611-00016" });
    expect(riskPillText(e)).toEqual({ text: "After 2611-00016", tone: "neutral" });
  });

  it("on the map: not counted on time, at risk or late; listed under Queued; the truck's marker follows the load it hauls", () => {
    const truck = { truck_id: "T1034", organization_id: "room", unit_number: "1034", truck_status: "active", driver_id: "D1", driver_name: "Victor Okafor", active_load_id: null, is_free: false, lat: 40, lng: -90, heading_deg: 0, speed_mph: 60, located_at: at(-1), location_label: null, duty_status: "driving", drive_remaining_min: 600, shift_remaining_min: 600, cycle_remaining_min: 3000, hos_captured_at: at(-2) } satisfies LiveTruckRow;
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
