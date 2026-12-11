// English sentence for each ActionError code. Later modules add their own codes here.
import { dateRangeMessage } from "@/lib/format/date-range";
import { formatDate } from "@/lib/format/datetime";
import { formatCents } from "@/lib/format/money";

const GENERIC = "Something went wrong. Try again.";

const MESSAGES: Record<string, string> = {
  unauthenticated: "Your session has ended. Sign in again.",
  session_unavailable: "We could not check your session right now. Try again in a moment.",
  forbidden: "You don't have access to this.",
  // The Turnstile check on the sign-in and "Forgot password" forms said no, or never finished (src/lib/captcha).
  captcha_failed: "The security check did not pass. Complete it and try again.",
  auto_import_needs_trucks_edit: "Turning this on needs the right to edit trucks.",
  // True for a person never invited, deactivated, or whose company was archived (fix round 1, ruling 2; as the no-room page).
  no_room: "You have no active company. Ask your company's admin for access.",
  platform_room_required: "Enter a room first (Platform, Rooms): the change is logged there.",
  not_found: "This record no longer exists.",
  invalid_input: "Some fields are not valid. Check them and try again.",
  rate_con_no_key: "Reading rate confirmations is not set up",
  trip_size: "A trip has 2 to 5 loads",
  trip_load_closed: "Delivered or cancelled loads cannot join a trip",
  trip_load_taken: "A load is already in another trip",
  trip_crew_mismatch: "The loads have different drivers or trucks",
  trip_order_invalid: "That order breaks a load's own stop order",
  trip_miles_frozen: "A load of this trip is delivered or billed. Its miles stay as they are",
  rate_con_limit: "Today's limit of 100 rate confirmations is reached",
  rate_con_refused: "The document could not be read",
  rate_con_failed: "The document could not be read. Try again or fill the form by hand",
  rate_con_too_large: "This file is over 4 MB.",
  rate_con_type: "Upload a PDF, JPEG or PNG file.",
  invalid_key: "Paste an Anthropic API key. It starts with sk-ant-.",
  stale_record: "Someone else changed this record. Reload it and try again.",
  // The form was opened in another room than the session's (another tab switched company).
  room_changed: "You switched company in another tab. Reload this page.",
  conflict: "This conflicts with an existing record.",
  // The write before the audit insert has already happened; say so honestly.
  audit_failed: "The change was saved but not recorded in the history. Tell your admin.",
  email_not_set_up: "Email is not set up. Ask the platform administrator to invite this person or send the link.",
  link_daily_cap: "Too many links for this person today. Try again tomorrow.",
  invite_daily_cap: "You have sent 50 invitations today. Try again tomorrow.",
  last_owner: "A company needs at least one active owner.",
  grant_ceiling: "You can only give access you have yourself.",
  self_demote: "You can't reduce your own access.",
  // Fix round 1, ruling 4: one's own module rights are locked (the form says the same).
  self_rights: "You can't change your own rights.",
  link_expired: "This link has expired. Ask your admin for a new one.",
  save_failed: "We could not save that. Try again.",
  // Fleet tags (0053): a live tag name is unique in the room, whatever its case.
  tag_name_taken: "A tag with this name already exists.",
  // The status menu of a driver row: the form asks for the date next to the status.
  terminated_on_required: "Enter the termination date in the driver form first.",
  // Team and company settings (Task 7).
  owner_only: "Only an owner can change an owner or make someone an owner.",
  // ACC-11: a non-owner's Owner flag (posted by hand); the member form says the same under the box.
  owner_flag_only: "Only an owner can change who is an owner.",
  cannot_deactivate_self: "You can't deactivate yourself.",
  member_inactive: "This member is deactivated. Activate them first.",
  already_member: "This person is already on the team. Find them in the list.",
  invite_failed: "We could not create the invite. Try again.",
  invite_not_pending: "A new link can't be made for this person here. Ask the platform administrator if they can't sign in.",
  name_required: "Enter the person's name.",
  name_too_long: "Keep the name under 120 characters.",
  title_too_long: "Keep the title under 80 characters.",
  company_name_required: "Enter the company name.",
  company_name_too_long: "Keep the company name under 120 characters.",
  invalid_timezone: "Choose a time zone from the list.",
  // Task 7, fix round 1.
  invite_unavailable: "We could not invite this person. Try again.",
  invite_platform_admin: "This is a platform administrator's account. Platform administrators enter every company without being added.",
  invite_existing_account: "An account with this email already exists. Tick Add existing account and reset its password to take it over.",
  invite_account_mismatch: "This account's email no longer matches the invited address. It can't be added or re-linked from here.",
  invite_retry: "Something changed while this was being saved. Try again.",
  invite_pending_elsewhere: "Another company's invite for this email is not finished yet. Try again later.",
  record_changed: "This was changed by someone else. Reload and try again.",
  // Platform rooms (Task 8).
  room_name_required: "Enter the room name.",
  room_name_too_long: "Keep the room name under 120 characters.",
  // Decision 9: the platform admin's create and rename; restore says what to do first.
  room_name_taken: "A company with this name already exists.",
  room_name_taken_restore: "A company with this name already exists. Rename this one before restoring it.",
  room_archived: "This room is archived. Restore it to enter it.",
  // The platform admin's version of audit_failed: there is no admin above them to tell.
  platform_audit_failed: "The change was saved but could not be recorded in the history. The server log has the details.",
  // ── Phase 1 Task 1: master-data field codes (parseForm, fieldErrorFromPg) ──
  required: "Required.",
  too_long: "Too long.",
  invalid: "Check this value.",
  invalid_state: "Use a 2-letter US state code.",
  invalid_email: "Enter a valid email.",
  invalid_phone: "Enter a valid US phone number, like 312-555-0100.",
  invalid_zip: "Use a 5-digit ZIP or ZIP+4.",
  invalid_vin: "A VIN has 17 letters and digits, without I, O or Q.",
  invalid_date: "Enter a real date.",
  permit_expiry_not_saved: "The permit was uploaded, but its expiry was not saved. Set it on the permit.",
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
  zone_needs_coordinates: "A zone needs coordinates.",
  coordinates_incomplete: "Enter both latitude and longitude, or neither.",
  geocoder_off: "Address lookup is off. Enter coordinates by hand.",
  geocode_no_match: "No match for this address.",
  // ── end Phase 1 Task 6 ──
  // ── Phase 2 Task 2: loads (validate, form, status machine, billing) ──
  pickup_required: "Add at least one pickup.",
  delivery_required: "Add at least one delivery.",
  first_stop_pickup: "The first stop must be a pickup.",
  co_driver_same: "Pick a different driver.",
  co_driver_needs_driver: "Pick the driver first.",
  last_stop_delivery: "The last stop must be a delivery.",
  window_end_before_start: "The window ends before it starts.",
  stops_out_of_order: "Stops must be in time order.",
  nonexistent_time: "This time does not exist that day because the clocks change.",
  // Pending charges (0047): approval refused on an invoiced or cancelled load, and the list's limit.
  pending_locked: "This load is already invoiced. Void the invoice to add a charge.",
  pending_tonu_only: "A cancelled load takes a TONU charge only.",
  pending_too_many: "A load can have up to 50 pending charges.",
  invalid_money: "Enter a dollar amount such as 1,250.00.",
  invalid_miles: "Enter miles as a number such as 412,300.",
  // The load form's miles (numeric(10,1)): more decimals are refused, not rounded (QA ops, OPS-7).
  miles_one_decimal: "Enter miles with one decimal place, such as 412.5.",
  too_many_stops: "A load can have up to 20 stops.",
  too_many_charges: "A load can have up to 20 charges.",
  stop_locked: "This stop has been reached already. It cannot be moved, removed or changed to another place.",
  time_in_future: "This time is in the future.",
  // Without the limit; with it the status dialog says "… earlier than the previous step (Sat 11/14 15:32)." (stepTimeMessage).
  time_before_previous: "This time is earlier than the previous step on this load.",
  // Returned by the status machine and billing too; wording from the Phase 2 plan (Task 3 step 4).
  crew_required: "Assign a driver and a truck first.",
  no_next_step: "There is no next step for this load.",
  no_previous_step: "There is no step to go back to.",
  billing_started: "Billing has started for this load. Ask accounting to reset it first.",
  // Load history (0031): a client write to an imported load other than its notes.
  imported_load_locked: "This load was imported from your previous system and cannot be changed.",
  // Home time (colleague point 6, migration 0051).
  driver_home_time: "This driver is on home time during the trip.",
  home_time_overlap: "This driver already has home time on these days.",
  home_time_load_conflict: "This driver has a load on these days. Move or reassign it first.",
  home_time_order: "The last day can't be before the first day.",
  home_time_too_long: "Keep home time to 90 days or less.",
  // 0031: a city place of imported history, archived for good.
  imported_place_locked: "This place was made by the load history import and stays archived.",
  // 0031: undo of an upload whose apply is still writing.
  import_still_applying: "This upload is still being written. Try again in a minute.",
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
  seat_primary_required: "Assign the truck's driver first, then the co-driver.",
  // ── end Phase 1 Task 4 ──
  // ── Trailer hooks (0054): a trailer hooks to a truck, not to a driver ──
  trailer_taken: "This trailer is on another truck.",
  driver_has_no_truck: "This driver has no truck.",
  trailer_hooks_to_truck: "Trailers hook to trucks now.",
  // 0057: the trailer or the truck is not as the dialog showed it; the page is refreshed under it.
  hook_changed: "The trailer or the truck changed meanwhile. Check again and save.",
  // ── end trailer hooks ──
  // ── Phase 2 Task 3: load functions and their database rules ──
  // crew_required, no_next_step, no_previous_step, billing_started, not_delivered, invalid_transition,
  // driver_inactive and asset_archived: defined above with the brief's wording.
  // Also said for a stop id posted twice or not of this load, and for more than 20 stops (fix round 1).
  stops_invalid: "Check the stops: each stop once, a pickup first, a delivery last, at most 20.",
  time_too_old: "This time is too far in the past.",
  charges_locked: "Charges are locked once the load is billed.",
  note_required: "Add a note.",
  // Fix wave E-5: the cancel dialog's note_required, under a field labelled Reason.
  reason_required: "Add a reason.",
  // Fix wave E-3: `?id=` that names no load of this room (missing, another company's, malformed): one sentence for all.
  load_not_found: "This load was not found. It may have been removed, or it belongs to another company.",
  not_cancellable: "Delivered or cancelled loads cannot be cancelled.",
  load_cancelled: "Cancelled loads cannot be changed.",
  // ── end Phase 2 Task 3 ──
  // ── Phase 2 Task 5: picker searches ──
  search_failed: "Could not search. Try again.",
  // ── end Phase 2 Task 5 ──
  // ── Phase 3 Task 5: telematics sync (stored as last_error, built from the code, never from a provider) ──
  telematics_auth: "Samsara did not accept the token. Create a new read-only API token and paste it here.",
  telematics_licence: "Samsara data is not licensed, or the token lacks access.",
  invalid_video_library_url: "Paste the Video Library link from cloud.samsara.com.",
  photo_no_permission: "Your Samsara token can't request photos. Add the Write Media Retrieval permission in Samsara.",
  photo_already_requested: "A photo is already requested for this truck.",
  photo_not_linked: "This truck is not linked to a Samsara vehicle.",
  photo_unavailable: "Samsara is not answering. Try again in a minute.",
  photo_rate_limited: "Samsara is limiting requests. Try again in a minute.",
  photo_no_footage: "Samsara has no camera footage for that moment. The camera may have been off. Try again when the truck is running.",
  photo_upload_failed: "Samsara could not get the photo from the camera. Try again.",
  photo_no_newer: "Samsara has no newer photo than this one. The camera may be off.",
  telematics_rate_limited: "Samsara asked us to slow down. The next sync waits and tries again.",
  telematics_unavailable: "Samsara is not answering. The next sync will try again.",
  telematics_bad_response: "Samsara sent an answer we could not read.",
  telematics_no_token: "Paste a Samsara API token to connect.",
  telematics_internal: "The sync failed. The next sync will try again.",
  // Phase 3 Task 6 ruling 3: the manual 20-second window (a refused "Sync now").
  telematics_cooldown: "Synced a moment ago. Try again in a few seconds.",
  telematics_cooldown_tried: "Tried a moment ago. Try again in a few seconds.",
  // ── end Phase 3 Task 5 ──
  // ── Phase 3 Task 6: Settings → Telematics ──
  invalid_region: "Choose a Samsara region.",
  invalid_token: "Paste the token exactly as Samsara shows it.",
  telematics_wait: "Samsara asked us to wait. Try again later.",
  telematics_running: "A sync is running. Try again in a moment.",
  // Polish A, item 5: the Trucks section's own sentence for an internal failure (not the sync's).
  telematics_trucks_internal: "Could not load the vehicle list. Reload the page to try again.",
  // Stream P, P-3: a reload does not make Samsara answer.
  telematics_trucks_unavailable: "Could not load the vehicle list. Samsara is not answering.",
  telematics_trucks_disabled: "Turn the connection on to load the vehicle list.",
  // Fix round 1: who cannot edit cannot turn it on (ruling 4); no Trucks sentence speaks of the next sync (ruling 5).
  telematics_trucks_disabled_view: "The connection is turned off.",
  telematics_trucks_rate_limited: "Could not load the vehicle list. Samsara is limiting requests. Try again in a minute.",
  telematics_trucks_provider_error: "Could not load the vehicle list. Samsara returned an error.",
  // Final review C/D: the Trailers section's own sentences, the Trucks set for the trailer list.
  telematics_trailers_internal: "Could not load the trailer list. Reload the page to try again.",
  telematics_trailers_unavailable: "Could not load the trailer list. Samsara is not answering.",
  telematics_trailers_disabled: "Turn the connection on to load the trailer list.",
  telematics_trailers_disabled_view: "The connection is turned off.",
  telematics_trailers_rate_limited: "Could not load the trailer list. Samsara is limiting requests. Try again in a minute.",
  telematics_trailers_provider_error: "Could not load the trailer list. Samsara returned an error.",
  telematics_disabled: "Turn on the connection and save it first.",
  telematics_not_configured: "Save the connection first.",
  telematics_stale_claim: "The settings changed while this sync ran, so its result was not kept. Sync again.",
  telematics_token_save_failed: "The settings were saved, but the token was not. Paste it again and save.",
  telematics_token_remove_failed: "The token could not be removed. Try again.",
  // Stream P, fix round 1, ruling 2: the removal turned Samsara off before the token delete failed.
  telematics_token_remove_failed_turned_off: "The token could not be removed. Samsara was turned off. Try again.",
  // Fix round 1, ruling 2: a token paste always resets, so that is the way out.
  telematics_reset_failed: "The change was saved, but the sync state could not be cleared. Paste the token again and save.",
  // Fix round 1, ruling 1: Test rests 15 seconds per room.
  telematics_test_cooldown: "A test just ran. Try again in a few seconds.",
  telematics_test_unavailable: "Samsara is not answering.",
  telematics_test_rate_limited: "Samsara is limiting requests. Try again in a minute.",
  telematics_test_internal: "Samsara returned an error.",
  telematics_token_required: "Paste a Samsara API token to turn Samsara on.",
  // Fleet import: "Add trucks from the provider", and the feed restart after a link change.
  telematics_import_nothing: "No trucks to add. The list may have changed, reload the page.",
  telematics_feed_restart_failed: "Saved, but parked trucks may get no position until they report again. Paste the token again and save to reload all positions.",
  // ── end Phase 3 Task 6 ──
  // ── Fix wave W2: archiving crew that is on an active load (the confirmation names the load itself) ──
  driver_on_active_load: "This driver is on an active load. Reassign the load first.",
  truck_on_active_load: "This truck is on an active load. Reassign the load first.",
  trailer_on_active_load: "This trailer is on an active load. Reassign the load first.",
  // ── end fix wave W2 ──
  // ── Exploratory fix wave, stream A1: a step back refused by the crew in a race, and billing's wording ──
  back_driver_inactive: "This driver is terminated or archived. Make the driver active again, or change the driver, before stepping back.",
  back_asset_archived: "This unit is archived. Restore the archived truck or trailer, or change the crew, before stepping back.",
  billing_started_can_reset: "Billing has started for this load. Reset billing to change it.",
  // Phase 5: a billed load steps back only after its invoice is voided (said to someone who can void it).
  billing_started_void: "Billing has started for this load. Void the invoice to change it.",
  billing_switched_off_locked: "Billing is switched off for this company. Turn Accounting back on to change this load.",
  // ── end stream A1 ──
  // ── Fix wave D: a VIN is one vehicle (the unique keys trucks_vin_active_key, trailers_vin_active_key) ──
  vin_taken_truck: "Another truck has this VIN.",
  vin_taken_trailer: "Another trailer has this VIN.",
  restore_duplicate_vin_truck: "Another active truck already uses this VIN. Change or archive it first, then restore.",
  restore_duplicate_vin_trailer: "Another active trailer already uses this VIN. Change or archive it first, then restore.",
  // ── end fix wave D ──
  // ── Phase 4 Tasks 1–2: load documents and the driver upload link ──
  // Said for an unknown, expired, revoked or closed link alike (the design's sentence).
  link_inactive: "This link is no longer active. Ask your dispatcher for a new one.",
  link_full: "This link has reached its limit of 30 files. Ask your dispatcher for a new one.",
  file_empty: "This file is empty.",
  file_too_large: "This file is over 25 MB.",
  file_type_not_allowed: "Upload a PDF, JPEG, PNG, HEIC or TIFF file.",
  file_type_mismatch: "This file's contents do not match its name. Upload a PDF, JPEG, PNG, HEIC or TIFF file.",
  // The object was not in storage when the row was to be written (an upload that did not finish).
  document_file_missing: "The upload did not finish. Try again.",
  review_note_too_long: "Keep the reason under 500 characters.",
  // reason_required, billing_started, load_cancelled, stale_record, conflict: defined above.
  // ── Company files and load comments (0048) ──
  confirm_required: "Confirm the move. Other people will see this file.",
  category_not_empty: "Move or remove the files in this category first.",
  name_taken: "This folder already has a category with this name.",
  comment_locked: "This comment can no longer be changed.",
  load_archived: "This load is archived. Restore it to write comments.",
  category_name_too_long: "Keep the name under 60 characters.",
  comment_too_long: "Keep the comment under 2000 characters.",
  // ── end Company files and load comments ──
  // ── end Phase 4 Tasks 1–2 ──
  // ── Phase 4 Tasks 3–4: office uploads ──
  file_name_too_long: "Rename the file to under 255 characters.",
  // The browser's upload to storage failed (network, storage refused it).
  upload_failed: "The upload failed. Check your connection and try again.",
  // Route miles (0044): the load form's estimate call failed (the fields keep their values).
  estimate_failed: "Could not estimate miles",
  // A place from an Apple suggestion (0044): the suggestion did not resolve to a street address.
  address_not_found: "Could not add this address",
  // ── end Phase 4 Tasks 3–4 ──
  // ── Phase 4 Task 5: the driver upload link (the page /u/<token> and its routes) ──
  upload_rate_limited: "Too many uploads from here. Wait 15 minutes and try again.",
  upload_unavailable: "Uploads are not working right now. Try again in a few minutes.",
  document_kind_required: "Choose what you are sending.",
  // The card: the load no longer takes driver uploads (cancelled, or billed or paid).
  upload_link_closed: "This load no longer takes driver uploads.",
  // ── end Phase 4 Task 5 ──
  // ── Phase 5 Tasks 1–3: billing needs a POD; invoices and payments ──
  pod_required: "Accept a POD before billing this load.",
  invoice_required: "Billed and paid are set by the invoice. Create, pay or void the invoice instead.",
  not_ready_to_bill: "Move this load to Ready to bill first.",
  invoice_exists: "This load already has an invoice. Void it to issue a new one.",
  no_charges: "Add charges to this load before invoicing it.",
  issue_date_invalid: "Use an invoice date from the delivery day through today.",
  invoice_not_issued: "This invoice is already paid or void. Reload to see it.",
  paid_date_invalid: "Use a payment date from the invoice date through today.",
  amount_mismatch: "The payment must equal the invoice total. Partial payments are not supported.",
  reason_too_long: "Keep the reason under 500 characters.",
  // The Factored mark and the dispatcher's commission (0047).
  invoice_factored: "This invoice is marked factored. Remove the mark first.",
  not_factored: "This invoice is not marked factored. Reload to see it.",
  factored_date_invalid: "Use a date from the invoice date through today.",
  factor_amounts_invalid: "Fee and advance can't be below zero or add up to more than the invoice total.",
  percent_invalid: "Enter a percent from 0 to 100 with at most two decimals.",
  commission_exists: "There is already a percent from this date. Choose another date.",
  // reason_required, not_delivered, invalid_transition, invalid_choice, invalid_date, invalid_money: defined above.
  // ── end Phase 5 Tasks 1–3 ──
  // ── Safety (Phase 7): compliance items and accidents ──
  paper_on_file: "This paper is already on file for them. Edit that one instead.",
  load_number_unknown: "No load with this number in your company.",
  // ACC-4: an accident closes with a note (parseClosingNote; migration 0025 accidents_require_closing_note).
  closing_note_required: "Add a closing note.",
  // ── end Safety ──
  // ── Maintenance (Phase 8): repair orders (migration 0013, src/lib/maintenance/) ──
  repair_no_next_step: "There is no next step for this repair order. Reload to see it.",
  scheduled_date_required: "Enter the planned date first.",
  completed_date_required: "Enter the date the work was completed.",
  completed_date_in_future: "The completion date can't be after today.",
  completed_date_before_report: "The completion date can't be before the problem was reported.",
  scheduled_date_before_report: "The planned date can't be before the problem was reported.",
  cost_required: "Enter the cost. Use 0 if there was none.",
  note_too_long: "Keep the note under 500 characters.",
  cannot_cancel: "This repair order is already completed or cancelled.",
  repair_closed: "This repair order is closed. Only the costs, vendor, invoice and notes of a completed one can change.",
  unit_archived: "This unit is archived. Restore it to report a problem.",
  reported_date_invalid: "The reported date can't be after today.",
  odometer_truck_only: "Only a truck has an odometer.",
  unit_required: "Choose a truck or trailer.",
  // no_previous_step, note_required, stale_record, not_found, invalid_money, out_of_range: defined above.
  // ── end Maintenance ──
  // ── Company rules (2026-11-16): what may be put on a load, and the papers of an invoice ──
  driver_not_active: "This driver is not active.",
  driver_cdl_expired: "This driver's CDL has expired.",
  driver_medical_card_expired: "This driver's medical card has expired.",
  unit_inspection_expired: "This unit's annual inspection has expired.",
  unit_registration_expired: "This unit's registration has expired.",
  // Decision 11 (0027): the statuses that keep a unit off a new load.
  unit_out_of_service: "This unit is out of service.",
  unit_for_sale: "This unit is for sale.",
  unit_inactive: "This unit is inactive.",
  // Decision 12 (0027): asked in a dialog; the sentence is the fallback.
  step_too_fast: "This time is too soon after the previous stop for the distance. Confirm the real time.",
  place_banned: "This place is banned.",
  rate_confirmation_missing: "Add the rate confirmation before invoicing.",
  bol_missing: "Add the BOL before invoicing.",
  pod_missing: "Add the POD before invoicing.",
  // ── end company rules ──
  // ── Payroll (Phase 10): pay terms, one-off amounts, settlements (migration 0015, src/lib/payroll/) ──
  week_invalid: "Choose a week that has started.",
  no_pay_terms: "This driver has no pay terms. Add them on the driver's card first.",
  not_draft: "Only a draft settlement can change. Reload to see it.",
  not_approved: "Approve the settlement first.",
  week_not_ended: "The week has not ended yet. Approve it from Tuesday on.",
  already_sent: "This settlement is already marked as sent.",
  cannot_void: "This settlement is already void.",
  item_in_settlement: "This amount is on a settlement. Change it there, or void the settlement first.",
  item_archived: "This amount was removed.",
  settlement_conflict: "Another settlement of this week, or one of its loads, was saved at the same moment. Reload and try again.",
  settlement_paid_date_invalid: "Use a payment date after the week ends, through today.",
  invalid_percent: "Enter a percent from 0 to 100, with up to two decimals.",
  // note_required, note_too_long, invalid_choice, invalid_money, out_of_range, stale_record, not_found: defined above.
  // ── end Payroll ──
  // ── Truck expenses (Phase 11): the expense form (migration 0016, src/lib/expenses/) ──
  date_in_future: "The date can't be after today.",
  invalid_gallons: "Enter gallons as a number such as 125.5.",
  gallons_required: "Enter the gallons of a fuel purchase.",
  gallons_not_allowed: "Only fuel and DEF have gallons.",
  expense_load_not_found: "No load of this company has that number.",
  expense_archived: "This expense was archived.",
  // Fuel card import (0043)
  fuel_file_missing: "Choose the report's CSV file.",
  fuel_truck_missing: "Choose a truck.",
  fuel_file_too_big: "The file is larger than 900 KB. Export a shorter period.",
  fuel_file_binary: "This file is not a CSV. Export the report as CSV.",
  fuel_file_not_report: "This file is not a Fleet One transaction report.",
  fuel_file_empty: "The file has no transactions.",
  fuel_lines_too_many: "The file has more than 5,000 lines. Export a shorter period.",
  fuel_line_invalid: "A line of the file has a value that can't be saved. Nothing was imported.",
  fuel_unit_closed: "These lines were already handled, or the truck is archived. Reload the page.",
  // invalid_choice, invalid_date, invalid_money, invalid_state, invalid_miles, out_of_range, too_long, stale_record, not_found: defined above.
  // ── end Truck expenses ──
  // ── Imports (Phase 12): src/lib/actions/imports.ts, src/lib/imports/ ──
  import_file_type: "Upload an Excel (.xlsx) or CSV file.",
  import_file_too_large: "The file is over 5 MB. Split it and upload the parts.",
  import_file_unreadable: "We could not read this file. Save it as .xlsx or CSV and try again.",
  import_file_missing: "The uploaded file is gone. Upload it again.",
  import_empty: "The file has no header row or no rows to import.",
  import_too_many_rows: "The file has more than 5,000 rows. Split it and upload the parts.",
  import_section_unknown: "We could not tell what this file holds. Choose a section.",
  import_section_forbidden: "You can't import into this section.",
  import_run_gone: "This upload is no longer open. Upload the file again.",
  import_already_applied: "This upload was already applied. See the import history.",
  import_undo_closed: "Undo is open for 30 days after an import.",
  import_file_empty: "The file is empty.",
  import_no_rows: "The file has no rows.",
  import_nothing_chosen: "Choose at least one row.",
  import_already_undone: "This upload was already undone.",
  import_two_digit_year: "Use a 4-digit year, for example 01/15/2031.",
  import_date_range: "Use a date from 1900 to 50 years from today.",
  import_formula_no_value: "This cell holds a formula without a saved value. Type the value.",
  // An import cell that is not a number (lib/imports/values.ts); a field with its own example says it instead (view.ts).
  import_not_number: "Enter a number, for example 48.",
  import_not_whole_number: "Enter a whole number, for example 2021.",
  // ── end Imports ──
  // ── QuickBooks file (migration 0022, src/lib/accounting/qbo.ts) ──
  qbo_item_name_too_long: "Keep the name under 100 characters.",
  qbo_item_name_invalid: "Use one line, without tabs.",
  qbo_mark_failed: "The file was downloaded, but its invoices were not marked as exported. Reload and try again.",
  // ── end QuickBooks file ──
  // ── Money fixes (QA MON-2, MON-3, MON-6, MON-7; migration 0024) ──
  amount_not_positive: "Enter an amount greater than zero.",
  // Owner decision 2026-11-17: rates per mile may have three decimals of a dollar.
  invalid_rate: "Enter a rate with up to three decimals, for example 0.625.",
  terms_days_invalid: "Enter a whole number of days, for example 30.",
  terms_days_out_of_range: "Enter a number of days from 0 to 180.",
  loaded_rate_zero: "Enter a loaded rate above zero.",
  escrow_weekly_over_target: "The weekly amount can't be more than the target.",
  escrow_weekly_required: "Enter the weekly amount, or clear the target.",
  // Raised by the database (0024) when the form's own check was passed a moment before.
  escrow_refund_over_balance: "A refund can't be more than the driver's escrow balance.",
  item_date_out_of_window: "Enter a date from a year before the settlement's week to 31 days after it.",
  expense_date_too_old: "The date can't be more than 5 years ago.",
  // ── end Money fixes ──
  // ── Fleet feedback (migration 0032) ──
  invalid_mac: "Enter 12 hex digits, like 00:1A:2B:3C:4D:5E.",
  invalid_toll_device: "Use letters, digits and dashes, up to 30.",
  registration_no_expiry_date: "Clear the date, or untick No expiration date.",
  eld_mac_taken: "Another truck has this ELD MAC address.",
  toll_device_taken: "Another truck has this toll device.",
  restore_duplicate_eld_mac: "Another active truck already uses this ELD MAC address. Change or archive it first, then restore.",
  restore_duplicate_toll_device: "Another active truck already uses this toll device. Change or archive it first, then restore.",
  // Raised by guard_unit_fleet_options when the picked name changed meanwhile.
  fleet_option_archived: "This name was archived. Choose another one.",
  fleet_option_wrong_kind: "Choose one of the listed options.",
  fleet_option_builtin: "This name is already built in.",
  fleet_option_taken: "This list already has this name.",
  fleet_option_restore_duplicate: "An active name in this list is the same. Rename or archive it first, then restore.",
  // ── end Fleet feedback ──
  // ── Zones (migration 0041) ──
  // A trailer's home yard that is not a live yard of the room (saveTrailer).
  home_yard_invalid: "Choose a yard from the list.",
  // ── end Zones ──
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** "12/10–12/14", one day "12/10" (the Planner's home bar text, home-time.ts). */
function shortDays(from: string, to: string): string {
  const md = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}`;
  return from === to ? md(from) : `${md(from)}–${md(to)}`;
}

/**
 * Codes that carry values for their sentence, written by `withValues`:
 * "escrow_refund_over:5000" (cents), "date_window:2025-11-17:2027-01-19".
 */
const WITH_VALUES: Record<string, (values: string[]) => string | null> = {
  escrow_refund_over: ([cents]) => (/^\d+$/.test(cents ?? "") ? `The escrow balance is ${formatCents(Number(cents))}. A refund can't be more than that.` : null),
  // Home time (0051): the load on the asked days, and the period they overlap.
  home_time_load_conflict: ([n]) => (/^[A-Za-z0-9-]{1,30}$/.test(n ?? "") ? `Driver has load ${n} on these days. Move or reassign it first.` : null),
  home_time_overlap: ([from, to]) => (DAY.test(from ?? "") && DAY.test(to ?? "") ? `This driver already has home time ${shortDays(from, to)}.` : null),
  date_window: ([from, to]) => (DAY.test(from ?? "") && DAY.test(to ?? "") ? `Enter a date from ${formatDate(from)} to ${formatDate(to)}.` : null),
};
/** A code with the values its sentence names: withValues("escrow_refund_over", 5000) → "escrow_refund_over:5000". */
export function withValues(code: keyof typeof WITH_VALUES, ...values: (string | number)[]): string {
  return [code, ...values.map(String)].join(":");
}

/** Sentence for `code`; an unknown code gets the generic sentence. A date outside its plausible range (date_out_of_range:<from>:<to>, ACC-6) names its bounds. */
export function errorMessage(code: string): string {
  if (Object.hasOwn(MESSAGES, code)) return MESSAGES[code];
  const [head, ...values] = code.split(":");
  if (values.length > 0 && Object.hasOwn(WITH_VALUES, head)) {
    try {
      return WITH_VALUES[head](values) ?? GENERIC;
    } catch {
      return GENERIC;
    }
  }
  return dateRangeMessage(code) ?? GENERIC;
}
