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
  // ── Phase 1 Task 1: master-data field codes (parseForm, fieldErrorFromPg) ──
  required: "Required.",
  too_long: "Too long.",
  invalid: "Check this value.",
  invalid_state: "Use a 2-letter US state code.",
  invalid_email: "Enter a valid email.",
  invalid_phone: "Enter a 10-digit US phone number.",
  invalid_zip: "Use a 5-digit ZIP or ZIP+4.",
  invalid_vin: "A VIN has 17 letters and digits, without I, O or Q.",
  invalid_date: "Enter a real date.",
  out_of_range: "Out of range.",
  duplicate: "Already used by another record in your company.",
  restore_duplicate: "Another active record already uses this number. Change or archive it first, then restore.",
  too_many_rows: "Too many rows to export. Narrow the list with filters and try again.",
  // ── end Phase 1 Task 1 ──
  // ── Phase 1 Task 3: drivers and teams ──
  before_hire: "Must be on or after the hire date.",
  invalid_choice: "Choose one of the listed options.",
  restore_duplicate_name: "Another active team already uses this name. Rename or archive it first, then restore.",
  // ── end Phase 1 Task 3 ──
  // ── Phase 1 Task 5: customers ──
  restore_duplicate_mc: "Another active customer already uses this MC number. Change or archive it first, then restore.",
  // ── end Phase 1 Task 5 ──
  // ── Phase 1 Task 6: places ──
  coordinates_incomplete: "Enter both latitude and longitude, or neither.",
  geocoder_off: "Address lookup is off. Enter coordinates by hand.",
  geocode_no_match: "No match for this address.",
  // ── end Phase 1 Task 6 ──
  // ── Phase 1 Task 4: equipment assignments ──
  asset_taken: "This unit is with another driver. Confirm take over to move it.",
  driver_inactive: "Terminated or archived drivers cannot hold equipment.",
  asset_archived: "This unit is archived.",
  assignment_conflict: "This driver's equipment changed at the same moment. Reload and try again.",
  // ── end Phase 1 Task 4 ──
};

/** Sentence for `code`; an unknown code gets the generic sentence. */
export function errorMessage(code: string): string {
  return Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : GENERIC;
}
