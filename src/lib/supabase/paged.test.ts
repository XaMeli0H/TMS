import { readAll, readPage } from "./paged";

function source(total: number) {
  const calls: [number, number][] = [];
  const page = async (from: number, to: number) => {
    calls.push([from, to]);
    const rows = Array.from({ length: Math.max(0, Math.min(to, total - 1) - from + 1) }, (_, i) => from + i);
    return { data: rows, error: null };
  };
  return { calls, page };
}

describe("readAll", () => {
  it("reads past PostgREST's silent 1000-row cap, page by page", async () => {
    const { calls, page } = source(2345);
    const rows = await readAll(page);
    expect(rows).toHaveLength(2345);
    expect(rows[2344]).toBe(2344);
    expect(calls).toEqual([
      [0, 499],
      [500, 999],
      [1000, 1499],
      [1500, 1999],
      [2000, 2499],
    ]);
  });

  it("an exact multiple needs one more, empty page", async () => {
    const { calls, page } = source(4);
    expect(await readAll(page, 2)).toEqual([0, 1, 2, 3]);
    expect(calls).toEqual([
      [0, 1],
      [2, 3],
      [4, 5],
    ]);
  });

  it("null data is an empty page", async () => {
    expect(await readAll(async () => ({ data: null, error: null }))).toEqual([]);
  });

  it("an error fails the whole read instead of returning a partial list", async () => {
    let n = 0;
    const page = async () => (n++ === 0 ? { data: [1, 2], error: null } : { data: null, error: { message: "boom" } });
    await expect(readAll(page, 2)).rejects.toThrow("boom");
  });

  it("rejects a page size that would loop forever", async () => {
    await expect(readAll(async () => ({ data: [], error: null }), 0)).rejects.toThrow();
  });
});

/** A list of `total` rows answering like PostgREST: an offset above the total is 416 (PGRST103, no count), at the total an empty page. */
function counted(total: number, opts: { failOn?: number; shrinkTo?: number } = {}) {
  const calls: [number, number][] = [];
  let n = total;
  const page = async (from: number, to: number) => {
    calls.push([from, to]);
    if (opts.failOn === from) return { data: null, error: { code: "XX000", message: "boom" }, count: null };
    const rows = from > n ? null : Array.from({ length: Math.max(0, Math.min(to, n - 1) - from + 1) }, (_, i) => from + i);
    if (opts.shrinkTo !== undefined) n = opts.shrinkTo;
    if (rows === null) return { data: null, error: { code: "PGRST103", message: "Requested range not satisfiable" }, count: null };
    return { data: rows, error: null, count: total };
  };
  return { calls, page };
}

describe("readPage", () => {
  it("reads the requested page with the total", async () => {
    const { calls, page } = counted(120);
    expect(await readPage(2, 50, page)).toEqual({ rows: Array.from({ length: 50 }, (_, i) => 50 + i), total: 120, page: 2 });
    expect(calls).toEqual([[50, 99]]);
  });

  it("shows the last page for a page far past the end (416, no count)", async () => {
    const { calls, page } = counted(120);
    const r = await readPage(99, 50, page);
    expect(r).toEqual({ rows: Array.from({ length: 20 }, (_, i) => 100 + i), total: 120, page: 3 });
    expect(calls).toEqual([[4900, 4949], [0, 49], [100, 149]]);
  });

  it("shows the last page for a page that starts exactly at the total (empty page)", async () => {
    const { page } = counted(100);
    const r = await readPage(3, 50, page);
    expect(r).toMatchObject({ total: 100, page: 2 });
  });

  it("shows page 1 when the list fits on one page", async () => {
    const { calls, page } = counted(7);
    expect(await readPage(2, 50, page)).toEqual({ rows: [0, 1, 2, 3, 4, 5, 6], total: 7, page: 1 });
    expect(calls).toHaveLength(2);
  });

  it("shows an empty first page for an empty list", async () => {
    expect(await readPage(1, 50, counted(0).page)).toEqual({ rows: [], total: 0, page: 1 });
    expect(await readPage(5, 50, counted(0).page)).toEqual({ rows: [], total: 0, page: 1 });
  });

  it("reads a page that is not a whole number from 1 as page 1", async () => {
    for (const p of [0, -3, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const { calls, page } = counted(10);
      expect(await readPage(p, 50, page)).toMatchObject({ page: 1, total: 10 });
      expect(calls[0]).toEqual([0, 49]);
    }
  });

  it("returns other errors instead of hiding them", async () => {
    expect(await readPage(1, 50, counted(10, { failOn: 0 }).page)).toEqual({ error: { code: "XX000", message: "boom" } });
    expect(await readPage(9, 50, counted(60, { failOn: 0 }).page)).toEqual({ error: { code: "XX000", message: "boom" } });
  });

  it("falls back to the first page when rows vanish between the reads", async () => {
    const { page } = counted(120, { shrinkTo: 40 });
    expect(await readPage(9, 50, page)).toMatchObject({ page: 1 });
  });
});
