// Rules for a new password. Pure, used by setInitialPassword.
//
// bcrypt, behind Supabase Auth, reads at most 72 bytes; a longer password would
// be silently cut, so it is refused instead. Bytes, not characters: "ж" is two.

export const MIN_PASSWORD = 10;
export const MAX_PASSWORD_BYTES = 72;

/** The sentence to show, or null when the pair is acceptable. */
export function passwordProblem(password: string, confirm: string): string | null {
  if ([...password].length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  // The limit is in bytes, so the message does not promise a number of characters.
  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) return "This password is too long.";
  if (password !== confirm) return "The passwords do not match.";
  return null;
}
