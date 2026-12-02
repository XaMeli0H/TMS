import { CSV_BOM } from "@/lib/grid/csv";
import {
  buildQboExport,
  parseQboItemNames,
  QBO_DEFAULT_ITEM_NAMES,
  QBO_LINE_KINDS,
  qboCsv,
  qboDate,
  qboExportState,
  qboItemNames,
  qboLeftOutReason,
  qboRows,
  type QboInvoice,
  type QboLine,
} from "./qbo";

const inv = (over: Partial<QboInvoice> = {}): QboInvoice => ({
  id: "inv-1",
  invoice_number: "INV-2611-00012",
  status: "issued",
  customer_name: "Harbor Feed, Inc.",
  customer_ref: "PO-4471",
  load_number: "2611-00012",
  issued_on: "2026-11-05",
  due_on: "2026-12-05",
  payment_terms_days: 30,
  delivery_on: "2026-11-04",
  ...over,
});
const line = (over: Partial<QboLine> = {}): QboLine => ({ invoice_id: "inv-1", sequence: 1, kind: "linehaul", description: "Flat rate", amount_cents: 225_000, ...over });
const LINES = [line(), line({ sequence: 2, kind: "fuel_surcharge", description: null, amount_cents: 30_005 })];
const HEADER = "InvoiceNo,Customer,InvoiceDate,DueDate,Terms,Memo,Item(Product/Service),ItemDescription,ItemQuantity,ItemRate,ItemAmount,ServiceDate";

const textLines = (text: string) => text.slice(CSV_BOM.length).split("\r\n");

describe("QuickBooks file: formats", () => {
  it("dates as MM/DD/YYYY, the same calendar day (no zone shift)", () => {
    expect(qboDate("2026-01-31")).toBe("01/31/2026");
    expect(qboDate("2026-12-01")).toBe("12/01/2026");
    expect(() => qboDate("2026-02-30")).toThrow(RangeError);
    expect(() => qboDate("11/05/2026")).toThrow(RangeError);
  });
});

describe("QuickBooks file: rows", () => {
  it("one row per line, each repeating the invoice's number, customer, dates, terms and memo; money as plain decimals", () => {
    const text = qboCsv(qboRows(inv(), LINES, QBO_DEFAULT_ITEM_NAMES));
    expect(text.startsWith(CSV_BOM)).toBe(true);
    const rows = textLines(text);
    expect(rows[0]).toBe(HEADER);
    expect(rows[1]).toBe(`INV-2611-00012,"Harbor Feed, Inc.",11/05/2026,12/05/2026,Net 30,Load 2611-00012; Ref PO-4471,Linehaul,Flat rate,1,2250.00,2250.00,11/04/2026`);
    // A line without a description is described by its kind.
    expect(rows[2]).toBe(`INV-2611-00012,"Harbor Feed, Inc.",11/05/2026,12/05/2026,Net 30,Load 2611-00012; Ref PO-4471,Fuel surcharge,Fuel surcharge,1,300.05,300.05,11/04/2026`);
    expect(rows[3]).toBe("");
    expect(rows).toHaveLength(4);
  });

  it("lines in their order; the room's item names; terms 0 is Due on receipt; no reference, no delivery day", () => {
    const names = qboItemNames({ linehaul: "Freight income", fuel_surcharge: "  " });
    const rows = qboRows(inv({ payment_terms_days: 0, customer_ref: null, delivery_on: null }), [...LINES].reverse(), names);
    expect(rows.map((r) => [r.item, r.terms, r.memo, r.service_date])).toEqual([
      ["Freight income", "Due on receipt", "Load 2611-00012", ""],
      ["Fuel surcharge", "Due on receipt", "Load 2611-00012", ""],
    ]);
  });

  it("cells a spreadsheet would read as a formula are guarded as in the other exports; plain numbers are not", () => {
    const rows = qboRows(inv({ customer_ref: "=HYPERLINK(1)", customer_name: "@Acme" }), [line({ description: "+1 stop" })], QBO_DEFAULT_ITEM_NAMES);
    const row = textLines(qboCsv(rows))[1];
    expect(row).toContain(",'@Acme,");
    expect(row).toContain("Load 2611-00012; Ref =HYPERLINK(1)");
    expect(row).toContain(",'+1 stop,");
    expect(row).toContain(",2250.00,2250.00,");
    const neg = qboRows(inv({ customer_name: "-Dash" }), [line()], QBO_DEFAULT_ITEM_NAMES);
    expect(textLines(qboCsv(neg))[1]).toContain(",'-Dash,");
  });
});

describe("QuickBooks file: what cannot go", () => {
  it("void, a number over 21 characters, a customer name over 100, no lines: refused, never cut", () => {
    expect(qboLeftOutReason(inv({ status: "void" }), LINES)).toBe("void");
    expect(qboLeftOutReason(inv({ invoice_number: "INV-2611-0001234567-2" }), LINES)).toBeNull(); // exactly 21
    expect(qboLeftOutReason(inv({ invoice_number: "INV-2611-00012345678-2" }), LINES)).toBe("number_too_long");
    expect(qboLeftOutReason(inv({ customer_name: "x".repeat(101) }), LINES)).toBe("customer_name_too_long");
    expect(qboLeftOutReason(inv(), [])).toBe("no_lines");
    expect(qboLeftOutReason(inv({ status: "paid" }), LINES)).toBeNull();
  });

  it("the left-out invoices are listed with their reason and the rest still go", () => {
    const list = [inv(), inv({ id: "inv-2", invoice_number: "INV-2611-00012345678-2" }), inv({ id: "inv-3", invoice_number: "INV-2611-00013", status: "void" })];
    const out = buildQboExport(list, (id) => LINES.map((l) => ({ ...l, invoice_id: id })), QBO_DEFAULT_ITEM_NAMES);
    expect(out.leftOut).toEqual([
      { id: "inv-2", invoice_number: "INV-2611-00012345678-2", reason: "number_too_long" },
      { id: "inv-3", invoice_number: "INV-2611-00013", reason: "void" },
    ]);
    expect(out.files).toHaveLength(1);
    expect(out.files[0].invoices).toEqual([{ id: "inv-1", invoice_number: "INV-2611-00012" }]);
    expect(out.files[0].rows).toHaveLength(2);
  });
});

describe("QuickBooks file: split into files", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => inv({ id: `i${i}`, invoice_number: `INV-2611-${String(i).padStart(5, "0")}` }));

  it("at most 100 invoices per file, in the list's order", () => {
    const out = buildQboExport(many(250), (id) => [line({ invoice_id: id })], QBO_DEFAULT_ITEM_NAMES);
    expect(out.files.map((f) => f.invoices.length)).toEqual([100, 100, 50]);
    expect(out.files[1].invoices[0].invoice_number).toBe("INV-2611-00100");
    expect(out.files.flatMap((f) => f.invoices.map((i) => i.id))).toEqual(many(250).map((i) => i.id));
  });

  it("at most 1,000 rows with the header; an invoice is never split", () => {
    // 20 lines each: 49 invoices are 980 rows + header; the 50th would pass 1,000.
    const twenty = (id: string) => Array.from({ length: 20 }, (_, i) => line({ invoice_id: id, sequence: i + 1 }));
    const out = buildQboExport(many(60), twenty, QBO_DEFAULT_ITEM_NAMES);
    expect(out.files.map((f) => [f.invoices.length, f.rows.length])).toEqual([
      [49, 980],
      [11, 220],
    ]);
    for (const f of out.files) expect(textLines(qboCsv(f.rows)).length - 1).toBeLessThanOrEqual(1000);
  });

  it("nothing to export is no file", () => {
    expect(buildQboExport([], () => [], QBO_DEFAULT_ITEM_NAMES)).toEqual({ files: [], leftOut: [] });
  });
});

describe("QuickBooks item names", () => {
  it("one default per line kind, the kinds' own labels", () => {
    expect(QBO_LINE_KINDS).toEqual(["linehaul", "fuel_surcharge", "detention", "lumper", "storage", "layover", "tonu", "extra_stop", "extra_mileage", "tarping", "driver_assist", "permit", "misc"]);
    expect(QBO_DEFAULT_ITEM_NAMES).toEqual({ linehaul: "Linehaul", fuel_surcharge: "Fuel surcharge", detention: "Detention", lumper: "Lumper", storage: "Storage", layover: "Layover", tonu: "TONU", extra_stop: "Extra stop", extra_mileage: "Extra mileage", tarping: "Tarping", driver_assist: "Driver assist", permit: "Permit", misc: "Misc" });
    expect(qboItemNames(null)).toEqual(QBO_DEFAULT_ITEM_NAMES);
    expect(qboItemNames({ misc: " Accessorial ", other: "x", lumper: 5 })).toEqual({ ...QBO_DEFAULT_ITEM_NAMES, misc: "Accessorial" });
  });

  it("the form: trimmed, empty is the default, at most 100 characters, one line", () => {
    const f = new FormData();
    f.set("qbo_item_linehaul", "  Freight ");
    f.set("qbo_item_detention", "");
    expect(parseQboItemNames(f)).toEqual({ ok: true, value: { linehaul: "Freight" } });
    f.set("qbo_item_storage", "x".repeat(101));
    f.set("qbo_item_misc", "Line one\nLine two");
    expect(parseQboItemNames(f)).toEqual({ ok: false, fieldErrors: { qbo_item_storage: "qbo_item_name_too_long", qbo_item_misc: "qbo_item_name_invalid" } });
  });
});

describe("the export mark", () => {
  const base = { status: "issued" as const, qbo_exported_at: null as string | null, updated_at: "2026-11-16T15:00:00.123456+00:00", voided_at: null as string | null, paid_at: null as string | null };
  const AT = "2026-11-16T15:00:00.123456+00:00";

  it("not exported, exported (the mark sets updated_at to the same instant), changed after", () => {
    expect(qboExportState(base)).toBe("not_exported");
    expect(qboExportState({ ...base, qbo_exported_at: AT })).toBe("exported");
    expect(qboExportState({ ...base, qbo_exported_at: AT, updated_at: "2026-11-16T15:00:00.123457+00:00" })).toBe("changed");
    expect(qboExportState({ ...base, qbo_exported_at: AT, updated_at: "2026-11-17T09:00:00+00:00" })).toBe("changed");
  });

  it("a void after the export is a change; one before (never exported then) is not", () => {
    expect(qboExportState({ ...base, status: "void", qbo_exported_at: AT, voided_at: "2026-11-17T09:00:00.5+00:00", updated_at: "2026-11-17T09:00:00.4+00:00" })).toBe("changed");
    expect(qboExportState({ ...base, status: "void", qbo_exported_at: AT, voided_at: "2026-11-15T09:00:00+00:00", updated_at: AT })).toBe("exported");
  });

  it("a payment after the export is not a change of the invoice QuickBooks holds", () => {
    // invoice_mark_paid: updated_at is the transaction's start, paid_at its clock a moment later.
    expect(qboExportState({ ...base, status: "paid", qbo_exported_at: AT, updated_at: "2026-11-17T09:00:00.100+00:00", paid_at: "2026-11-17T09:00:00.102+00:00" })).toBe("exported");
    // Paid before the export, changed after it.
    expect(qboExportState({ ...base, status: "paid", qbo_exported_at: AT, updated_at: "2026-11-18T09:00:00+00:00", paid_at: "2026-11-15T09:00:00+00:00" })).toBe("changed");
  });
});
