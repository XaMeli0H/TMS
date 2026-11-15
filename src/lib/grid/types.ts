import type { ReactNode } from "react";

export interface ColumnDef<Row> {
  key: string;
  header: string;
  /** Pixel width; columns without one share the rest of the table. */
  width?: number;
  align?: "left" | "right";
  sortable?: boolean;
  hideable?: boolean;
  defaultHidden?: boolean;
  cell: (row: Row) => ReactNode;
  /** Plain text for the CSV export; without it a text or number `cell` is used. */
  csv?: (row: Row) => string;
  /** The CSV fields this column becomes, each with its own header, in place of `header` and `csv` (one column on screen, several in the export). */
  csvFields?: { header: string; value: (row: Row) => string }[];
}

export type FilterDef = { key: string; label: string } & (
  | { type: "enum"; options: { value: string; label: string }[] }
  | { type: "text" }
  | { type: "date" }
);

export interface GridTabDef {
  key: string;
  label: string;
  count?: number;
}

/** What parseGridState accepts for one filter; derive the list from the FilterDef list with filterSchemas. */
export type FilterSchema =
  | { key: string; type: "enum"; values: readonly string[] }
  | { key: string; type: "text" }
  | { key: string; type: "date" };

export interface GridFilters {
  enums: Record<string, string[]>;
  texts: Record<string, string>;
  dates: Record<string, { from: string | null; to: string | null }>;
}

/**
 * The list state read from the URL. After parseGridState every value is validated
 * against the schema and safe to hand to a query builder: tab and sort keys are
 * listed names, enum values are listed values, a text is one trimmed string of at
 * most 100 characters (still user input: bind it as a parameter, never splice it
 * into a filter expression), dates are real YYYY-MM-DD with from <= to, `page` is
 * an integer 1..100000, `id` is a uuid and `q` is at most 100 characters.
 */
export interface GridState {
  tab: string | null;
  sort: { key: string; dir: "asc" | "desc" } | null;
  filters: GridFilters;
  q: string;
  page: number;
  id: string | null;
}

export interface GridSchema {
  tabs?: readonly string[];
  defaultTab?: string;
  sortable: readonly string[];
  filters: readonly FilterSchema[];
  defaultSort?: { readonly key: string; readonly dir: "asc" | "desc" };
}

export interface ColumnPrefs {
  order: string[];
  hidden: string[];
  widths: Record<string, number>;
}
