// Rules for a new password. Pure, used by setInitialPassword and changePassword.
//
// bcrypt, behind Supabase Auth, reads at most 72 bytes; a longer password would
// be silently cut, so it is refused instead. Bytes, not characters: "ж" is two.

export const MIN_PASSWORD = 10;
export const MAX_PASSWORD_BYTES = 72;

export const MISMATCH = "The passwords do not match.";
export const ENTER_CURRENT = "Enter your current password.";
export const WRONG_CURRENT = "The current password is not right.";
export const SAME_PASSWORD = "Choose a password you have not used before.";

/** The sentence to show, or null when the pair is acceptable. */
export function passwordProblem(password: string, confirm: string): string | null {
  if ([...password].length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  // The limit is in bytes, so the message does not promise a number of characters.
  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) return "This password is too long.";
  if (password !== confirm) return MISMATCH;
  return null;
}

/** Field of the change-password form a message belongs to. */
export type PasswordFields = { current?: string; password?: string; confirm?: string };

/**
 * Checks of the change-password form that need no server: the current
 * password is there, the new one passes passwordProblem, and it differs from
 * the current one. Null when the server may go on and check the current one.
 */
export function changePasswordProblems(current: string, password: string, confirm: string): PasswordFields | null {
  const out: PasswordFields = {};
  if (!current) out.current = ENTER_CURRENT;
  const problem = passwordProblem(password, confirm);
  if (problem === MISMATCH) out.confirm = problem;
  else if (problem) out.password = problem;
  else if (current && password === current) out.password = SAME_PASSWORD;
  return Object.keys(out).length ? out : null;
}
