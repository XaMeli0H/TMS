// The Accounting screen's CSV export (Phase 5): one row per invoice, in the
// shape a QuickBooks import can start from. Amounts are plain decimal dollars
// ("1250.00"), dates "YYYY-MM-DD", so a spreadsheet reads both as values.
// RFC 4180 with the formula guard of src/lib/grid/csv.ts. Pure.
import { toCsv } from "@/lib/grid/csv";
import type { ColumnDef } from "@/lib/grid/types";
import type { InvoiceListRow } from "@/types/database";
import { invoiceStatusLabel, paymentMethodLabel } from "./model";

export type InvoiceCsvRow = Pick<
  InvoiceListRow,
  "invoice_number" | "customer_name" | "load_number" | "customer_ref" | "issued_on" | "due_on" | "total_cents" | "status" | "paid_on" | "paid_cents" | "payment_method" | "payment_reference"
>;

/** 125000 → "1250.00"; integer arithmetic, no float rounding. */
export function centsToDecimal(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new RangeError(`Invalid cents: ${cents}`);
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

const col = (key: string, header: string, csv: (r: InvoiceCsvRow) => string): ColumnDef<InvoiceCsvRow> => ({ key, header, cell: csv, csv });

export const INVOICE_CSV_COLUMNS: ColumnDef<InvoiceCsvRow>[] = [
  col("invoice", "Invoice", (r) => r.invoice_number),
  col("customer", "Customer", (r) => r.customer_name),
  col("load", "Load", (r) => r.load_number),
  col("ref", "Customer ref", (r) => r.customer_ref ?? ""),
  col("issued", "Invoice date", (r) => r.issued_on),
  col("due", "Due date", (r) => r.due_on),
  col("amount", "Amount", (r) => centsToDecimal(r.total_cents)),
  col("status", "Status", (r) => invoiceStatusLabel(r.status)),
  col("paid_on", "Paid on", (r) => r.paid_on ?? ""),
  col("paid", "Paid amount", (r) => (r.paid_cents === null ? "" : centsToDecimal(r.paid_cents))),
  col("method", "Payment method", (r) => (r.payment_method === null ? "" : paymentMethodLabel(r.payment_method))),
  col("reference", "Payment reference", (r) => r.payment_reference ?? ""),
];

/** The export file's text (with the byte-order mark). */
export function invoicesCsv(rows: readonly InvoiceCsvRow[]): string {
  return toCsv(INVOICE_CSV_COLUMNS, [...rows]);
}
