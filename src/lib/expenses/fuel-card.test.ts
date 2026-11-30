import { describe, expect, it } from "vitest";
import { parseCsv } from "@/lib/imports/csv";
import { groupOpenLines, matchTrucks, parseFleetOneReport, reportDay, toCents, unitKey, type FuelCardLine } from "./fuel-card";

// A made-up report in the Fleet One layout (trailing comma included).
const REPORT = [
  "Card #,Tran Date,Invoice,Unit,Driver Name,Odometer,Location Name,City,State/ Prov,Fees,Item,Unit Price,Qty,Amt,DB,Currency,",
  "00101,2026-11-20,5550001,007,Test Driver One,0,TEST STOP 12,SPRINGFIELD,MO,0.0,ULSD,4.500,100.00,450.00,Y,USD/Gallons,",
  "00101,2026-11-20,5550001,007,Test Driver One,0,TEST STOP 12,SPRINGFIELD,MO,0.0,DEFD,4.000,5.50,22.00,Y,USD/Gallons,",
  "00102,2026-11-21,5550002,88,Test Driver Two,412345.6,TEST STOP 40,AMARILLO,TX,0.5,ULSD,4.250,80.25,341.06,N,USD/Gallons,",
  "00102,2026-11-21,5550003,88,Test Driver Two,0,TEST STOP 40,AMARILLO,TX,0.0,SNCK,2.000,1.00,2.00,Y,USD/Gallons,",
  "00102,2026-11-21,5550004,88,Test Driver Two,0,TEST STOP 40,AMARILLO,TX,0.0,ULSD,4.250,10.00,-42.50,Y,USD/Gallons,",
  "00103,2026-12-02,5550005,88,Test Driver Two,0,TEST STOP 41,AMARILLO,TX,0.0,ULSD,4.250,10.00,42.50,Y,USD/Gallons,",
  "00101,2026-11-20,5550001,007,Test Driver One,0,TEST STOP 12,SPRINGFIELD,MO,0.0,ULSD,4.500,100.00,450.00,Y,USD/Gallons,",
  ",,,,,,,,,,,,,,,,",
].join("\r\n");

const TODAY = "2026-11-30";
const parse = (text: string) => parseFleetOneReport(parseCsv(text), TODAY);

describe("parseFleetOneReport", () => {
  it("reads fuel and DEF lines, keyed by invoice and item", () => {
    const r = parse(REPORT);
    if (!r.ok) throw new Error(r.error);
    expect(r.lines.map((l) => l.external_ref)).toEqual(["5550001:ULSD", "5550001:DEFD", "5550002:ULSD"]);
    expect(r.lines[0]).toMatchObject({ occurred_on: "2026-11-20", kind: "fuel", unit_label: "007", gallons: 100, amount_cents: 45000, fee_cents: 0, odometer_mi: null, state: "MO", vendor: "TEST STOP 12", card_ref: "00101" });
    expect(r.lines[1]).toMatchObject({ kind: "def", gallons: 5.5, amount_cents: 2200 });
  });

  it("adds the fee to the amount and keeps the odometer when given", () => {
    const r = parse(REPORT);
    if (!r.ok) throw new Error(r.error);
    expect(r.lines[2]).toMatchObject({ amount_cents: 34156, fee_cents: 50, odometer_mi: 412345.6 });
  });

  it("skips other items, credits, future days and repeated keys with a reason", () => {
    const r = parse(REPORT);
    if (!r.ok) throw new Error(r.error);
    expect(r.skipped).toEqual([
      { row: 5, reason: "Item SNCK is not fuel or DEF" },
      { row: 6, reason: "A credit or a zero amount" },
      { row: 7, reason: "The date is after today" },
      { row: 8, reason: "Invoice 5550001 ULSD is twice in the file" },
    ]);
  });

  it("refuses a file without the report's columns, and an empty one", () => {
    expect(parse("Unit,Date,Amount\n1,2026-11-01,10")).toEqual({ ok: false, error: "fuel_file_not_report" });
    expect(parse("")).toEqual({ ok: false, error: "fuel_file_empty" });
    expect(parse(REPORT.split("\r\n")[0])).toEqual({ ok: false, error: "fuel_file_empty" });
  });
});

describe("cells", () => {
  it("reads amounts exactly", () => {
    expect(toCents("651.68")).toBe(65168);
    expect(toCents("0.5")).toBe(50);
    expect(toCents("1,234.5")).toBe(123450);
    expect(toCents("-3.10")).toBe(-310);
    expect(toCents("1.234")).toBeNull();
    expect(toCents("")).toBeNull();
  });
  it("reads both day formats and refuses a day that does not exist", () => {
    expect(reportDay("2026-11-23")).toBe("2026-11-23");
    expect(reportDay("11/3/2026")).toBe("2026-11-03");
    expect(reportDay("2026-02-30")).toBeNull();
    expect(reportDay("yesterday")).toBeNull();
  });
});

describe("matchTrucks", () => {
  const line = (unit_label: string): FuelCardLine => ({
    external_ref: `1:${unit_label}`,
    occurred_on: TODAY,
    kind: "fuel",
    unit_label,
    card_ref: null,
    driver_name: null,
    vendor: null,
    city: null,
    state: null,
    gallons: 1,
    amount_cents: 100,
    fee_cents: 0,
    odometer_mi: null,
    truck_id: null,
  });

  it("ignores leading zeros and case", () => {
    expect(unitKey(" 024 ")).toBe("24");
    expect(unitKey("0")).toBe("0");
    expect(unitKey("t-07")).toBe("T-07");
    const out = matchTrucks([line("007"), line("T-07"), line("99"), line("")], [
      { id: "a", unit_number: "7" },
      { id: "b", unit_number: "T-07" },
    ]);
    expect(out.map((l) => l.truck_id)).toEqual(["a", "b", null, null]);
  });

  it("leaves a line open when two trucks share its key", () => {
    const out = matchTrucks([line("07")], [
      { id: "a", unit_number: "7" },
      { id: "b", unit_number: "007" },
    ]);
    expect(out[0].truck_id).toBeNull();
  });
});

describe("groupOpenLines", () => {
  it("groups by unit with totals and the days covered", () => {
    const g = groupOpenLines([
      { unit_label: "88", occurred_on: "2026-11-21", gallons: "80.250", amount_cents: 34156 },
      { unit_label: "12", occurred_on: "2026-11-02", gallons: 5, amount_cents: 2200 },
      { unit_label: "88", occurred_on: "2026-11-19", gallons: 10, amount_cents: 4250 },
    ]);
    expect(g.map((x) => [x.unit_label, x.lines.length, x.gallons, x.amount_cents, x.first, x.last])).toEqual([
      ["12", 1, 5, 2200, "2026-11-02", "2026-11-02"],
      ["88", 2, 90.25, 38406, "2026-11-19", "2026-11-21"],
    ]);
  });
});
