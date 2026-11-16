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

/** PostgREST's answer (HTTP 416) to an offset past the last row. */
export const RANGE_NOT_SATISFIABLE = "PGRST103";

type PgError = { code?: string; message: string };
type CountedPage<T> = { data: T[] | null; error: PgError | null; count: number | null };

/** One page of a list with its total and the page actually shown, or the read's error. */
export type ReadPageResult<T> = { rows: T[]; total: number; page: number; error?: undefined } | { error: PgError };

/**
 * One page (1-based `requested`, `pageSize` rows) of a list read with
 * `{ count: "exact" }`. `read(from, to)` must apply `.range(from, to)` and an
 * explicit order ending in a unique key.
 *
 * A page past the end is never an error: PostgREST answers an offset above
 * the total with 416 (PGRST103, no count) and an offset equal to it with an
 * empty page. Either way the first page is read for the total and the last
 * existing page is shown (page 1, empty, for an empty list). A page that is not
 * a whole number from 1 reads as page 1. Any other error is returned.
 */
export async function readPage<T>(requested: number, pageSize: number, read: (from: number, to: number) => PromiseLike<CountedPage<T>>): Promise<ReadPageResult<T>> {
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new Error(`readPage: invalid page size ${pageSize}`);
  const want = Number.isSafeInteger(requested) && requested >= 1 ? Math.min(requested, Math.floor(Number.MAX_SAFE_INTEGER / pageSize)) : 1;
  const at = (n: number) => read((n - 1) * pageSize, n * pageSize - 1);
  const past = (e: PgError | null) => e?.code === RANGE_NOT_SATISFIABLE;

  const res = await at(want);
  if (res.error && !past(res.error)) return { error: res.error };
  const rows = res.data ?? [];
  if (!res.error && (rows.length > 0 || want === 1)) return { rows, total: res.count ?? rows.length, page: want };

  // Past the end: the first page carries the total.
  const first = want === 1 ? res : await at(1);
  if (first.error) return past(first.error) ? { rows: [], total: 0, page: 1 } : { error: first.error };
  const total = first.count ?? (first.data ?? []).length;
  const last = Math.max(1, Math.ceil(total / pageSize));
  if (last === 1) return { rows: first.data ?? [], total, page: 1 };
  const end = await at(last);
  if (end.error && !past(end.error)) return { error: end.error };
  // Rows vanished between the reads: show the first page rather than fail.
  if (end.error || (end.data ?? []).length === 0) return { rows: first.data ?? [], total, page: 1 };
  return { rows: end.data ?? [], total: end.count ?? total, page: last };
}
