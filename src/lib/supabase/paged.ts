// Reads a growing table completely, page by page.
//
// PostgREST returns at most 1000 rows per request, with status 200 and no
// error: code that reads "all rows" in one request silently gets the first
// thousand. Growing tables are therefore read through `readAll`.

/** Rows per request, well under the PostgREST cap. */
const PAGE_SIZE = 500;

type PageResult<T> = { data: T[] | null; error: { message: string } | null };

/**
 * Calls `page(from, to)` until a page comes back shorter than `pageSize`.
 * `page` must apply `.range(from, to)` and an explicit `.order(...)` on a unique
 * key, or pages may overlap or repeat. A failed page throws: a partial list
 * that looks complete is worse than an error.
 */
export async function readAll<T>(
  page: (from: number, to: number) => PromiseLike<PageResult<T>>,
  pageSize: number = PAGE_SIZE,
): Promise<T[]> {
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new Error(`readAll: invalid page size ${pageSize}`);
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await page(from, from + pageSize - 1);
    if (error) throw new Error(`readAll failed at rows ${from}-${from + pageSize - 1}: ${error.message}`);
    const chunk = data ?? [];
    rows.push(...chunk);
    if (chunk.length < pageSize) return rows;
  }
}
