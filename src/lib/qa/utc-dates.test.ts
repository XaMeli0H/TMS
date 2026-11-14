// Scanner: "today" is never taken in UTC.
//
// `new Date().toISOString().slice(0, 10)` is the UTC date. In Chicago it is
// already tomorrow from 6 pm (7 pm in summer): a load created in the evening
// gets the wrong day, and it never shows in daytime tests. Use `todayIn(tz)`
// from `src/lib/format/datetime.ts` with the room's time zone.
//
// Final review D, Minor 2: the server's own zone is no better than UTC (the
// server's zone is not the room's), so the local-calendar spellings are
// flagged too: `.getFullYear()`, `.getMonth()`, `.getDate()`,
// `.toDateString()` and `.toLocaleDateString(…)` without a `timeZone`
// option; and `scripts/` is scanned as well as `src/` (the seed writes dated
// history). `getUTC…()` stays allowed: it is calendar arithmetic on a date
// that is already a calendar date, not "today".
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SELF = "src/lib/qa/utc-dates.test.ts";
/** `.toISOString()` or `.toJSON()`, optionally `?.`, then the first 10 characters or the part before "T". */
const UTC_DATE =
  /\.to(?:ISOString|JSON)\(\)\s*\??\.\s*(?:(?:slice|substring|substr)\(\s*0\s*,\s*10\s*\)|split\(\s*["'`]T["'`]\s*\)\s*(?:\[\s*0\s*\]|\??\.\s*at\(\s*0\s*\)|\.shift\(\s*\)))/;

/** A calendar date read in the server's own zone. */
const LOCAL_DATE = /\.(?:getFullYear|getMonth|getDate)\(\s*\)|\.toDateString\(\s*\)/;

/** `.toLocaleDateString(…)` whose arguments do not name a timeZone (parentheses balanced). */
function localeDateWithoutZone(text: string): boolean {
  for (let at = text.indexOf(".toLocaleDateString("); at >= 0; at = text.indexOf(".toLocaleDateString(", at + 1)) {
    let depth = 0;
    let end = at + ".toLocaleDateString".length;
    for (; end < text.length; end++) {
      if (text[end] === "(") depth++;
      else if (text[end] === ")" && --depth === 0) break;
    }
    if (!/\btimeZone\b/.test(text.slice(at, end))) return true;
  }
  return false;
}

/** Any spelling of a server-zone or UTC "today". */
const serverDate = (text: string) => UTC_DATE.test(text) || LOCAL_DATE.test(text) || localeDateWithoutZone(text);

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

  it("matches the server-zone spellings (final review D, Minor 2)", () => {
    expect(serverDate('new Date().toLocaleDateString("en-CA")')).toBe(true);
    expect(serverDate("d.toLocaleDateString()")).toBe(true);
    expect(serverDate('d.toLocaleDateString("en-US", { month: "short" })')).toBe(true);
    expect(serverDate("`${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`")).toBe(true);
    expect(serverDate("new Date().toDateString()")).toBe(true);
    expect(serverDate('d.toLocaleDateString("en-CA", { timeZone: tz })')).toBe(false);
    expect(serverDate("t.getUTCFullYear() === y && t.getUTCDate() === d")).toBe(false);
    expect(serverDate("todayIn(tz)")).toBe(false);
  });
});

describe("the user's date is not taken in UTC", () => {
  it("no UTC or server-zone date under src/ or scripts/", () => {
    const files = [...walk("src"), ...walk("scripts")].filter((f) => f !== SELF);
    expect(files.length).toBeGreaterThan(5);
    expect(files.some((f) => f.startsWith("scripts/"))).toBe(true);
    const bad = files.filter((f) => serverDate(readFileSync(f, "utf8")));
    expect(bad, "That is the UTC date. Use todayIn(tz) from src/lib/format/datetime.ts with the room's time zone.").toEqual([]);
  });
});
