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
//
// What it catches, exactly (fix round 1, ruling 5): `.toISOString()` or
// `.toJSON()` cut to the day in the same expression (slice/substring/substr
// to 10, or split("T") taking the first part); the same ISO string kept in a
// variable and cut later (the initialiser may span lines, as in
// `new Date()` and `.toISOString()` on two lines); the local getters and `.toDateString()`; and
// `.toLocaleDateString(…)` without `timeZone`; and, in non-test code under
// src/, `.toLocaleTimeString(…)` and `Intl.DateTimeFormat(…)` without
// `timeZone`, and `.toLocaleString(…)` with a date or time option
// (dateStyle, timeStyle, weekday, year, month, day, hour, minute, second,
// timeZoneName, hour12, hourCycle) and no `timeZone` (formattedWithoutZone).
// What it does not catch: a date formatted through a bare `toLocaleString()`
// or `toLocaleString("en-US")` — numbers use the same call and the scanner
// cannot know the receiver's type; options passed in a variable to
// `toLocaleString`; and a date built some other way (a regex on the ISO
// string, a Date passed through helpers).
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

/**
 * Fix round 1, ruling 5 (a): an ISO string kept in a variable and cut to the day later:
 * `const iso = d.toISOString(); … iso.slice(0, 10)` (or substring/substr, or split("T")).
 */
function storedIsoCut(text: string): boolean {
  for (const m of text.matchAll(/\b(?:const|let|var)\s+(\w+)\s*(?::[^=;]+)?=[^;]*?\.to(?:ISOString|JSON)\(\s*\)\s*;?/g)) {
    const name = m[1];
    const cut = new RegExp(`\\b${name}\\s*\\??\\.\\s*(?:(?:slice|substring|substr)\\(\\s*0\\s*,\\s*10\\s*\\)|split\\(\\s*["'\`]T["'\`]\\s*\\))`);
    if (cut.test(text.slice((m.index ?? 0) + m[0].length))) return true;
  }
  return false;
}

/** Option keys that make a `toLocaleString` call a date or time format. */
const DATE_OPTION = /\b(?:dateStyle|timeStyle|weekday|year|month|day|hour|minute|second|timeZoneName|hour12|hourCycle)\s*:/;

/**
 * Fix round 1, ruling 5 (b), as decided in the addendum: a date or time formatted in the
 * server's zone. The date-only APIs `toLocaleDateString`, `toLocaleTimeString` and
 * `Intl.DateTimeFormat` count when their call does not name a `timeZone`. `toLocaleString`, which
 * numbers use too, counts only with a date or time option (DATE_OPTION) and no `timeZone`.
 * Parentheses are balanced. Applied to non-test code under src/.
 */
function formattedWithoutZone(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\.toLocale(?:Date|Time)?String\(|\bIntl\.DateTimeFormat\(/g)) {
    const at = m.index ?? 0;
    let depth = 0;
    let end = at + m[0].length - 1;
    for (; end < text.length; end++) {
      if (text[end] === "(") depth++;
      else if (text[end] === ")" && --depth === 0) break;
    }
    const call = text.slice(at, end);
    if (/\btimeZone\b/.test(call)) continue;
    if (m[0] === ".toLocaleString(" && !DATE_OPTION.test(call)) continue; // a number, or a date we cannot tell from one
    out.push(text.slice(at, Math.min(end + 1, at + 80)));
  }
  return out;
}

/** Any spelling of a server-zone or UTC "today" this scanner knows (see the header). */
const serverDate = (text: string) => UTC_DATE.test(text) || LOCAL_DATE.test(text) || localeDateWithoutZone(text) || storedIsoCut(text);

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

  it("matches an ISO string kept in a variable and cut later (fix round 1, ruling 5)", () => {
    expect(serverDate("const iso = new Date().toISOString();\nconst day = iso.slice(0, 10);")).toBe(true);
    expect(serverDate("let s: string = d.toISOString();\nreturn s.substring(0,10);")).toBe(true);
    expect(serverDate('const iso = d.toISOString();\nconst [day] = iso.split("T");')).toBe(true);
    expect(serverDate("const iso = new Date()\n  .toISOString();\nconst day = iso.slice(0, 10);")).toBe(true);
    expect(serverDate("const iso = d.toISOString();\nreturn { at: iso };")).toBe(false);
    expect(serverDate("const iso = d.toISOString();\nother.slice(0, 10);")).toBe(false);
  });

  it("finds date formatting without a time zone (fix round 1, ruling 5 and addendum)", () => {
    // must fail: each covered shape
    expect(formattedWithoutZone("d.toLocaleDateString()")).toHaveLength(1);
    expect(formattedWithoutZone('d.toLocaleDateString("en-US", { month: "short" })')).toHaveLength(1);
    expect(formattedWithoutZone('d.toLocaleTimeString("en-US", { hour: "2-digit" })')).toHaveLength(1);
    expect(formattedWithoutZone("d.toLocaleTimeString()")).toHaveLength(1);
    expect(formattedWithoutZone('new Intl.DateTimeFormat("en-CA").format(new Date())')).toHaveLength(1);
    expect(formattedWithoutZone("Intl.DateTimeFormat(undefined, opts)")).toHaveLength(1);
    expect(formattedWithoutZone('d.toLocaleString("en-US", { dateStyle: "short" })')).toHaveLength(1);
    expect(formattedWithoutZone('d.toLocaleString("en-US", { hour: "2-digit", minute: "2-digit" })')).toHaveLength(1);
    expect(formattedWithoutZone("d.toLocaleString(undefined, {\n  weekday: 'short',\n})")).toHaveLength(1);
    expect(formattedWithoutZone('d.toLocaleString("en-US", { hour12: false })')).toHaveLength(1);
    // must pass: a time zone named, and the number cases of toLocaleString
    expect(formattedWithoutZone('new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "2-digit" })')).toEqual([]);
    expect(formattedWithoutZone('d.toLocaleString("en-US", { timeZone: tz, dateStyle: "short" })')).toEqual([]);
    expect(formattedWithoutZone('d.toLocaleTimeString("en-US", { timeZone: tz })')).toEqual([]);
    expect(formattedWithoutZone("n.toLocaleString()")).toEqual([]);
    expect(formattedWithoutZone('r.geofence_radius_m.toLocaleString("en-US")')).toEqual([]);
    expect(formattedWithoutZone('miles.toLocaleString("en-US", { maximumFractionDigits: 1 })')).toEqual([]);
    expect(formattedWithoutZone('cents.toLocaleString("en-US", { style: "currency", currency: "USD" })')).toEqual([]);
    expect(formattedWithoutZone("formatDayTime(at, tz)")).toEqual([]);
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

  it("no date or time formatted without a time zone in non-test code under src/", () => {
    const files = walk("src").filter((f) => f !== SELF && !/\.test\.[cm]?[jt]sx?$/.test(f));
    const hits = files.flatMap((f) => formattedWithoutZone(readFileSync(f, "utf8")).map((h) => `${f}: ${h}`));
    expect(hits, "Pass { timeZone: tz } (the room's zone or the place's), or use the formatters in src/lib/format/.").toEqual([]);
  });

});
