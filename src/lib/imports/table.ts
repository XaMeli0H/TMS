// From the cells of a file to the rows of one section (Phase 12): which
// section the file is (its marker, else its headers), which column is which
// field, and the data rows. Pure.
//
// A file downloaded from Import has a hidden marker sheet (section and
// version), a visible header row, a hidden row of technical keys under it and
// a hidden "Record ID" column. Any other file is read by its header row: the
// visible labels, the technical keys and each field's synonyms. A section is
// recognised from headers only with at least two known columns and every
// column the section needs; a tie, or nothing, leaves the choice to the person.
import { COLUMN_DEFS, type ColumnDef } from "./columns";
import { headerKey, RECORD_ID_KEY, RECORD_ID_LABEL } from "./fields";
import { IMPORT_SECTIONS, isImportSection, type ImportSection } from "./sections";
import { cellText, isBlank, type RawCell } from "./values";

/** The most data rows a file may have (the design: 5,000). */
export const MAX_ROWS = 5000;
/** The largest file (the design: 5 MB); the bucket has the same limit. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** The marker sheet's name and version in a downloaded file. */
export const MARKER_SHEET = "_tms";
export const MARKER_TAG = "tms-import";
export const MARKER_VERSION = 1;

/** A file as the readers give it: the data sheet's cells row by row, and the marker's section when the file has a valid one. */
export interface FileGrid {
  rows: RawCell[][];
  marker: ImportSection | null;
}

export interface ImportRow {
  /** The row's number in the file (1 is the header row), as a spreadsheet shows it. */
  rowNumber: number;
  /** The record id of the hidden column, as written (checked later). */
  recordId: string | null;
  /** The cells of the recognised fields; a field the file has no column for is absent. */
  cells: Record<string, RawCell>;
}

export interface ImportTable {
  section: ImportSection;
  /** How the section was known. */
  by: "marker" | "headers" | "choice";
  /** Field key of each column (null: not loaded). */
  columns: (string | null)[];
  /** The fields that have a column. */
  fields: string[];
  /** Header texts of the columns that were not loaded. */
  ignored: string[];
  rows: ImportRow[];
}

/** Which field (or the record id) a header names in a section, or null. */
export function fieldOfHeader(def: Pick<ColumnDef, "fields">, header: string): string | null {
  const raw = header.trim();
  if (raw === "") return null;
  if (raw === RECORD_ID_KEY) return RECORD_ID_KEY;
  const k = headerKey(raw);
  if (k === headerKey(RECORD_ID_LABEL) || k === "recordid") return RECORD_ID_KEY;
  for (const f of def.fields) if (raw === f.key) return f.key;
  for (const f of def.fields) if (headerKey(f.label) === k || headerKey(f.key) === k) return f.key;
  for (const f of def.fields) if (f.synonyms.some((s) => headerKey(s) === k)) return f.key;
  return null;
}

/** Each column's field (a field or the record id taken once, by its first column); null for anything else. */
export function mapColumns(def: Pick<ColumnDef, "fields">, headers: readonly string[]): (string | null)[] {
  const seen = new Set<string>();
  return headers.map((h) => {
    const f = fieldOfHeader(def, h);
    if (f === null || seen.has(f)) return null;
    seen.add(f);
    return f;
  });
}

/** True when the row under the headers is the downloaded file's row of technical keys (two or more cells that are field keys). */
function isKeyRow(def: Pick<ColumnDef, "fields">, row: readonly RawCell[] | undefined): boolean {
  if (!row) return false;
  const keys = new Set([RECORD_ID_KEY, ...def.fields.map((f) => f.key)]);
  return row.filter((c) => typeof c === "string" && keys.has(c.trim())).length >= 2;
}

/** Scores of a header row against each section: recognised data columns, and whether every needed column is there. */
export function sectionScores(headers: readonly string[]): { section: ImportSection; matched: number; complete: boolean }[] {
  return IMPORT_SECTIONS.map((section) => {
    const def = COLUMN_DEFS[section];
    const fields = mapColumns(def, headers).filter((f): f is string => f !== null && f !== RECORD_ID_KEY);
    return { section, matched: fields.length, complete: def.requiredColumns.every((c) => fields.includes(c)) };
  });
}

/** The section the headers name: two or more known columns, every needed one, and more matches than any other section; else null. */
export function detectSection(headers: readonly string[]): ImportSection | null {
  const ok = sectionScores(headers).filter((s) => s.matched >= 2 && s.complete);
  if (ok.length === 0) return null;
  const best = Math.max(...ok.map((s) => s.matched));
  const top = ok.filter((s) => s.matched === best);
  return top.length === 1 ? top[0].section : null;
}

const headerTexts = (row: readonly RawCell[] | undefined) => (row ?? []).map((c) => (isBlank(c) ? "" : cellText(c)));

export type TableResult = { ok: true; table: ImportTable } | { ok: false; code: "import_empty" | "import_no_rows" | "import_section_unknown" | "import_too_many_rows"; headers?: string[] };

/**
 * The section's rows of `grid`. `choice` is the section the person picked; it
 * is used only when the file has no marker. Rows whose recognised cells are
 * all empty are skipped (the downloaded file's prepared empty rows); a file
 * with headers and no other row is "import_no_rows".
 */
export function buildTable(grid: FileGrid, choice: ImportSection | null = null): TableResult {
  const headerRow = grid.rows[0];
  const headers = headerTexts(headerRow);
  if (!headerRow || headers.every((h) => h === "")) return { ok: false, code: "import_empty" };

  let section: ImportSection | null = grid.marker;
  let by: ImportTable["by"] = "marker";
  if (!section && choice && isImportSection(choice)) {
    section = choice;
    by = "choice";
  }
  if (!section) {
    // A CSV saved from a downloaded file keeps the key row: read it as headers too.
    const keyHeaders = headerTexts(grid.rows[1]);
    section = detectSection(headers) ?? detectSection(keyHeaders);
    by = "headers";
  }
  if (!section) return { ok: false, code: "import_section_unknown", headers: headers.filter(Boolean) };

  const def = COLUMN_DEFS[section];
  const keyRow = isKeyRow(def, grid.rows[1]);
  const columns = mapColumns(def, keyRow ? headerTexts(grid.rows[1]) : headers);
  // A downloaded file read by its key row: a column the key row leaves empty may still have a known label.
  if (keyRow) {
    const byLabel = mapColumns(def, headers);
    columns.forEach((c, i) => {
      if (c === null && byLabel[i] !== null && !columns.includes(byLabel[i])) columns[i] = byLabel[i];
    });
  }
  const ignored = headers.filter((h, i) => h !== "" && columns[i] === null);
  const idColumn = columns.indexOf(RECORD_ID_KEY);
  const fieldColumns = columns.map((c, i) => [c, i] as const).filter((x): x is readonly [string, number] => x[0] !== null && x[0] !== RECORD_ID_KEY);

  const rows: ImportRow[] = [];
  for (let r = keyRow ? 2 : 1; r < grid.rows.length; r++) {
    const line = grid.rows[r] ?? [];
    const cells: Record<string, RawCell> = {};
    let any = false;
    for (const [field, i] of fieldColumns) {
      const c = line[i] ?? null;
      cells[field] = c;
      if (!isBlank(c)) any = true;
    }
    if (!any) continue;
    if (rows.length >= MAX_ROWS) return { ok: false, code: "import_too_many_rows" };
    const idCell = idColumn >= 0 ? (line[idColumn] ?? null) : null;
    const recordId = isBlank(idCell) ? null : cellText(idCell).trim();
    rows.push({ rowNumber: r + 1, recordId, cells });
  }
  if (rows.length === 0) return { ok: false, code: "import_no_rows" };
  return { ok: true, table: { section, by, columns, fields: fieldColumns.map(([f]) => f), ignored, rows } };
}
