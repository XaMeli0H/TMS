import type { LoadStatus } from "@/types/database";
import { LOAD_STATUSES } from "./model";
import { greatCircleMiles } from "@/lib/dispatch/distance";
import {
  parseTooFast,
  TOO_FAST_MPH,
  tooFastQuestion,
  tooFastStep,
  advance,
  isIsoInstant,
  MAX_PAST_MS,
  canCancel,
  crewProblem,
  currentStopIndex,
  FUTURE_TOLERANCE_MS,
  latestStamp,
  lockedStopCount,
  type MachineLoad,
  type MachineStop,
  nextStep,
  type StatusEvent,
  statusEntry,
  stepBack,
  stepReference,
  stepTimeProblem,
  TRIP_STATUSES,
  validateStopEdit,
} from "./status-machine";

const AT = "2026-11-16T15:00:00.000Z";
const P = (id: string): MachineStop => ({ id, stop_type: "pickup", arrived_at: null, departed_at: null });
const D = (id: string): MachineStop => ({ ...P(id), stop_type: "delivery" });
/** A state without entered_at, which stepBack cannot restore from the state alone. */
const noEntry = (l: MachineLoad): Omit<MachineLoad, "entered_at"> => {
  const { entered_at: _, ...rest } = l;
  void _;
  return rest;
};
const fresh = (stops: MachineStop[]): MachineLoad => ({ status: "booked", billing_status: "not_ready", driver_id: "d", truck_id: "t", delivered_at: null, stops });

/** The rules of the loads table (0008) that a machine state must satisfy. */
function satisfiesSchema(l: MachineLoad): void {
  // loads_crew_required
  if (l.status !== "booked" && l.status !== "cancelled") expect(l.driver_id !== null && l.truck_id !== null, `crew on ${l.status}`).toBe(true);
  // loads_delivered_at_check
  expect(l.status === "delivered", `delivered_at on ${l.status}`).toBe(l.delivered_at !== null);
  // loads_billing_after_delivery
  expect(l.billing_status === "not_ready" || l.status === "delivered").toBe(true);
  // load_stops_departed_after_arrival
  for (const s of l.stops) {
    if (s.departed_at !== null) {
      expect(s.arrived_at).not.toBeNull();
      expect(Date.parse(s.departed_at)).toBeGreaterThanOrEqual(Date.parse(s.arrived_at!));
    }
  }
}

describe("the status machine (spec 5.6, 10а.4)", () => {
  it("walks a five-stop load from booked to delivered", () => {
    let l = fresh([P("p1"), P("p2"), D("d1"), D("d2"), D("d3")]);
    const seen: string[] = [];
    for (let r = advance(l, AT, AT); r.ok; r = advance(l, AT, AT)) {
      l = r.load;
      seen.push(l.status);
    }
    expect(seen).toEqual([
      "assigned",
      "en_route_to_shipper",
      "at_shipper",
      "loaded",
      "en_route_to_shipper",
      "at_shipper",
      "loaded",
      "en_route_to_receiver",
      "at_receiver",
      "en_route_to_receiver",
      "at_receiver",
      "en_route_to_receiver",
      "at_receiver",
      "delivered",
    ]);
    expect(l.delivered_at).toBe(AT);
    expect(l.stops.every((s) => s.arrived_at === AT && s.departed_at === AT)).toBe(true);
    expect(advance(l, AT, AT)).toEqual({ ok: false, code: "no_next_step" });
  });

  it("steps back one at a time to booked, undoing exactly what each step stamped", () => {
    let l = fresh([P("p1"), P("p2"), D("d1"), D("d2"), D("d3")]);
    for (let r = advance(l, AT, AT); r.ok; r = advance(l, AT, AT)) l = r.load;
    expect(l.status).toBe("delivered");
    for (let i = 0; i < 14; i++) {
      const r = stepBack(l);
      if (!r.ok) throw new Error(`step back ${i} refused: ${r.code}`);
      l = r.load;
      satisfiesSchema(l);
    }
    expect(l.status).toBe("booked");
    expect(l.delivered_at).toBeNull();
    expect(l.stops.every((s) => s.arrived_at === null && s.departed_at === null)).toBe(true);
    expect(stepBack(l)).toEqual({ ok: false, code: "no_previous_step" });
  });

  it("entered times: the arrival recorded after the fact", () => {
    const NOW = "2026-11-16T18:00:00.000Z";
    const left: MachineLoad = {
      ...fresh([{ ...P("p"), arrived_at: "2026-11-16T13:42:00.000Z", departed_at: "2026-11-16T15:10:00.000Z" }, D("d")]),
      status: "en_route_to_receiver",
    };
    expect(advance(left, "2026-11-16T16:30:00.000Z", NOW)).toMatchObject({ ok: true, load: { status: "at_receiver", stops: [{}, { arrived_at: "2026-11-16T16:30:00.000Z" }] } });
    expect(advance(left, "2026-11-16T15:10:00.000Z", NOW).ok).toBe(true); // equal to the departure
    expect(advance(left, "2026-11-16T15:09:59.000Z", NOW)).toEqual({ ok: false, code: "time_before_previous" });
    expect(advance(left, "2026-11-16T18:05:00.000Z", NOW).ok).toBe(true); // +5 min allowed
    expect(advance(left, "2026-11-16T18:05:01.000Z", NOW)).toEqual({ ok: false, code: "time_in_future" });
    expect(latestStamp(left)).toBe("2026-11-16T15:10:00.000Z");
  });

  it("time rules compare instants, not strings, and hold for steps without a stamp", () => {
    const NOW = "2026-11-16T18:00:00.000Z";
    const atShipper: MachineLoad = { ...fresh([{ ...P("p"), arrived_at: "2026-11-16T13:42:00+00:00" }, D("d")]), status: "at_shipper" };
    // "Loaded" stamps nothing, but its time is still checked.
    expect(advance(atShipper, "2026-11-16T13:41:00.000Z", NOW)).toEqual({ ok: false, code: "time_before_previous" });
    expect(advance(atShipper, "2026-11-16T07:42:00-06:00", NOW).ok).toBe(true); // the same instant, written in another offset
    expect(advance({ ...fresh([P("p"), D("d")]), status: "assigned" }, "2026-11-16T18:06:00.000Z", NOW)).toEqual({ ok: false, code: "time_in_future" });
    expect(stepTimeProblem(atShipper, "2026-11-16T13:42:00.000Z", NOW)).toBeNull();
    expect(FUTURE_TOLERANCE_MS).toBe(300_000);
    expect(latestStamp(fresh([P("p"), D("d")]))).toBeNull();
    expect(() => advance(atShipper, "yesterday", NOW)).toThrow(RangeError);
  });

  it("latestStamp is the latest instant of every arrival and departure", () => {
    const l = fresh([
      { ...P("a"), arrived_at: "2026-11-16T10:00:00.000Z", departed_at: "2026-11-16T12:00:00.000Z" },
      { ...P("b"), arrived_at: "2026-11-16T08:00:00-06:00", departed_at: null }, // 14:00Z
      D("c"),
    ]);
    expect(latestStamp(l)).toBe("2026-11-16T08:00:00-06:00");
  });

  it("next step labels and targets", () => {
    expect(nextStep(fresh([P("p"), D("d")]))).toMatchObject({ action: "assign", label: "Mark assigned", to: "assigned" });
    expect(advance({ ...fresh([P("p"), D("d")]), driver_id: null }, AT, AT)).toEqual({ ok: false, code: "crew_required" });
    expect(nextStep({ ...fresh([P("p"), D("d")]), status: "assigned" })).toMatchObject({ action: "start", label: "Start trip", to: "en_route_to_shipper", stamp: null });
    expect(nextStep({ ...fresh([P("p"), D("d")]), status: "en_route_to_shipper" })).toEqual({ action: "arrive", label: "Arrived at shipper", to: "at_shipper", stopId: "p", stamp: "arrived_at" });
    expect(nextStep({ ...fresh([P("p"), D("d")]), status: "at_shipper", stops: [{ ...P("p"), arrived_at: AT }, D("d")] })).toMatchObject({ action: "load", label: "Loaded", to: "loaded", stamp: null });
  });

  it("depart labels: Departed shipper; Departed receiver (more stops follow); Mark delivered (last stop)", () => {
    const here = { arrived_at: AT, departed_at: null };
    expect(nextStep({ ...fresh([{ ...P("p"), ...here }, D("d")]), status: "loaded" })).toEqual({
      action: "depart",
      label: "Departed shipper",
      to: "en_route_to_receiver",
      stopId: "p",
      stamp: "departed_at",
    });
    expect(nextStep({ ...fresh([{ ...P("p"), ...here }, P("p2"), D("d")]), status: "loaded" })).toMatchObject({ label: "Departed shipper", to: "en_route_to_shipper" });
    const done = { arrived_at: AT, departed_at: AT };
    expect(nextStep({ ...fresh([{ ...P("p"), ...done }, { ...D("d1"), ...here }, D("d2")]), status: "at_receiver" })).toEqual({
      action: "depart",
      label: "Departed receiver",
      to: "en_route_to_receiver",
      stopId: "d1",
      stamp: "departed_at",
    });
    expect(nextStep({ ...fresh([{ ...P("p"), ...done }, { ...D("d1"), ...here }]), status: "at_receiver" })).toEqual({
      action: "depart",
      label: "Mark delivered",
      to: "delivered",
      stopId: "d1",
      stamp: "departed_at",
    });
    expect(nextStep({ ...fresh([{ ...P("p"), ...done }, D("d1")]), status: "en_route_to_receiver" })).toEqual({
      action: "arrive",
      label: "Arrived at receiver",
      to: "at_receiver",
      stopId: "d1",
      stamp: "arrived_at",
    });
  });

  it("assign and start act at no stop; arrive, load and depart at the current one", () => {
    expect(nextStep(fresh([P("p"), D("d")]))).toEqual({ action: "assign", label: "Mark assigned", to: "assigned", stopId: null, stamp: null });
    expect(nextStep({ ...fresh([P("p"), D("d")]), status: "assigned" })).toEqual({ action: "start", label: "Start trip", to: "en_route_to_shipper", stopId: null, stamp: null });
    expect(nextStep({ ...fresh([{ ...P("p"), arrived_at: AT }, D("d")]), status: "at_shipper" })).toMatchObject({ stopId: "p" });
  });

  it("no next step from delivered, cancelled, or a state that contradicts its stops", () => {
    expect(nextStep({ ...fresh([P("p"), D("d")]), status: "cancelled" })).toBeNull();
    expect(nextStep({ ...fresh([P("p"), D("d")]), status: "delivered", delivered_at: AT })).toBeNull();
    // at shipper, but the current stop has no arrival
    expect(nextStep({ ...fresh([P("p"), D("d")]), status: "at_shipper" })).toBeNull();
    // at shipper at a delivery
    expect(nextStep({ ...fresh([{ ...P("p"), arrived_at: AT, departed_at: AT }, { ...D("d"), arrived_at: AT }]), status: "at_shipper" })).toBeNull();
    // en route, but the current stop was already reached
    expect(nextStep({ ...fresh([{ ...P("p"), arrived_at: AT }, D("d")]), status: "en_route_to_shipper" })).toBeNull();
    // en route with every stop departed
    expect(nextStep({ ...fresh([{ ...P("p"), arrived_at: AT, departed_at: AT }]), status: "en_route_to_receiver" })).toBeNull();
    expect(advance({ ...fresh([P("p"), D("d")]), status: "cancelled" }, AT, AT)).toEqual({ ok: false, code: "no_next_step" });
  });

  it("every forward step needs a driver and a truck (loads_crew_required)", () => {
    const at = { ...fresh([{ ...P("p"), arrived_at: AT }, D("d")]), status: "at_shipper" as const };
    expect(advance({ ...at, truck_id: null }, AT, AT)).toEqual({ ok: false, code: "crew_required" });
    expect(advance({ ...fresh([P("p"), D("d")]), truck_id: null }, AT, AT)).toEqual({ ok: false, code: "crew_required" });
    const r = advance(fresh([P("p"), D("d")]), AT, AT);
    expect(r.ok && r.load.driver_id !== null && r.load.truck_id !== null).toBe(true);
  });

  it("advance does not mutate its input", () => {
    const l = { ...fresh([P("p"), D("d")]), status: "en_route_to_shipper" as const };
    const copy = structuredClone(l);
    advance(l, AT, AT);
    expect(l).toEqual(copy);
    const r = advance(l, AT, AT);
    expect(r.ok && r.step.stopId).toBe("p");
  });
});

describe("a two-pickup two-delivery load, step by step, there and back", () => {
  const T = (h: number) => `2026-11-16T${String(h).padStart(2, "0")}:00:00.000Z`;
  type Row = [status: LoadStatus, stamps: string, delivered: string | null, action: string];
  // stamps: per stop "arrived/departed" hours, "-" for null; stops p1 p2 d1 d2
  const rows: Row[] = [
    ["booked", "-/- -/- -/- -/-", null, ""],
    ["assigned", "-/- -/- -/- -/-", null, "assign"],
    ["en_route_to_shipper", "-/- -/- -/- -/-", null, "start"],
    ["at_shipper", "3/- -/- -/- -/-", null, "arrive"],
    ["loaded", "3/- -/- -/- -/-", null, "load"],
    ["en_route_to_shipper", "3/5 -/- -/- -/-", null, "depart"],
    ["at_shipper", "3/5 6/- -/- -/-", null, "arrive"],
    ["loaded", "3/5 6/- -/- -/-", null, "load"],
    ["en_route_to_receiver", "3/5 6/8 -/- -/-", null, "depart"],
    ["at_receiver", "3/5 6/8 9/- -/-", null, "arrive"],
    ["en_route_to_receiver", "3/5 6/8 9/10 -/-", null, "depart"],
    ["at_receiver", "3/5 6/8 9/10 11/-", null, "arrive"],
    ["delivered", "3/5 6/8 9/10 11/12", T(12), "depart"],
  ];
  const stamps = (l: MachineLoad) =>
    l.stops.map((s) => [s.arrived_at, s.departed_at].map((v) => (v === null ? "-" : String(new Date(v).getUTCHours()))).join("/")).join(" ");

  it("forward: the full state after each step, with the hour each step takes", () => {
    let l = fresh([P("p1"), P("p2"), D("d1"), D("d2")]);
    const states: MachineLoad[] = [l];
    for (let i = 1; i < rows.length; i++) {
      const r = advance(l, T(i), T(23));
      if (!r.ok) throw new Error(`step ${i} refused: ${r.code}`);
      expect(r.step.action).toBe(rows[i][3]);
      l = r.load;
      states.push(l);
    }
    states.forEach((s, i) => {
      expect([s.status, stamps(s), s.delivered_at], `row ${i}`).toEqual(rows[i].slice(0, 3));
      satisfiesSchema(s);
    });
  });

  it("back: each stepBack returns exactly the previous state", () => {
    let l = fresh([P("p1"), P("p2"), D("d1"), D("d2")]);
    const states: MachineLoad[] = [l];
    for (let i = 1; i < rows.length; i++) {
      const r = advance(l, T(i), T(23));
      if (!r.ok) throw new Error(r.code);
      l = r.load;
      states.push(l);
    }
    for (let i = rows.length - 1; i > 0; i--) {
      const r = stepBack(states[i]);
      if (!r.ok) throw new Error(`back from ${i}: ${r.code}`);
      expect(noEntry(r.load), `back from row ${i}`).toEqual(noEntry(states[i - 1]));
      expect(r.load.entered_at).toBeNull(); // the entry of the status it returns to lives in the history (statusEntry)
      expect(r.to).toBe(states[i - 1].status);
    }
  });

  it("property: from every reachable state, advance then stepBack is the identity", () => {
    const shapes: MachineStop[][] = [
      [P("p"), D("d")],
      [P("p1"), P("p2"), D("d1"), D("d2")],
      [P("p1"), D("d1"), P("p2"), D("d2")],
      [P("p1"), P("p2"), D("d1"), D("d2"), D("d3")],
    ];
    let checked = 0;
    for (const stops of shapes) {
      let l = fresh(stops);
      for (let i = 1; ; i++) {
        const r = advance(l, T(i), T(23));
        if (!r.ok) break;
        const back = stepBack(r.load);
        expect(back.ok && noEntry(back.load)).toEqual(noEntry(l));
        expect(back.ok && back.stopId).toBe(r.step.stopId);
        satisfiesSchema(r.load);
        l = r.load;
        checked++;
      }
    }
    expect(checked).toBe(7 + 12 + 12 + 14); // every step of each shape, booked to delivered
  });

  it("a pickup after a delivery sends the truck back to a shipper", () => {
    let l = fresh([P("p1"), D("d1"), P("p2"), D("d2")]);
    const seen: string[] = [];
    for (let r = advance(l, AT, AT); r.ok; r = advance(l, AT, AT)) {
      l = r.load;
      seen.push(l.status);
    }
    expect(seen.slice(5, 9)).toEqual(["at_receiver", "en_route_to_shipper", "at_shipper", "loaded"]);
  });
});

describe("stepBack", () => {
  it("contract values", () => {
    expect(stepBack({ ...fresh([]), status: "delivered", billing_status: "billed" })).toEqual({ ok: false, code: "billing_started" });
    expect(stepBack({ ...fresh([]), status: "cancelled" })).toEqual({ ok: false, code: "no_previous_step" });
  });

  it("refuses once billing has started, on any billing status but not ready", () => {
    const delivered = { ...fresh([{ ...P("p"), arrived_at: AT, departed_at: AT }, { ...D("d"), arrived_at: AT, departed_at: AT }]), status: "delivered" as const, delivered_at: AT };
    for (const b of ["missing_paperwork", "ready_to_bill", "billed", "paid"] as const) {
      expect(stepBack({ ...delivered, billing_status: b })).toEqual({ ok: false, code: "billing_started" });
    }
    expect(stepBack(delivered)).toMatchObject({ ok: true, to: "at_receiver", stopId: "d", load: { delivered_at: null, status: "at_receiver" } });
  });

  it("from en route with nothing departed: back to assigned", () => {
    expect(stepBack({ ...fresh([P("p"), D("d")]), status: "en_route_to_shipper" })).toEqual({
      ok: true,
      to: "assigned",
      stopId: null,
      load: { ...fresh([P("p"), D("d")]), status: "assigned", entered_at: null },
    });
  });

  it("from assigned: back to booked, crew kept", () => {
    expect(stepBack({ ...fresh([P("p"), D("d")]), status: "assigned" })).toMatchObject({ ok: true, to: "booked", load: { driver_id: "d", truck_id: "t" } });
  });

  it("refuses a state that contradicts its stops rather than invent one", () => {
    expect(stepBack({ ...fresh([P("p"), D("d")]), status: "at_shipper" })).toEqual({ ok: false, code: "no_previous_step" });
    expect(stepBack({ ...fresh([P("p"), D("d")]), status: "loaded" })).toEqual({ ok: false, code: "no_previous_step" });
    expect(stepBack({ ...fresh([P("p"), D("d")]), status: "delivered", delivered_at: AT })).toEqual({ ok: false, code: "no_previous_step" });
  });
});

describe("stepBack and the crew (fix round 2, ruling 1)", () => {
  const delivered = { ...fresh([{ ...P("p"), arrived_at: AT, departed_at: AT }, { ...D("d"), arrived_at: AT, departed_at: AT }]), status: "delivered" as const, delivered_at: AT };
  const ok = { driver_status: "active", driver_archived_at: null, truck_archived_at: null, trailer_archived_at: null };

  it("a delivered load does not return to an active status with crew that cannot haul it: the advance's codes", () => {
    expect(stepBack(delivered, { ...ok, truck_archived_at: AT })).toEqual({ ok: false, code: "asset_archived" });
    expect(stepBack(delivered, { ...ok, trailer_archived_at: AT })).toEqual({ ok: false, code: "asset_archived" });
    expect(stepBack(delivered, { ...ok, driver_status: "terminated" })).toEqual({ ok: false, code: "driver_inactive" });
    expect(stepBack(delivered, { ...ok, driver_archived_at: AT, truck_archived_at: AT })).toEqual({ ok: false, code: "driver_inactive" });
    expect(stepBack(delivered, ok)).toMatchObject({ ok: true, to: "at_receiver" });
  });

  it("the machine's own refusals come first (billing, no previous step), as in step_back_load", () => {
    expect(stepBack({ ...delivered, billing_status: "billed" }, { ...ok, truck_archived_at: AT })).toEqual({ ok: false, code: "billing_started" });
    expect(stepBack({ ...fresh([P("p"), D("d")]), status: "delivered", delivered_at: AT }, { ...ok, truck_archived_at: AT })).toEqual({ ok: false, code: "no_previous_step" });
  });

  it("a step back between active statuses (or to booked) is not judged by the crew: the load is already on the road", () => {
    const bad = { ...ok, driver_status: "terminated", truck_archived_at: AT };
    expect(stepBack({ ...fresh([P("p"), D("d")]), status: "assigned" }, bad)).toMatchObject({ ok: true, to: "booked" });
    expect(stepBack({ ...fresh([P("p"), D("d")]), status: "en_route_to_shipper" }, bad)).toMatchObject({ ok: true, to: "assigned" });
    const atReceiver = { ...fresh([{ ...P("p"), arrived_at: AT, departed_at: AT }, { ...D("d"), arrived_at: AT }]), status: "at_receiver" as const };
    expect(stepBack(atReceiver, bad)).toMatchObject({ ok: true, to: "en_route_to_receiver" });
  });
});

describe("cancel and crew", () => {
  it("contract values", () => {
    expect(LOAD_STATUSES.filter((s) => canCancel(s.value)).map((s) => s.value)).toEqual([
      "booked",
      "assigned",
      "en_route_to_shipper",
      "at_shipper",
      "loaded",
      "en_route_to_receiver",
      "at_receiver",
    ]);
    expect(crewProblem({ driver_status: "terminated", driver_archived_at: null, truck_archived_at: null, trailer_archived_at: null })).toBe("driver_inactive"); // Review Focus 5
    expect(crewProblem({ driver_status: "active", driver_archived_at: null, truck_archived_at: AT, trailer_archived_at: null })).toBe("asset_archived");
  });

  it("an archived driver is inactive; an archived trailer is an archived asset; the driver is named first", () => {
    expect(crewProblem({ driver_status: "active", driver_archived_at: AT, truck_archived_at: null, trailer_archived_at: null })).toBe("driver_inactive");
    expect(crewProblem({ driver_status: "active", driver_archived_at: null, truck_archived_at: null, trailer_archived_at: AT })).toBe("asset_archived");
    expect(crewProblem({ driver_status: "terminated", driver_archived_at: null, truck_archived_at: AT, trailer_archived_at: AT })).toBe("driver_inactive");
    expect(crewProblem({ driver_status: "active", driver_archived_at: null, truck_archived_at: null, trailer_archived_at: null })).toBeNull();
    expect(crewProblem({ driver_status: null, driver_archived_at: null, truck_archived_at: null, trailer_archived_at: null })).toBeNull();
    // Suspended is not terminated: spec 10а / Review Focus 5 name terminated or archived only.
    expect(crewProblem({ driver_status: "suspended", driver_archived_at: null, truck_archived_at: null, trailer_archived_at: null })).toBeNull();
  });
});

describe("stops that were reached are locked (Review Focus 3)", () => {
  const before = {
    ...fresh([]),
    status: "en_route_to_receiver" as const,
    stops: [
      { ...P("p1"), place_id: "A", arrived_at: AT, departed_at: AT },
      { ...D("d1"), place_id: "B" },
    ],
  };
  const p1 = { id: "p1", stop_type: "pickup", place_id: "A" } as const,
    d1 = { id: "d1", stop_type: "delivery", place_id: "B" } as const;

  it("contract values", () => {
    expect(validateStopEdit(before, [p1, d1, { id: null, stop_type: "delivery", place_id: "C" }])).toEqual({}); // add after current
    expect(validateStopEdit(before, [p1, { ...d1, place_id: "C" }])).toEqual({}); // current, not yet arrived
    expect(validateStopEdit(before, [{ ...p1, place_id: "C" }, d1])).toEqual({ "stops.0.place_id": "stop_locked" });
    expect(validateStopEdit(before, [d1])).toEqual({ stops: "stop_locked" });
    expect(validateStopEdit(before, [p1, { id: null, stop_type: "pickup", place_id: "E" }, d1])).toEqual({ stops: "stop_locked" });
    expect(validateStopEdit(before, [p1, { ...d1, stop_type: "pickup" }])).toEqual({ "stops.1.stop_type": "stop_locked" });
  });

  it("reordering locked stops, or moving a later stop before the current one, is refused", () => {
    const b3 = { ...before, stops: [...before.stops, { ...D("d2"), place_id: "C" }] };
    const d2 = { id: "d2", stop_type: "delivery", place_id: "C" } as const;
    expect(validateStopEdit(b3, [d1, p1, d2])).toEqual({ stops: "stop_locked" });
    expect(validateStopEdit(b3, [p1, d2, d1])).toEqual({ stops: "stop_locked" });
    expect(validateStopEdit(b3, [p1, d1])).toEqual({}); // a later stop may go
    expect(validateStopEdit(b3, [p1, d1, { ...d2, place_id: "Z", stop_type: "pickup" }, { id: null, stop_type: "delivery", place_id: "Y" }])).toEqual({});
  });

  it("a reached stop keeps its type and place; both errors are reported", () => {
    expect(validateStopEdit(before, [{ ...p1, stop_type: "delivery", place_id: "C" }, d1])).toEqual({ "stops.0.stop_type": "stop_locked", "stops.0.place_id": "stop_locked" });
  });

  it("the current stop, once arrived at, keeps its place too", () => {
    const arrived = { ...before, status: "at_receiver" as const, stops: [before.stops[0], { ...before.stops[1], arrived_at: AT }] };
    expect(validateStopEdit(arrived, [p1, { ...d1, place_id: "C" }])).toEqual({ "stops.1.place_id": "stop_locked" });
  });

  it("lockedStopCount: booked and assigned none; on the road up to the current stop; delivered and cancelled all", () => {
    const stops = [{ ...P("p"), place_id: "A" }, { ...D("d"), place_id: "B" }];
    expect(lockedStopCount({ ...fresh(stops) })).toBe(0);
    expect(lockedStopCount({ ...fresh(stops), status: "assigned" })).toBe(0);
    expect(lockedStopCount({ ...fresh(stops), status: "en_route_to_shipper" })).toBe(1);
    expect(lockedStopCount(before)).toBe(2);
    expect(lockedStopCount({ ...fresh(stops), status: "cancelled" })).toBe(2);
    expect(lockedStopCount({ ...before, status: "delivered", delivered_at: AT })).toBe(2);
  });

  it("booked and assigned loads are edited freely", () => {
    const b = { ...before, status: "assigned" as const, stops: [{ ...P("p1"), place_id: "A" }, { ...D("d1"), place_id: "B" }] };
    expect(validateStopEdit(b, [d1, { ...p1, place_id: "Q" }])).toEqual({});
  });

  it("a delivered or cancelled load takes no new stop", () => {
    const delivered = { ...before, status: "delivered" as const, delivered_at: AT, stops: before.stops.map((s) => ({ ...s, arrived_at: AT, departed_at: AT })) };
    expect(validateStopEdit(delivered, [p1, d1])).toEqual({});
    expect(validateStopEdit(delivered, [p1, d1, { id: null, stop_type: "delivery", place_id: "C" }])).toEqual({ stops: "stop_locked" });
  });

  it("currentStopIndex is the first stop without a departure", () => {
    expect(currentStopIndex(before.stops)).toBe(1);
    expect(currentStopIndex([])).toBeNull();
    expect(currentStopIndex([{ ...P("p"), arrived_at: AT, departed_at: AT }])).toBeNull();
    expect(currentStopIndex([P("p"), D("d")])).toBe(0);
  });
});

// ── Pure-logic fixes (Task 2 review, P2, P3, P5) ──

describe("validateStopEdit: ids beyond the locked positions (review P2)", () => {
  const before = {
    ...fresh([]),
    status: "en_route_to_receiver" as const,
    stops: [
      { ...P("p1"), place_id: "A", arrived_at: AT, departed_at: AT },
      { ...D("d1"), place_id: "B" },
      { ...D("d2"), place_id: "C" },
      { ...D("d3"), place_id: "E" },
    ],
  };
  const p1 = { id: "p1", stop_type: "pickup", place_id: "A" } as const;
  const d1 = { id: "d1", stop_type: "delivery", place_id: "B" } as const;
  const d2 = { id: "d2", stop_type: "delivery", place_id: "C" } as const;
  const d3 = { id: "d3", stop_type: "delivery", place_id: "E" } as const;

  it("a locked stop's id again at a later position, with another place, is refused", () => {
    expect(validateStopEdit(before, [p1, d1, { ...p1, place_id: "Z" }])).toEqual({ stops: "stop_locked" });
    expect(validateStopEdit(before, [p1, d1, { ...d1, place_id: "Z" }])).toEqual({ stops: "stop_locked" });
  });
  it("the same id twice is refused", () => {
    expect(validateStopEdit(before, [p1, d1, d2, d2])).toEqual({ stops: "stops_invalid" });
  });
  it("an id the load does not have is refused", () => {
    expect(validateStopEdit(before, [p1, d1, { id: "elsewhere", stop_type: "delivery", place_id: "C" }])).toEqual({ stops: "stops_invalid" });
  });
  it("non-locked stops may move among the non-locked positions", () => {
    expect(validateStopEdit(before, [p1, d1, d3, d2])).toEqual({});
    expect(validateStopEdit(before, [p1, d1, { id: null, stop_type: "delivery", place_id: "Q" }, d3])).toEqual({});
  });
  it("on a booked load ids still must be the load's own and unique", () => {
    const booked = { ...before, status: "booked" as const, stops: before.stops.map((s) => ({ ...s, arrived_at: null, departed_at: null })) };
    expect(validateStopEdit(booked, [d3, d2, d1, p1])).toEqual({});
    expect(validateStopEdit(booked, [p1, p1, d1])).toEqual({ stops: "stops_invalid" });
    expect(validateStopEdit(booked, [p1, { id: "x", stop_type: "delivery", place_id: "B" }])).toEqual({ stops: "stops_invalid" });
  });
});

describe("a load whose route is not pickup first … delivery last does not move (review P3)", () => {
  const T = (h: number) => `2026-11-16T${String(h).padStart(2, "0")}:00:00.000Z`;
  const shapes: Record<string, MachineStop[]> = {
    "delivery first": [D("d1"), P("p1"), D("d2")],
    "pickups only": [P("p1"), P("p2")],
    "a single pickup": [P("p1")],
    "a single delivery": [D("d1")],
    "no stops": [],
    "pickup last": [P("p1"), D("d1"), P("p2")],
  };
  for (const [name, stops] of Object.entries(shapes)) {
    // Fix round 1 (F2): no step from any status, booked included.
    it(`${name}: no step from booked or assigned (no_next_step)`, () => {
      expect(nextStep(fresh(stops))).toBeNull();
      expect(advance(fresh(stops), T(1), T(23))).toEqual({ ok: false, code: "no_next_step" });
      expect(nextStep({ ...fresh(stops), status: "assigned" })).toBeNull();
      expect(advance({ ...fresh(stops), status: "assigned" }, T(1), T(23))).toEqual({ ok: false, code: "no_next_step" });
    });
  }
  it("arrive requires the en-route status to match the current stop's type", () => {
    expect(nextStep({ ...fresh([P("p1"), D("d1")]), status: "en_route_to_receiver" })).toBeNull();
    const departed = [{ ...P("p1"), arrived_at: AT, departed_at: AT }, D("d1")];
    expect(nextStep({ ...fresh(departed), status: "en_route_to_shipper" })).toBeNull();
    expect(nextStep({ ...fresh(departed), status: "en_route_to_receiver" })).toMatchObject({ action: "arrive", to: "at_receiver" });
  });
  it("a final depart from a pickup is never offered", () => {
    const l = { ...fresh([{ ...P("p1"), arrived_at: AT }]), status: "loaded" as const };
    expect(nextStep(l)).toBeNull();
  });
});

describe("instants carry an offset (review P5)", () => {
  it("advance and stepTimeProblem refuse a time without Z or an offset like garbage", () => {
    const l = { ...fresh([P("p"), D("d")]), status: "en_route_to_shipper" as const };
    expect(() => advance(l, "2026-11-16T16:30", AT)).toThrow(RangeError);
    expect(() => stepTimeProblem(l, AT, "2026-11-16T16:30")).toThrow(RangeError);
    expect(() => stepTimeProblem(l, "garbage", AT)).toThrow(RangeError);
    expect(() => advance(l, "2026-11-16", AT)).toThrow(RangeError);
    expect(advance(l, "2026-11-16T10:00:00-05:00", AT)).toMatchObject({ ok: true });
  });
  it("a step entered at exactly the latest stamp is fine", () => {
    const l = { ...fresh([{ ...P("p"), arrived_at: AT }, D("d")]), status: "at_shipper" as const };
    expect(advance(l, AT, AT)).toMatchObject({ ok: true });
    expect(advance(l, "2026-11-16T14:59:59.999Z", AT)).toEqual({ ok: false, code: "time_before_previous" });
  });
});

// ── Fix round 1 (F1): entered times are bounded on both sides ──

describe("entered times: finite, with a zone, not too far ahead, not before the latest stamp, not too old (F1)", () => {
  const NOW = "2026-11-16T15:00:00.000Z";
  const l = { ...fresh([P("p"), D("d")]), status: "en_route_to_shipper" as const };
  const ago = (msBack: number) => new Date(Date.parse(NOW) - msBack).toISOString();
  it("60 days is the limit: exactly 60 days back is fine, one millisecond more is time_too_old", () => {
    expect(MAX_PAST_MS).toBe(60 * 24 * 60 * 60_000);
    expect(stepTimeProblem(l, ago(MAX_PAST_MS), NOW)).toBeNull();
    expect(stepTimeProblem(l, ago(MAX_PAST_MS + 1), NOW)).toBe("time_too_old");
    expect(advance(l, ago(MAX_PAST_MS + 1), NOW)).toEqual({ ok: false, code: "time_too_old" });
    expect(advance(l, "1900-01-01T00:00:00Z", NOW)).toEqual({ ok: false, code: "time_too_old" });
  });
  it("order: future, then before the latest stamp, then too old", () => {
    const stamped = { ...fresh([{ ...P("p"), arrived_at: ago(MAX_PAST_MS * 2), departed_at: ago(MAX_PAST_MS * 2) }, D("d")]), status: "en_route_to_receiver" as const };
    expect(stepTimeProblem(stamped, ago(MAX_PAST_MS * 3), NOW)).toBe("time_before_previous");
    expect(stepTimeProblem(stamped, ago(MAX_PAST_MS + 60_000), NOW)).toBe("time_too_old");
  });
  it("an earlier time than the load's creation or its assigned event is fine (no rule against it)", () => {
    expect(advance(l, ago(30 * 24 * 60 * 60_000), NOW)).toMatchObject({ ok: true });
  });
  it("non-finite, zone-less and calendar-invalid instants are refused like garbage", () => {
    for (const bad of ["-infinity", "infinity", "Infinity", "2026-11-16T10:00", "2026-02-30T10:00:00Z", "2026-13-01T00:00:00Z", "2026-11-16T24:00:00Z", "2026-11-16T10:60:00Z", "2026-11-16T10:00:00+15:00"]) {
      expect(isIsoInstant(bad), bad).toBe(false);
      expect(() => stepTimeProblem(l, bad, NOW), bad).toThrow(RangeError);
    }
    for (const good of ["2024-02-29T10:00:00Z", "2026-11-16T10:00:00.123456-05:00", "2026-11-16T10:00Z", "2026-11-16T10:00:00+0530"]) expect(isIsoInstant(good), good).toBe(true);
    expect(isIsoInstant("2026-02-29T10:00:00Z")).toBe(false);
  });
});

// ── Exploratory fix wave, A1-1: a step's time against the trip's chain ──
describe("step times against the trip's own chain (A1-1)", () => {
  const Z = (hm: string, day = 16) => `2026-11-${day}T${hm}:00.000Z`;
  const ev = (to: LoadStatus, stop: string | null, occurred: string, recorded = occurred, note: string | null = null): StatusEvent => ({
    field: "status", to_status: to, stop_id: stop, note, occurred_at: occurred, recorded_at: recorded,
  });
  /** The load with its entry read from `events`, as advance_load reads the history. */
  const withEntry = (l: MachineLoad, events: StatusEvent[]): MachineLoad => ({ ...l, entered_at: statusEntry(l, events) });

  it("the tester's sequence: Start trip 15:32, then an arrival at 09:00 is refused with the reference", () => {
    const NOW = Z("15:33");
    const started: MachineLoad = { ...fresh([P("p"), D("d")]), status: "en_route_to_shipper" };
    const events = [ev("assigned", null, Z("15:30")), ev("en_route_to_shipper", null, "2026-11-16T15:32:10.250Z")];
    const l = withEntry(started, events);
    expect(l.entered_at).toBe("2026-11-16T15:32:10.250Z");
    expect(advance(l, Z("09:00"), NOW)).toEqual({ ok: false, code: "time_before_previous" });
    expect(stepReference(l)).toBe("2026-11-16T15:32:10.250Z");
    expect(advance(l, Z("15:31"), NOW)).toEqual({ ok: false, code: "time_before_previous" });
  });

  it("a time in the reference's own minute is accepted and stored as the reference", () => {
    const l: MachineLoad = { ...fresh([P("p"), D("d")]), status: "en_route_to_shipper", entered_at: "2026-11-16T15:32:10.250Z" };
    const r = advance(l, Z("15:32"), Z("15:40"));
    expect(r).toMatchObject({ ok: true, load: { status: "at_shipper", entered_at: "2026-11-16T15:32:10.250Z", stops: [{ arrived_at: "2026-11-16T15:32:10.250Z" }, {}] } });
    // Loaded (no stamp) in the arrival's minute: stored as the arrival.
    const loaded = advance(r.ok ? r.load : l, Z("15:32"), Z("15:40"));
    expect(loaded).toMatchObject({ ok: true, load: { status: "loaded", entered_at: "2026-11-16T15:32:10.250Z" } });
  });

  it("a time up to five minutes ahead is accepted and stored as now; then a step at now is not before it", () => {
    const NOW = "2026-11-16T15:33:20.000Z";
    const atShipper: MachineLoad = { ...fresh([{ ...P("p"), arrived_at: Z("15:32") }, D("d")]), status: "at_shipper", entered_at: Z("15:32") };
    const r = advance(atShipper, Z("15:35"), NOW);
    expect(r).toMatchObject({ ok: true, load: { status: "loaded", entered_at: NOW } });
    expect(advance(atShipper, "2026-11-16T15:38:20.001Z", NOW)).toEqual({ ok: false, code: "time_in_future" });
    const next = advance(r.ok ? r.load : atShipper, "2026-11-16T15:33:30.000Z", "2026-11-16T15:33:30.000Z");
    expect(next).toMatchObject({ ok: true, load: { status: "en_route_to_receiver", stops: [{ departed_at: "2026-11-16T15:33:30.000Z" }, {}] } });
  });

  it("booked and assigned are no floor: a trip is entered after the fact", () => {
    const assigned: MachineLoad = { ...fresh([P("p"), D("d")]), status: "assigned" };
    const events = [ev("booked", null, Z("10:00", 13)), ev("assigned", null, Z("17:33"))];
    const l = withEntry(assigned, events);
    expect(l.entered_at).toBeNull();
    const start = advance(l, Z("14:00"), Z("17:40"));
    expect(start).toMatchObject({ ok: true, load: { status: "en_route_to_shipper", entered_at: Z("14:00") } });
    expect(advance(start.ok ? start.load : l, Z("13:00"), Z("17:40"))).toEqual({ ok: false, code: "time_before_previous" });
    // Booked Fri 11/13, Start trip Sun 11/1: only the 60 days limit how far back.
    const early = advance(withEntry(assigned, events), "2026-11-01T14:00:00.000Z", Z("17:40"));
    expect(early.ok).toBe(true);
    expect(advance(early.ok ? early.load : l, "2026-10-30T14:00:00.000Z", Z("17:40"))).toEqual({ ok: false, code: "time_before_previous" });
  });

  it("a step back is not an entry: after stepping back from At shipper the reference is Start trip", () => {
    const events = [ev("assigned", null, Z("08:00")), ev("en_route_to_shipper", null, Z("10:00")), ev("at_shipper", "p", Z("11:00")), ev("en_route_to_shipper", "p", Z("12:00"), Z("12:00"), "Wrong time")];
    const back: MachineLoad = { ...fresh([P("p"), D("d")]), status: "en_route_to_shipper" };
    const l = withEntry(back, events);
    expect(l.entered_at).toBe(Z("10:00"));
    expect(advance(l, Z("10:30"), Z("12:05"))).toMatchObject({ ok: true, load: { stops: [{ arrived_at: Z("10:30") }, {}] } });
    expect(advance(l, Z("09:59"), Z("12:05"))).toEqual({ ok: false, code: "time_before_previous" });
    // Re-entered at 10:30: the later recorded event is the entry, though it happened before the first one.
    const again = [...events, ev("at_shipper", "p", Z("10:30"), Z("12:06"))];
    expect(statusEntry({ ...back, status: "at_shipper", stops: [{ ...P("p"), arrived_at: Z("10:30") }, D("d")] }, again)).toBe(Z("10:30"));
  });

  it("statusEntry reads the event at the stop of the position; none for booked, assigned or cancelled", () => {
    const stops = [{ ...P("p1"), arrived_at: Z("09:00"), departed_at: Z("10:00") }, { ...P("p2"), arrived_at: Z("11:00") }, D("d")];
    const events = [ev("en_route_to_shipper", null, Z("08:00")), ev("at_shipper", "p1", Z("09:00")), ev("loaded", "p1", Z("09:30")), ev("en_route_to_shipper", "p1", Z("10:00")), ev("at_shipper", "p2", Z("11:00")), ev("loaded", "p2", Z("11:20"))];
    expect(statusEntry({ status: "loaded", stops }, events)).toBe(Z("11:20"));
    expect(statusEntry({ status: "at_shipper", stops }, events)).toBe(Z("11:00"));
    expect(statusEntry({ status: "en_route_to_shipper", stops: [stops[0], P("p2"), D("d")] }, events)).toBe(Z("10:00"));
    for (const status of ["booked", "assigned", "cancelled"] as const) expect(statusEntry({ status, stops }, [ev(status, null, Z("08:00"))])).toBeNull();
    expect(statusEntry({ status: "loaded", stops }, events.map((e) => ({ ...e, field: "billing_status" })))).toBeNull();
  });

  /** A small deterministic generator (mulberry32). */
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  it("property: along any accepted sequence (step backs included) the chain never decreases and no time is later than its recording", () => {
    const shapes: MachineStop[][] = [[P("p"), D("d")], [P("p1"), P("p2"), D("d1"), D("d2")], [P("p1"), D("d1"), P("p2"), D("d2")]];
    let accepted = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const rand = rng(seed);
      let l: MachineLoad = fresh(shapes[seed % shapes.length]);
      let clock = Date.parse("2026-11-16T12:00:00.000Z") + Math.floor(rand() * 60_000);
      const events: StatusEvent[] = [ev("booked", null, new Date(clock).toISOString())];
      /** The times of the trip's steps still in effect, in chain order (pushed by a step, popped by a step back). */
      const chain: { at: number; recorded: number }[] = [];
      for (let k = 0; k < 40; k++) {
        clock += 1_000 + Math.floor(rand() * 600_000);
        const now = new Date(clock).toISOString();
        if (rand() < 0.3) {
          const b = stepBack(l);
          if (!b.ok) continue;
          if (TRIP_STATUSES.includes(l.status)) chain.pop();
          events.push(ev(b.to, b.stopId, now, now, "Back"));
          l = b.load;
        } else {
          const at = new Date(clock + Math.floor((rand() * 186 - 180) * 60_000) + Math.floor(rand() * 60_000)).toISOString();
          const r = advance(withEntry(l, events), at, now);
          if (!r.ok) continue;
          accepted++;
          const time = r.step.stamp !== null ? r.load.stops.find((s) => s.id === r.step.stopId)![r.step.stamp]! : (r.load.entered_at ?? now);
          events.push(ev(r.step.to, r.step.stopId, time, now));
          if (TRIP_STATUSES.includes(r.step.to)) chain.push({ at: Date.parse(time), recorded: clock });
          l = r.load;
        }
        for (let i = 0; i < chain.length; i++) {
          expect(chain[i].at, `seed ${seed}: recorded before it happened`).toBeLessThanOrEqual(chain[i].recorded);
          if (i > 0) expect(chain[i].at, `seed ${seed}: chain decreases at ${i}`).toBeGreaterThanOrEqual(chain[i - 1].at);
        }
        // The history gives the same entry as the chain: its last time, for a status of the trip.
        if (TRIP_STATUSES.includes(l.status)) expect(statusEntry(l, events) === null ? null : Date.parse(statusEntry(l, events)!)).toBe(chain.at(-1)!.at);
        satisfiesSchema(l);
      }
    }
    expect(accepted).toBeGreaterThan(2_000);
  });
});

describe("decision 12: tooFastStep (advance_load step 4b, migration 0027)", () => {
  const PEORIA = { lat: 40.69, lng: -89.59, name: "QA Elevator" };
  const OMAHA = { lat: 41.26, lng: -95.93, name: "QA Mill" };
  const PEKIN = { lat: 40.57, lng: -89.64, name: "QA Near Dock" };
  const DEP = "2026-11-16T12:00:00.000Z";
  const enRoute: MachineLoad = {
    status: "en_route_to_receiver",
    billing_status: "not_ready",
    driver_id: "d",
    truck_id: "t",
    delivered_at: null,
    stops: [
      { id: "s1", stop_type: "pickup", arrived_at: "2026-11-16T10:00:00.000Z", departed_at: DEP },
      { id: "s2", stop_type: "delivery", arrived_at: null, departed_at: null },
    ],
  };
  const arrive = nextStep(enRoute)!;
  const at = (min: number) => new Date(Date.parse(DEP) + min * 60_000).toISOString();

  it("an arrival sooner than miles / 75 mph after the previous departure is too fast; the details are the database's", () => {
    const miles = greatCircleMiles(PEORIA, OMAHA);
    const limit = (miles / TOO_FAST_MPH) * 60;
    expect(tooFastStep(enRoute, arrive, at(12), [PEORIA, OMAHA])).toEqual({ minutes: 12, miles: Math.round(miles), previous: "QA Elevator" });
    expect(tooFastStep(enRoute, arrive, at(Math.floor(limit) - 1), [PEORIA, OMAHA])).not.toBeNull();
    expect(tooFastStep(enRoute, arrive, at(Math.ceil(limit) + 1), [PEORIA, OMAHA])).toBeNull();
  });
  it("never asked: a leg under 50 miles, a place without coordinates, a step at one stop, the first stop", () => {
    expect(tooFastStep(enRoute, arrive, at(1), [PEORIA, PEKIN])).toBeNull();
    expect(tooFastStep(enRoute, arrive, at(1), [PEORIA, { lat: null, lng: null, name: "x" }])).toBeNull();
    expect(tooFastStep(enRoute, arrive, at(1), [PEORIA, null])).toBeNull();
    const atShipper: MachineLoad = { ...enRoute, status: "at_shipper", stops: [{ ...enRoute.stops[0], departed_at: null }, enRoute.stops[1]] };
    expect(tooFastStep(atShipper, nextStep(atShipper)!, at(1), [PEORIA, OMAHA])).toBeNull();
    const toShipper: MachineLoad = { ...enRoute, status: "en_route_to_shipper", stops: [{ ...enRoute.stops[0], arrived_at: null, departed_at: null }, enRoute.stops[1]] };
    expect(tooFastStep(toShipper, nextStep(toShipper)!, at(1), [PEORIA, OMAHA])).toBeNull();
  });
  it("the question and the DETAIL round trip", () => {
    expect(parseTooFast("12;380;QA Elevator; dock 2")).toEqual({ minutes: 12, miles: 380, previous: "QA Elevator; dock 2" });
    expect(parseTooFast("x")).toBeNull();
    expect(tooFastQuestion({ minutes: 12, miles: 1380, previous: "Prairie Foods DC" })).toBe("This is 12 min after the departure from Prairie Foods DC for a 1,380-mile leg. Use the real time?");
  });
});
