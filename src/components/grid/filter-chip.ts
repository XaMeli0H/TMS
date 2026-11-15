// The filter chips of the list toolbars (GridFilters, ChoiceFilter and the
// hand-built toolbars such as Maintenance): a plain module, so server and
// client components read the same strings.

/** A filter chip with a value (or the search). */
export const FILTER_CHIP = "inline-flex items-center gap-1.5 whitespace-nowrap rounded-small border border-line bg-raised px-[9px] py-1 text-text2";
/** The dashed chip of a filter not in use. */
export const FILTER_GHOST = "inline-flex items-center gap-1.5 whitespace-nowrap rounded-small border border-dashed border-line px-[9px] py-1 text-muted hover:text-text";
