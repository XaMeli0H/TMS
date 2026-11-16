import { headerKey, SECTION_DEFS } from "./fields";
import { buildTable, detectSection, fieldOfHeader, mapColumns, MAX_ROWS, sectionScores } from "./table";
import type { RawCell } from "./values";

const TRUCKS = SECTION_DEFS.trucks;

describe("header names", () => {
  it("reads '#' and 'no.' as number and ignores case, spaces and punctuation", () => {
    expect(headerKey("Unit #")).toBe("unitnumber");
    expect(headerKey("Unit No.")).toBe("unitnumber");
    expect(headerKey("  unit_number ")).toBe("unitnumber");
  });

  it("knows the visible label, the technical key and the synonyms", () => {
    for (const h of ["Unit number", "unit_number", "Unit", "Unit #", "Truck number", "TRUCK #", "Tractor"]) expect(fieldOfHeader(TRUCKS, h), h).toBe("unit_number");
    expect(fieldOfHeader(TRUCKS, "Mileage")).toBe("odometer_mi");
    expect(fieldOfHeader(TRUCKS, "Record ID")).toBe("record_id");
    expect(fieldOfHeader(TRUCKS, "record_id")).toBe("record_id");
    expect(fieldOfHeader(TRUCKS, "Favorite color")).toBeNull();
    expect(fieldOfHeader(TRUCKS, "")).toBeNull();
    // Not imported on purpose: status and the telematics link have no column.
    expect(fieldOfHeader(TRUCKS, "Status")).toBeNull();
    expect(fieldOfHeader(TRUCKS, "external_vehicle_id")).toBeNull();
    expect(fieldOfHeader(SECTION_DEFS.drivers, "Team")).toBeNull();
    expect(fieldOfHeader(SECTION_DEFS.drivers, "terminated_on")).toBeNull();
  });

  it("maps a field once, by its first column", () => {
    expect(mapColumns(TRUCKS, ["Unit", "Truck #", "VIN", "Notes"])).toEqual(["unit_number", null, "vin", "notes"]);
  });
});

describe("detectSection", () => {
  it("names each section from typical headers", () => {
    expect(detectSection(["Truck #", "VIN", "Make", "Model", "Odometer"])).toBe("trucks");
    expect(detectSection(["Trailer #", "Type", "Length", "Plate"])).toBe("trailers");
    expect(detectSection(["Driver #", "First name", "Last name", "CDL #", "Phone"])).toBe("drivers");
    expect(detectSection(["Customer", "MC #", "Billing email", "Terms"])).toBe("customers");
    expect(detectSection(["Facility", "Address", "City", "State", "ZIP", "Lat", "Lng"])).toBe("places");
  });

  it("needs two known columns and every needed one, and no tie", () => {
    expect(detectSection(["Unit"])).toBeNull();
    // Unit, VIN and Make fit trucks and trailers alike: the person chooses.
    expect(detectSection(["Unit", "VIN", "Make"])).toBeNull();
    // Driver columns without the driver number.
    expect(detectSection(["First name", "Last name", "Phone"])).toBeNull();
    expect(detectSection(["Foo", "Bar"])).toBeNull();
    expect(sectionScores(["Unit", "VIN", "Make"]).filter((s) => s.complete).map((s) => s.section)).toEqual(["trucks", "trailers"]);
  });
});

const grid = (rows: RawCell[][], marker: "trucks" | null = null) => ({ rows, marker });

describe("buildTable", () => {
  it("uses the marker over the headers and the person's choice", () => {
    const r = buildTable(grid([["Unit", "VIN"], ["1031", ""]], "trucks"), "trailers");
    expect(r.ok && r.table.section).toBe("trucks");
    expect(r.ok && r.table.by).toBe("marker");
  });

  it("uses the person's choice for a file the headers cannot name", () => {
    const g = grid([["Unit", "VIN", "Make", "Color"], ["T-1", "", "Wabash", "red"]]);
    expect(buildTable(g)).toEqual({ ok: false, code: "import_section_unknown", headers: ["Unit", "VIN", "Make", "Color"] });
    const r = buildTable(g, "trailers");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.table).toMatchObject({ section: "trailers", by: "choice", fields: ["unit_number", "vin", "make"], ignored: ["Color"] });
    expect(r.table.rows).toEqual([{ rowNumber: 2, recordId: null, cells: { unit_number: "T-1", vin: "", make: "Wabash" } }]);
  });

  it("reads the downloaded layout: hidden key row, Record ID column, prepared empty rows skipped", () => {
    const g = grid(
      [
        ["Record ID", "Unit number", "VIN", "Make"],
        ["record_id", "unit_number", "vin", "make"],
        ["00000000-0000-4000-8000-000000000001", "1031", "", "Volvo"],
        ["", null, null, null],
        ["", "1032", "", ""],
      ],
      "trucks",
    );
    const r = buildTable(g);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.table.rows.map((x) => [x.rowNumber, x.recordId, x.cells.unit_number])).toEqual([
      [3, "00000000-0000-4000-8000-000000000001", "1031"],
      [5, null, "1032"],
    ]);
  });

  it("reads a CSV saved from a downloaded file by its key row", () => {
    const r = buildTable(grid([["Some label", "Other"], ["unit_number", "odometer_mi"], ["1031", "412300"]]));
    expect(r.ok && r.table.section).toBe("trucks");
    expect(r.ok && r.table.rows[0].cells).toEqual({ unit_number: "1031", odometer_mi: "412300" });
  });

  it("refuses an empty file and more than 5,000 rows", () => {
    expect(buildTable(grid([]))).toEqual({ ok: false, code: "import_empty" });
    expect(buildTable(grid([["", ""]]))).toEqual({ ok: false, code: "import_empty" });
    // Headers and nothing under them: no rows, not an all-zero preview.
    expect(buildTable(grid([["Unit", "Model"]]))).toEqual({ ok: false, code: "import_no_rows" });
    expect(buildTable(grid([["Unit", "Model"], ["", ""], [" ", ""]]))).toEqual({ ok: false, code: "import_no_rows" });
    const many = [["Unit", "Model"], ...Array.from({ length: MAX_ROWS + 1 }, (_, i) => [`U${i}`, "X"])];
    expect(buildTable(grid(many))).toEqual({ ok: false, code: "import_too_many_rows" });
    expect(buildTable(grid(many.slice(0, MAX_ROWS + 1))).ok).toBe(true);
  });
});
