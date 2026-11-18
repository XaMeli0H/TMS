// What the Import screen shows of a plan and of an apply (Phase 12). Pure:
// the server builds these from a plan; the client renders them.
import { CUSTOMER_FORM_SCHEMA } from "@/lib/customers/form";
import { errorMessage } from "@/lib/errors/messages";
import type { ImportOutcome, ImportResultCounts, ImportResultRow } from "@/types/database";
import { COLUMN_DEFS } from "./columns";
import { conflictText, LABEL_TEXT, type Plan, type PlannedRow, type RowLabel } from "./match";
import type { ImportSection } from "./sections";
import type { HistoryPlan } from "./history";
import type { ImportTable } from "./table";

/** Cell errors listed for editing in place (the design: up to 50). */
export const MAX_LISTED_ERRORS = 50;

export interface RowView {
  row: number;
  label: RowLabel;
  record: string;
  /** "Will fill 2 fields" etc., or the label alone. */
  text: string;
  changed: string[];
  kept: string[];
  conflict: string | null;
  /** The note of a Record ID that is not a record of this company (UNKNOWN_ID_NOTE), or null. */
  unknownId: string | null;
  /** "Same name as row 5; kept as a separate record because the driver number differs.", or null. */
  note: string | null;
  errors: string[];
}

/** The note of a new row that shares a name (or address) with other new rows but differs in a strong key. */
export function separateNote(s: NonNullable<PlannedRow["separate"]>): string {
  const rows = `row${s.rows.length === 1 ? "" : "s"} ${s.rows.slice(0, 5).join(", ")}${s.rows.length > 5 ? "…" : ""}`;
  return `Same ${s.key} as ${rows}; kept as a separate record because the ${s.by} differs.`;
}

/** A row whose Record ID was malformed or another company's (FL-13). */
export const UNKNOWN_ID_NOTE = "The record ID in this row is not one of this company's records, so the row was matched by its other columns.";

/**
 * The sentence of a cell error: a choice says which values it takes ("Use
 * one of: Owned, Financed."; a time zone gives an example), a flag says Yes
 * or No, payment terms give examples, a number field that got no number gives
 * its own example when it has one; every other code is the forms' own sentence
 * (errorMessage).
 */
export function cellErrorMessage(section: ImportSection, key: string, code: string): string {
  const f = COLUMN_DEFS[section].fields.find((x) => x.key === key);
  if (f && code === "invalid") {
    if (f.kind === "enum" && f.key === "timezone") return "Use a US time zone, for example Central.";
    if (f.kind === "enum" && f.options && f.options.length > 0) return `Use one of: ${f.options.map((o) => o.label).join(", ")}.`;
    if (f.kind === "bool") return "Use Yes or No.";
  }
  if (f?.example && (code === "import_not_number" || code === "import_not_whole_number")) {
    return `Enter ${code === "import_not_whole_number" ? "a whole number" : "a number"}, for example ${f.example}.`;
  }
  if (f?.kind === "terms" && (code === "invalid" || code === "out_of_range")) {
    const { min, max } = CUSTOMER_FORM_SCHEMA.payment_terms_days;
    return `Use a number of days from ${min} to ${max}, for example Net 30, or Due on receipt.`;
  }
  return errorMessage(code);
}

export interface CellErrorView {
  row: number;
  field: string;
  label: string;
  value: string;
  message: string;
}

export interface PreviewView {
  runId: string;
  fileName: string;
  section: ImportSection;
  by: ImportTable["by"];
  ignored: string[];
  counts: Record<RowLabel, number>;
  /** Live records of the room the file does not name; null for the load history, which only adds. */
  untouched: number | null;
  rows: RowView[];
  errors: CellErrorView[];
  errorCount: number;
}

/** A field's label in its section ("Unit number"); a form field without a column gets its key in words. */
export function fieldLabel(section: ImportSection, key: string): string {
  const f = COLUMN_DEFS[section].fields.find((x) => x.key === key);
  if (f) return f.label;
  const words = key.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const fieldsWord = (n: number) => `${n} field${n === 1 ? "" : "s"}`;

/** The row's label as the preview prints it: "Will fill 2 fields", "Will update 1 field", "New". */
export function labelText(r: Pick<PlannedRow, "label" | "changed">): string {
  if (r.label === "fill" || r.label === "update") return `${LABEL_TEXT[r.label]} ${fieldsWord(r.changed.length)}`;
  return LABEL_TEXT[r.label];
}

export function previewView(plan: Plan, table: ImportTable, run: { id: string; file_name: string }): PreviewView {
  const s = plan.section;
  const label = (k: string) => fieldLabel(s, k);
  const rows: RowView[] = plan.rows.map((r) => ({
    row: r.rowNumber,
    label: r.label,
    record: r.record,
    text: labelText(r),
    changed: r.changed.map(label),
    kept: r.kept.map(label),
    conflict: r.conflict ? conflictText(r.conflict) : null,
    unknownId: r.unknownId ? UNKNOWN_ID_NOTE : null,
    note: r.separate ? separateNote(r.separate) : null,
    errors: r.errors.map((e) => `${label(e.field)}: ${cellErrorMessage(s, e.field, e.code)}`),
  }));
  const all = plan.rows.flatMap((r) => r.errors.map((e) => ({ row: r.rowNumber, field: e.field, label: label(e.field), value: e.value, message: cellErrorMessage(s, e.field, e.code) })));
  return {
    runId: run.id,
    fileName: run.file_name,
    section: s,
    by: table.by,
    ignored: table.ignored,
    counts: plan.counts,
    untouched: plan.untouched,
    rows,
    errors: all.slice(0, MAX_LISTED_ERRORS),
    errorCount: all.length,
  };
}

/** The result's label of each outcome, in the order the summary lists them. */
export const OUTCOME_TEXT: Record<ImportOutcome, string> = {
  created: "Created",
  filled: "Filled",
  updated: "Updated",
  same: "Already there",
  not_chosen: "Not chosen",
  conflict: "Conflict",
  error: "Error",
  failed: "Failed",
  skipped: "Skipped",
};

/** The outcomes that wrote a record. */
export const WRITTEN_OUTCOMES: readonly ImportOutcome[] = ["created", "filled", "updated"];

export const emptyCounts = (): ImportResultCounts => ({ created: 0, filled: 0, updated: 0, same: 0, not_chosen: 0, conflict: 0, error: 0, failed: 0, skipped: 0 });

export function countOutcomes(rows: readonly ImportResultRow[]): ImportResultCounts {
  const c = emptyCounts();
  for (const r of rows) if (Object.hasOwn(c, r.outcome)) c[r.outcome]++;
  return c;
}

/** How a count reads in the summary: "2 created", "1 already there", "3 conflicts". */
function countWords(k: ImportOutcome, n: number): string {
  const plural = n === 1 ? "" : "s";
  if (k === "conflict" || k === "error") return `${n} ${k}${plural}`;
  return `${n} ${OUTCOME_TEXT[k].toLowerCase()}`;
}

/**
 * "3 created · 2 filled · 1 already there · 1 not chosen · 1 conflict"
 * (zeros left out); "Nothing written" when all are zero. A count stored by an
 * older run ("skipped") reads as it did.
 */
export function countsText(c: Partial<Record<string, unknown>>): string {
  const parts = (Object.keys(OUTCOME_TEXT) as ImportOutcome[])
    .map((k) => [k, Object.hasOwn(c, k) ? Number(c[k]) : 0] as const)
    .filter(([, n]) => Number.isInteger(n) && n > 0)
    .map(([k, n]) => countWords(k, n));
  return parts.length > 0 ? parts.join(" · ") : "Nothing written";
}

/** The tone of an outcome's label. */
export function outcomeTone(o: ImportOutcome): "ok" | "bad" | "neutral" | "warn" {
  if (o === "failed" || o === "error" || o === "conflict") return "bad";
  if (o === "created" || o === "filled" || o === "updated") return "ok";
  return "neutral";
}

/**
 * The preview of a Loads (history) file (history.ts): New, Conflict or Error
 * per row, the cells to fix with their sentences, no "stay as they are" count.
 */
export function historyPreviewView(plan: HistoryPlan, table: ImportTable, run: { id: string; file_name: string }): PreviewView {
  const rows: RowView[] = plan.rows.map((r) => ({
    row: r.rowNumber,
    label: r.label,
    record: r.record,
    text: r.label === "new" ? "New" : LABEL_TEXT[r.label],
    changed: [],
    kept: [],
    conflict: r.conflict,
    unknownId: null,
    note: null,
    errors: r.errors.map((e) => `${fieldLabel("loads", e.field)}: ${e.message}`),
  }));
  const all = plan.rows.flatMap((r) => r.errors.map((e) => ({ row: r.rowNumber, field: e.field, label: fieldLabel("loads", e.field), value: e.value, message: e.message })));
  return {
    runId: run.id,
    fileName: run.file_name,
    section: "loads",
    by: table.by,
    ignored: table.ignored,
    counts: plan.counts,
    untouched: null,
    rows,
    errors: all.slice(0, MAX_LISTED_ERRORS),
    errorCount: all.length,
  };
}
