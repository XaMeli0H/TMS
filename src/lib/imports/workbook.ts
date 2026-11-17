import "server-only";
import ExcelJS from "exceljs";
import { decodeCsv, parseCsv } from "./csv";
import { COLUMN_DEFS } from "./columns";
import { exportCell, isTextColumn, RECORD_ID_KEY, RECORD_ID_LABEL, type ExportCell } from "./fields";
import { isImportSection, type ImportSection } from "./sections";
import { MARKER_SHEET, MARKER_TAG, MARKER_VERSION, MAX_ROWS, type FileGrid } from "./table";
import type { RawCell } from "./values";
import { verifyZipInflates } from "./zip-inflate";
import { checkZipSize } from "./zip-size";

// The spreadsheet side of Import (Phase 12), on the server only: exceljs
// never reaches the browser (the design's dependency rule). Writing: the
// room's records of one section as the file people fill in. Reading: an
// uploaded xlsx or csv as rows of cells (FileGrid), formulas as their saved
// results, never evaluated.

/** Prepared empty rows under the records (the design: 300). */
export const EMPTY_ROWS = 300;
const XLSX_DATE = "mm/dd/yyyy";

/**
 * The downloaded file of a section: one sheet with the visible headers in row
 * 1, the technical keys in hidden row 2, the hidden Record ID column first,
 * the records from row 3 and EMPTY_ROWS prepared rows after them (text
 * format, dates, lists of choices); and the hidden marker sheet.
 */
export async function buildSectionWorkbook(section: ImportSection, records: readonly Record<string, unknown>[]): Promise<Buffer> {
  const def = COLUMN_DEFS[section];
  const wb = new ExcelJS.Workbook();
  wb.creator = "TMS";
  const ws = wb.addWorksheet(def.sheet, { views: [{ state: "frozen", xSplit: 1, ySplit: 2 }] });
  const columns = [{ key: RECORD_ID_KEY, label: RECORD_ID_LABEL, width: 38 }, ...def.fields.map((f) => ({ key: f.key, label: f.label, width: f.width ?? 14 }))];
  ws.columns = columns.map((c) => ({ key: c.key, width: c.width }));
  ws.addRow(columns.map((c) => c.label)).font = { bold: true };
  const keyRow = ws.addRow(columns.map((c) => c.key));
  keyRow.hidden = true;
  ws.getColumn(1).hidden = true;

  for (const r of records) {
    const cells: ExportCell[] = [String(r.id), ...def.fields.map((f) => exportCell(f, r[f.key]))];
    ws.addRow(cells);
  }
  const last = 2 + records.length + EMPTY_ROWS;
  // Formats and lists from row 3 to the last prepared row.
  def.fields.forEach((f, i) => {
    const col = ws.getColumn(i + 2);
    const list = f.kind === "enum" ? (f.options ?? []).map((o) => o.label) : f.kind === "bool" ? ["Yes", "No"] : null;
    for (let row = 3; row <= last; row++) {
      const cell = ws.getCell(row, col.number);
      if (f.kind === "date") cell.numFmt = XLSX_DATE;
      else if (isTextColumn(f)) cell.numFmt = "@";
      if (list) cell.dataValidation = { type: "list", allowBlank: true, formulae: [`"${list.join(",")}"`], showErrorMessage: false };
    }
  });
  for (let row = 3; row <= last; row++) ws.getCell(row, 1).numFmt = "@";

  const marker = wb.addWorksheet(MARKER_SHEET, { state: "veryHidden" });
  marker.addRow([MARKER_TAG, MARKER_VERSION]);
  marker.addRow(["section", section]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * One exceljs cell value as a RawCell: formulas as their saved result (a
 * formula the file saved no result for stays a formula, so the row says so
 * instead of reading it as empty), rich text and links as their text.
 */
export function rawCellOf(v: unknown): RawCell {
  if (v === null || v === undefined) return null;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  if (v instanceof Date) return v;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("error" in o && typeof o.error === "string") return { error: o.error };
    if ("formula" in o || "sharedFormula" in o) {
      if (o.result === undefined || o.result === null) return { formula: String(o.formula ?? o.sharedFormula ?? "") };
      return rawCellOf(o.result);
    }
    if (Array.isArray(o.richText)) return (o.richText as { text?: unknown }[]).map((t) => String(t.text ?? "")).join("");
    if ("text" in o) return rawCellOf(o.text);
  }
  return null;
}

export type ReadResult = { ok: true; grid: FileGrid } | { ok: false; code: "import_file_unreadable" | "import_too_many_rows" | "import_empty" | "import_file_empty" };

/** The marker sheet's section, when it is a valid one of this version. */
function markerOf(wb: ExcelJS.Workbook): ImportSection | null {
  const ws = wb.getWorksheet(MARKER_SHEET);
  if (!ws) return null;
  const tag = rawCellOf(ws.getCell(1, 1).value);
  const version = rawCellOf(ws.getCell(1, 2).value);
  const section = rawCellOf(ws.getCell(2, 2).value);
  if (tag !== MARKER_TAG || Number(version) !== MARKER_VERSION) return null;
  return isImportSection(section) ? section : null;
}

/** The most rows an xlsx data sheet may have: headers, the key row, MAX_ROWS, the prepared empty rows and a few blank lines. */
const XLSX_ROW_LIMIT = MAX_ROWS + 2 + EMPTY_ROWS + 1000;

/** The rows of an xlsx file's data sheet (the first sheet that is not the marker). */
async function readXlsx(bytes: Uint8Array): Promise<ReadResult> {
  // Before exceljs inflates anything: one unambiguous directory whose declared sizes stay small
  // (src/lib/imports/zip-size.ts), then the real inflate of every entry with a capped output
  // (src/lib/imports/zip-inflate.ts): declared sizes are written by whoever made the file, and
  // JSZip inside exceljs inflates without any output cap. Only then do the same bytes go to exceljs.
  const directory = checkZipSize(bytes);
  if (!directory.ok || !verifyZipInflates(bytes, directory).ok) return { ok: false, code: "import_file_unreadable" };
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(bytes) as unknown as Parameters<typeof wb.xlsx.load>[0]);
  } catch {
    return { ok: false, code: "import_file_unreadable" };
  }
  const ws = wb.worksheets.find((w) => w.name !== MARKER_SHEET);
  if (!ws) return { ok: false, code: "import_empty" };
  // Headers, the key row and the data, with room for the prepared empty rows and a few blank lines.
  // rowCount (the last row number) bounds the loop below, so it is capped too, not only the rows with values.
  if (ws.actualRowCount > XLSX_ROW_LIMIT || ws.rowCount > XLSX_ROW_LIMIT) return { ok: false, code: "import_too_many_rows" };
  const rows: RawCell[][] = [];
  const width = Math.min(ws.columnCount, 200);
  const height = Math.min(ws.rowCount, XLSX_ROW_LIMIT);
  for (let r = 1; r <= height; r++) {
    const row = ws.getRow(r);
    const line: RawCell[] = [];
    for (let c = 1; c <= width; c++) line.push(rawCellOf(row.getCell(c).value));
    rows.push(line);
  }
  return { ok: true, grid: { rows, marker: markerOf(wb) } };
}

/** An uploaded file as rows of cells: `kind` is what its name said (xlsx or csv); the bytes decide whether it really is one. */
export async function readImportFile(kind: "xlsx" | "csv", bytes: Uint8Array): Promise<ReadResult> {
  if (bytes.length === 0) return { ok: false, code: "import_file_empty" };
  const zip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (kind === "xlsx") return zip ? readXlsx(bytes) : { ok: false, code: "import_file_unreadable" };
  if (zip) return { ok: false, code: "import_file_unreadable" };
  const text = decodeCsv(bytes);
  if (text === null) return { ok: false, code: "import_file_unreadable" };
  const rows = parseCsv(text);
  if (rows.length > MAX_ROWS + 2 + 1000) return { ok: false, code: "import_too_many_rows" };
  return { ok: true, grid: { rows, marker: null } };
}
