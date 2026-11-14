// References to other rows of the room (a driver's team, a team's manager)
// chosen from a list the form offered. The database refuses an id of another
// room (composite foreign keys); this refuses, before the write and next to
// the field, any id the form did not offer. Pure.

/**
 * Field errors ("invalid_choice") for every reference in `values` that is
 * neither null, nor among `offered[field]`, nor the record's `current` value
 * (an edit keeps a team archived since, or a manager deactivated since).
 */
export function checkOffered(
  values: Record<string, unknown>,
  offered: Record<string, readonly string[]>,
  current?: Record<string, string | null> | null,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const [field, ids] of Object.entries(offered)) {
    const v = values[field];
    if (v === null || v === undefined) continue;
    if (typeof v === "string" && (ids.includes(v) || current?.[field] === v)) continue;
    errors[field] = "invalid_choice";
  }
  return errors;
}

/**
 * The name shown for a member reference (a driver's fleet manager, a team's
 * manager) in grids, exports and panels: the readable name; "Inactive member"
 * when the id is set but no name is readable (a deactivated member's profile
 * is hidden by RLS), as the edit forms say; null when there is no reference.
 * An active member whose profile has an empty name reads "Unnamed member", as
 * in the pickers.
 */
export function memberReferenceName(id: string | null, name: string | null): string | null {
  if (name) return name;
  if (!id) return null;
  return name === "" ? "Unnamed member" : "Inactive member";
}
