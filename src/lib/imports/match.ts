// Comparing a file with the room's records (Phase 12): each row of the file
// becomes New, Already there, Will fill, Will update, Conflict or Error, with
// the values a write would use. Pure: the preview and the apply run it on the
// server over the same file and a fresh read of the records; the apply never
// trusts what the browser was shown.
//
// The rules (the design, "Правила сверки и записи"):
//  - A row with the hidden Record ID of a live record of the room is an
//    update: its non-empty cells replace the stored values; an empty cell
//    erases nothing. An unknown id (another room's, a typo) is dropped and the
//    row is matched as if it had none; an archived record's id is a conflict.
//  - Without an id the section's keys find the record, after normalising case,
//    spaces and dashes; there is no fuzzy matching. A match is filled only:
//    fields empty in the record take the file's value, filled ones are kept
//    ("kept: <field>").
//  - Conflicts: strong keys that point to different records, several
//    candidates, only an archived record, a key or record repeated on another
//    row of the file, an id's keys taken by another record. A repeated key is
//    a conflict for every row that has it: a strong key (unit number, VIN,
//    MC number…) on any rows; a fallback key (a customer's or a driver's
//    name, a place's address and ZIP) on rows that would each make a new
//    record and cannot be told apart, i.e. one of them has no strong key at
//    all (FL-2). Two new rows whose strong keys differ are two records: both
//    New, each with a note naming the other row.
//  - A driver's or a customer's name (a `distinct` fallback key) never finds a
//    stored record whose strong key the row contradicts: driver number D-300
//    is not the stored D-104 of the same name, it is New.
//  - Every row goes through the section's form parser (same checks and codes
//    as the form); its errors are cell errors, all of them at once: a cell
//    that cannot be read does not hide the form's errors of the others (FL-4).
import { formString, isEmptyValue, normKey, recordInput, sameValue, SECTION_DEFS, withClears, writtenColumns, type Getter, type MatchKey, type SectionDef } from "./fields";
import { isMasterSection, type MasterSection } from "./sections";
import type { ImportRow, ImportTable } from "./table";
import { cellText, coerceCell, type RawCell } from "./values";

export type RowLabel = "new" | "same" | "fill" | "update" | "conflict" | "error";

export const LABEL_TEXT: Record<RowLabel, string> = {
  new: "New",
  same: "Already there",
  fill: "Will fill",
  update: "Will update",
  conflict: "Conflict",
  error: "Error",
};

/** A stored record as the reads give it: the form's columns plus id, archived_at and updated_at. */
export type StoredRecord = Record<string, unknown> & { id: string; archived_at: string | null; updated_at: string };

export interface CellError {
  field: string;
  code: string;
  /** The cell's text as the file (or the edit) has it. */
  value: string;
}

export type ConflictCode = "archived" | "several" | "keys_disagree" | "duplicate_in_file" | "same_record_in_file" | "key_taken" | "archived_id";

/** One key of a row and the stored record it names ("MC number", "123456", "Acme Freight"). */
export interface KeyClaim {
  key: string;
  value: string;
  record: string;
}

export interface Conflict {
  code: ConflictCode;
  /** The key's label ("unit number", "name and ZIP"), when one key is the reason. */
  key: string | null;
  /** keys_disagree: each key and the record it names; key_taken and several: the records that have the key. */
  claims?: KeyClaim[];
  /** duplicate_in_file and same_record_in_file: the other rows of the file. */
  rows?: number[];
}

export interface PlannedRow {
  rowNumber: number;
  label: RowLabel;
  /** How the record (stored or new) is named. */
  record: string;
  /** The stored record a row fills, updates or repeats; null for new rows and most conflicts. */
  recordId: string | null;
  /** Fields a write fills or updates. */
  changed: string[];
  /** Fields whose stored value is kept although the file differs (fill only). */
  kept: string[];
  conflict: Conflict | null;
  /** The row's Record ID was not a live record of this room and was ignored. */
  unknownId: boolean;
  /** New rows that share a fallback key with this one but differ in a strong key: kept as separate records (`key`: the shared key, `by`: the strong key that differs). */
  separate: { key: string; rows: number[]; by: string } | null;
  errors: CellError[];
  /** New: every value of the form; fill and update: the changed fields only. */
  values: Record<string, unknown> | null;
  /** The stored record's updated_at the plan was made against (fill and update). */
  expectedUpdatedAt: string | null;
}

export interface Plan {
  section: MasterSection;
  rows: PlannedRow[];
  counts: Record<RowLabel, number>;
  /** Live records of the room no row of the file names: they stay as they are. */
  untouched: number;
}

/** Corrections typed on the preview: `${rowNumber}:${field}` → the new text of the cell. */
export type CellEdits = Readonly<Record<string, string>>;

export const editKey = (rowNumber: number, field: string) => `${rowNumber}:${field}`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const rowsText = (rows: number[] | undefined) => (rows && rows.length > 0 ? ` (row${rows.length === 1 ? "" : "s"} ${rows.slice(0, 5).join(", ")}${rows.length > 5 ? "…" : ""})` : "");
const namesText = (claims: KeyClaim[] | undefined) => (claims && claims.length > 0 ? `: ${claims.slice(0, 3).map((c) => c.record).join(", ")}${claims.length > 3 ? "…" : ""}` : "");

/**
 * The sentence of a conflict, in the words of the section's own keys and the
 * records involved ("MC number 123456 belongs to Acme Freight; DOT number
 * 7654321 belongs to Bolt Lines.").
 */
export function conflictText(c: Conflict): string {
  const key = c.key ?? "key";
  switch (c.code) {
    case "archived":
      return "Matches an archived record. Restore it first, or change the row.";
    case "archived_id":
      return "Its record ID is an archived record. Restore it first, or clear the ID.";
    case "several":
      return `More than one record has this ${key}${namesText(c.claims)}.`;
    case "keys_disagree":
      return c.claims && c.claims.length > 0 ? `${c.claims.map((x) => `${cap(x.key)} ${x.value} belongs to ${x.record}`).join("; ")}.` : "Its keys point to different records.";
    case "duplicate_in_file":
      return `Another row of this file has the same ${key}${rowsText(c.rows)}.`;
    case "same_record_in_file":
      return `Another row of this file matches the same record${rowsText(c.rows)}.`;
    case "key_taken":
      return `Another record already has this ${key}${namesText(c.claims)}.`;
  }
}

type KeyIndex = Map<string, Map<string, StoredRecord[]>>;

function indexRecords(def: SectionDef, records: readonly StoredRecord[]): KeyIndex {
  const index: KeyIndex = new Map(def.keys.map((k) => [k.name, new Map<string, StoredRecord[]>()]));
  for (const r of records) {
    const get: Getter = (f) => formString(r[f]);
    for (const k of def.keys) {
      const v = k.of(get);
      if (v === null) continue;
      const m = index.get(k.name)!;
      m.set(v, [...(m.get(v) ?? []), r]);
    }
  }
  return index;
}

/** A row's cells as the form's strings (empty cells left out) and its cell errors; `edits` replace cells first. */
function readCells(def: SectionDef, table: ImportTable, row: ImportRow, edits: CellEdits, today: string): { input: Record<string, string>; errors: CellError[]; text: Record<string, string> } {
  const input: Record<string, string> = {};
  const errors: CellError[] = [];
  const text: Record<string, string> = {};
  for (const f of def.fields) {
    const edited = Object.hasOwn(edits, editKey(row.rowNumber, f.key)) ? edits[editKey(row.rowNumber, f.key)] : undefined;
    if (edited === undefined && !table.fields.includes(f.key)) continue;
    const raw: RawCell = edited !== undefined ? edited : (row.cells[f.key] ?? null);
    text[f.key] = cellText(raw);
    const c = coerceCell(raw, f.kind, f.options, today);
    if ("error" in c) errors.push({ field: f.key, code: c.error, value: text[f.key] });
    else if (c.value !== "") input[f.key] = c.value;
  }
  return { input, errors, text };
}

function parseErrors(fieldErrors: Record<string, string>, text: Record<string, string>, base: Record<string, string>): CellError[] {
  return Object.entries(fieldErrors).map(([field, code]) => ({ field, code, value: text[field] ?? base[field] ?? "" }));
}

/**
 * Fields of the file that only spell a key of the stored record differently
 * ("t 101" for T-101, "MC-012345" for 12345): the same key is the same value,
 * so they are neither a change nor a "kept" difference (and the form never
 * sees the other spelling). Single-field keys compare through the key itself;
 * a field of a two-field key compares on its own, without case, spaces or dashes.
 */
function sameKeySpelling(def: SectionDef, input: Record<string, string>, stored: Record<string, string>): string[] {
  const out: string[] = [];
  for (const k of def.keys) {
    for (const f of k.fields) {
      if (!Object.hasOwn(input, f) || out.includes(f)) continue;
      const a = k.fields.length === 1 ? k.of((x) => (x === f ? input[f] : "")) : normKey(input[f]);
      const b = k.fields.length === 1 ? k.of((x) => (x === f ? (stored[f] ?? "") : "")) : normKey(stored[f] ?? "");
      if (a !== null && a === b) out.push(f);
    }
  }
  return out;
}

const pick = (o: Record<string, unknown>, keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, o[k]]));

/** One row's keys: name → normalised value, for the keys the row carries. */
function rowKeys(def: SectionDef, input: Record<string, string>): Map<string, string> {
  const get: Getter = (f) => input[f] ?? "";
  const out = new Map<string, string>();
  for (const k of def.keys) {
    const v = k.of(get);
    if (v !== null) out.set(k.name, v);
  }
  return out;
}

type Resolution = { target: StoredRecord } | { conflict: Conflict } | { none: true };

/** How a stored record is named on the screen. */
const nameOf = (def: SectionDef, r: StoredRecord) => def.describe((f) => formString(r[f])) || "a record without a name";

/** A key as the row writes it ("123456", "K1234567 IL"). */
const keyValue = (k: MatchKey, input: Record<string, string>) =>
  k.fields
    .map((f) => input[f] ?? "")
    .filter(Boolean)
    .join(" ");

/** A stored record's strong key `k`, normalised, or null. */
const recordKey = (k: MatchKey, r: StoredRecord) => k.of((f) => formString(r[f]));

/** The record a row's keys find (no Record ID). */
function resolveByKeys(def: SectionDef, keys: Map<string, string>, index: KeyIndex, input: Record<string, string>): Resolution {
  const hits: { key: MatchKey; live: StoredRecord[]; archived: StoredRecord[] }[] = [];
  const strongOfRow = def.keys.filter((k) => k.strong && keys.has(k.name));
  // A distinct fallback key (a name) skips records whose strong key the row contradicts.
  const compatible = (k: MatchKey, r: StoredRecord) => !k.distinct || strongOfRow.every((sk) => recordKey(sk, r) === null || recordKey(sk, r) === keys.get(sk.name));
  const consult = (k: MatchKey) => {
    const v = keys.get(k.name);
    if (v === undefined) return;
    const all = (index.get(k.name)?.get(v) ?? []).filter((r) => k.strong || compatible(k, r));
    hits.push({ key: k, live: all.filter((r) => r.archived_at === null), archived: all.filter((r) => r.archived_at !== null) });
  };
  for (const k of def.keys) if (k.strong) consult(k);
  if (!hits.some((h) => h.live.length > 0 || h.archived.length > 0)) for (const k of def.keys) if (!k.strong) consult(k);

  const several = hits.find((h) => h.live.length > 1);
  if (several) return { conflict: { code: "several", key: several.key.label, claims: several.live.map((r) => ({ key: several.key.label, value: keyValue(several.key, input), record: nameOf(def, r) })) } };
  const ids = new Set(hits.flatMap((h) => h.live.map((r) => r.id)));
  if (ids.size > 1) {
    const claims = hits.filter((h) => h.live.length === 1).map((h) => ({ key: h.key.label, value: keyValue(h.key, input), record: nameOf(def, h.live[0]) }));
    return { conflict: { code: "keys_disagree", key: null, claims } };
  }
  if (ids.size === 1) return { target: hits.find((h) => h.live.length === 1)!.live[0] };
  const archived = hits.find((h) => h.archived.length > 0);
  if (archived) return { conflict: { code: "archived", key: archived.key.label } };
  return { none: true };
}

/**
 * The plan for `table` against `records` (every record of the room for the
 * section, archived ones included). `today` is todayIn(room tz), for the
 * forms' date rules; `edits` are the preview's corrections.
 */
export function planImport(table: ImportTable, records: readonly StoredRecord[], today: string, edits: CellEdits = {}): Plan {
  // The load history is planned by history.ts: it creates loads only, nothing is matched or filled.
  if (!isMasterSection(table.section)) throw new Error(`planImport: ${table.section} is not a master-data section`);
  const section = table.section;
  const def = SECTION_DEFS[section];
  const index = indexRecords(def, records);
  const byId = new Map(records.map((r) => [r.id.toLowerCase(), r]));

  // First pass: cells, keys and the record each row names.
  const read = table.rows.map((row) => {
    const cells = readCells(def, table, row, edits, today);
    const keys = rowKeys(def, cells.input);
    const id = row.recordId?.trim().toLowerCase() ?? null;
    const byRecordId = id !== null && UUID_RE.test(id) ? (byId.get(id) ?? null) : null;
    return { row, ...cells, keys, byRecordId, unknownId: id !== null && byRecordId === null };
  });

  const resolved = read.map((r): Resolution => {
    if (r.byRecordId) {
      if (r.byRecordId.archived_at !== null) return { conflict: { code: "archived_id", key: null } };
      // Its strong keys may not belong to another live record.
      for (const k of def.keys) {
        const v = r.keys.get(k.name);
        if (!k.strong || v === undefined) continue;
        const other = (index.get(k.name)?.get(v) ?? []).find((x) => x.archived_at === null && x.id !== r.byRecordId!.id);
        if (other) return { conflict: { code: "key_taken", key: k.label, claims: [{ key: k.label, value: keyValue(k, r.input), record: nameOf(def, other) }] } };
      }
      return { target: r.byRecordId };
    }
    return resolveByKeys(def, r.keys, index, r.input);
  });

  // Keys repeated on two rows of the file (FL-2): a strong key on any rows; a
  // fallback key on rows that would each make a new record, when one of the
  // two has no strong key (they cannot be told apart). Rows whose strong keys
  // differ are separate records, each noted.
  const counts = (i: number, k: MatchKey) => k.strong || "none" in resolved[i];
  const seen = new Map<string, number[]>();
  read.forEach((r, i) => {
    for (const k of def.keys) {
      const v = r.keys.get(k.name);
      if (v === undefined || !counts(i, k)) continue;
      const tag = `${k.name}=${v}`;
      seen.set(tag, [...(seen.get(tag) ?? []), i]);
    }
  });
  const strongKeys = def.keys.filter((k) => k.strong);
  const hasStrong = (j: number) => strongKeys.some((k) => read[j].keys.has(k.name));
  /** The strong key two rows both carry with different values (else the first one either carries). */
  const differingKey = (a: number, b: number) =>
    strongKeys.find((k) => read[a].keys.has(k.name) && read[b].keys.has(k.name) && read[a].keys.get(k.name) !== read[b].keys.get(k.name)) ?? strongKeys.find((k) => read[a].keys.has(k.name)) ?? strongKeys[0];
  const repeated = (i: number): { key: MatchKey; rows: number[] } | null => {
    const r = read[i];
    for (const k of def.keys) {
      const v = r.keys.get(k.name);
      if (v === undefined || !counts(i, k)) continue;
      const others = (seen.get(`${k.name}=${v}`) ?? []).filter((j) => j !== i && (k.strong || !hasStrong(i) || !hasStrong(j)));
      if (others.length > 0) return { key: k, rows: others.map((j) => read[j].row.rowNumber) };
    }
    return null;
  };
  const separateFrom = (i: number): PlannedRow["separate"] => {
    const r = read[i];
    for (const k of def.keys) {
      const v = r.keys.get(k.name);
      if (k.strong || v === undefined || !counts(i, k)) continue;
      const others = (seen.get(`${k.name}=${v}`) ?? []).filter((j) => j !== i);
      if (others.length > 0) return { key: k.label, rows: others.map((j) => read[j].row.rowNumber), by: differingKey(i, others[0]).label };
    }
    return null;
  };

  // A stored record named by two rows.
  const targetRows = new Map<string, number[]>();
  resolved.forEach((x, i) => {
    if ("target" in x) targetRows.set(x.target.id, [...(targetRows.get(x.target.id) ?? []), read[i].row.rowNumber]);
  });

  /** Fields in the order of the file's columns (the section's fields), then the form's. */
  const order = [...def.fields.map((f) => f.key), ...def.formKeys];
  const byField = (a: CellError, b: CellError) => order.indexOf(a.field) - order.indexOf(b.field);

  const rows: PlannedRow[] = read.map((r, i) => {
    const res = resolved[i];
    const target = "target" in res ? res.target : null;
    const base = target ? recordInput(def, target) : {};
    const getRow: Getter = (f) => r.input[f] ?? base[f] ?? "";
    const out: PlannedRow = {
      rowNumber: r.row.rowNumber,
      label: "error",
      record: def.describe(target ? (f) => base[f] ?? "" : getRow) || `Row ${r.row.rowNumber}`,
      recordId: target?.id ?? null,
      changed: [],
      kept: [],
      conflict: null,
      unknownId: r.unknownId,
      separate: null,
      errors: [],
      values: null,
      expectedUpdatedAt: target?.updated_at ?? null,
    };

    if (r.errors.length > 0) {
      // Every error of the row at once (FL-4): the cells that could not be read, and the form's checks of the others.
      const p = def.parse(withClears(def, target ? { ...base, ...r.input } : { ...def.defaults, ...r.input }), today);
      const more = p.ok ? [] : parseErrors(p.fieldErrors, r.text, target ? base : def.defaults).filter((e) => !r.errors.some((x) => x.field === e.field));
      return { ...out, errors: [...r.errors, ...more].sort(byField) };
    }
    const dup = repeated(i);
    if (dup) return { ...out, label: "conflict", conflict: { code: "duplicate_in_file", key: dup.key.label, rows: dup.rows } };
    if ("conflict" in res) return { ...out, label: "conflict", conflict: res.conflict, recordId: null, expectedUpdatedAt: null };
    const others = target ? (targetRows.get(target.id) ?? []).filter((n) => n !== r.row.rowNumber) : [];
    if (others.length > 0) return { ...out, label: "conflict", conflict: { code: "same_record_in_file", key: null, rows: others } };

    if (!target) {
      const p = def.parse({ ...def.defaults, ...r.input }, today);
      if (!p.ok) return { ...out, errors: parseErrors(p.fieldErrors, r.text, def.defaults).sort(byField) };
      return { ...out, label: "new", changed: Object.keys(r.input), values: p.value, separate: separateFrom(i) };
    }

    const same = sameKeySpelling(def, r.input, base);
    const input = Object.fromEntries(Object.entries(r.input).filter(([f]) => !same.includes(f)));
    // A dated registration cell turns "No expiration date" off (clears): the file states a date.
    const all = def.parse(withClears(def, { ...base, ...input }), today);
    if (!all.ok) return { ...out, errors: parseErrors(all.fieldErrors, r.text, base).sort(byField) };
    const differs = Object.keys(input).filter((f) => !sameValue(all.value[f], target[f]));

    if (r.byRecordId) {
      if (differs.length === 0) return { ...out, label: "same" };
      return { ...out, label: "update", changed: differs, values: pick(all.value, writtenColumns(def, differs)) };
    }

    const fills = differs.filter((f) => isEmptyValue(target[f]));
    const kept = differs.filter((f) => !isEmptyValue(target[f]));
    if (fills.length === 0) return { ...out, label: "same", kept };
    const fillInput = withClears(def, { ...base, ...Object.fromEntries(fills.map((f) => [f, input[f]])) });
    const p = def.parse(fillInput, today);
    if (!p.ok) return { ...out, kept, errors: parseErrors(p.fieldErrors, r.text, base) };
    return { ...out, label: "fill", changed: fills, kept, values: pick(p.value, writtenColumns(def, fills)) };
  });

  const labelCounts: Record<RowLabel, number> = { new: 0, same: 0, fill: 0, update: 0, conflict: 0, error: 0 };
  for (const r of rows) labelCounts[r.label]++;
  const named = new Set(rows.filter((r) => r.recordId !== null && r.label !== "conflict").map((r) => r.recordId));
  const untouched = records.filter((r) => r.archived_at === null && !named.has(r.id)).length;
  return { section, rows, counts: labelCounts, untouched };
}

/** Rows a person may choose: everything but Conflict and Error. Chosen at first: New, Will fill, Will update. */
export const isSelectable = (r: Pick<PlannedRow, "label">) => r.label !== "conflict" && r.label !== "error";
export const isPreselected = (r: Pick<PlannedRow, "label">) => r.label === "new" || r.label === "fill" || r.label === "update";
