// The grid on a phone (docs/mobile.md): which column goes where on a card row, and the count on the
// Filters button. Pure, safe to import from client components.
import type { FilterDef, GridSchema, GridState, PhoneRole } from "./types";

/** Secondary columns a card shows when no column of the list chooses its own. */
export const DEFAULT_SECONDARY = 2;

/**
 * The phone role of each column of `columns` (the visible ones, in the order shown). A column's own
 * `phone` wins. Then: the first column is primary (the record's name) unless some column is primary
 * on its own; a column keyed "status" is primary (the pill beside the name); when no column is
 * secondary or tertiary on its own, the next DEFAULT_SECONDARY columns are secondary; everything
 * else is hidden.
 */
export function phoneRoles(columns: readonly { key: string; phone?: PhoneRole }[]): Record<string, PhoneRole> {
  const roles: Record<string, PhoneRole> = {};
  const anyPrimary = columns.some((c) => c.phone === "primary");
  const anySecondary = columns.some((c) => c.phone === "secondary" || c.phone === "tertiary");
  let secondaries = 0;
  columns.forEach((c, i) => {
    let role: PhoneRole;
    if (c.phone) role = c.phone;
    else if ((i === 0 && !anyPrimary) || c.key === "status") role = "primary";
    else if (!anySecondary && secondaries < DEFAULT_SECONDARY) role = "secondary";
    else role = "hidden";
    if (role === "secondary" && !c.phone) secondaries++;
    roles[c.key] = role;
  });
  return roles;
}

/** How many filters of `filters` are set in `state`: the number on the phone's Filters button (the search box is on screen, the sort is not a filter). */
export function activeFilterCount(filters: readonly FilterDef[], state: GridState): number {
  let n = 0;
  for (const f of filters) {
    if (f.type === "enum" && (state.filters.enums[f.key]?.length ?? 0) > 0) n++;
    else if (f.type === "text" && (state.filters.texts[f.key] ?? "") !== "") n++;
    else if (f.type === "date" && (state.filters.dates[f.key]?.from || state.filters.dates[f.key]?.to)) n++;
  }
  return n;
}

/** True when `state` is sorted another way than the schema's default (the Filters sheet offers "Default order" then). */
export function isCustomSort(schema: Pick<GridSchema, "defaultSort">, state: Pick<GridState, "sort">): boolean {
  const d = schema.defaultSort;
  if (!state.sort) return false;
  return !d || d.key !== state.sort.key || d.dir !== state.sort.dir;
}
