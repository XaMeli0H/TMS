// The list search box as a PostgREST filter (QA MON-5). Pure.
//
// A search looks for the typed text literally, as a substring, in any of the
// list's columns: `col.ilike."%text%"`, joined into one `or=(…)`.
//   - LIKE wildcards are escaped, not dropped: `%` and `_` match themselves,
//     and so does the escape character `\` (Postgres LIKE escapes with `\`).
//   - The pattern is a double-quoted PostgREST value, so `,` `(` `)` `.` `:`
//     cannot end the condition or open a new one; inside the quotes `"` and
//     `\` are escaped with a backslash (PostgREST's quoted-value rule).
//   - `*` is left out: PostgREST turns every `*` of a like/ilike value into
//     `%`, quoted or not, so it cannot be searched literally.
// A query that is empty after that (blank, or only `*`) is no search at all,
// and the URL parsers clear the box with it.

/** At most this many characters of the query are searched. */
export const SEARCH_MAX = 60;

/** Control characters and lone surrogates: never typed, never searched. */
const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f]|[\ud800-\udfff]/gu;

/** The text the search looks for: no `*` or control characters, trimmed, at most SEARCH_MAX characters ("" = no search). */
export function sanitizeSearch(q: string): string {
  const s = q.replace(/\*/g, "").replace(UNPRINTABLE, "").trim();
  return Array.from(s).slice(0, SEARCH_MAX).join("").trim();
}

/** `text` as a LIKE pattern matching it literally anywhere: `%…%` with `\`, `%` and `_` escaped. */
export function likeContains(text: string): string {
  return `%${text.replace(/[\\%_]/g, "\\$&")}%`;
}

/** `value` as a double-quoted PostgREST filter value. */
export function quotePostgrest(value: string): string {
  return `"${value.replace(/["\\]/g, "\\$&")}"`;
}

/** The PostgREST `or` of a case-insensitive substring search over `columns`; null without a search. */
export function searchOr(q: string, columns: readonly string[]): string | null {
  const s = sanitizeSearch(q);
  if (s === "" || columns.length === 0) return null;
  const value = quotePostgrest(likeContains(s));
  return columns.map((c) => `${c}.ilike.${value}`).join(",");
}
