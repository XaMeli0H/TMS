import type { ColumnDef } from "./types";

/** Cells starting with one of these are read as formulas by spreadsheets. */
const FORMULA_START = /^[=+\-@\t\r]/;

/** A plain decimal number ("-254", "12.5"): a spreadsheet reads it as a number, never as a formula. No flags on purpose: `\d` is ASCII only and `$` is the end of the input. */
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;

function field(value: string): string {
  const safe = FORMULA_START.test(value) && !PLAIN_NUMBER.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * UTF-8 byte-order mark: without it Excel opens a double-clicked file in the
 * system code page and shows "·" as "Â·". It precedes the first header, after
 * the formula guard, so it never hides a leading "=" from that guard.
 */
export const CSV_BOM = "\uFEFF";

/**
 * RFC 4180 CSV (CRLF after every row) preceded by CSV_BOM once; formula-looking cells (except a plain decimal number) are prefixed with an apostrophe.
 * A column with `csvColumns` writes one CSV column per part; a header is written once (the first column that names it).
 */
export function toCsv<Row>(columns: ColumnDef<Row>[], rows: Row[]): string {
  const cellText = (c: ColumnDef<Row>, row: Row): string => {
    if (c.csv) return c.csv(row);
    const v = c.cell(row);
    return typeof v === "string" || typeof v === "number" ? String(v) : "";
  };
  const flat: { header: string; text: (row: Row) => string }[] = [];
  const seen = new Set<string>();
  for (const c of columns) {
    for (const part of c.csvColumns ?? [{ header: c.header, csv: (row: Row) => cellText(c, row) }]) {
      if (seen.has(part.header)) continue;
      seen.add(part.header);
      flat.push({ header: part.header, text: part.csv });
    }
  }
  const lines = [flat.map((c) => field(c.header)).join(",")];
  for (const row of rows) lines.push(flat.map((c) => field(c.text(row))).join(","));
  return CSV_BOM + lines.map((l) => `${l}\r\n`).join("");
}
