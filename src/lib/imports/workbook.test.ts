import ExcelJS from "exceljs";
import { customer, driver, place, trailer, truck } from "./fixtures/records";
import { planImport, type StoredRecord } from "./match";
import { HISTORY_FIELDS } from "./history-fields";
import { MASTER_SECTIONS, type MasterSection } from "./sections";
import { buildTable, MARKER_SHEET, MAX_ROWS } from "./table";
import { buildSectionWorkbook, EMPTY_ROWS, rawCellOf, readImportFile } from "./workbook";

// The downloaded file and the reader (Phase 12): what we write reads back as
// "Already there" for every record (the template round trip), and the file has
// the layout the design asks for. Workbooks are built here, never committed.

const TODAY = "2026-11-16";

const RECORDS: Record<MasterSection, StoredRecord[]> = {
  trucks: [
    truck({ unit_number: "0042", vin: "1FUJGLDR5CSBK1234", make: "Freightliner", model: "Cascadia", year: 2021, plate_number: "P 1234", plate_state: "IL", ownership: "operating_lease", vendor: "Example Leasing", odometer_mi: 412300.5, annual_inspection_expires_on: "2027-03-15", registration_expires_on: "2027-01-31", notes: "=SUM(A1) is text" }),
    truck({ unit_number: "1031", make: null, year: null }),
  ],
  trailers: [trailer({ unit_number: "T-501", equipment_type: "reefer", vin: "1JJV532D5KL123456", length_ft: 53, plate_state: "IN" }), trailer({ unit_number: "T-502", make: null })],
  drivers: [
    driver({ driver_number: "D-104", phone: "+13125550143", email: "ray@example.com", cdl_number: "K1234567", cdl_state: "IL", cdl_expires_on: "2028-05-01", medical_card_expires_on: "2027-02-01", home_city: "Joliet", home_state: "IL", driver_type: "owner_operator" }),
    driver({ driver_number: "D-105", first_name: "Sam", last_name: "Ito", hired_on: null, status: "pre_hire" }),
  ],
  customers: [
    customer({ name: "Prairie Freight Brokers", mc_number: "012345", dot_number: "2213456", phone: "+16305550100", billing_email: "ap@example.com", address_line1: "1 Example Plaza", city: "Naperville", state: "IL", zip: "06040", payment_terms_days: 0 }),
    customer({ name: "Northline Shippers", mc_number: null, payment_terms_days: 45 }),
  ],
  places: [
    place({ name: "Lakeside Cold Storage", zip: "02134", lat: 41.52, lng: -88.08, timezone: "America/New_York", is_banned: true, overnight_parking: "yes", tags: ["dock 4", "night"], geofence_radius_m: 750 }),
    place({ name: "Desert Yard", address_line1: "1 Sample Way", city: "Phoenix", state: "AZ", zip: null, timezone: "America/Phoenix" }),
  ],
};

async function roundTrip(section: MasterSection) {
  const bytes = new Uint8Array(await buildSectionWorkbook(section, RECORDS[section]));
  const read = await readImportFile("xlsx", bytes);
  if (!read.ok) throw new Error(read.code);
  const built = buildTable(read.grid);
  if (!built.ok) throw new Error(built.code);
  return { bytes, grid: read.grid, table: built.table, plan: planImport(built.table, RECORDS[section], TODAY) };
}

describe("the downloaded file reads back as Already there", () => {
  for (const section of MASTER_SECTIONS) {
    it(section, async () => {
      const { table, plan } = await roundTrip(section);
      expect(table.by).toBe("marker");
      expect(table.section).toBe(section);
      expect(table.ignored).toEqual([]);
      expect(plan.rows.map((r) => [r.record, r.label, r.errors, r.kept])).toEqual(RECORDS[section].map(() => [expect.any(String), "same", [], []]));
      expect(plan.rows.map((r) => r.recordId)).toEqual(RECORDS[section].map((r) => r.id));
      expect(plan.untouched).toBe(0);
    });
  }
});

describe("the load history file", () => {
  it("is a blank file of the history columns with its marker: the upload knows the section without a choice", async () => {
    const read = await readImportFile("xlsx", new Uint8Array(await buildSectionWorkbook("loads", [])));
    if (!read.ok) throw new Error(read.code);
    expect(read.grid.marker).toBe("loads");
    expect(read.grid.rows[0].slice(1)).toEqual(HISTORY_FIELDS.map((f) => f.label));
    expect(buildTable(read.grid)).toEqual({ ok: false, code: "import_no_rows" });
  });
});

describe("the file's layout", () => {
  it("has visible headers, a hidden key row and Record ID column, formats, lists, prepared rows and a hidden marker", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await buildSectionWorkbook("trucks", RECORDS.trucks)) as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const ws = wb.getWorksheet("Trucks")!;
    expect(ws.getCell(1, 1).value).toBe("Record ID");
    expect(ws.getCell(1, 2).value).toBe("Unit number");
    expect(ws.getCell(2, 2).value).toBe("unit_number");
    expect(ws.getRow(2).hidden).toBe(true);
    expect(ws.getColumn(1).hidden).toBe(true);
    expect(ws.getCell(3, 2).value).toBe("0042");
    expect(ws.getCell(3, 2).numFmt).toBe("@");
    const lastPrepared = 2 + RECORDS.trucks.length + EMPTY_ROWS;
    const ownershipCol = 2 + ["unit_number", "vin", "make", "model", "year", "plate_number", "plate_state", "ownership"].indexOf("ownership");
    expect(ws.getCell(lastPrepared, ownershipCol).dataValidation).toMatchObject({ type: "list", formulae: ['"Owned,Financed,Operating lease,Trip lease,Owner-operator"'] });
    expect(ws.getCell(3, ownershipCol).value).toBe("Operating lease");
    const marker = wb.getWorksheet(MARKER_SHEET)!;
    expect(marker.state).toBe("veryHidden");
    expect(marker.getCell(2, 2).value).toBe("trucks");
    // Formula-looking text stays text: nothing is evaluated.
    const notesCol = ws.getRow(1).values as unknown[];
    expect(ws.getCell(3, notesCol.indexOf("Notes")).value).toBe("=SUM(A1) is text");
  });

  it("an empty section still gives headers and prepared rows; uploaded as it is, it has no rows", async () => {
    const read = await readImportFile("xlsx", new Uint8Array(await buildSectionWorkbook("drivers", [])));
    if (!read.ok) throw new Error(read.code);
    expect(read.grid.rows[0]).toContain("Driver number");
    expect(read.grid.rows.length).toBeGreaterThanOrEqual(2 + EMPTY_ROWS);
    expect(buildTable(read.grid)).toEqual({ ok: false, code: "import_no_rows" });
  });
});

describe("reading files", () => {
  it("takes a formula's saved result, rich text and links as text, errors as errors", () => {
    expect(rawCellOf({ formula: "A1&B1", result: "1031" })).toBe("1031");
    expect(rawCellOf({ sharedFormula: "C2", result: 7 })).toBe(7);
    expect(rawCellOf({ formula: "1/0", result: { error: "#DIV/0!" } })).toEqual({ error: "#DIV/0!" });
    expect(rawCellOf({ richText: [{ text: "Volvo " }, { text: "VNL" }] })).toBe("Volvo VNL");
    expect(rawCellOf({ text: "ray@example.com", hyperlink: "mailto:ray@example.com" })).toBe("ray@example.com");
    expect(rawCellOf(undefined)).toBeNull();
  });

  it("FL-5: a formula without a saved result stays a formula, and its row says so", async () => {
    expect(rawCellOf({ formula: "B2*2" })).toEqual({ formula: "B2*2" });
    expect(rawCellOf({ sharedFormula: "C2", result: undefined })).toEqual({ formula: "C2" });
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Trucks");
    ws.addRow(["Unit number", "Make"]);
    ws.addRow(["1031", ""]);
    ws.getCell("B2").value = { formula: "UPPER(\"volvo\")" } as ExcelJS.CellFormulaValue;
    const read = await readImportFile("xlsx", new Uint8Array(await wb.xlsx.writeBuffer()));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const built = buildTable(read.grid, "trucks");
    const plan = built.ok ? planImport(built.table, [], TODAY) : null;
    expect(plan?.rows[0]).toMatchObject({ label: "error", errors: [{ field: "make", code: "import_formula_no_value" }] });
  });

  it("FL-7: a 0-byte file is empty", async () => {
    expect(await readImportFile("csv", new Uint8Array())).toEqual({ ok: false, code: "import_file_empty" });
    expect(await readImportFile("xlsx", new Uint8Array())).toEqual({ ok: false, code: "import_file_empty" });
  });

  it("reads a workbook someone made by hand: first sheet, no marker, formulas not evaluated", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("My trucks");
    ws.addRow(["Truck #", "VIN", "Odometer", "Inspection due"]);
    ws.addRow([1031, "1FUJGLDR5CSBK1234", 412300, new Date(Date.UTC(2027, 2, 15))]);
    ws.getCell("A3").value = { formula: "A2+1", result: 1032 };
    const read = await readImportFile("xlsx", new Uint8Array(await wb.xlsx.writeBuffer()));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.grid.marker).toBeNull();
    const built = buildTable(read.grid);
    expect(built.ok && built.table.section).toBe("trucks");
    const plan = built.ok ? planImport(built.table, [], TODAY) : null;
    expect(plan?.rows.map((r) => [r.label, r.values?.unit_number, r.values?.annual_inspection_expires_on ?? null])).toEqual([
      ["new", "1031", "2027-03-15"],
      ["new", "1032", null],
    ]);
  });

  it("checks the bytes, not only the name", async () => {
    const csv = new TextEncoder().encode("Unit,Make\n1031,Volvo\n");
    expect(await readImportFile("xlsx", csv)).toEqual({ ok: false, code: "import_file_unreadable" });
    const xlsx = new Uint8Array(await buildSectionWorkbook("trucks", []));
    expect(await readImportFile("csv", xlsx)).toEqual({ ok: false, code: "import_file_unreadable" });
    expect(await readImportFile("xlsx", new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]))).toEqual({ ok: false, code: "import_file_unreadable" });
    const read = await readImportFile("csv", csv);
    expect(read.ok && read.grid.rows).toEqual([
      ["Unit", "Make"],
      ["1031", "Volvo"],
    ]);
  });

  it("refuses a workbook whose zip declares a huge entry before exceljs unzips it", async () => {
    const xlsx = new Uint8Array(await buildSectionWorkbook("trucks", []));
    // The first central directory header's uncompressed size, raised to 1 GB.
    const view = new DataView(xlsx.buffer, xlsx.byteOffset, xlsx.byteLength);
    let cdh = -1;
    for (let i = 0; i + 4 <= xlsx.length; i++) {
      if (view.getUint32(i, true) === 0x02014b50) {
        cdh = i;
        break;
      }
    }
    expect(cdh).toBeGreaterThan(0);
    view.setUint32(cdh + 24, 1024 * 1024 * 1024, true);
    expect(await readImportFile("xlsx", xlsx)).toEqual({ ok: false, code: "import_file_unreadable" });
  });

  it("refuses a sheet whose last row is far below the limit's end even when few rows hold values", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Trucks");
    ws.addRow(["Unit number", "VIN"]);
    ws.getCell(MAX_ROWS + 2 + EMPTY_ROWS + 1001, 1).value = "far away";
    expect(ws.actualRowCount).toBe(2);
    expect(await readImportFile("xlsx", new Uint8Array(await wb.xlsx.writeBuffer()))).toEqual({ ok: false, code: "import_too_many_rows" });
  });
});
