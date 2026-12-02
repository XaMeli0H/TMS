// The Reports screen's CSV export (Phase 6): one row per line of the current
// breakdown, in the screen's order. Amounts are plain decimal dollars, miles
// have their tenth, shares one decimal, so a spreadsheet reads each as a
// number; the integers behind every ratio are columns too. Pure.
import { centsToDecimal } from "@/lib/accounting/csv";
import { toCsv } from "@/lib/grid/csv";
import type { ColumnDef } from "@/lib/grid/types";
import type { BreakdownLine, BreakdownKey } from "./screen";
import { breakdownOf } from "./screen";

const tenths = (n: number | null) => (n === null ? "" : `${Math.trunc(n / 10)}.${Math.abs(n % 10)}`);
const money = (n: number | null | undefined) => (n === null || n === undefined ? "" : centsToDecimal(n));
const col = (key: string, header: string, csv: (r: BreakdownLine) => string): ColumnDef<BreakdownLine> => ({ key, header, cell: csv, csv });

export function breakdownCsvColumns(by: BreakdownKey, showMoney: boolean): ColumnDef<BreakdownLine>[] {
  return [
    col("name", breakdownOf(by).column, (r) => r.name),
    col("loads", "Loads", (r) => String(r.loads)),
    col("revenue", "Revenue", (r) => centsToDecimal(r.revenueCents)),
    col("share", "Revenue share %", (r) => tenths(r.shareTenths)),
    col("miles", "Loaded miles", (r) => tenths(r.loadedTenths)),
    col("rate", "Revenue per loaded mile", (r) => (r.perMileCents === null ? "" : centsToDecimal(r.perMileCents))),
    col("on_time", "On-time loads", (r) => String(r.onTime)),
    col("on_time_known", "Loads with arrival and window", (r) => String(r.onTimeKnown)),
    col("on_time_share", "On-time %", (r) => tenths(r.onTimeTenths)),
    // 0047: all miles, and the Dispatchers tab's comparison.
    col("empty", "Empty miles", (r) => tenths(r.emptyTenths)),
    col("empty_known", "Loads with empty miles", (r) => String(r.emptyKnown)),
    col("total", "Total miles", (r) => tenths(r.totalTenths)),
    col("deadhead", "Deadhead %", (r) => tenths(r.deadheadTenths)),
    col("all_rate", "Revenue per mile", (r) => money(r.allMileCents)),
    ...(by === "dispatchers"
      ? [
          col("average", "Average per load", (r) => money(r.averageCents)),
          col("pending", "Pending charges", (r) => money(r.pendingCents)),
          ...(showMoney
            ? [
                col("commission", "Commission", (r) => money(r.money?.commissionCents)),
                col("profit", "Estimated profit", (r) => money(r.money?.profitCents)),
                col("profit_unknown", "Loads without a known profit", (r) => (r.money ? String(r.money.profitUnknown) : "")),
              ]
            : []),
        ]
      : []),
    // Truck expenses (Phase 11): the Trucks tab's costs and net.
    ...(by === "trucks"
      ? [
          col("fuel", "Fuel", (r) => money(r.costs?.fuelCents)),
          col("tolls", "Tolls", (r) => money(r.costs?.tollCents)),
          col("other", "Other expenses", (r) => money(r.costs?.otherCents)),
          col("maintenance", "Maintenance", (r) => money(r.costs?.maintenanceCents)),
          col("net", "Net", (r) => money(r.costs?.netCents)),
        ]
      : []),
  ];
}

/** The export file's text (with the byte-order mark); commission and profit only with `showMoney`. */
export function breakdownCsv(by: BreakdownKey, lines: readonly BreakdownLine[], showMoney = false): string {
  return toCsv(breakdownCsvColumns(by, showMoney), [...lines]);
}
