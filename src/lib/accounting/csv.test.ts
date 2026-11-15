import { CSV_BOM } from "@/lib/grid/csv";
import { centsToDecimal, invoicesCsv, type InvoiceCsvRow } from "./csv";

const row = (over: Partial<InvoiceCsvRow> = {}): InvoiceCsvRow => ({
  invoice_number: "INV-2611-00012",
  customer_name: "Harbor Feed, Inc.",
  load_number: "2611-00012",
  customer_ref: "=PO-4471",
  issued_on: "2026-11-01",
  due_on: "2026-12-01",
  total_cents: 125_005,
  status: "paid",
  paid_on: "2026-11-20",
  paid_cents: 125_005,
  payment_method: "ach",
  payment_reference: "TRACE 0042",
  ...over,
});

describe("invoice CSV", () => {
  it("cents as plain decimal dollars", () => {
    expect(centsToDecimal(125_005)).toBe("1250.05");
    expect(centsToDecimal(5)).toBe("0.05");
    expect(centsToDecimal(0)).toBe("0.00");
    expect(centsToDecimal(-150)).toBe("-1.50");
    expect(() => centsToDecimal(1.5)).toThrow(RangeError);
  });
  it("a header and one row per invoice: number, customer, dates, amount, state, payment", () => {
    const text = invoicesCsv([row(), row({ invoice_number: "INV-2611-00013-2", customer_ref: null, status: "issued", paid_on: null, paid_cents: null, payment_method: null, payment_reference: null })]);
    expect(text.startsWith(CSV_BOM)).toBe(true);
    const lines = text.slice(CSV_BOM.length).split("\r\n");
    expect(lines[0]).toBe("Invoice,Customer,Load,Customer ref,Invoice date,Due date,Amount,Status,Paid on,Paid amount,Payment method,Payment reference");
    // A comma is quoted; a formula-looking cell is guarded with an apostrophe.
    expect(lines[1]).toBe(`INV-2611-00012,"Harbor Feed, Inc.",2611-00012,'=PO-4471,2026-11-01,2026-12-01,1250.05,Paid,2026-11-20,1250.05,ACH,TRACE 0042`);
    expect(lines[2]).toBe("INV-2611-00013-2,\"Harbor Feed, Inc.\",2611-00012,,2026-11-01,2026-12-01,1250.05,Issued,,,,");
    expect(lines[3]).toBe("");
  });
});
