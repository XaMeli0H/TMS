import { detail, DEN, enRouteDetail, fixtureOptions, GRV, loadRow, NOC, PDX, place } from "./form-model.fixtures";
import {
  addCharge,
  addStop,
  canAddStop,
  canMoveStop,
  canRemoveStop,
  chargeAmounts,
  crewChoices,
  initialLoadFormModel,
  keyRowErrors,
  memberChoices,
  moveStop,
  removeCharge,
  removeStop,
  rowErrorKey,
  setCharge,
  setStopPlace,
  setStopText,
  setStopType,
  unplacedErrors,
  withDriver,
  withEmptyMi,
  withLoadedMi,
  withStops,
  withTruck,
  zoneLabel,
  type LoadFormModel,
} from "./form-model";
import { estimateEmptyMiles, estimateLoadedMiles } from "./miles";
import type { PlaceOption } from "./types";

describe("load form model (brief)", () => {
  it("contract values", () => {
    const o = fixtureOptions(); // driver D-101 holds truck T1031 (last_drop CHI) and trailer R27721
    const GRV_: PlaceOption = { ...place, id: "GRV", lat: 39.8784, lng: -82.8838, timezone: "America/New_York" };
    const PDX_: PlaceOption = { ...place, id: "PDX", lat: 45.5152, lng: -122.6784, timezone: "America/Los_Angeles" };
    const NOC_: PlaceOption = { ...place, id: "NOC", name: "Nowhere Cold Storage", lat: null, lng: null };
    let m = initialLoadFormModel(o, null);
    expect(m.stops.map((s) => s.stop_type)).toEqual(["pickup", "delivery"]);
    expect(m.charges).toMatchObject([{ kind: "linehaul", amount: "" }]);
    m = withStops(m, [{ ...m.stops[0], place: GRV_ }, { ...m.stops[1], place: PDX_ }], o);
    expect(m).toMatchObject({ loaded_mi: "2443.6", loadedHint: "Estimate: straight line × 1.2" });
    m = withDriver(m, "D-101", o);
    expect(m).toMatchObject({ truck_id: "T1031", trailer_id: "R27721" });
    expect(withDriver({ ...m, equipmentTouched: true, truck_id: "T1032" }, "D-101", o).truck_id).toBe("T1032");
    expect(m.empty_mi).toBe(String(estimateEmptyMiles({ lat: 41.8781, lng: -87.6298 }, { lat: 39.8784, lng: -82.8838 })));
    const typed = { ...m, loaded_mi: "2500", loadedTouched: true };
    expect(withStops(typed, [...typed.stops, { ...typed.stops[1], key: "x", id: null, place: GRV_ }], o).loaded_mi).toBe("2500"); // never overwrite typed miles
    expect(withStops(m, [{ ...m.stops[0], place: NOC_ }, m.stops[1]], o)).toMatchObject({ loaded_mi: "", loadedHint: "No estimate: Nowhere Cold Storage has no coordinates." });
    // OPS-7: one located stop has no leg, so no estimate: the field stays empty and no note is shown.
    expect(withStops(initialLoadFormModel(o, null), [{ ...m.stops[0], place: GRV_ }], o)).toMatchObject({ loaded_mi: "", loadedTouched: false, loadedHint: null });
    expect(initialLoadFormModel(o, enRouteDetail).stops.map((s) => s.locked)).toEqual(["place", "type", "none"]); // visited, current, later
    expect(initialLoadFormModel(o, detail).stops[1].start_local).toBe("2026-11-16T07:00"); // shown in the place's zone (PDX)
    expect(initialLoadFormModel(o, detail, { "charges.0.amount": "6,5x" }).charges[0].amount).toBe("6,5x"); // input survives a failed save
    expect(initialLoadFormModel(o, null, { "stops.0.place_id": "GRV", "stops.0.stop_type": "pickup" }, [GRV_]).stops[0].place).toEqual(GRV_); // the picked place survives too
  });
});

const o = fixtureOptions();
/** A new load with Groveport → Portland, driver D-101 and two charges. */
function filled(): LoadFormModel {
  let m = initialLoadFormModel(o, null);
  m = setStopPlace(m, 0, GRV, o);
  m = setStopPlace(m, 1, PDX, o);
  m = setStopText(m, 0, "start_local", "2026-11-16T07:00");
  m = setStopText(m, 0, "reference", "PU-1");
  m = setStopText(m, 1, "start_local", "2026-11-18T08:00");
  m = setStopText(m, 1, "notes", "Call ahead");
  m = withDriver(m, "D-101", o);
  m = setCharge(m, 0, { amount: "6,500.00" });
  m = addCharge(m);
  m = setCharge(m, 1, { kind: "fuel_surcharge", amount: "412.50", description: "FSC" });
  return m;
}
const loadedOf = (...ps: PlaceOption[]) => String(estimateLoadedMiles(ps).miles);

describe("rows keep their values when moved or removed, and untouched miles follow", () => {
  it("adds a delivery after the last row and moves it up; every row keeps its values", () => {
    let m = filled();
    m = addStop(m, "delivery");
    expect(m.stops.map((s) => s.stop_type)).toEqual(["pickup", "delivery", "delivery"]);
    const added = m.stops[2].key;
    expect(new Set(m.stops.map((s) => s.key)).size).toBe(3);
    m = setStopPlace(m, 2, DEN, o);
    m = setStopText(m, 2, "start_local", "2026-11-17T09:00");
    expect(m.loaded_mi).toBe(loadedOf(GRV, PDX, DEN));
    m = moveStop(m, 2, -1, o);
    expect(m.stops.map((s) => s.place?.id)).toEqual(["GRV", "DEN", "PDX"]);
    expect(m.stops[1]).toMatchObject({ key: added, start_local: "2026-11-17T09:00" });
    expect(m.stops[2]).toMatchObject({ start_local: "2026-11-18T08:00", notes: "Call ahead" });
    expect(m.loaded_mi).toBe(loadedOf(GRV, DEN, PDX));
    m = removeStop(m, 1, o);
    expect(m.stops.map((s) => s.place?.id)).toEqual(["GRV", "PDX"]);
    expect(m.stops[0]).toMatchObject({ reference: "PU-1", start_local: "2026-11-16T07:00" });
    expect(m.loaded_mi).toBe(loadedOf(GRV, PDX));
  });

  it("re-estimates empty miles when the first pickup moves, and keeps typed miles", () => {
    let m = filled();
    m = addStop(m, "pickup");
    m = setStopPlace(m, 2, DEN, o);
    m = moveStop(moveStop(m, 2, -1, o), 1, -1, o);
    expect(m.stops.map((s) => s.place?.id)).toEqual(["DEN", "GRV", "PDX"]);
    expect(m.empty_mi).toBe(String(estimateEmptyMiles({ lat: 41.8781, lng: -87.6298 }, DEN)));
    const typed = withEmptyMi(withLoadedMi(m, "1999", o), "12", o);
    const moved = moveStop(typed, 0, 1, o);
    expect(moved).toMatchObject({ loaded_mi: "1999", empty_mi: "12", loadedTouched: true, emptyTouched: true, loadedHint: null, emptyHint: null });
  });

  it("clearing typed miles returns the field to the estimate", () => {
    let m = withLoadedMi(filled(), "2500", o);
    expect(m).toMatchObject({ loaded_mi: "2500", loadedTouched: true, loadedHint: null });
    m = withLoadedMi(m, "  ", o);
    expect(m).toMatchObject({ loaded_mi: loadedOf(GRV, PDX), loadedTouched: false, loadedHint: "Estimate: straight line × 1.2" });
    m = withEmptyMi(withEmptyMi(m, "5", o), "", o);
    expect(m).toMatchObject({ empty_mi: String(estimateEmptyMiles({ lat: 41.8781, lng: -87.6298 }, GRV)), emptyTouched: false });
  });

  it("a truck chosen by hand keeps the driver from refilling it, and re-estimates empty miles", () => {
    let m = filled();
    m = withTruck({ ...m, equipmentTouched: true }, "T1032", o);
    expect(m).toMatchObject({ truck_id: "T1032", empty_mi: "", emptyHint: null });
    m = withDriver(m, "D-102", o);
    expect(m).toMatchObject({ driver_id: "D-102", truck_id: "T1032", trailer_id: "R27721" });
  });

  it("clearing the driver clears the units it filled (booked again)", () => {
    const m = withDriver(filled(), "", o);
    expect(m).toMatchObject({ driver_id: "", truck_id: "", trailer_id: "", empty_mi: "" });
  });

  it("removing and editing charges keeps the other rows", () => {
    let m = filled();
    m = addCharge(m);
    m = setCharge(m, 2, { kind: "detention", amount: "250", description: "4 h" });
    m = removeCharge(m, 1);
    expect(m.charges.map((c) => [c.kind, c.amount, c.description])).toEqual([
      ["linehaul", "6,500.00", ""],
      ["detention", "250", "4 h"],
    ]);
    expect(chargeAmounts(m)).toEqual({ rows: [650000, 25000], errors: [null, null], totalCents: 675000 });
    expect(chargeAmounts(setCharge(m, 1, { amount: "2x" }))).toEqual({ rows: [650000, null], errors: [null, "invalid_money"], totalCents: 650000 });
  });

  it("the live total uses the server's parser and range: what the server refuses is left out and named (OPS-3)", () => {
    let m = filled(); // 6,500.00 and 412.50
    m = setCharge(m, 1, { amount: "1 000" });
    expect(chargeAmounts(m)).toEqual({ rows: [650000, null], errors: [null, "invalid_money"], totalCents: 650000 });
    m = setCharge(m, 1, { amount: "10,000,000.01" });
    expect(chargeAmounts(m)).toEqual({ rows: [650000, null], errors: [null, "out_of_range"], totalCents: 650000 });
    m = setCharge(m, 1, { amount: "10,000,000.00" });
    expect(chargeAmounts(m)).toEqual({ rows: [650000, 1_000_000_000], errors: [null, null], totalCents: 1_000_650_000 });
    m = setCharge(m, 1, { amount: "  " });
    expect(chargeAmounts(m).errors).toEqual([null, null]);
  });

  it("stops at MAX_STOPS and MAX_CHARGES", () => {
    let m = initialLoadFormModel(o, null);
    for (let i = 0; i < 25; i++) m = addCharge(addStop(m, "delivery"));
    expect(m.stops).toHaveLength(20);
    expect(m.charges).toHaveLength(20);
    expect(canAddStop(m)).toBe(false);
  });
});

describe("locked rows", () => {
  it("cannot be moved, removed or re-typed, and a later row cannot move above them", () => {
    const m = initialLoadFormModel(o, enRouteDetail);
    expect(m.stops.map((s) => s.locked)).toEqual(["place", "type", "none"]);
    expect([canMoveStop(m, 0, 1), canMoveStop(m, 1, 1), canMoveStop(m, 2, -1), canRemoveStop(m, 0), canRemoveStop(m, 1), canRemoveStop(m, 2)]).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
    expect(moveStop(m, 2, -1, o)).toBe(m);
    expect(moveStop(m, 0, 1, o)).toBe(m);
    expect(removeStop(m, 1, o)).toBe(m);
    expect(setStopType(m, 0, "delivery", o)).toBe(m);
    expect(setStopType(m, 1, "pickup", o)).toBe(m);
    expect(setStopPlace(m, 0, PDX, o)).toBe(m);
    // The current stop's place may change; its window, reference and notes stay editable.
    expect(setStopPlace(m, 1, PDX, o).stops[1].place?.id).toBe("PDX");
    expect(setStopText(m, 0, "notes", "Gate 4").stops[0].notes).toBe("Gate 4");
    expect(setStopType(m, 2, "pickup", o).stops[2].stop_type).toBe("pickup");
  });

  it("a delivered load takes no new stop", () => {
    const delivered = { ...enRouteDetail, load: loadRow({ ...enRouteDetail.load, status: "delivered" }), stops: enRouteDetail.stops.map((s) => ({ ...s, arrived_at: "2026-11-11T18:42:00Z", departed_at: "2026-11-11T20:10:00Z" })) };
    const m = initialLoadFormModel(o, delivered);
    expect(m.stops.map((s) => s.locked)).toEqual(["place", "place", "place"]);
    expect(canAddStop(m)).toBe(false);
    expect(addStop(m, "delivery")).toBe(m);
  });
});

describe("initialLoadFormModel", () => {
  it("edit: the detail's values, times in each place's zone, miles flags from the load", () => {
    const m = initialLoadFormModel(o, detail);
    expect(m.customer).toEqual({ id: "C-TQL", name: "TQL" });
    expect(m.stops.map((s) => [s.id, s.stop_type, s.place?.id, s.start_local, s.end_local, s.reference])).toEqual([
      ["S-1", "pickup", "GRV", "2026-11-11T08:00", "2026-11-11T14:00", "PU-77"],
      ["S-2", "delivery", "PDX", "2026-11-16T07:00", "2026-11-16T14:00", ""],
    ]);
    expect(m.charges.map((c) => [c.id, c.kind, c.amount, c.description])).toEqual([
      ["CH-1", "linehaul", "6,500.00", ""],
      ["CH-2", "fuel_surcharge", "412.50", "FSC"],
    ]);
    expect(m).toMatchObject({ loaded_mi: "2443.6", loadedTouched: false, loadedHint: "Estimate: straight line × 1.2", empty_mi: "", emptyTouched: false });
  });

  it("edit: typed miles stay typed, a place passed in replaces the view's copy", () => {
    const zipped = { ...GRV, zip: "43125" };
    const m = initialLoadFormModel(o, { ...detail, load: loadRow({ loaded_mi: 2500, loaded_mi_estimated: false }) }, undefined, [zipped]);
    expect(m).toMatchObject({ loaded_mi: "2500", loadedTouched: true, loadedHint: null });
    expect(m.stops[0].place).toEqual(zipped);
  });

  it("a failed save's values with moved rows rebuild the same model the client kept", () => {
    let m = filled();
    m = addStop(m, "delivery");
    m = setStopPlace(m, 2, DEN, o);
    m = setStopText(m, 2, "start_local", "2026-11-17T09:00");
    m = moveStop(m, 2, -1, o);
    m = withLoadedMi(m, "2100", o);
    m = { ...m, customer: { id: "C-1", name: "Acme Freight" } };
    const values: Record<string, string> = {
      customer_id: "C-1",
      driver_id: "D-101",
      truck_id: "T1031",
      trailer_id: "R27721",
      loaded_mi: "2100",
      loaded_mi_touched: "1",
      empty_mi: m.empty_mi,
      empty_mi_touched: "",
      equipment_touched: "",
    };
    m.stops.forEach((s, i) => {
      values[`stops.${i}.stop_type`] = s.stop_type;
      values[`stops.${i}.place_id`] = s.place?.id ?? "";
      values[`stops.${i}.start_local`] = s.start_local;
      values[`stops.${i}.end_local`] = s.end_local;
      values[`stops.${i}.reference`] = s.reference;
      values[`stops.${i}.notes`] = s.notes;
    });
    m.charges.forEach((c, i) => {
      values[`charges.${i}.kind`] = c.kind;
      values[`charges.${i}.amount`] = c.amount;
      values[`charges.${i}.description`] = c.description;
    });
    const rebuilt = initialLoadFormModel(o, null, values, [GRV, PDX, DEN], [{ id: "C-1", name: "Acme Freight" }]);
    const strip = (x: LoadFormModel) => ({ ...x, nextKey: 0, stops: x.stops.map((s) => ({ ...s, key: "" })), charges: x.charges.map((c) => ({ ...c, key: "" })) });
    expect(strip(rebuilt)).toEqual(strip(m));
  });

  it("values on an edit keep each row's id and lock; an unknown customer is not invented", () => {
    const values = {
      customer_id: "C-OTHER",
      "stops.0.id": "S-1",
      "stops.0.stop_type": "pickup",
      "stops.0.place_id": "GRV",
      "stops.1.id": "S-2",
      "stops.1.stop_type": "delivery",
      "stops.1.place_id": "DEN",
      "stops.2.id": "S-3",
      "stops.2.stop_type": "delivery",
      "stops.2.place_id": "PDX",
    };
    const m = initialLoadFormModel(o, enRouteDetail, values, [GRV, DEN, PDX]);
    expect(m.stops.map((s) => [s.id, s.locked])).toEqual([
      ["S-1", "place"],
      ["S-2", "type"],
      ["S-3", "none"],
    ]);
    expect(m.customer).toBeNull();
    expect(initialLoadFormModel(o, enRouteDetail, { ...values, customer_id: "C-TQL" }).customer).toEqual({ id: "C-TQL", name: "TQL" });
  });

  it("a stop without a place has no miles hint; a place without coordinates names it", () => {
    let m = initialLoadFormModel(o, null);
    m = setStopPlace(m, 0, GRV, o);
    expect(m).toMatchObject({ loaded_mi: "", loadedHint: null });
    m = setStopPlace(m, 1, NOC, o);
    expect(m.loadedHint).toBe("No estimate: Nowhere Cold Storage has no coordinates.");
    m = withDriver(setStopPlace(setStopPlace(m, 1, GRV, o), 0, NOC, o), "D-101", o);
    expect(m).toMatchObject({ empty_mi: "", emptyHint: "No estimate: Nowhere Cold Storage has no coordinates." });
  });

  it("changing a row's place keeps its typed local times", () => {
    let m = setStopText(initialLoadFormModel(o, null), 1, "start_local", "2026-11-18T08:00");
    m = setStopPlace(m, 1, PDX, o);
    m = setStopPlace(m, 1, DEN, o);
    expect(m.stops[1]).toMatchObject({ start_local: "2026-11-18T08:00", place: DEN });
  });
});

describe("choices and errors", () => {
  it("crew pickers: a driver or unit that is not active is marked and sorts after the active ones (fix wave W2)", () => {
    const base = fixtureOptions();
    const withStatus = {
      ...base,
      drivers: [{ ...base.drivers[0], status: "suspended" }, { ...base.drivers[1], status: "active" }],
      trucks: [{ ...base.trucks[0], status: "out_of_service" }, base.trucks[1]],
      trailers: [base.trailers[0], { ...base.trailers[1], status: "needs_repair" }],
    } as unknown as typeof base;
    const c = crewChoices(withStatus, null);
    expect(c.drivers.map((x) => x.label)).toEqual(["Dana Ortiz", "Marcus Hill · suspended"]);
    // Decision 11: out of service blocks (the reason says the status once); needs repair warns.
    expect(c.trucks.map((x) => [x.label, x.blocked])).toEqual([["1032", undefined], ["1031", "Can't assign: out of service"]]);
    expect(c.trailers.map((x) => [x.label, x.warning])).toEqual([["27721", undefined], ["27722", "Needs repair"]]);
  });

  it("the current terminated driver and archived units stay selectable, labelled, and are the only such options", () => {
    const d = {
      ...enRouteDetail,
      load: loadRow({ ...enRouteDetail.load, driver_id: "D-OLD", driver_name: "Old Driver", driver_status: "terminated", truck_id: "T-OLD", truck_unit: "0999", truck_archived_at: "2026-11-01T00:00:00Z" }),
    };
    const c = crewChoices(o, d);
    expect(c.drivers.map((x) => x.label)).toEqual(["Marcus Hill", "Dana Ortiz", "Old Driver · terminated"]);
    expect(c.trucks.map((x) => x.label)).toEqual(["1031", "1032", "0999 · archived"]);
    expect(c.trailers.map((x) => x.value)).toEqual(["R27721", "R27722"]);
    expect(crewChoices(o, null).drivers).toHaveLength(2);
    expect(memberChoices(o, { id: "M-9", name: "Gone Person" }).map((x) => x.label)).toEqual(["Dana Kowal", "Lee Park", "Gone Person · inactive"]);
    expect(memberChoices(o, { id: "M-8", name: null }).map((x) => x.label)).toEqual(["Dana Kowal", "Lee Park", "Inactive member"]);
    expect(memberChoices(o, { id: "M-1", name: "Dana Kowal" })).toHaveLength(2);
    expect(memberChoices(o, null)).toHaveLength(2);
  });

  it("decision 13: only members with the loads right are offered; a load's current one without it stays as its value only", () => {
    const withRights = { ...o, members: [{ ...o.members[0], loads_access: true }, { ...o.members[1], loads_access: false }] };
    expect(memberChoices(withRights, null).map((x) => x.label)).toEqual(["Dana Kowal"]);
    const kept = memberChoices(withRights, { id: o.members[1].id, name: o.members[1].name });
    expect(kept.map((x) => [x.label, x.blocked])).toEqual([["Dana Kowal", undefined], ["Lee Park", "No longer has access to loads"]]);
  });

  it("errors without a visible field are left for the form-level list", () => {
    const m = initialLoadFormModel(o, null);
    expect(
      unplacedErrors(
        {
          customer_id: "required",
          stops: "pickup_required",
          "stops.1.place_id": "required",
          "stops.1.id": "invalid",
          "stops.7.start_local": "required",
          "charges.0.amount": "invalid_money",
          charges: "too_many_charges",
          foo: "invalid",
        },
        m,
      ),
    ).toEqual({ "stops.1.id": "invalid", "stops.7.start_local": "required", foo: "invalid" });
  });

  it("fix round 1: row errors are tied to the posted rows' keys; removed rows lose them, ids show under the current number", () => {
    let m = initialLoadFormModel(o, null);
    m = addCharge(addStop(m, "delivery"));
    const keys = { stops: m.stops.map((s) => s.key), charges: m.charges.map((c) => c.key) };
    const keyed = keyRowErrors({ customer_id: "required", "stops.1.start_local": "required", "stops.2.id": "invalid", "stops.9.notes": "too_long", "charges.1.amount": "invalid_money" }, keys);
    expect(keyed).toEqual({
      customer_id: "required",
      [rowErrorKey("stops", keys.stops[1], "start_local")]: "required",
      [rowErrorKey("stops", keys.stops[2], "id")]: "invalid",
      "stops.9.notes": "too_long",
      [rowErrorKey("charges", keys.charges[1], "amount")]: "invalid_money",
    });
    expect(unplacedErrors(keyed, m)).toEqual({ "stops.2.id": "invalid", "stops.9.notes": "too_long" });
    const moved = moveStop(m, 2, -1, o);
    expect(unplacedErrors(keyed, moved)).toEqual({ "stops.1.id": "invalid", "stops.9.notes": "too_long" });
    expect(unplacedErrors(keyed, removeStop(moved, 1, o))).toEqual({ "stops.9.notes": "too_long" });
  });

  it("fix round 1: an edit keeps stored miles as stored, an empty value included, until a stop or the truck changes", () => {
    const d = { ...detail, load: loadRow({ truck_id: "T1031", empty_mi: null, empty_mi_estimated: false, loaded_mi: null, loaded_mi_estimated: false }) };
    const m = initialLoadFormModel(o, d);
    expect(m).toMatchObject({ empty_mi: "", loaded_mi: "", emptyTouched: false, loadedTouched: false });
    expect(withTruck(m, "T1031", o).empty_mi).toBe(String(estimateEmptyMiles({ lat: 41.8781, lng: -87.6298 }, GRV)));
  });

  it("zone labels", () => {
    expect(zoneLabel("America/Los_Angeles")).toBe("Pacific time");
    expect(zoneLabel("Pacific/Honolulu")).toBe("Hawaii time");
  });
});
