// The shape of an update's `changes` in an audit payload (fix round 2, ruling 2).
// record_audit_event (migration 0001) refuses anything else; this states the
// same rule for the app's own tests (src/lib/audit/shape.test.ts). Pure.

/** A column-style key: a lower-case letter, then lower-case letters, digits and underscores; at most 63 characters. */
export const CHANGE_KEY = /^[a-z][a-z0-9_]{0,62}$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Why `payload.changes` would be refused, or null: an object of column-style keys whose values are exactly `{ from, to }`. */
export function changesProblem(payload: Record<string, unknown>): string | null {
  if (!Object.hasOwn(payload, "changes")) return null;
  const changes = payload.changes;
  if (!isObject(changes)) return "changes is not an object";
  for (const [key, value] of Object.entries(changes)) {
    if (!CHANGE_KEY.test(key)) return `key ${JSON.stringify(key)} is not a column name`;
    if (!isObject(value) || Object.keys(value).length !== 2 || !Object.hasOwn(value, "from") || !Object.hasOwn(value, "to")) return `${key} is not a {from, to} pair`;
  }
  return null;
}
