import { parseLoadForm } from "./form";

const UUID = "00000000-0000-4000-8000-000000000001";
const GRV_ID = "00000000-0000-4000-8000-0000000000a1";
const PDX_ID = "00000000-0000-4000-8000-0000000000a2";
const CHI_ID = "00000000-0000-4000-8000-0000000000a3";
const STOP_ID = "00000000-0000-4000-8000-0000000000b1";
const CHARGE_ID = "00000000-0000-4000-8000-0000000000c1";

const f: Record<string, string> = {
  customer_id: UUID,
  load_type: "spot",
  "stops.0.stop_type": "pickup",
  "stops.0.place_id": GRV_ID,
  "stops.0.start_local": "2026-11-16T07:00",
  "stops.1.stop_type": "delivery",
  "stops.1.place_id": PDX_ID,
  "stops.1.start_local": "2026-11-18T07:00",
  "stops.1.end_local": "2026-11-18T14:00",
  "charges.0.kind": "linehaul",
  "charges.0.amount": "6,500",
};
const tz = { placeTimezones: { [GRV_ID]: "America/New_York", [PDX_ID]: "America/Los_Angeles" } };

describe("parseLoadForm (the window is read in the place's zone, not the room's)", () => {
  it("contract values", () => {
    expect(parseLoadForm(f, tz)).toMatchObject({
      ok: true,
      value: {
        stops: [{ appointment_start: "2026-11-16T12:00:00.000Z" }, { appointment_start: "2026-11-18T15:00:00.000Z", appointment_end: "2026-11-18T22:00:00.000Z" }],
        charges: [{ amount_cents: 650000 }],
      },
    });
    expect(parseLoadForm({ ...f, "charges.0.amount": "6,500.005", "charges.1.kind": "lumper", "charges.1.amount": "-5" }, tz)).toMatchObject({
      ok: false,
      fieldErrors: { "charges.0.amount": "invalid_money", "charges.1.amount": "invalid_money" },
    });
    expect(
      parseLoadForm({ ...f, "stops.0.start_local": "2027-03-14T02:30", "stops.0.place_id": CHI_ID }, { placeTimezones: { ...tz.placeTimezones, [CHI_ID]: "America/Chicago" } }),
    ).toMatchObject({ ok: false, fieldErrors: { "stops.0.start_local": "nonexistent_time" } });
  });

  it("the whole value, with empty optional fields as null", () => {
    expect(parseLoadForm({ ...f, "stops.0.id": STOP_ID, "charges.0.id": CHARGE_ID, weight_lb: "42000", loaded_mi: "2443.6", commodity: " Paper " }, tz)).toEqual({
      ok: true,
      value: {
        customer_id: UUID,
        customer_ref: null,
        load_type: "spot",
        dispatcher_member_id: null,
        sales_rep_member_id: null,
        driver_id: null,
        co_driver_id: null,
        truck_id: null,
        trailer_id: null,
        commodity: "Paper",
        weight_lb: 42000,
        loaded_mi: 2443.6,
        empty_mi: null,
        notes: null,
        stops: [
          { id: STOP_ID, stop_type: "pickup", place_id: GRV_ID, appointment_start: "2026-11-16T12:00:00.000Z", appointment_end: null, fcfs: false, reference: null, notes: null },
          { id: null, stop_type: "delivery", place_id: PDX_ID, appointment_start: "2026-11-18T15:00:00.000Z", appointment_end: "2026-11-18T22:00:00.000Z", fcfs: false, reference: null, notes: null },
        ],
        charges: [{ id: CHARGE_ID, kind: "linehaul", amount_cents: 650000, description: null }],
      },
    });
  });

  it("a charge row with empty amount and description is dropped; with a description it needs an amount", () => {
    const r = parseLoadForm({ ...f, "charges.1.kind": "lumper", "charges.1.amount": " ", "charges.1.description": "" }, tz);
    expect(r.ok && r.value.charges).toHaveLength(1);
    expect(parseLoadForm({ ...f, "charges.1.kind": "lumper", "charges.1.description": "Receipt 44" }, tz)).toMatchObject({ ok: false, fieldErrors: { "charges.1.amount": "required" } });
  });

  it("errors of later checks land on the posted row, even after a dropped charge row", () => {
    const r = parseLoadForm({ ...f, "charges.0.amount": "", "charges.3.kind": "detention", "charges.3.amount": "250" }, tz);
    expect(r.ok && r.value.charges).toEqual([{ id: null, kind: "detention", amount_cents: 25000, description: null }]);
    // Stops in reverse time order: the validator's error on the second stop shows on its input.
    expect(parseLoadForm({ ...f, "stops.1.start_local": "2026-11-16T03:00", "stops.1.end_local": "" }, tz)).toEqual({
      ok: false,
      fieldErrors: { "stops.1.start_local": "stops_out_of_order" },
    });
    expect(parseLoadForm({ ...f, "stops.1.end_local": "2026-11-18T06:59" }, tz)).toEqual({ ok: false, fieldErrors: { "stops.1.end_local": "window_end_before_start" } });
  });

  it("row indexes are read in numeric order, gaps allowed", () => {
    const g: Record<string, string> = { ...f };
    for (const k of Object.keys(g)) if (k.startsWith("stops.1.")) delete g[k];
    Object.assign(g, { "stops.10.stop_type": "delivery", "stops.10.place_id": PDX_ID, "stops.10.start_local": "2026-11-18T07:00", "stops.2.stop_type": "pickup", "stops.2.place_id": GRV_ID, "stops.2.start_local": "2026-11-17T07:00" });
    const r = parseLoadForm(g, tz);
    expect(r.ok && r.value.stops.map((s) => s.stop_type)).toEqual(["pickup", "pickup", "delivery"]);
  });

  it("a place outside the given list, a malformed time, a missing type", () => {
    expect(parseLoadForm({ ...f, "stops.0.place_id": CHI_ID }, tz)).toMatchObject({ ok: false, fieldErrors: { "stops.0.place_id": "invalid_choice" } });
    expect(parseLoadForm({ ...f, "stops.0.start_local": "11/16/2026 7:00" }, tz)).toMatchObject({ ok: false, fieldErrors: { "stops.0.start_local": "invalid" } });
    expect(parseLoadForm({ ...f, "stops.0.start_local": "" }, tz)).toMatchObject({ ok: false, fieldErrors: { "stops.0.start_local": "required" } });
    expect(parseLoadForm({ ...f, "stops.0.stop_type": "" }, tz)).toMatchObject({ ok: false, fieldErrors: { "stops.0.stop_type": "required" } });
    expect(parseLoadForm({ ...f, "stops.1.end_local": "2027-03-14T02:30" }, tz)).toMatchObject({ ok: false, fieldErrors: { "stops.1.end_local": "nonexistent_time" } });
  });

  it("load-level fields go through the Phase 1 parser", () => {
    expect(parseLoadForm({ ...f, customer_id: "", load_type: "charter", weight_lb: "100001", loaded_mi: "abc" }, tz)).toMatchObject({
      ok: false,
      fieldErrors: { customer_id: "required", load_type: "invalid", weight_lb: "out_of_range", loaded_mi: "invalid_miles" },
    });
  });

  it("miles with a misplaced comma are refused, grouped thousands are read (polish A, item 7)", () => {
    expect(parseLoadForm({ ...f, loaded_mi: "4,12", empty_mi: "1,25" }, tz)).toMatchObject({ ok: false, fieldErrors: { loaded_mi: "invalid_miles", empty_mi: "invalid_miles" } });
    expect(parseLoadForm({ ...f, loaded_mi: "2,443.6", empty_mi: "412" }, tz)).toMatchObject({ ok: true, value: { loaded_mi: 2443.6, empty_mi: 412 } });
    // OPS-7: more than one decimal is refused, not rounded; a trailing zero is no extra decimal.
    expect(parseLoadForm({ ...f, loaded_mi: "12.36", empty_mi: "4.05" }, tz)).toMatchObject({ ok: false, fieldErrors: { loaded_mi: "miles_one_decimal", empty_mi: "miles_one_decimal" } });
    expect(parseLoadForm({ ...f, loaded_mi: "12.30", empty_mi: "4." }, tz)).toMatchObject({ ok: true, value: { loaded_mi: 12.3, empty_mi: 4 } });
  });

  it("missing stops are a form error on stops", () => {
    const g: Record<string, string> = { customer_id: UUID, load_type: "spot" };
    expect(parseLoadForm(g, tz)).toEqual({ ok: false, fieldErrors: { stops: "pickup_required" } });
  });

  it("too many rows stop the reading early and say so", () => {
    const g: Record<string, string> = { ...f };
    for (let i = 2; i < 40; i++) Object.assign(g, { [`stops.${i}.stop_type`]: "delivery", [`stops.${i}.place_id`]: PDX_ID, [`stops.${i}.start_local`]: "2026-11-18T07:00" });
    expect(parseLoadForm(g, tz)).toMatchObject({ ok: false, fieldErrors: { stops: "too_many_stops" } });
    const h: Record<string, string> = { ...f };
    for (let i = 1; i < 40; i++) Object.assign(h, { [`charges.${i}.kind`]: "misc", [`charges.${i}.amount`]: "1" });
    expect(parseLoadForm(h, tz)).toMatchObject({ ok: false, fieldErrors: { charges: "too_many_charges" } });
  });

  it("reads FormData as well", () => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(f)) fd.set(k, v);
    expect(parseLoadForm(fd, tz)).toMatchObject({ ok: true, value: { charges: [{ amount_cents: 650000 }] } });
  });
});

describe("parseLoadForm keeps the good values when another field fails (review P1)", () => {
  it("probes: exactly the broken field is reported", () => {
    expect(parseLoadForm({ ...f, driver_id: "abc" }, tz)).toEqual({ ok: false, fieldErrors: { driver_id: "invalid" } });
    expect(parseLoadForm({ ...f, notes: "x".repeat(2001) }, tz)).toEqual({ ok: false, fieldErrors: { notes: "too_long" } });
    expect(parseLoadForm({ ...f, "stops.1.reference": "x".repeat(101) }, tz)).toEqual({ ok: false, fieldErrors: { "stops.1.reference": "too_long" } });
    expect(parseLoadForm({ ...f, "stops.0.notes": "x".repeat(2001) }, tz)).toEqual({ ok: false, fieldErrors: { "stops.0.notes": "too_long" } });
  });
  it("an unknown place is an error on the place, not on the times", () => {
    expect(parseLoadForm({ ...f, "stops.0.place_id": CHI_ID }, tz)).toEqual({ ok: false, fieldErrors: { "stops.0.place_id": "invalid_choice" } });
  });
  it("a broken stop type does not invent route errors", () => {
    expect(parseLoadForm({ ...f, "stops.1.stop_type": "relay" }, tz)).toEqual({ ok: false, fieldErrors: { "stops.1.stop_type": "invalid" } });
  });
  it("exact key sets of the earlier error cases", () => {
    expect(parseLoadForm({ ...f, "stops.0.start_local": "11/16/2026 7:00" }, tz)).toEqual({ ok: false, fieldErrors: { "stops.0.start_local": "invalid" } });
    expect(parseLoadForm({ ...f, "stops.0.start_local": "" }, tz)).toEqual({ ok: false, fieldErrors: { "stops.0.start_local": "required" } });
    expect(parseLoadForm({ ...f, "stops.0.stop_type": "" }, tz)).toEqual({ ok: false, fieldErrors: { "stops.0.stop_type": "required" } });
    expect(parseLoadForm({ ...f, "stops.1.end_local": "2027-03-14T02:30" }, tz)).toEqual({ ok: false, fieldErrors: { "stops.1.end_local": "nonexistent_time" } });
    expect(parseLoadForm({ ...f, customer_id: "", load_type: "charter", weight_lb: "100001", loaded_mi: "abc" }, tz)).toEqual({
      ok: false,
      fieldErrors: { customer_id: "required", load_type: "invalid", weight_lb: "out_of_range", loaded_mi: "invalid_miles" },
    });
    expect(parseLoadForm({ ...f, "charges.0.amount": "6,500.005", "charges.1.kind": "lumper", "charges.1.amount": "-5" }, tz)).toEqual({
      ok: false,
      fieldErrors: { "charges.0.amount": "invalid_money", "charges.1.amount": "invalid_money" },
    });
    expect(parseLoadForm({ ...f, "charges.1.kind": "lumper", "charges.1.description": "Receipt 44" }, tz)).toEqual({ ok: false, fieldErrors: { "charges.1.amount": "required" } });
  });
});
