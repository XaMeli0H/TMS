import { customer, driver, place, trailer, truck } from "./fixtures/records";
import { editKey, isPreselected, isSelectable, planImport, type Plan, type PlannedRow, type StoredRecord } from "./match";
import type { ImportSection } from "./sections";
import { buildTable } from "./table";
import type { RawCell } from "./values";

const TODAY = "2026-11-16";
const VIN_A = "1FUJGLDR5CSBK1234";
const VIN_B = "3AKJHHDR5NSAB5678";

/** The plan of a file with `headers` and `rows` (data rows start at row 2) of `section`. */
function plan(section: ImportSection, headers: string[], rows: RawCell[][], records: StoredRecord[], edits: Record<string, string> = {}): Plan {
  const built = buildTable({ rows: [headers, ...rows], marker: section });
  if (!built.ok) throw new Error(built.code);
  return planImport(built.table, records, TODAY, edits);
}

const row = (p: Plan, n: number): PlannedRow => p.rows.find((r) => r.rowNumber === n)!;
const labels = (p: Plan) => p.rows.map((r) => r.label);

describe("trucks", () => {
  const t1031 = truck({ unit_number: "1031", vin: null, make: "Volvo" });
  const t1032 = truck({ unit_number: "1032", vin: VIN_B, make: null });
  const records = [t1031, t1032];

  it("a new unit is New, with the form's defaults and checks", () => {
    const p = plan("trucks", ["Unit #", "Make", "Year", "Odometer"], [["1050", "Kenworth", 2022, "412,300"]], records);
    expect(row(p, 2)).toMatchObject({ label: "new", recordId: null, record: "1050" });
    expect(row(p, 2).values).toMatchObject({ unit_number: "1050", make: "Kenworth", year: 2022, odometer_mi: 412300, status: "active", ownership: "owned", external_vehicle_id: null });
  });

  it("a match with nothing new is Already there; the same values in another spelling count as the same", () => {
    const p = plan("trucks", ["Unit", "Make", "Year"], [["1031", "Volvo", "2020"]], records);
    expect(row(p, 2)).toMatchObject({ label: "same", recordId: t1031.id, changed: [], kept: [] });
  });

  it("a match only fills empty fields; a filled field that differs is kept and named", () => {
    const p = plan("trucks", ["Unit", "VIN", "Make", "Model"], [["1031", VIN_A.toLowerCase(), "Freightliner", "Cascadia"]], records);
    expect(row(p, 2)).toMatchObject({ label: "fill", recordId: t1031.id, changed: ["vin", "model"], kept: ["make"], expectedUpdatedAt: t1031.updated_at });
    expect(row(p, 2).values).toEqual({ vin: VIN_A, model: "Cascadia" });
  });

  it("matches the unit number without case, spaces or dashes, then the VIN", () => {
    const tDash = truck({ unit_number: "T-101" });
    expect(row(plan("trucks", ["Unit"], [["t 101"]], [tDash]), 2)).toMatchObject({ label: "same", recordId: tDash.id });
    const p = plan("trucks", ["VIN", "Make"], [[VIN_B, "Mack"]], records);
    expect(row(p, 2)).toMatchObject({ label: "fill", recordId: t1032.id, changed: ["make"] });
    expect(row(p, 2).values).toEqual({ make: "Mack" });
  });

  it("conflicts: keys of different trucks, several candidates, an archived match, a repeated key", () => {
    const gone = truck({ unit_number: "1099", archived_at: "2026-10-01T00:00:00+00:00" });
    const twin1 = truck({ unit_number: "T-200" });
    const twin2 = truck({ unit_number: "T200" });
    const p = plan(
      "trucks",
      ["Unit", "VIN"],
      [
        ["1031", VIN_B],
        ["1099", ""],
        ["t200", ""],
        ["2000", ""],
        ["2000", ""],
      ],
      [...records, gone, twin1, twin2],
    );
    expect(labels(p)).toEqual(["conflict", "conflict", "conflict", "conflict", "conflict"]);
    expect(row(p, 2).conflict).toEqual({ code: "keys_disagree", key: null });
    expect(row(p, 3).conflict).toEqual({ code: "archived", key: "unit number" });
    expect(row(p, 4).conflict).toEqual({ code: "several", key: "unit number" });
    expect(row(p, 5).conflict).toEqual({ code: "duplicate_in_file", key: "unit number" });
    expect(row(p, 6).conflict).toEqual({ code: "duplicate_in_file", key: "unit number" });
    expect(p.rows.every((r) => r.values === null && !isSelectable(r))).toBe(true);
  });

  it("two rows that find the same truck by different keys are both conflicts", () => {
    const p = plan("trucks", ["Unit", "VIN"], [["1032", ""], ["", VIN_B]], records);
    expect(p.rows.map((r) => r.conflict?.code)).toEqual(["same_record_in_file", "same_record_in_file"]);
  });

  it("cell errors use the form's codes; an edit in place fixes them", () => {
    const p = plan("trucks", ["Unit", "VIN", "Year", "Inspection expires"], [["1050", "NOT-A-VIN", "1900", "someday"]], records);
    expect(row(p, 2).label).toBe("error");
    expect(row(p, 2).errors).toEqual([{ field: "annual_inspection_expires_on", code: "invalid_date", value: "someday" }]);
    // Once the dates read, the form's own checks speak.
    const p2 = plan("trucks", ["Unit", "VIN", "Year", "Inspection expires"], [["1050", "NOT-A-VIN", "1900", "03/01/2027"]], records);
    expect(row(p2, 2).errors.map((e) => [e.field, e.code])).toEqual([
      ["vin", "invalid_vin"],
      ["year", "out_of_range"],
    ]);
    const fixed = plan("trucks", ["Unit", "VIN", "Year", "Inspection expires"], [["1050", "NOT-A-VIN", "1900", "someday"]], records, {
      [editKey(2, "vin")]: VIN_A,
      [editKey(2, "year")]: "2021",
      [editKey(2, "annual_inspection_expires_on")]: "2027-03-01",
    });
    expect(row(fixed, 2)).toMatchObject({ label: "new", errors: [] });
    expect(row(fixed, 2).values).toMatchObject({ vin: VIN_A, year: 2021, annual_inspection_expires_on: "2027-03-01" });
  });

  it("a Record ID of a live truck updates: filled cells replace, empty cells erase nothing", () => {
    const p = plan("trucks", ["Record ID", "Unit", "Make", "Model"], [[t1031.id, "1031", "Kenworth", ""]], records);
    expect(row(p, 2)).toMatchObject({ label: "update", recordId: t1031.id, changed: ["make"], kept: [] });
    expect(row(p, 2).values).toEqual({ make: "Kenworth" });
  });

  it("a Record ID may rename the unit, unless another truck has that number", () => {
    expect(row(plan("trucks", ["Record ID", "Unit"], [[t1031.id, "1031A"]], records), 2)).toMatchObject({ label: "update", changed: ["unit_number"] });
    expect(row(plan("trucks", ["Record ID", "Unit"], [[t1031.id, "1032"]], records), 2).conflict).toEqual({ code: "key_taken", key: "unit number" });
  });

  it("an unknown Record ID is dropped and the row matched by its keys; an archived one is a conflict", () => {
    const p = plan("trucks", ["Record ID", "Unit", "Model"], [["00000000-0000-4000-8000-999999999999", "1031", "VNL"], ["garbage", "1077", ""]], records);
    expect(row(p, 2)).toMatchObject({ label: "fill", unknownId: true, recordId: t1031.id });
    expect(row(p, 3)).toMatchObject({ label: "new", unknownId: true });
    const gone = truck({ unit_number: "1099", archived_at: "2026-10-01T00:00:00+00:00" });
    expect(row(plan("trucks", ["Record ID", "Unit"], [[gone.id, "1099"]], [gone]), 2).conflict).toEqual({ code: "archived_id", key: null });
  });

  it("counts the labels and the live trucks the file does not name", () => {
    const p = plan("trucks", ["Unit"], [["1031"], ["1050"]], [...records, truck({ unit_number: "1060" }), truck({ unit_number: "1061", archived_at: "2026-01-01T00:00:00Z" })]);
    expect(p.counts).toEqual({ new: 1, same: 1, fill: 0, update: 0, conflict: 0, error: 0 });
    expect(p.untouched).toBe(2);
  });

  it("New, Will fill and Will update are chosen at first; Already there may be chosen; Conflict and Error may not", () => {
    for (const [label, sel, pre] of [
      ["new", true, true],
      ["fill", true, true],
      ["update", true, true],
      ["same", true, false],
      ["conflict", false, false],
      ["error", false, false],
    ] as const) {
      expect([label, isSelectable({ label }), isPreselected({ label })]).toEqual([label, sel, pre]);
    }
  });
});

describe("trailers", () => {
  it("a new trailer takes the type by its label and the form's default type when empty", () => {
    const p = plan("trailers", ["Trailer #", "Type", "Length"], [["T-900", "Reefer", "53"], ["T-901", "", ""]], [trailer()]);
    expect(row(p, 2).values).toMatchObject({ unit_number: "T-900", equipment_type: "reefer", length_ft: 53, status: "active", ownership: "owned" });
    expect(row(p, 3).values).toMatchObject({ unit_number: "T-901", equipment_type: "dry_van" });
  });

  it("fills an empty plate of a matched trailer and keeps its type", () => {
    const t = trailer({ unit_number: "T-501", equipment_type: "dry_van", plate_number: null });
    const p = plan("trailers", ["Unit", "Type", "Plate", "Plate state"], [["T-501", "Flatbed", "ab 1234", "Indiana"]], [t]);
    expect(row(p, 2)).toMatchObject({ label: "fill", changed: ["plate_number", "plate_state"], kept: ["equipment_type"] });
    expect(row(p, 2).values).toEqual({ plate_number: "AB 1234", plate_state: "IN" });
  });
});

describe("drivers", () => {
  const ray = driver({ driver_number: "D-104", first_name: "Ray", last_name: "Okafor", cdl_number: "K1234567", cdl_state: "IL" });
  const records = [ray];

  it("matches by driver number, then CDL number and state, then the full name in any order", () => {
    expect(row(plan("drivers", ["Driver #", "First name", "Last name", "Phone"], [["d104", "Ray", "Okafor", "312-555-0143"]], records), 2)).toMatchObject({ label: "fill", recordId: ray.id, changed: ["phone"] });
    expect(row(plan("drivers", ["CDL #", "CDL state", "Email"], [["k1234567", "il", "ray@example.com"]], records), 2)).toMatchObject({ label: "fill", recordId: ray.id, changed: ["email"] });
    const byName = plan("drivers", ["First name", "Last name", "Home city"], [["Okafor", "Ray", "Joliet"]], records);
    expect(row(byName, 2)).toMatchObject({ label: "fill", recordId: ray.id, changed: ["home_city"], kept: ["first_name", "last_name"] });
  });

  it("a name two drivers share is a conflict; the name is asked only when number and CDL found nobody", () => {
    const twin = driver({ driver_number: "D-200", first_name: "Ray", last_name: "Okafor" });
    expect(row(plan("drivers", ["First name", "Last name"], [["Ray", "Okafor"]], [ray, twin]), 2).conflict).toEqual({ code: "several", key: "name" });
    // The design's order: number, then CDL and state, then the name. An unknown number with the one Ray Okafor is that driver; his number is kept.
    expect(row(plan("drivers", ["Driver #", "First name", "Last name"], [["D-300", "Ray", "Okafor"]], [ray]), 2)).toMatchObject({ label: "same", recordId: ray.id, kept: ["driver_number"] });
    // The number found a driver: the name is not asked, even if another driver has it.
    const sam = driver({ driver_number: "D-105", first_name: "Sam", last_name: "Ito" });
    expect(row(plan("drivers", ["Driver #", "First name", "Last name"], [["D-105", "Ray", "Okafor"]], [ray, sam]), 2)).toMatchObject({ label: "same", recordId: sam.id, kept: ["first_name", "last_name"] });
  });

  it("a number and a CDL of two different drivers is a conflict", () => {
    const sam = driver({ driver_number: "D-105", first_name: "Sam", last_name: "Ito", cdl_number: "S7654321", cdl_state: "IN" });
    expect(row(plan("drivers", ["Driver #", "CDL #", "CDL state"], [["D-104", "S7654321", "IN"]], [ray, sam]), 2).conflict?.code).toBe("keys_disagree");
  });

  it("a new driver needs the form's fields, is Pre-hire and a company driver unless said", () => {
    const p = plan("drivers", ["Driver #", "First name", "Last name", "Type", "Hired"], [["D-300", "Lena", "", "", ""], ["D-301", "Lena", "Park", "Owner-operator", "1/15/2026"]], records);
    expect(row(p, 2).errors).toEqual([{ field: "last_name", code: "required", value: "" }]);
    expect(row(p, 3).values).toMatchObject({ driver_number: "D-301", status: "pre_hire", driver_type: "owner_operator", hired_on: "2026-01-15", team_id: null });
  });

  it("an update runs the form's cross-field rules on the record as it would be", () => {
    const gone = driver({ driver_number: "D-150", status: "terminated", hired_on: "2024-02-01", terminated_on: "2025-01-10" });
    const p = plan("drivers", ["Record ID", "Hired"], [[gone.id, "2025-06-01"]], [gone]);
    expect(row(p, 2).errors).toEqual([{ field: "terminated_on", code: "before_hire", value: "2025-01-10" }]);
  });
});

describe("customers", () => {
  const prairie = customer({ name: "Prairie Freight Brokers", mc_number: "12345", dot_number: "2213456", billing_email: null });
  const records = [prairie];

  it("matches MC numbers whatever their spelling and leading zeros, then DOT, then the name", () => {
    expect(row(plan("customers", ["Customer", "MC #", "Billing email"], [["Prairie Freight", "MC-012345", "ap@example.com"]], records), 2)).toMatchObject({
      label: "fill",
      recordId: prairie.id,
      changed: ["billing_email"],
      kept: ["name"],
    });
    expect(row(plan("customers", ["Name", "USDOT"], [["Other name", "USDOT 2213456"]], records), 2)).toMatchObject({ label: "same", recordId: prairie.id, kept: ["name"] });
    expect(row(plan("customers", ["Name", "City"], [["prairie freight  brokers", "Peoria"]], records), 2)).toMatchObject({ label: "fill", changed: ["city"] });
  });

  it("an MC and a DOT of different customers is a conflict; a new one gets Net 30", () => {
    const other = customer({ name: "Lakeview Logistics", mc_number: "777777", dot_number: "1000001" });
    expect(row(plan("customers", ["Name", "MC", "DOT"], [["X", "12345", "1000001"]], [prairie, other]), 2).conflict?.code).toBe("keys_disagree");
    const p = plan("customers", ["Name", "MC", "Terms"], [["Northline Shippers", "MC 555", ""]], records);
    expect(row(p, 2).values).toMatchObject({ name: "Northline Shippers", mc_number: "555", payment_terms_days: 30, status: "active" });
  });

  it("an MC number the form refuses is a cell error", () => {
    expect(row(plan("customers", ["Name", "MC"], [["Bad Docket Co", "MC-12AB"]], records), 2).errors).toEqual([{ field: "mc_number", code: "invalid", value: "MC-12AB" }]);
  });
});

describe("places", () => {
  const dc = place({ name: "Lakeside Cold Storage", address_line1: "400 Example Rd", zip: "60431", lat: null, lng: null, tags: [] });

  it("matches name and ZIP, then address and ZIP; fills coordinates and tags", () => {
    const p = plan("places", ["Facility", "Address", "City", "State", "ZIP", "Lat", "Lng", "Tags"], [["LAKESIDE COLD STORAGE", "400 Example Rd", "Joliet", "IL", "60431-1234", "41.52", "-88.08", "Dock 4; Night"]], [dc]);
    expect(row(p, 2)).toMatchObject({ label: "fill", changed: ["lat", "lng", "tags"] });
    expect(row(p, 2).values).toEqual({ lat: 41.52, lng: -88.08, tags: ["dock 4", "night"] });
    const byAddress = plan("places", ["Name", "Address", "City", "State", "ZIP", "Notes"], [["Lakeside DC", "400 example rd", "Joliet", "IL", "60431", "Gate B"]], [dc]);
    expect(row(byAddress, 2)).toMatchObject({ label: "fill", recordId: dc.id, kept: ["name"], changed: ["notes"] });
  });

  it("a new place takes its zone from the state unless the file names one, and Yes for banned", () => {
    const p = plan(
      "places",
      ["Name", "Address", "City", "State", "ZIP", "Time zone", "Banned"],
      [
        ["Desert Yard", "1 Sample Way", "Phoenix", "AZ", "85001", "", "Yes"],
        ["Hill Depot", "2 Sample Way", "Boise", "ID", "83702", "Pacific", ""],
      ],
      [dc],
    );
    expect(row(p, 2).values).toMatchObject({ timezone: "America/Phoenix", is_banned: true, geofence_radius_m: 500, overnight_parking: "unknown" });
    expect(row(p, 3).values).toMatchObject({ timezone: "America/Los_Angeles", is_banned: false });
  });

  it("one coordinate without the other is the form's error", () => {
    const p = plan("places", ["Name", "Address", "City", "State", "ZIP", "Lat"], [["Solo", "3 Sample Way", "Gary", "IN", "46402", "41.6"]], [dc]);
    expect(row(p, 2).errors).toEqual([{ field: "lng", code: "coordinates_incomplete", value: "" }]);
  });
});
