import { readAll } from "./paged";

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
