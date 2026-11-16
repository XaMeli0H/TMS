// What the Import screen shows of a plan and of an apply (Phase 12). Pure:
// the server builds these from a plan; the client renders them.
import { errorMessage } from "@/lib/errors/messages";
import type { ImportOutcome, ImportResultCounts, ImportResultRow } from "@/types/database";
import { SECTION_DEFS } from "./fields";
import { conflictText, LABEL_TEXT, type Plan, type PlannedRow, type RowLabel } from "./match";
import type { ImportSection } from "./sections";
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
  unknownId: boolean;
  errors: string[];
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
  untouched: number;
  rows: RowView[];
  errors: CellErrorView[];
  errorCount: number;
}

/** A field's label in its section ("Unit number"); a form field without a column gets its key in words. */
export function fieldLabel(section: ImportSection, key: string): string {
  const f = SECTION_DEFS[section].fields.find((x) => x.key === key);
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
    unknownId: r.unknownId,
    errors: r.errors.map((e) => `${label(e.field)}: ${errorMessage(e.code)}`),
  }));
  const all = plan.rows.flatMap((r) => r.errors.map((e) => ({ row: r.rowNumber, field: e.field, label: label(e.field), value: e.value, message: errorMessage(e.code) })));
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

export const OUTCOME_TEXT: Record<ImportOutcome, string> = {
  created: "Created",
  filled: "Filled",
  updated: "Updated",
  skipped: "Skipped",
  failed: "Failed",
};

export const emptyCounts = (): ImportResultCounts => ({ created: 0, filled: 0, updated: 0, skipped: 0, failed: 0 });

export function countOutcomes(rows: readonly ImportResultRow[]): ImportResultCounts {
  const c = emptyCounts();
  for (const r of rows) c[r.outcome]++;
  return c;
}

/** "3 created · 2 filled · 1 skipped" (zeros left out); "Nothing written" when all are zero. */
export function countsText(c: Partial<ImportResultCounts>): string {
  const parts = (Object.keys(OUTCOME_TEXT) as ImportOutcome[]).filter((k) => (c[k] ?? 0) > 0).map((k) => `${c[k]} ${OUTCOME_TEXT[k].toLowerCase()}`);
  return parts.length > 0 ? parts.join(" · ") : "Nothing written";
}
