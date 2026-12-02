// Fix wave 1115, item 1: a truck already at its current stop with stops ahead
// shows the next leg (to the next stop not yet reached), never "0 mi"; every
// screen says which stop its numbers are about; the risk stays the current stop's.
import type { LoadListRow, LoadStopView } from "@/types/database";
import { AT_STOP_MI, estimateStop } from "./eta";
import { loadEstimate, nextLegOf, stopPlace } from "./load-estimate";
import { milesLine, tripStrip } from "./trip";

const NOW = new Date("2026-11-16T15:00:00Z");
const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();
const IND = { lat: 39.7684, lng: -86.1581 };
const MEM = { lat: 35.1495, lng: -90.049 };
const LIT = { lat: 34.7465, lng: -92.2896 };
const ELP = { lat: 31.7619, lng: -106.485 };

function stop(seq: number, city: string, state: string, p: { lat: number; lng: number }, o: Partial<LoadStopView> = {}): LoadStopView {
  return {
    id: `S${seq}`,
    organization_id: "room",
    load_id: "L1",
    sequence: seq,
    stop_type: seq === 1 ? "pickup" : "delivery",
    place_id: `P${seq}`,
    appointment_start: at(-60),
    appointment_end: at(120),
    arrived_at: null,
    departed_at: null,
    reference: null,
    notes: null,
    fcfs: false,
    created_at: at(-9000),
    updated_at: at(-9000),
    place_name: `${city} yard`,
    place_city: city,
    place_state: state,
    place_timezone: "America/Chicago",
    place_lat: p.lat,
    place_lng: p.lng,
    place_is_banned: false,
    ...o,
  };
}

const LOAD = { id: "L1", load_number: "2611-00001", status: "en_route_to_receiver", driver_id: "D1", truck_id: "T1" } as LoadListRow;
const STOPS = [
  stop(1, "Indianapolis", "IN", IND, { arrived_at: at(-900), departed_at: at(-840) }),
  stop(2, "Memphis", "TN", MEM),
  stop(3, "Little Rock", "AR", LIT, { appointment_start: at(300), appointment_end: at(400) }),
  stop(4, "El Paso", "TX", ELP, { appointment_start: at(1500), appointment_end: at(1600) }),
];
const HOS = { driver_id: "D1", drive_remaining_min: 120, captured_at: at(-1) };
const estimate = (position: { lat: number; lng: number } | null, stops = STOPS) =>
  loadEstimate({ load: LOAD, stops, position: position && { truck_id: "T1", ...position, located_at: at(-1) }, hos: HOS, mates: [], now: NOW });

describe("next leg (fix wave 1115, item 1)", () => {
  it("a truck at the current stop, arrival not stamped: the leg to the next stop, risk still the current stop's", () => {
    const e = estimate(MEM)!;
    expect(e).toMatchObject({ state: "estimated", milesLeft: 0, risk: "on_time" });
    if (e.state !== "estimated") throw new Error("estimated expected");
    expect(e.next).toMatchObject({ stopId: "S3", place: "Little Rock, AR", stopType: "delivery" });
    expect(e.next!.miles).toBeGreaterThan(100);
    expect(e.next!.drivingMin).toBeGreaterThan(100);
    // 120 driving minutes left on the clock: the leg needs one 10-hour break.
    expect(e.next!.breaks).toBe(1);
    // The risk and buffer are those of Memphis without the next leg.
    const plain = estimateStop({ now: NOW, position: { ...MEM, located_at: at(-1) }, driveRemainingMin: 120, stop: { ...MEM, appointment_start: at(-60), appointment_end: at(120), arrived_at: null } });
    expect(e.bufferMin).toBe(plain.state === "estimated" ? plain.bufferMin : NaN);
  });

  it("an arrival stamped at the current stop: the next leg too", () => {
    const stops = STOPS.map((s) => (s.sequence === 2 ? { ...s, arrived_at: at(-10) } : s));
    expect(estimate(null, stops)).toMatchObject({ state: "arrived", next: { place: "Little Rock, AR" } });
  });

  it("no next leg on the way to the stop, at the last stop, or without coordinates", () => {
    expect(estimate({ lat: 36.5, lng: -88.5 })).not.toHaveProperty("next");
    const last = STOPS.map((s) => (s.sequence < 4 ? { ...s, arrived_at: at(-100), departed_at: at(-90) } : s));
    expect(estimate(ELP, last)).not.toHaveProperty("next");
    const blind = STOPS.map((s) => (s.sequence === 3 ? { ...s, place_lat: null, place_lng: null } : s));
    expect(estimate(MEM, blind)).not.toHaveProperty("next");
  });

  it("the threshold: under AT_STOP_MI is at the stop, from it not", () => {
    const e = estimateStop({ now: NOW, position: { ...MEM, located_at: at(-1) }, driveRemainingMin: null, stop: { ...MEM, appointment_start: at(-60), appointment_end: at(120), arrived_at: null }, distance: { miles: () => AT_STOP_MI - 0.06 } });
    expect(nextLegOf(e, STOPS, 1, null)).not.toBeNull();
    const far = estimateStop({ now: NOW, position: { ...MEM, located_at: at(-1) }, driveRemainingMin: null, stop: { ...MEM, appointment_start: at(-60), appointment_end: at(120), arrived_at: null }, distance: { miles: () => AT_STOP_MI } });
    expect(nextLegOf(far, STOPS, 1, null)).toBeNull();
  });

  it("the strip names the stop its numbers are about", () => {
    const toward = estimate({ lat: 36.5, lng: -88.5 })!;
    const t = tripStrip(toward, "America/Chicago", { stopName: "Memphis, TN" });
    expect(t.target).toBe("To Memphis, TN");
    expect(t.etaLabel).toMatch(/^ETA · appointment closes /);

    const atStop = tripStrip(estimate(MEM)!, "America/Chicago", { stopName: "Memphis, TN" });
    expect(atStop.target).toBe("To Little Rock, AR (next stop)");
    expect(atStop.left).not.toBe("0 mi");
    expect(atStop.rest).toBe("One 10-hour break");
    expect(atStop.etaLabel).toMatch(/^ETA Memphis, TN · appointment closes /);

    const arrived = tripStrip(estimate(null, STOPS.map((s) => (s.sequence === 2 ? { ...s, arrived_at: at(-10) } : s)))!, "America/Chicago", { stopName: "Memphis, TN" });
    expect(arrived).toMatchObject({ target: "To Little Rock, AR (next stop)", note: "At Memphis, TN" });
    expect(arrived.left).not.toBe("0 mi");
  });

  it("milesLine: miles left to the current stop, or the next leg once at it", () => {
    expect(milesLine(estimate({ lat: 36.5, lng: -88.5 })!, "Memphis, TN")).toMatchObject({ text: expect.stringMatching(/ mi left$/), title: "Next stop: Memphis, TN" });
    // QA ops: to a pickup the grid says what the live list says.
    expect(milesLine(estimate({ lat: 36.5, lng: -88.5 })!, "Memphis, TN", "pickup")!.text).toMatch(/^\d[\d,]*(\.\d)? mi to pickup$/);
    expect(milesLine(estimate({ lat: 36.5, lng: -88.5 })!, "Memphis, TN", "delivery")!.text).toMatch(/ mi left$/);
    const next = milesLine(estimate(MEM)!, "Memphis, TN")!;
    expect(next.text).toMatch(/^\d[\d,]*(\.\d)? mi to next stop$/);
    expect(next.title).toMatch(/^At Memphis, TN · next stop Little Rock, AR, \d/);
  });

  it("stopPlace: city and state, else the place name", () => {
    expect(stopPlace(STOPS[1])).toBe("Memphis, TN");
    expect(stopPlace({ ...STOPS[1], place_city: "" })).toBe("Memphis yard");
  });
});
