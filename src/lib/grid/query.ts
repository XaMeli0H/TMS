// Paging contract between the grid and the screens that query for it.

/** The default page size; exports and screens with their own sizes keep using it. */
export const PAGE_SIZE = 50;
/** The sizes a user may pick in the pager, besides "all" (spec 2026-12-01, B3). */
export const PAGE_SIZES = [50, 100, 150] as const;
/** "All" is one page of at most this many rows: a guard against a huge page. */
export const ALL_ROWS_CAP = 1000;

export type PageSize = (typeof PAGE_SIZES)[number] | "all";

/** A stored or posted page size; anything unknown is 50. */
export function parsePageSize(v: unknown): PageSize {
  if (v === "all") return "all";
  const n = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
  return (PAGE_SIZES as readonly unknown[]).includes(n) ? (n as PageSize) : PAGE_SIZE;
}

/** Rows on one page of this size. */
export function rowsPerPage(size: PageSize): number {
  return size === "all" ? ALL_ROWS_CAP : size;
}

/** Zero-based inclusive row range of a 1-based page, for `.range(from, to)`. */
export function pageRange(page: number, size: PageSize = PAGE_SIZE): { from: number; to: number } {
  const n = rowsPerPage(size);
  const from = size === "all" ? 0 : (page - 1) * n;
  return { from, to: from + n - 1 };
}

/** Number of pages for `total` rows; at least 1. "All" is always one page. */
export function lastPage(total: number, size: PageSize = PAGE_SIZE): number {
  if (size === "all") return 1;
  return Math.max(1, Math.ceil(total / size));
}
