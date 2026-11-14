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
  // ── Phase 2 Task 2: loads (validate, form, status machine, billing) ──
  pickup_required: "Add at least one pickup.",
  delivery_required: "Add at least one delivery.",
  first_stop_pickup: "The first stop must be a pickup.",
  last_stop_delivery: "The last stop must be a delivery.",
  window_end_before_start: "The window ends before it starts.",
  stops_out_of_order: "Stops must be in time order.",
  nonexistent_time: "This time does not exist that day because the clocks change.",
  invalid_money: "Enter a dollar amount such as 1,250.00.",
  too_many_stops: "A load can have up to 20 stops.",
  too_many_charges: "A load can have up to 20 charges.",
  stop_locked: "This stop has been reached already. It cannot be moved, removed or changed to another place.",
  time_in_future: "This time is in the future.",
  time_before_previous: "This time is earlier than the last time recorded on this load.",
  // Returned by the status machine and billing too; wording from the Phase 2 plan (Task 3 step 4).
  crew_required: "Assign a driver and a truck first.",
  no_next_step: "There is no next step for this load.",
  no_previous_step: "There is no step to go back to.",
  billing_started: "Billing has started for this load. Ask accounting to reset it first.",
  not_delivered: "Billing status changes after delivery.",
  invalid_transition: "This change is not allowed.",
  // Shared with Phase 1 equipment (another branch); merge keeps one key each.
  driver_inactive: "This driver is terminated or archived.",
  asset_archived: "This unit is archived.",
  // ── end Phase 2 Task 2 ──
  // ── Phase 1 Task 4: equipment assignments ──
  asset_taken: "This unit is with another driver. Confirm take over to move it.",
  // driver_inactive and asset_archived: one key each, defined in the Phase 2 block above.
  assignment_conflict: "This driver's equipment changed at the same moment. Reload and try again.",
  // ── end Phase 1 Task 4 ──
  // ── Phase 2 Task 3: load functions and their database rules ──
  // crew_required, no_next_step, no_previous_step, billing_started, not_delivered, invalid_transition,
  // driver_inactive and asset_archived: defined above with the brief's wording.
  // Also said for a stop id posted twice or not of this load, and for more than 20 stops (fix round 1).
  stops_invalid: "Check the stops: each stop once, a pickup first, a delivery last, at most 20.",
  time_too_old: "This time is too far in the past.",
  charges_locked: "Charges are locked once the load is billed.",
  note_required: "Add a note.",
  not_cancellable: "Delivered or cancelled loads cannot be cancelled.",
  load_cancelled: "Cancelled loads cannot be changed.",
  // ── end Phase 2 Task 3 ──
  // ── Phase 2 Task 5: picker searches ──
  search_failed: "Could not search. Try again.",
  // ── end Phase 2 Task 5 ──
};

/** Sentence for `code`; an unknown code gets the generic sentence. */
export function errorMessage(code: string): string {
  return Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : GENERIC;
}
