// English sentence for each ActionError code. Later modules add their own codes here.

const GENERIC = "Something went wrong. Try again.";

const MESSAGES: Record<string, string> = {
  unauthenticated: "Your session has ended. Sign in again.",
  session_unavailable: "We could not check your session right now. Try again in a moment.",
  forbidden: "You don't have access to this.",
  no_room: "You are not in a company yet. Ask your admin for an invite.",
  not_found: "This record no longer exists.",
  invalid_input: "Some fields are not valid. Check them and try again.",
  stale_record: "Someone else changed this record. Reload it and try again.",
  conflict: "This conflicts with an existing record.",
  // The write before the audit insert has already happened; say so honestly.
  audit_failed: "The change was saved but not recorded in the history. Tell your admin.",
  last_owner: "A company needs at least one active owner.",
  grant_ceiling: "You can only give access you have yourself.",
  self_demote: "You can't reduce your own access.",
  link_expired: "This link has expired. Ask your admin for a new one.",
  save_failed: "We could not save that. Try again.",
};

/** Sentence for `code`; an unknown code gets the generic sentence. */
export function errorMessage(code: string): string {
  return Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : GENERIC;
}
