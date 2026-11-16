// The Payroll screen's CSV export (Phase 10): one row per settlement of the
// week's tab, in the columns of the weekly payroll table the office keeps.
// Amounts are plain decimal dollars, days "YYYY-MM-DD", miles with one
// decimal, so a spreadsheet reads them as values. RFC 4180 with the formula
// guard of src/lib/grid/csv.ts. Pure.
import { centsToDecimal } from "@/lib/accounting/csv";
import { driverTypeText } from "@/lib/drivers/model";
import { toCsv } from "@/lib/grid/csv";
import type { ColumnDef } from "@/lib/grid/types";
import type { SettlementListRow } from "@/types/database";
import { mileFigures } from "./calc";
import { settlementStatusLabel } from "./model";

export type SettlementCsvRow = Pick<
  SettlementListRow,
  | "settlement_number"
  | "driver_number"
  | "driver_name"
  | "driver_type"
  | "week_start"
  | "week_end"
  | "pay_on"
  | "status"
  | "loads_count"
  | "loaded_mi"
  | "empty_mi"
  | "linehaul_cents"
  | "detention_cents"
  | "fuel_surcharge_cents"
  | "gross_cents"
  | "adjustments_cents"
  | "net_cents"
  | "paid_on"
  | "sent_at"
>;

const miles = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

const col = (key: string, header: string, csv: (r: SettlementCsvRow) => string): ColumnDef<SettlementCsvRow> => ({ key, header, cell: csv, csv });

export const SETTLEMENT_CSV_COLUMNS: ColumnDef<SettlementCsvRow>[] = [
  col("driver_number", "Driver number", (r) => r.driver_number),
  col("driver", "Driver", (r) => r.driver_name),
  col("type", "Type", (r) => driverTypeText(r.driver_type)),
  col("rate", "$/mi", (r) => {
    const f = mileFigures(r);
    return f.centsPerMile === null ? "" : centsToDecimal(f.centsPerMile);
  }),
  col("miles", "Miles", (r) => miles(r.loaded_mi + r.empty_mi)),
  col("loaded_pct", "% loaded", (r) => {
    const f = mileFigures(r);
    return f.loadedPct === null ? "" : f.loadedPct.toFixed(1);
  }),
  col("empty_pct", "% empty", (r) => {
    const f = mileFigures(r);
    return f.emptyPct === null ? "" : f.emptyPct.toFixed(1);
  }),
  col("loads", "Loads", (r) => String(r.loads_count)),
  col("linehaul", "Linehaul", (r) => centsToDecimal(r.linehaul_cents)),
  col("detention", "Detention", (r) => centsToDecimal(r.detention_cents)),
  col("fuel_surcharge", "Fuel surcharge", (r) => centsToDecimal(r.fuel_surcharge_cents)),
  col("driver_pay", "Driver pay", (r) => centsToDecimal(r.gross_cents)),
  col("adjustments", "Adjustments", (r) => centsToDecimal(r.adjustments_cents)),
  col("settlement", "Settlement", (r) => centsToDecimal(r.net_cents)),
  col("pay_on", "Settlement date", (r) => r.pay_on),
  col("status", "Status", (r) => settlementStatusLabel(r.status)),
  col("paid_on", "Paid on", (r) => r.paid_on ?? ""),
  col("sent", "Sent", (r) => (r.sent_at ? "Yes" : "No")),
  col("number", "Settlement number", (r) => r.settlement_number),
  col("week", "Week", (r) => `${r.week_start} to ${r.week_end}`),
];

/** The export file's text (with the byte-order mark). */
export function settlementsCsv(rows: readonly SettlementCsvRow[]): string {
  return toCsv(SETTLEMENT_CSV_COLUMNS, [...rows]);
}
