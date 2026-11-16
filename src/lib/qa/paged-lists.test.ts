// Scanner: a paged list never fails on a page past its end (QA MON-1).
//
// PostgREST answers `.range()` past the last row with HTTP 416 (PGRST103), and
// a list that throws on it turns an old link (?page=99) into "Something went
// wrong". Every list that reads one page with its total (`{ count: "exact" }`
// together with `.range(`), or pages a database function by offset
// (`p_offset`), therefore goes through readPage (src/lib/supabase/paged.ts,
// unit-tested in paged.test.ts), which shows the last existing page instead.
// The few exceptions are listed below with their reason.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = "src";
const SELF = "src/lib/qa/paged-lists.test.ts";

/** Files that read a counted range without readPage, each with its reason. */
const EXEMPT: Record<string, string> = {
  // The master-data lists' runner: its own clamp (head count, then the last page), proven by run-list.test.ts.
  "src/lib/masterdata/run-list.ts": "own clamp, run-list.test.ts",
  // A fixed preview of the first rows (range(0, N - 1)) with the total for "and N more": never past the end.
  "src/components/teams/team-detail.tsx": "first rows only",
  // The helper itself.
  "src/lib/supabase/paged.ts": "the helper",
};

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p.split("\\").join("/"));
  }
  return out;
}

/** A counted read of rows (not a head-only count). */
const COUNTED = /count:\s*"exact"\s*}/;

export function pagesWithoutHelper(files: { path: string; text: string }[]): string[] {
  return files
    .filter(({ path }) => path !== SELF && !Object.hasOwn(EXEMPT, path))
    .filter(({ text }) => (COUNTED.test(text) && text.includes(".range(")) || /\bp_offset\b/.test(text))
    .filter(({ text }) => !/\breadPage\s*(<[^>]*>)?\s*\(/.test(text))
    .map(({ path }) => path);
}

describe("paged lists", () => {
  it("every counted page read goes through readPage (a page past the end shows the last page)", () => {
    const files = walk(ROOT).map((path) => ({ path, text: readFileSync(path, "utf8") }));
    expect(pagesWithoutHelper(files)).toEqual([]);
  });

  it("the exemptions still exist (a stale entry hides nothing)", () => {
    const files = new Set(walk(ROOT));
    for (const path of Object.keys(EXEMPT)) expect(files.has(path)).toBe(true);
  });

  it("catches a list that pages by hand", () => {
    const text = `const { data, count } = await db.from("x").select("*", { count: "exact" }).order("id").range(from, to);`;
    expect(pagesWithoutHelper([{ path: "src/lib/x/queries.ts", text }])).toEqual(["src/lib/x/queries.ts"]);
    expect(pagesWithoutHelper([{ path: "src/lib/x/queries.ts", text: `svc.rpc("f", { p_offset: from })` }])).toEqual(["src/lib/x/queries.ts"]);
    expect(pagesWithoutHelper([{ path: "src/lib/x/queries.ts", text: `${text}\nreadPage(page, 50, read)` }])).toEqual([]);
    // A head-only count with a range elsewhere (readAll) is not a page read.
    expect(pagesWithoutHelper([{ path: "src/lib/x/queries.ts", text: `select("id", { count: "exact", head: true }); readAll((f, t) => q.range(f, t))` }])).toEqual([]);
  });
});
