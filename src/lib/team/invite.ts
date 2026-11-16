// Validation of the invite form (src/lib/actions/team.ts). Pure, no I/O.
import { cleanName } from "@/lib/shell/choices";

/** RFC 5321 caps a forward path at 254 characters. */
export const MAX_EMAIL = 254;
/** Same limit as the profile form (src/lib/actions/shell.ts). */
export const MAX_NAME = 120;

// One "@", no spaces, a dot in the domain, nothing empty around them. Deliberately
// plain: Auth has the final say; this catches typos before an account is created.
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

/** The address as stored and compared: trimmed, lower case. */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** A well-formed address (already normalised), within the length limit. */
export function isValidEmail(email: string): boolean {
  return email.length <= MAX_EMAIL && EMAIL_RE.test(email);
}

/** The email is checked first; codes are keys of src/lib/errors/messages.ts. */
export function validateInvite(input: { email: string; fullName: string }): { ok: true } | { ok: false; field: "email" | "fullName"; code: string } {
  const email = normalizeEmail(input.email);
  if (email.length > MAX_EMAIL || !EMAIL_RE.test(email)) return { ok: false, field: "email", code: "invalid_email" };
  const name = cleanName(input.fullName);
  if (!name) return { ok: false, field: "fullName", code: "name_required" };
  if (name.length > MAX_NAME) return { ok: false, field: "fullName", code: "name_too_long" };
  return { ok: true };
}
