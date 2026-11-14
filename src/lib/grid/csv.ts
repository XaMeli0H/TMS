import type { ColumnDef } from "./types";

/** Cells starting with one of these are read as formulas by spreadsheets. */
const FORMULA_START = /^[=+\-@\t\r]/;

function field(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** RFC 4180 CSV (CRLF after every row); formula-looking cells are prefixed with an apostrophe. */
export function toCsv<Row>(columns: ColumnDef<Row>[], rows: Row[]): string {
  const cellText = (c: ColumnDef<Row>, row: Row): string => {
    if (c.csv) return c.csv(row);
    const v = c.cell(row);
    return typeof v === "string" || typeof v === "number" ? String(v) : "";
  };
  const lines = [columns.map((c) => field(c.header)).join(",")];
  for (const row of rows) lines.push(columns.map((c) => field(cellText(c, row))).join(","));
  return lines.map((l) => `${l}\r\n`).join("");
}
