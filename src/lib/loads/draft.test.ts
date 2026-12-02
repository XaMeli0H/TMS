import { describe, expect, it } from "vitest";
import { draftLoadFormModel, duplicateDraft } from "./draft";
import { detail, fixtureOptions, GRV, loadRow, PDX, stopView } from "./form-model.fixtures";
import type { LoadDetail } from "./types";

const source: LoadDetail = {
  ...detail,
  load: loadRow({
    load_number: "L-1042",
    customer_ref: "PO-9",
    load_type: "contract",
    dispatcher_member_id: "M-1",
    sales_rep_member_id: "M-2",
    commodity: "Paper rolls",
    weight_lb: 41000,
    notes: "Call ahead",
    driver_id: "D-101",
    co_driver_id: "D-102",
    truck_id: "T1031",
    trailer_id: "R27721",
    loaded_mi: 2443.6,
    empty_mi: 12,
  }),
  stops: [
    stopView(GRV, { id: "S-1", sequence: 1, stop_type: "pickup", appointment_start: "2026-11-11T13:00:00Z", appointment_end: "2026-11-11T19:00:00Z", reference: "PU-77", fcfs: true }),
    stopView(PDX, { id: "S-2", sequence: 2, stop_type: "delivery", appointment_start: "2026-11-16T15:00:00Z", notes: "Dock 4" }),
  ],
};

describe("duplicateDraft", () => {
  it("copies what repeats and leaves the reference, crew and dates empty", () => {
    const d = duplicateDraft(source);
    expect(d.customer).toEqual({ id: source.load.customer_id, name: source.load.customer_name });
    expect(d.values).toEqual({ load_type: "contract", dispatcher_member_id: "M-1", sales_rep_member_id: "M-2", commodity: "Paper rolls", weight_lb: "41000", notes: "Call ahead" });
    expect(d.values.customer_ref).toBeUndefined();
    expect(d.charges).toEqual([
      { kind: "linehaul", amount: "6,500.00", description: "" },
      { kind: "fuel_surcharge", amount: "412.50", description: "FSC" },
    ]);
    expect(d.stops.map((s) => [s.stop_type, s.place?.id, s.fcfs, s.reference, s.notes, s.start_local, s.end_local])).toEqual([
      ["pickup", "GRV", true, "PU-77", "", "", ""],
      ["delivery", "PDX", false, "", "Dock 4", "", ""],
    ]);
    expect(d.source).toEqual({ kind: "copy", loadNumber: "L-1042" });
  });
});

describe("draftLoadFormModel", () => {
  it("gives a new load: no ids, nothing locked, no crew, untouched miles", () => {
    const o = fixtureOptions();
    const m = draftLoadFormModel(o, duplicateDraft(source));
    expect(m.customer).toEqual({ id: source.load.customer_id, name: source.load.customer_name });
    expect(m.stops.map((s) => [s.id, s.locked, s.place?.id, s.fcfs, s.reference])).toEqual([
      [null, "none", "GRV", true, "PU-77"],
      [null, "none", "PDX", false, ""],
    ]);
    expect(m.charges.map((c) => [c.id, c.kind, c.amount])).toEqual([
      [null, "linehaul", "6,500.00"],
      [null, "fuel_surcharge", "412.50"],
    ]);
    expect(m).toMatchObject({ driver_id: "", co_driver_id: "", truck_id: "", trailer_id: "", loaded_mi: "", empty_mi: "", loadedTouched: false, emptyTouched: false, closed: false });
  });

  it("starts with an empty pickup and delivery when the draft has no stops", () => {
    const m = draftLoadFormModel(fixtureOptions(), { customer: null, values: {}, charges: [], stops: [], source: { kind: "rate_con", fileName: "rc.pdf", problems: [] } });
    expect(m.stops.map((s) => s.stop_type)).toEqual(["pickup", "delivery"]);
    expect(m.charges).toHaveLength(1);
  });
});
