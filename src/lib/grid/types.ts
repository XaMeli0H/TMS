import type { ReactNode } from "react";

export interface ColumnDef<Row> {
  key: string;
  header: string;
  /** Pixel width; columns without one share the rest of the table. */
  width?: number;
  align?: "left" | "right";
  sortable?: boolean;
  hideable?: boolean;
  /** false: the cell is never wrapped by the row link (it holds buttons of its own); the link goes on the next column. */
  link?: false;
  /** Stays the first column: the Columns menu cannot move it or move another column before it (a first cell that holds a link of its own is wrapped by the row link, so it must not move). */
  pinned?: boolean;
  defaultHidden?: boolean;
  cell: (row: Row) => ReactNode;
  /** Plain text for the CSV export; without it a text or number `cell` is used. */
  csv?: (row: Row) => string;
  /** Several CSV columns for this one grid column (loads: "Driver · Truck" → Driver, Truck, Trailer); used instead of `csv`. */
  csvColumns?: { header: string; csv: (row: Row) => string }[];
  /**
   * Where the column goes on a phone's card row (docs/mobile.md): "primary" on the first line (the
   * record's name, its status; a right-aligned one at the line's end), "secondary" on the line under
   * it, "tertiary" on a third, quieter line, "hidden" not on the card. Unset: phoneRoles' defaults.
   */
  phone?: PhoneRole;
  /** The card's content for this column on a phone, when the table cell is too wide or has two lines (Pickup → "Green Bay, WI · Sun 11/29"). */
  phoneCell?: (row: Row) => ReactNode;
}

export type PhoneRole = "primary" | "secondary" | "tertiary" | "hidden";

export type FilterDef = { key: string; label: string } & (
  | {
      type: "enum";
      options: { value: string; label: string }[];
      /** Values a link may carry (named in the chip) that the menu never offers, e.g. a deactivated member from the Reports screen. */
      hiddenOptions?: { value: string; label: string }[];
    }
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
  /** The search box's short placeholder ("Search loads"); "Search" without one (ListSpec.searchPlaceholder). */
  searchPlaceholder?: string;
  /** The fuller hint (what it searches, that Enter runs it): the box's accessible name and tooltip (fix wave 1115, item 9). */
  searchHint?: string;
}

export interface ColumnPrefs {
  order: string[];
  hidden: string[];
  widths: Record<string, number>;
}
