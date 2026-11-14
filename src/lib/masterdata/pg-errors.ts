// Maps a Postgres constraint violation back to the form field it concerns.
// The app validates first; this catches what only the database can know (a
// unique number taken meanwhile) and the rare check the app let through. Pure.

const CONSTRAINT_RE = /constraint "([^"]+)"/;

/**
 * 23505 (unique) → "duplicate", 23503 (foreign key) and 23514 (check) → "invalid",
 * for a constraint listed in `constraints` (constraint or unique index name → field).
 * Anything else, or an unlisted constraint, is null: the caller treats it as a form error.
 */
export function fieldErrorFromPg(err: { code?: string; message: string }, constraints: Record<string, string>): { field: string; code: "duplicate" | "invalid" } | null {
  const code = err.code === "23505" ? "duplicate" : err.code === "23503" || err.code === "23514" ? "invalid" : null;
  if (!code) return null;
  const name = CONSTRAINT_RE.exec(err.message)?.[1];
  if (!name || !Object.hasOwn(constraints, name)) return null;
  return { field: constraints[name], code };
}
