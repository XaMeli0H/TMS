// The columns of every import section, for what all sections share: telling
// a file's section from its headers, mapping its columns (table.ts), naming a
// field in a message (view.ts) and the downloaded file (workbook.ts). Pure.
import { SECTION_DEFS, type SectionDef } from "./fields";
import { HISTORY_FIELDS, HISTORY_REQUIRED_COLUMNS, HISTORY_SHEET } from "./history-fields";
import type { ImportSection } from "./sections";

export type ColumnDef = Pick<SectionDef, "fields" | "requiredColumns" | "sheet">;

export const COLUMN_DEFS: Record<ImportSection, ColumnDef> = {
  ...SECTION_DEFS,
  loads: { fields: HISTORY_FIELDS, requiredColumns: HISTORY_REQUIRED_COLUMNS, sheet: HISTORY_SHEET },
};
