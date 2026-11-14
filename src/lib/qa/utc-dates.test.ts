// Scanner: "today" is never taken in UTC.
//
// `new Date().toISOString().slice(0, 10)` is the UTC date. In Chicago it is
// already tomorrow from 6 pm (7 pm in summer): a load created in the evening
// gets the wrong day, and it never shows in daytime tests. Use `todayIn(tz)`
// from `src/lib/format/datetime.ts` with the room's time zone.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SELF = "src/lib/qa/utc-dates.test.ts";
/** `.toISOString()` or `.toJSON()`, optionally `?.`, then the first 10 characters or the part before "T". */
const UTC_DATE =
  /\.to(?:ISOString|JSON)\(\)\s*\??\.\s*(?:(?:slice|substring|substr)\(\s*0\s*,\s*10\s*\)|split\(\s*["'`]T["'`]\s*\)\s*(?:\[\s*0\s*\]|\??\.\s*at\(\s*0\s*\)|\.shift\(\s*\)))/;

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(e.name)) out.push(full.split("\\").join("/"));
  }
  return out;
}

describe("the pattern itself (non-vacuity)", () => {
  it("matches the usual spellings", () => {
    expect(UTC_DATE.test("new Date().toISOString().slice(0, 10)")).toBe(true);
    expect(UTC_DATE.test("d.toISOString().slice(0,10)")).toBe(true);
    expect(UTC_DATE.test("now.toISOString()\n  .substring(0, 10)")).toBe(true);
    expect(UTC_DATE.test('d.toISOString().split("T")[0]')).toBe(true);
    expect(UTC_DATE.test("d.toISOString().split('T').at(0)")).toBe(true);
    expect(UTC_DATE.test("d.toISOString()?.slice(0,10)")).toBe(true);
    expect(UTC_DATE.test("d?.toISOString()?.substring(0, 10)")).toBe(true);
    expect(UTC_DATE.test("new Date().toJSON().slice(0,10)")).toBe(true);
    expect(UTC_DATE.test("todayIn(tz)")).toBe(false);
    expect(UTC_DATE.test('d.toISOString().split(".")[0]')).toBe(false);
    expect(UTC_DATE.test("x.toISOString()")).toBe(false);
  });
});

describe("the user's date is not taken in UTC", () => {
  it("no UTC date (toISOString/toJSON cut to the date) under src/", () => {
    const files = walk("src").filter((f) => f !== SELF);
    expect(files.length).toBeGreaterThan(5);
    const bad = files.filter((f) => UTC_DATE.test(readFileSync(f, "utf8")));
    expect(bad, "That is the UTC date. Use todayIn(tz) from src/lib/format/datetime.ts with the room's time zone.").toEqual([]);
  });
});
