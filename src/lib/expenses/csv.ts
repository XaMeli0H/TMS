// The Expenses tab's CSV export (Phase 11): one row per expense of the
// filtered list, in its order. Amounts are plain decimal dollars, gallons
// with their decimals, dates "YYYY-MM-DD", so a spreadsheet reads each as a
// value. RFC 4180 with the formula guard of src/lib/grid/csv.ts. Pure.
import { centsToDecimal } from "@/lib/accounting/csv";
import { toCsv } from "@/lib/grid/csv";
import type { ColumnDef } from "@/lib/grid/types";
import type { UnitExpenseListRow } from "@/types/database";
import { gallonsToThousandths, pricePerGallonCents } from "./calc";
import { expenseKindLabel } from "./model";

export type ExpenseCsvRow = Pick<
  UnitExpenseListRow,
  "occurred_on" | "truck_unit_number" | "driver_number" | "driver_name" | "kind" | "vendor" | "state" | "gallons" | "amount_cents" | "load_number" | "odometer_mi" | "notes" | "source" | "external_ref"
>;

const col = (key: string, header: string, csv: (r: ExpenseCsvRow) => string): ColumnDef<ExpenseCsvRow> => ({ key, header, cell: csv, csv });
const thousandthsText = (n: number) => {
  const s = String(n).padStart(4, "0");
  return `${s.slice(0, -3)}.${s.slice(-3)}`;
};

export const EXPENSE_CSV_COLUMNS: ColumnDef<ExpenseCsvRow>[] = [
  col("date", "Date", (r) => r.occurred_on),
  col("truck", "Truck", (r) => r.truck_unit_number),
  col("driver_number", "Driver number", (r) => r.driver_number ?? ""),
  col("driver", "Driver", (r) => r.driver_name ?? ""),
  col("kind", "Kind", (r) => expenseKindLabel(r.kind)),
  col("vendor", "Vendor", (r) => r.vendor ?? ""),
  col("state", "State", (r) => r.state ?? ""),
  col("gallons", "Gallons", (r) => (r.gallons === null ? "" : thousandthsText(gallonsToThousandths(r.gallons)))),
  col("per_gallon", "$/gal", (r) => {
    const p = r.gallons === null ? null : pricePerGallonCents(r.amount_cents, gallonsToThousandths(r.gallons));
    return p === null ? "" : centsToDecimal(p);
  }),
  col("amount", "Amount", (r) => centsToDecimal(r.amount_cents)),
  col("load", "Load", (r) => r.load_number ?? ""),
  col("odometer", "Odometer", (r) => (r.odometer_mi === null ? "" : String(r.odometer_mi))),
  col("notes", "Notes", (r) => r.notes ?? ""),
  col("source", "Source", (r) => r.source),
  col("reference", "Reference", (r) => r.external_ref ?? ""),
];

/** The export file's text (with the byte-order mark). */
export function expensesCsv(rows: readonly ExpenseCsvRow[]): string {
  return toCsv(EXPENSE_CSV_COLUMNS, [...rows]);
}
