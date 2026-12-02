// The factoring file: the chosen invoices, one row each, for the factor's
// upload. Plain decimal dollars and "YYYY-MM-DD" dates, with the formula guard
// of src/lib/grid/csv.ts. Fee and advance are blank without the mark. Pure.
import { toCsv } from "@/lib/grid/csv";
import type { ColumnDef } from "@/lib/grid/types";
import type { InvoiceListRow } from "@/types/database";
import { centsToDecimal } from "./csv";

export type FactorCsvRow = Pick<
  InvoiceListRow,
  "invoice_number" | "issued_on" | "due_on" | "customer_name" | "customer_mc_number" | "load_number" | "customer_ref" | "total_cents" | "factored_on" | "factor_fee_cents" | "factor_advance_cents"
>;

const col = (header: string, csv: (r: FactorCsvRow) => string): ColumnDef<FactorCsvRow> => ({ key: header, header, cell: csv, csv });
const money = (cents: number | null | undefined) => (cents === null || cents === undefined ? "" : centsToDecimal(cents));

export const FACTOR_CSV_COLUMNS: ColumnDef<FactorCsvRow>[] = [
  col("invoice_number", (r) => r.invoice_number),
  col("invoice_date", (r) => r.issued_on),
  col("due_date", (r) => r.due_on),
  col("customer", (r) => r.customer_name),
  col("mc_number", (r) => r.customer_mc_number ?? ""),
  col("load_number", (r) => r.load_number),
  col("reference", (r) => r.customer_ref ?? ""),
  col("amount", (r) => centsToDecimal(r.total_cents)),
  col("fee", (r) => money(r.factor_fee_cents)),
  col("advance", (r) => money(r.factor_advance_cents)),
];

/** The file's text (with the byte-order mark). */
export const factorCsv = (rows: readonly FactorCsvRow[]): string => toCsv(FACTOR_CSV_COLUMNS, [...rows]);
