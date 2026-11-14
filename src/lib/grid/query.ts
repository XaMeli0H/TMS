// Paging contract between the grid and the screens that query for it.

export const PAGE_SIZE = 50;

/** Zero-based inclusive row range of a 1-based page, for `.range(from, to)`. */
export function pageRange(page: number): { from: number; to: number } {
  const from = (page - 1) * PAGE_SIZE;
  return { from, to: from + PAGE_SIZE - 1 };
}

/** Number of pages for `total` rows; at least 1. */
export function lastPage(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}
