// The Maintenance screen's CSV export (Phase 8): one row per repair order of
// the tab with its search and filters. Amounts are plain decimal dollars,
// days "YYYY-MM-DD", so a spreadsheet reads both as values. RFC 4180 with the
// formula guard of src/lib/grid/csv.ts. Pure.
import { centsToDecimal } from "@/lib/accounting/csv";
import { toCsv } from "@/lib/grid/csv";
import type { ColumnDef } from "@/lib/grid/types";
import type { RepairOrderListRow } from "@/types/database";
import { repairKindLabel, repairStatusLabel, repairUrgencyLabel, unitLabel } from "./model";
import { daysInWork } from "./screen";

export type RepairCsvRow = Pick<
  RepairOrderListRow,
  | "ro_number"
  | "unit_type"
  | "unit_number"
  | "problem"
  | "kind"
  | "urgency"
  | "status"
  | "reported_by"
  | "reported_on"
  | "vendor"
  | "scheduled_on"
  | "completed_on"
  | "odometer_mi"
  | "parts_cents"
  | "labor_cents"
  | "total_cents"
  | "vendor_invoice_number"
>;

const money = (c: number | null) => (c === null ? "" : centsToDecimal(c));

/** The columns; "Days" needs today in the room's zone. */
export function repairCsvColumns(today: string): ColumnDef<RepairCsvRow>[] {
  const col = (key: string, header: string, csv: (r: RepairCsvRow) => string): ColumnDef<RepairCsvRow> => ({ key, header, cell: csv, csv });
  return [
    col("number", "Repair order", (r) => r.ro_number),
    col("unit", "Unit", (r) => unitLabel(r.unit_type, r.unit_number)),
    col("problem", "Problem", (r) => r.problem),
    col("kind", "Kind", (r) => repairKindLabel(r.kind)),
    col("urgency", "Urgency", (r) => repairUrgencyLabel(r.urgency)),
    col("status", "Status", (r) => repairStatusLabel(r.status)),
    col("reported_by", "Reported by", (r) => r.reported_by ?? ""),
    col("reported_on", "Reported on", (r) => r.reported_on),
    col("vendor", "Vendor", (r) => r.vendor ?? ""),
    col("scheduled_on", "Scheduled for", (r) => r.scheduled_on ?? ""),
    col("completed_on", "Completed on", (r) => r.completed_on ?? ""),
    col("days", "Days", (r) => {
      const d = daysInWork(r, today);
      return d === null ? "" : String(d);
    }),
    col("odometer", "Odometer (mi)", (r) => (r.odometer_mi === null ? "" : String(r.odometer_mi))),
    col("parts", "Parts", (r) => money(r.parts_cents)),
    col("labor", "Labor", (r) => money(r.labor_cents)),
    col("total", "Total", (r) => money(r.total_cents)),
    col("invoice", "Vendor invoice", (r) => r.vendor_invoice_number ?? ""),
  ];
}

/** The export file's text (with the byte-order mark). */
export function repairOrdersCsv(rows: readonly RepairCsvRow[], today: string): string {
  return toCsv(repairCsvColumns(today), [...rows]);
}
