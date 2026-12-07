import { ACTIVE_STATUSES, BILLING_STATUSES, CHARGE_KINDS, defaultEquipment, LOAD_STATUSES, LOAD_TYPES, MAX_CHARGES, MAX_STOPS } from "./model";

describe("load model", () => {
  it("statuses in the order of spec 5.6, with the labels and tones of the plan", () => {
    expect(LOAD_STATUSES.map((s) => [s.value, s.label, s.tone])).toEqual([
      ["booked", "Booked", "idle"],
      ["assigned", "Assigned", "blue"],
      ["en_route_to_shipper", "En route to shipper", "violet"],
      ["at_shipper", "At shipper", "warn"],
      ["loaded", "Loaded", "orange"],
      ["en_route_to_receiver", "En route to receiver", "teal"],
      ["at_receiver", "At receiver", "pink"],
      ["delivered", "Delivered", "ok"],
      ["cancelled", "Cancelled", "idle"],
    ]);
  });

  it("active statuses run from assigned to at receiver (the simulator and the live map read them)", () => {
    expect(ACTIVE_STATUSES).toEqual(["assigned", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver"]);
  });

  it("billing statuses, types and charge kinds", () => {
    expect(BILLING_STATUSES.map((s) => [s.value, s.label, s.tone])).toEqual([
      ["not_ready", "Not ready", "idle"],
      ["missing_paperwork", "Missing paperwork", "warn"],
      ["ready_to_bill", "Ready to bill", "blue"],
      ["billed", "Billed", "teal"],
      ["paid", "Paid", "ok"],
    ]);
    expect(LOAD_TYPES.map((t) => t.label)).toEqual(["Spot", "Contract", "Dedicated", "Internal"]);
    expect(CHARGE_KINDS.map((k) => [k.value, k.label])).toEqual([
      ["linehaul", "Linehaul"],
      ["fuel_surcharge", "Fuel surcharge"],
      ["detention", "Detention"],
      ["lumper", "Lumper"],
      ["storage", "Storage"],
      ["layover", "Layover"],
      ["tonu", "TONU"],
      ["extra_stop", "Extra stop"],
      ["extra_mileage", "Extra mileage"],
      ["tarping", "Tarping"],
      ["driver_assist", "Driver assist"],
      ["permit", "Permit"],
      ["misc", "Misc"],
    ]);
    expect([MAX_STOPS, MAX_CHARGES]).toEqual([20, 20]);
  });

  it("defaultEquipment: what was chosen wins per field, the driver's units fill the rest", () => {
    expect(defaultEquipment({ truck_id: "t1", trailer_id: "r1" }, { truck_id: null, trailer_id: "r9" })).toEqual({ truck_id: "t1", trailer_id: "r9" });
    expect(defaultEquipment(null, { truck_id: null, trailer_id: null })).toEqual({ truck_id: null, trailer_id: null });
    expect(defaultEquipment({ truck_id: null, trailer_id: null }, { truck_id: "t2", trailer_id: null })).toEqual({ truck_id: "t2", trailer_id: null });
  });
});
