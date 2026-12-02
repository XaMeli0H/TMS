import { MAX_CHARGES, MAX_STOPS } from "./model";
import { MAX_CHARGE_CENTS, type LoadInput, type StopInput, validateLoadInput } from "./validate";

const S = (t: StopInput["stop_type"], start: string, end: string | null = null): StopInput => ({
  id: null,
  stop_type: t,
  place_id: "pl",
  appointment_start: start,
  appointment_end: end,
  fcfs: false,
  reference: null,
  notes: null,
});
const ok: LoadInput = {
  customer_id: "c",
  customer_ref: null,
  load_type: "spot",
  dispatcher_member_id: null,
  sales_rep_member_id: null,
  driver_id: null,
  co_driver_id: null,
  truck_id: null,
  trailer_id: null,
  commodity: null,
  weight_lb: null,
  loaded_mi: null,
  empty_mi: null,
  notes: null,
  stops: [S("pickup", "2026-11-16T13:00:00Z"), S("delivery", "2026-11-18T15:00:00Z")],
  charges: [{ id: null, kind: "linehaul", amount_cents: 650000, description: null }],
};

describe("validateLoadInput", () => {
  it("contract values", () => {
    expect(validateLoadInput(ok)).toEqual({});
    expect(validateLoadInput({ ...ok, stops: [S("pickup", "2026-11-16T13:00:00Z")] })).toEqual({ stops: "delivery_required" });
    expect(validateLoadInput({ ...ok, stops: [S("delivery", "2026-11-16T13:00:00Z")] })).toEqual({ stops: "pickup_required" });
    expect(
      validateLoadInput({
        ...ok,
        stops: [S("delivery", "2026-11-16T13:00:00Z"), S("pickup", "2026-11-17T13:00:00Z"), S("delivery", "2026-11-18T13:00:00Z"), S("pickup", "2026-11-19T13:00:00Z")],
      }),
    ).toEqual({ "stops.0.stop_type": "first_stop_pickup", "stops.3.stop_type": "last_stop_delivery" });
    expect(validateLoadInput({ ...ok, stops: [S("pickup", "2026-11-16T13:00:00Z", "2026-11-16T12:59:00Z"), ok.stops[1]] })).toEqual({
      "stops.0.appointment_end": "window_end_before_start",
    });
    expect(validateLoadInput({ ...ok, stops: [S("pickup", "2026-11-18T15:00:01Z"), ok.stops[1]] })).toEqual({ "stops.1.appointment_start": "stops_out_of_order" });
    expect(validateLoadInput({ ...ok, stops: [S("pickup", "2026-11-18T15:00:00Z"), ok.stops[1]] })).toEqual({}); // equal times allowed
    expect(validateLoadInput({ ...ok, charges: [{ ...ok.charges[0], amount_cents: -1 }, { ...ok.charges[0], amount_cents: 1.5 }] })).toEqual({
      "charges.0.amount": "invalid_money",
      "charges.1.amount": "invalid_money",
    });
    expect(validateLoadInput({ ...ok, stops: [ok.stops[0], ...Array(20).fill(ok.stops[1])] })).toMatchObject({ stops: "too_many_stops" });
  });

  it("no stops at all: a pickup is asked for first", () => {
    expect(validateLoadInput({ ...ok, stops: [] })).toEqual({ stops: "pickup_required" });
  });

  it("the maxima are allowed, one over is not", () => {
    const stops = (n: number) => [ok.stops[0], ...Array<StopInput>(n - 1).fill(ok.stops[1])];
    expect(validateLoadInput({ ...ok, stops: stops(MAX_STOPS) })).toEqual({});
    expect(validateLoadInput({ ...ok, stops: stops(MAX_STOPS + 1) })).toEqual({ stops: "too_many_stops" });
    const charges = (n: number) => Array(n).fill(ok.charges[0]);
    expect(validateLoadInput({ ...ok, charges: charges(MAX_CHARGES) })).toEqual({});
    expect(validateLoadInput({ ...ok, charges: charges(MAX_CHARGES + 1) })).toEqual({ charges: "too_many_charges" });
    expect(validateLoadInput({ ...ok, charges: [] })).toEqual({}); // a load may be saved before it is priced
  });

  it("money: whole non-negative cents up to the per-charge cap, so 20 charges always sum safely", () => {
    expect(MAX_CHARGE_CENTS * MAX_CHARGES).toBeLessThan(Number.MAX_SAFE_INTEGER);
    const one = (amount_cents: number) => validateLoadInput({ ...ok, charges: [{ ...ok.charges[0], amount_cents }] });
    expect(one(0)).toEqual({});
    expect(one(MAX_CHARGE_CENTS)).toEqual({});
    expect(one(MAX_CHARGE_CENTS + 1)).toEqual({ "charges.0.amount": "out_of_range" });
    expect(one(Number.NaN)).toEqual({ "charges.0.amount": "invalid_money" });
    expect(one(Number.POSITIVE_INFINITY)).toEqual({ "charges.0.amount": "invalid_money" });
    expect(one(Number.MAX_SAFE_INTEGER + 2)).toEqual({ "charges.0.amount": "invalid_money" });
  });

  it("stop order compares instants, so offsets do not matter", () => {
    expect(validateLoadInput({ ...ok, stops: [S("pickup", "2026-11-18T09:00:00-06:00"), S("delivery", "2026-11-18T15:00:00Z")] })).toEqual({});
    expect(validateLoadInput({ ...ok, stops: [S("pickup", "2026-11-18T09:00:01-06:00"), S("delivery", "2026-11-18T15:00:00Z")] })).toEqual({
      "stops.1.appointment_start": "stops_out_of_order",
    });
  });

  it("each stop is compared with the latest start before it", () => {
    const r = validateLoadInput({
      ...ok,
      stops: [S("pickup", "2026-11-20T13:00:00Z"), S("pickup", "2026-11-17T13:00:00Z"), S("delivery", "2026-11-18T13:00:00Z"), S("delivery", "2026-11-21T13:00:00Z")],
    });
    expect(r).toEqual({ "stops.1.appointment_start": "stops_out_of_order", "stops.2.appointment_start": "stops_out_of_order" });
  });

  it("an equal window end is fine", () => {
    expect(validateLoadInput({ ...ok, stops: [S("pickup", "2026-11-16T13:00:00Z", "2026-11-16T13:00:00Z"), ok.stops[1]] })).toEqual({});
  });

  it("required ids and unreadable times", () => {
    expect(validateLoadInput({ ...ok, customer_id: "" })).toEqual({ customer_id: "required" });
    expect(validateLoadInput({ ...ok, stops: [{ ...ok.stops[0], place_id: "" }, ok.stops[1]] })).toEqual({ "stops.0.place_id": "required" });
    expect(validateLoadInput({ ...ok, stops: [{ ...ok.stops[0], appointment_start: "" }, ok.stops[1]] })).toEqual({ "stops.0.appointment_start": "required" });
    expect(validateLoadInput({ ...ok, stops: [{ ...ok.stops[0], appointment_start: "soon" }, ok.stops[1]] })).toEqual({ "stops.0.appointment_start": "invalid" });
  });

  it("the numeric ranges of the loads table", () => {
    expect(validateLoadInput({ ...ok, weight_lb: 100000, loaded_mi: 10000, empty_mi: 0 })).toEqual({});
    expect(validateLoadInput({ ...ok, weight_lb: 100001, loaded_mi: 10000.1, empty_mi: -1 })).toEqual({ weight_lb: "out_of_range", loaded_mi: "out_of_range", empty_mi: "out_of_range" });
    expect(validateLoadInput({ ...ok, weight_lb: 1.5 })).toEqual({ weight_lb: "invalid" });
  });
});

describe("instants carry an offset (review P5)", () => {
  it("an appointment without Z or an offset is invalid, like garbage", () => {
    expect(validateLoadInput({ ...ok, stops: [S("pickup", "2026-11-16T13:00"), S("delivery", "2026-11-18T15:00:00Z")] })).toEqual({ "stops.0.appointment_start": "invalid" });
    expect(validateLoadInput({ ...ok, stops: [S("pickup", "2026-11-16T13:00:00Z"), S("delivery", "2026-11-18T15:00:00Z", "2026-11-18")] })).toEqual({ "stops.1.appointment_end": "invalid" });
    expect(validateLoadInput({ ...ok, stops: [S("pickup", "2026-11-16T08:00:00-05:00"), S("delivery", "2026-11-18T15:00:00+00:00")] })).toEqual({});
  });
});

describe("calendar-invalid instants (fix round 1)", () => {
  it("February 30 is invalid, not rolled over to March", () => {
    expect(validateLoadInput({ ...ok, stops: [S("pickup", "2026-02-30T13:00:00Z"), S("delivery", "2026-03-18T15:00:00Z")] })).toEqual({ "stops.0.appointment_start": "invalid" });
  });
});

describe("validateCrew (team loads, Task 2)", async () => {
  const { validateCrew } = await import("./validate");
  const { errorMessage } = await import("@/lib/errors/messages");
  it("a co-driver equal to the driver is refused", () => {
    expect(validateCrew({ driverId: "d1", coDriverId: "d1" })).toEqual({ co_driver_id: "co_driver_same" });
    expect(errorMessage("co_driver_same")).toBe("Pick a different driver.");
  });
  it("a co-driver without a driver is refused", () => {
    expect(validateCrew({ driverId: null, coDriverId: "d2" })).toEqual({ co_driver_id: "co_driver_needs_driver" });
    expect(errorMessage("co_driver_needs_driver")).toBe("Pick the driver first.");
  });
  it("two different drivers, one driver or none pass", () => {
    expect(validateCrew({ driverId: "d1", coDriverId: "d2" })).toEqual({});
    expect(validateCrew({ driverId: "d1", coDriverId: null })).toEqual({});
    expect(validateCrew({ driverId: null, coDriverId: null })).toEqual({});
  });
  it("validateLoadInput includes the crew check", () => {
    expect(validateLoadInput({ ...ok, driver_id: "d1", co_driver_id: "d1" }).co_driver_id).toBe("co_driver_same");
  });
});
