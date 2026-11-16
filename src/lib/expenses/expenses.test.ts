import { errorMessage } from "@/lib/errors/messages";
import { CSV_BOM } from "@/lib/grid/csv";
import { expenseTotals, formatGallons, gallonsToThousandths, pricePerGallonCents, sumsByKind, totalsLine } from "./calc";
import { expensesCsv, type ExpenseCsvRow } from "./csv";
import { expenseErrorCode } from "./db-errors";
import { parseExpense, parseTenths, parseThousandths } from "./form";
import { expenseDialogHref, expensesExportHref, expensesHref, parseExpensesPanel, parseExpensesState, truckExpensesHref } from "./screen";

const TODAY = "2026-11-16";
/** The test rows carry no commas or quotes: a plain split reads them. */
const parseCsv = (text: string) => text.replace(CSV_BOM, "").split("\r\n").filter((l) => l !== "").map((l) => l.split(","));
const TRUCK = "11111111-1111-4111-8111-111111111111";
const DRIVER = "22222222-2222-4222-8222-222222222222";
const base = { kind: "fuel", occurred_on: "2026-11-14", truck_id: TRUCK, amount: "412.35", gallons: "118.250" };

describe("the expense form", () => {
  it("reads a fuel purchase: cents, gallons, the state in capitals, empty optional fields as null", () => {
    const r = parseExpense({ ...base, state: "il", vendor: " Pilot #312 ", driver_id: DRIVER.toUpperCase(), odometer_mi: "412,300.5", load_number: "2611-00012" }, TODAY);
    expect(r).toEqual({
      ok: true,
      value: {
        fields: { kind: "fuel", occurred_on: "2026-11-14", truck_id: TRUCK, driver_id: DRIVER, amount_cents: 41235, gallons: 118.25, state: "IL", vendor: "Pilot #312", odometer_mi: 412300.5, notes: null },
        loadNumber: "2611-00012",
      },
    });
  });

  it("gallons: required for fuel, allowed for DEF, refused for the rest", () => {
    expect(parseExpense({ ...base, gallons: "" }, TODAY)).toEqual({ ok: false, fieldErrors: { gallons: "gallons_required" } });
    expect(parseExpense({ ...base, kind: "def", gallons: "" }, TODAY).ok).toBe(true);
    expect(parseExpense({ ...base, kind: "def", gallons: "5" }, TODAY).ok).toBe(true);
    expect(parseExpense({ ...base, kind: "toll", gallons: "5" }, TODAY)).toEqual({ ok: false, fieldErrors: { gallons: "gallons_not_allowed" } });
    expect(parseExpense({ ...base, kind: "toll", gallons: "" }, TODAY).ok).toBe(true);
    expect(parseExpense({ ...base, gallons: "1.2345" }, TODAY)).toEqual({ ok: false, fieldErrors: { gallons: "invalid_gallons" } });
    expect(parseExpense({ ...base, gallons: "0" }, TODAY)).toEqual({ ok: false, fieldErrors: { gallons: "amount_not_positive" } });
    expect(parseExpense({ ...base, gallons: "100,000.001" }, TODAY)).toEqual({ ok: false, fieldErrors: { gallons: "out_of_range" } });
  });

  it("the day: required, real, not after the room's today", () => {
    expect(parseExpense({ ...base, occurred_on: TODAY }, TODAY).ok).toBe(true);
    expect(parseExpense({ ...base, occurred_on: "2026-11-17" }, TODAY)).toEqual({ ok: false, fieldErrors: { occurred_on: "date_in_future" } });
    expect(parseExpense({ ...base, occurred_on: "2026-02-30" }, TODAY)).toEqual({ ok: false, fieldErrors: { occurred_on: "invalid_date" } });
    expect(parseExpense({ ...base, occurred_on: "" }, TODAY)).toEqual({ ok: false, fieldErrors: { occurred_on: "required" } });
  });

  it("the day: within the last 5 years, through today (QA MON-3)", () => {
    expect(parseExpense({ ...base, occurred_on: "2021-11-16" }, TODAY).ok).toBe(true);
    for (const day of ["2021-11-15", "1900-01-01"]) {
      expect(parseExpense({ ...base, occurred_on: day }, TODAY)).toEqual({ ok: false, fieldErrors: { occurred_on: "date_window:2021-11-16:2026-11-16" } });
    }
    expect(errorMessage("date_window:2021-11-16:2026-11-16")).toBe("Enter a date from Nov 16, 2021 to Nov 16, 2026.");
    expect(expenseErrorCode({ code: "P0001", message: "expense_date_too_old" })).toBe("expense_date_too_old");
    expect(errorMessage("expense_date_too_old")).toBe("The date can't be more than 5 years ago.");
  });

  it("an amount of zero says so (QA MON-6)", () => {
    expect(parseExpense({ ...base, amount: "0.00" }, TODAY)).toEqual({ ok: false, fieldErrors: { amount: "amount_not_positive" } });
    expect(errorMessage("amount_not_positive")).toBe("Enter an amount greater than zero.");
  });

  it("every other field's code", () => {
    const r = parseExpense({ kind: "tip", occurred_on: "2026-11-01", truck_id: "", amount: "0", state: "XX", driver_id: "nope", odometer_mi: "12.34", vendor: "x".repeat(121) }, TODAY);
    expect(r).toEqual({ ok: false, fieldErrors: { kind: "invalid_choice", truck_id: "required", amount: "amount_not_positive", state: "invalid_state", driver_id: "invalid", odometer_mi: "invalid_miles", vendor: "too_long" } });
    expect(parseExpense({ ...base, amount: "12.345" }, TODAY)).toEqual({ ok: false, fieldErrors: { amount: "invalid_money" } });
  });

  it("parses thousandths and tenths without float rounding", () => {
    expect(parseThousandths("0.1")).toBe(100);
    expect(parseThousandths("1,250.125")).toBe(1250125);
    expect(parseThousandths("1,25")).toBeNull();
    expect(parseTenths("412,300.5")).toBe(4123005);
    expect(parseTenths("-1")).toBeNull();
  });
});

describe("the numbers", () => {
  it("price per gallon is one rounded division", () => {
    expect(pricePerGallonCents(41235, 118250)).toBe(349); // 3.4871… → $3.49
    expect(pricePerGallonCents(100, 0)).toBeNull();
    expect(gallonsToThousandths("118.250")).toBe(118250);
    expect(gallonsToThousandths(null)).toBe(0);
    expect(formatGallons(1250500)).toBe("1,250.5");
  });

  it("totals over the filtered rows: count, amount, gallons, fuel's own price", () => {
    const t = expenseTotals([
      { kind: "fuel", amount_cents: 40000, gallons: 100 },
      { kind: "fuel", amount_cents: 35000, gallons: "100.000" },
      { kind: "def", amount_cents: 2000, gallons: 5 },
      { kind: "toll", amount_cents: 1475, gallons: null },
    ]);
    expect(t).toEqual({ count: 4, amount_cents: 78475, gallons_milli: 205000, fuel_cents: 75000, fuel_gallons_milli: 200000, def_gallons_milli: 5000 });
    // Fuel's gallons beside fuel's price; DEF's gallons apart, never mixed in.
    expect(totalsLine(t)).toBe("4 expenses · $784.75 · 200 gal fuel · $3.75/gal · 5 gal DEF");
    expect(totalsLine(expenseTotals([{ kind: "def", amount_cents: 2000, gallons: 5.5 }]))).toBe("1 expense · $20.00 · 5.5 gal DEF");
    expect(totalsLine(expenseTotals([{ kind: "toll", amount_cents: 1475, gallons: null }]))).toBe("1 expense · $14.75");
  });

  it("the truck card's sums by kind keep the kinds' order and skip empty kinds", () => {
    const s = sumsByKind([
      { kind: "toll", amount_cents: 1000 },
      { kind: "fuel", amount_cents: 50000 },
      { kind: "toll", amount_cents: 500 },
    ]);
    expect(s.lines.map((l) => [l.label, l.cents, l.count])).toEqual([
      ["Fuel", 50000, 1],
      ["Toll", 1500, 2],
    ]);
    expect(s.total_cents).toBe(51500);
  });
});

describe("the tab's URL state", () => {
  it("reads the filters, drops unknown values, puts a reversed period right", () => {
    expect(parseExpensesState({ kind: "toll", truck: TRUCK.toUpperCase(), from: "2026-11-10", to: "2026-11-01", page: "3" })).toEqual({ kind: "toll", truck: TRUCK, from: "2026-11-01", to: "2026-11-10", page: 3 });
    expect(parseExpensesState({ kind: "tip", truck: "x", from: "2026-13-01", page: "0" })).toEqual({ kind: null, truck: null, from: null, to: null, page: 1 });
  });

  it("writes links: a filter change goes to page 1; the dialog keeps the list; the export has every page", () => {
    const s = parseExpensesState({ kind: "fuel", page: "2" });
    expect(expensesHref(s, { page: 3 })).toBe("/accounting/expenses?kind=fuel&page=3");
    expect(expensesHref(s, { kind: null })).toBe("/accounting/expenses");
    expect(expenseDialogHref(s)).toBe("/accounting/expenses?kind=fuel&page=2&new=1");
    expect(expenseDialogHref(s, TRUCK)).toBe(`/accounting/expenses?kind=fuel&page=2&edit=${TRUCK}`);
    expect(expensesExportHref(s)).toBe("/accounting/expenses/export?kind=fuel");
    expect(truckExpensesHref(TRUCK, "2026-08-19", TODAY)).toBe(`/accounting/expenses?truck=${TRUCK}&from=2026-08-19&to=2026-11-16`);
    expect(parseExpensesPanel({ new: "1" })).toEqual({ kind: "new" });
    expect(parseExpensesPanel({ new: "1", edit: TRUCK })).toEqual({ kind: "edit", id: TRUCK });
    expect(parseExpensesPanel({ edit: "x" })).toEqual({ kind: "none" });
  });
});

describe("the export and the database codes", () => {
  it("one row per expense with dollars, gallons and the computed price", () => {
    const row: ExpenseCsvRow = {
      occurred_on: "2026-11-14",
      truck_unit_number: "1031",
      driver_number: "D-101",
      driver_name: "Pat Example",
      kind: "fuel",
      vendor: "Pilot #312",
      state: "IL",
      gallons: 118.25,
      amount_cents: 41235,
      load_number: null,
      odometer_mi: null,
      notes: null,
      source: "manual",
      external_ref: null,
    };
    const t = parseCsv(expensesCsv([row, { ...row, kind: "toll", gallons: null, amount_cents: 1475, vendor: null, state: null }]));
    expect(t[0]).toEqual(["Date", "Truck", "Driver number", "Driver", "Kind", "Vendor", "State", "Gallons", "$/gal", "Amount", "Load", "Odometer", "Notes", "Source", "Reference"]);
    expect(t[1]).toEqual(["2026-11-14", "1031", "D-101", "Pat Example", "Fuel", "Pilot #312", "IL", "118.250", "3.49", "412.35", "", "", "", "manual", ""]);
    expect(t[2].slice(4, 10)).toEqual(["Toll", "", "", "", "", "14.75"]);
  });

  it("maps the guard's codes, rights, checks and foreign keys", () => {
    expect(expenseErrorCode({ code: "P0001", message: "date_in_future" })).toBe("date_in_future");
    expect(expenseErrorCode({ code: "P0001", message: "expense_archived" })).toBe("expense_archived");
    expect(expenseErrorCode({ code: "P0001", message: "other" })).toBeNull();
    expect(expenseErrorCode({ code: "42501", message: "x" })).toBe("forbidden");
    expect(expenseErrorCode({ code: "23503", message: "x" })).toBe("not_found");
    expect(expenseErrorCode({ code: "23514", message: "x" })).toBe("invalid_input");
    expect(expenseErrorCode({ code: "08006", message: "x" })).toBeNull();
  });
});
