// Cases for scripts/qa-rls.mjs. One entry per table; later phases append theirs.
//
// Shape: { table, module, insertRow(orgId, ctx), patch, prepare?(ctx), custom?(ctx), sweep? }
//   table      public table name
//   module     module key whose rights govern the table (spec 5.3)
//   insertRow  a valid new row for room `orgId`; must not set id or timestamps
//   patch      a harmless update the owner may make and the viewer may not
//   prepare    awaited once before the generic matrix; creates parent rows insertRow needs
//   custom     replaces the generic matrix for tables with bespoke rules
//   sweep      a custom case whose table the cleanup must empty too
//
// Without `custom`, qa-rls.mjs runs the generic matrix: B reads 0 rows of A; B
// cannot insert into A; the member without the module reads 0 rows; the viewer
// reads rows and cannot insert or update; the owner can insert and update;
// nobody can move a row to the other room; anon reads nothing.
//
// ctx: { svc, anon, A, B, u: { ownerA, viewerA, memberA, adminA, ownerB, platform },
//        check(label, fn), expect: { denied, ok, rows, atLeast, count, none } }
// Each user is { id, db } where db is a supabase client signed in as that user.

import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { publishedPort, resolveStack, stackMismatch } from "./lib/local-stack.ts";

/**
 * Owner-rights views: why each one bypasses the caller's RLS, and the qa-rls
 * case that proves its room gate. Every other view must be security_invoker:
 * src/lib/qa/migrations.test.ts checks the migrations' text, catalogCase below
 * the live database.
 */
export const OWNER_RIGHTS_VIEWS = {
  load_list: { reason: "a loads viewer needs the customer, places, crew and member names of a load without the rights of those modules; gated on module_org_ids('loads')", qaCase: "loadViewsCase" },
  load_stop_list: { reason: "the stops of a load with their place names and zones for any loads viewer; gated on module_org_ids('loads')", qaCase: "loadViewsCase" },
  load_event_list: { reason: "status history with the names of current and former members (room_actor_name); gated on module_org_ids('loads')", qaCase: "loadEventNamesCase" },
  load_document_list: { reason: "a load's documents with the names of who uploaded and who reviewed them (room_actor_name); gated on module_org_ids('loads')", qaCase: "documentFunctionsCase" },
  live_truck_list: { reason: "the live map joins trucks, positions, drivers, hours and loads for any dispatch viewer; gated per room on module_org_ids('dispatch')", qaCase: "liveTruckListCase" },
  invoice_list: { reason: "an accounting viewer needs each invoice's load version and billing status without loads:view; gated on module_org_ids('accounting')", qaCase: "invoiceViewsCase" },
  accounting_ready_list: { reason: "the Ready to bill tab reads loads, customers, stops, charges and PODs for an accounting viewer without those modules; gated on module_org_ids('accounting')", qaCase: "invoiceViewsCase" },
  load_invoice_summary: { reason: "a loads viewer sees a load's invoice number, state and dates on the card without accounting:view; gated on module_org_ids('loads')", qaCase: "invoiceViewsCase" },
  // ── Safety (Phase 7) ──
  compliance_expirations: { reason: "a safety viewer sees every dated paper with its driver's or unit's name without the drivers, trucks or trailers right; gated on module_org_ids('safety')", qaCase: "safetyViewsCase" },
  accident_list: { reason: "a safety viewer sees an accident's driver, units and load by name without those modules' rights; gated on module_org_ids('safety')", qaCase: "safetyViewsCase" },
  // ── end Safety ──
  // ── Maintenance (Phase 8) ──
  repair_order_list: { reason: "a maintenance viewer sees each repair order's truck or trailer number without the trucks or trailers right; gated on module_org_ids('maintenance')", qaCase: "repairViewsCase" },
  repair_order_event_list: { reason: "a repair order's history with the names of current and former members; gated on module_org_ids('maintenance')", qaCase: "repairViewsCase" },
  // ── end Maintenance ──
  // ── Planner (Phase 9) ──
  planner_driver_list: { reason: "the planner board lists the room's drivers with their truck numbers for any dispatch viewer without the drivers or trucks right; gated on module_org_ids('dispatch')", qaCase: "plannerViewsCase" },
  planner_load_list: { reason: "the planner board's lean loads (customer name, first pickup, last delivery, trip span) without the customers or places right; gated on module_org_ids('dispatch') and module_org_ids('loads')", qaCase: "plannerViewsCase" },
  // ── end Planner ──
  // ── Payroll (Phase 10) ──
  driver_settlement_list: { reason: "a payroll viewer sees each settlement's driver number, name and type without the drivers right; gated on module_org_ids('payroll')", qaCase: "payrollViewsCase" },
  driver_pay_item_list: { reason: "a payroll viewer sees a one-off amount's load number without the loads right; gated on module_org_ids('payroll')", qaCase: "payrollViewsCase" },
  // ── end Payroll ──
  // ── Truck expenses (Phase 11) ──
  unit_expense_list: { reason: "an accounting viewer sees each expense's truck number, driver name and load number without the trucks, drivers or loads right; gated on module_org_ids('accounting')", qaCase: "expensesCase" },
  // ── end Truck expenses ──
  // ── Room files (0035) ──
  // ── Home time (0051) ──
  driver_board_state: { reason: "the planner board computes each driver's status from the truck, its repair, its live loads, home time and the last position without the drivers, trucks, maintenance or loads right; gated on module_org_ids('dispatch'), the load columns null without module_org_ids('loads')", qaCase: "homeTimeCase" },
  // ── end Home time ──
  room_file_list: { reason: "a file's reader sees who uploaded it (a current or former member of the file's room by name, else Platform support) without the loads or admin right room_actor_name asks; gated per owner type exactly as room_files' policy: module_org_ids('trucks'), ('trailers') or ('safety'), member_org_ids() for the company", qaCase: "roomFilesCase" },
  // ── end Room files ──
  // ── Company files and load comments (0048) ──
  company_file_list: { reason: "a folder's reader sees the uploader's name, and the linked record's label only with that record's own view right; the table has no client grant; gated on company_folder_org_ids(folder_key): the folder's module in a live room with the module on", qaCase: "companyFilesCase" },
  load_comment_list: { reason: "a loads viewer sees the author's name (a current or former member) and no text of a removed comment; the table has no client grant; gated on module_org_ids('loads')", qaCase: "loadCommentsCase" },
  // ── end Company files and load comments ──
  // ── Brokers and notifications (0049) ──
  notification_inbox: { reason: "a member reads their own notices only while they still hold the notice's module right (and, for a dispatcher notice, are the load's dispatcher); the table has no client grant; gated on notification_visible", qaCase: "notificationsCase" },
  // ── end Brokers and notifications ──
};

export const CASES = [
  {
    table: "catalog (definer functions and views)",
    module: null,
    custom: catalogCase,
  },
  {
    table: "organization_members",
    module: "admin",
    custom: membersCase,
  },
  {
    table: "audit_log",
    module: "admin",
    custom: auditCase,
  },
  {
    table: "user_table_prefs",
    module: null,
    custom: prefsCase,
  },
  {
    table: "profiles (release_seen)",
    module: null,
    custom: releaseSeenCase,
  },
  {
    table: "login_attempts",
    module: null,
    custom: loginAttemptsCase,
  },
  {
    table: "invite_claims",
    module: null,
    custom: inviteClaimsCase,
  },
  {
    table: "password_reset_requests",
    module: null,
    custom: passwordResetCase,
  },
  {
    table: "room_invitations",
    module: null,
    custom: roomInvitationsCase,
  },
  {
    table: "room_invitations (a new address and an existing account look the same to the room)",
    module: null,
    custom: inviteIndistinguishableCase,
  },
  {
    table: "platform_audit_log",
    module: null,
    custom: platformAuditLogCase,
  },
  {
    table: "auth.sessions (revocation)",
    module: null,
    custom: revocationCase,
  },
  // ── Fleet lists (0032): before trucks and trailers, so sweep() (reverse order) empties the units that name an option first.
  // `module: null`: the case sets member A's rights itself (trucks view, trailers view, none).
  { table: "fleet_options", module: null, custom: fleetOptionsCase, sweep: true },
  // ── end Fleet lists ──
  // ── Fleet board (0040): the three views. Not swept (no `sweep: true`): sweep() deletes from the case's table, and a view has no delete;
  // the case removes its own rows in its `finally`. `module: null`: it sets member A's rights itself.
  { table: "fleet_board", module: null, custom: fleetBoardCase },
  // ── end Fleet board ──
  // ── Dispatchers (0042): truck seats. Removes its own rows in its `finally`.
  { table: "equipment_assignments", module: null, custom: truckSeatsCase },
  // ── end Dispatchers seats ──
  // ── Status, board and lists (0045): the board layout and the Fleet lists order. Each removes its own rows in its `finally`.
  { table: "fleet_board_layout", module: null, custom: boardLayoutCase },
  { table: "fleet_list_entries", module: null, custom: fleetListEntriesCase },
  // ── end Status, board and lists ──
  // ── Fleet tags (0053): tags, links, the board's tags and the locked placement. Removes its own rows in its `finally`.
  { table: "truck_tags", module: null, custom: truckTagsCase },
  // truck_tag_links is checked inside truckTagsCase (one set of fixtures).
  { table: "truck_tag_links", module: null, custom: async () => {} },
  // ── end Fleet tags ──
  // ── Phase 1 Task 1: trucks ──
  { table: "trucks", module: "trucks", insertRow: truckRow, patch: { notes: "qa" } },
  { table: "trucks", module: "trucks", custom: trucksUnitNumberCase },
  { table: "trucks", module: "trucks", custom: trucksRoomScopeCase },
  // ── end Phase 1 Task 1 ──
  // ── Phase 1 Task 2: trailers ──
  { table: "trailers", module: "trailers", insertRow: trailerRow, patch: { notes: "qa" } },
  { table: "trailers", module: "trailers", custom: trailersRulesCase },
  { table: "trailers", module: "trailers", custom: trailersRoomScopeCase },
  // ── end Phase 1 Task 2 ──
  // ── Phase 1 Task 3: teams and drivers (teams first: drivers reference them; sweep() walks the cases in reverse) ──
  { table: "teams", module: "drivers", insertRow: teamRow, patch: { name: "QA renamed team" } },
  { table: "drivers", module: "drivers", insertRow: driverRow, patch: { notes: "qa" } },
  { table: "drivers", module: "drivers", custom: driversRulesCase },
  { table: "drivers", module: "drivers", custom: driversReferencesCase },
  { table: "drivers", module: "drivers", custom: driversViewsCase },
  { table: "drivers", module: "drivers", custom: driversRoomScopeCase },
  // ── end Phase 1 Task 3 ──
  // ── Phase 1 Task 5: customers ──
  { table: "customers", module: "customers", insertRow: customerRow, patch: { notes: "qa" } },
  { table: "customers", module: "customers", custom: customersMcNumberCase },
  { table: "customers", module: "customers", custom: customersRoomScopeCase },
  // ── end Phase 1 Task 5 ──
  // ── Phase 1 Task 6: places ──
  { table: "places", module: "places", insertRow: placeRow, patch: { notes: "qa" } },
  { table: "places", module: "places", custom: placesChecksCase },
  { table: "places", module: "places", custom: placesRoomScopeCase },
  // ── end Phase 1 Task 6 ──
  // ── Zones (0041): places.zone_kind, trailers.home_place_id and its trigger, fleet_unattached_trailers' new columns ──
  // After the places cases, so sweep() (reverse order) empties trailers (which name a home yard) before places; the no-op entry only
  // moves trailers in the sweep order (the Set keeps the first table seen in reverse), the case removes its own rows in `finally`.
  { table: "places", module: "places", custom: zonesCase },
  { table: "trailers", module: null, custom: async () => {}, sweep: true },
  // ── end Zones ──
  // ── Phase 2 Task 1: loads (parents first: sweep() walks the cases in reverse) ──
  { table: "loads", module: "loads", prepare: loadFixtures, insertRow: loadRow, patch: { notes: "qa" } },
  { table: "loads", module: "loads", custom: loadNumbersCase, sweep: true },
  { table: "loads", module: "loads", custom: loadColumnsCase, sweep: true },
  { table: "loads", module: "loads", custom: loadReferencesCase, sweep: true },
  { table: "loads", module: "loads", custom: loadViewsCase, sweep: true },
  { table: "loads", module: "loads", custom: loadRoomScopeCase, sweep: true },
  // ── Phase 2 Task 3: behaviour ──
  { table: "loads", module: "loads", custom: loadWorkflowCase, sweep: true },
  { table: "loads", module: "loads", custom: loadPickersCase, sweep: true },
  { table: "loads", module: "loads", custom: loadDirectWritesCase, sweep: true },
  { table: "loads", module: "loads", custom: loadEventNamesCase, sweep: true },
  { table: "loads", module: "loads", custom: loadConcurrencyCase, sweep: true },
  // ── Dispatchers (0042): the team's second driver on a load ──
  { table: "loads", module: "loads", custom: teamLoadCase, sweep: true },
  // ── Route miles (0044): route_legs, create_place_from_suggestion, actual miles ──
  { table: "route_legs", module: "loads", insertRow: routeLegRow, patch: { road_mi: 12.5 } },
  { table: "route_legs", module: "loads", custom: routeMilesCase, sweep: true },
  // ── Trips and rate confirmations (0046): trips, trip_stop_order, rate_con_reads, platform secrets. ──
  { table: "trips", module: null, custom: tripsCase },
  // trip_stop_order and rate_con_reads are checked inside tripsCase (one set of fixtures).
  { table: "trip_stop_order", module: null, custom: async () => {} },
  { table: "rate_con_reads", module: null, custom: async () => {} },
  { table: "trip_number_counters", module: "loads", custom: tripCountersCase, sweep: true },
  // ── Charges, profit and reports (0047): both tables are checked inside chargesProfitCase. ──
  { table: "load_pending_charges", module: null, custom: chargesProfitCase },
  { table: "dispatcher_commission_terms", module: null, custom: async () => {} },
  { table: "drivers", module: "drivers", custom: dispatchersCase },
  // ── Phase 2 Task 3, fix round 1 ──
  { table: "loads", module: "loads", custom: loadEnteredTimesCase, sweep: true },
  { table: "loads", module: "loads", custom: loadMalformedRouteCase, sweep: true },
  // Exploratory fix wave, stream A1 (loads: step times).
  { table: "loads", module: "loads", custom: loadStepTimeChainCase, sweep: true },
  { table: "loads", module: "loads", custom: loadReferencesAtSaveCase, sweep: true },
  { table: "loads", module: "loads", custom: loadFormFixRoundCase, sweep: true },
  { table: "loads", module: "loads", custom: crewOnLoadCase, sweep: true },
  { table: "load_stops", module: "loads", prepare: loadFixtures, insertRow: loadStopRow, patch: { notes: "qa" } },
  { table: "load_charges", module: "loads", prepare: loadFixtures, insertRow: loadChargeRow, patch: { description: "qa" } },
  { table: "load_status_events", module: "loads", custom: loadEventsCase, sweep: true },
  { table: "load_documents", module: "loads", custom: loadDocumentsCase, sweep: true },
  { table: "load_documents", module: "loads", custom: loadStorageCase, sweep: true },
  { table: "load_number_counters", module: "loads", custom: loadCountersCase, sweep: true },
  // ── end Phase 2 Task 1 ──
  // ── Phase 1 Task 4: equipment assignments (last: sweep() walks the cases in reverse, so its rows go before drivers and units) ──
  { table: "equipment_assignments", module: "drivers", custom: equipmentAssignmentsCase, sweep: true },
  { table: "equipment_assignments", module: "drivers", custom: equipmentConcurrencyCase, sweep: true },
  { table: "equipment_assignments", module: "drivers", custom: equipmentRoomScopeCase, sweep: true },
  { table: "equipment_assignments", module: "drivers", custom: equipmentPeriodConstraintsCase, sweep: true },
  // ── end Phase 1 Task 4 ──
  // ── Trailer hooks (0054): after the equipment cases, so sweep() empties the hooks (theirs too) before the units ──
  { table: "truck_trailer_hooks", module: null, custom: trailerHooksCase, sweep: true },
  // ── end Trailer hooks ──

  // ── Phase 3 Task 1: telematics (last: sweep() walks the cases in reverse, so positions and hours go before trucks and drivers) ──
  { table: "telematics_connections", module: "admin", custom: telematicsConnectionsCase, sweep: true },
  { table: "telematics_connections", module: "admin", custom: telematicsSecretsCase, sweep: true },
  { table: "truck_positions", module: "dispatch", custom: truckPositionsCase, sweep: true },
  { table: "truck_positions", module: "dispatch", custom: liveTruckListCase, sweep: true },
  { table: "driver_hos", module: "dispatch", custom: driverHosCase, sweep: true },
  // ── end Phase 3 Task 1 ──
  // ── Phase 3 Task 5: sync claims, the room list, archived rooms, whole-valued decimals ──
  { table: "telematics_connections", module: "admin", custom: telematicsSyncCase, sweep: true },
  // ── end Phase 3 Task 5 ──
  // ── Fix wave W3: the load a truck is on; a reset drops the room's positions and hours ──
  { table: "truck_positions", module: "dispatch", custom: liveTruckLoadRuleCase, sweep: true },
  { table: "driver_hos", module: "admin", custom: telematicsResetDropsLiveDataCase, sweep: true },
  // ── end Fix wave W3 ──
  // ── 0017: "Add new vehicles automatically" and the plate on the live view ──
  { table: "telematics_connections", module: "admin", custom: telematicsAutoImportCase, sweep: true },
  // ── end 0017 ──
  // ── 0033: the fuel level and engine state on a truck's position (upsert_truck_vitals) ──
  { table: "truck_positions", module: "dispatch", custom: truckVitalsCase, sweep: true },
  // ── end 0033 ──
  // ── 0036: the latest GPS point of each trailer (upsert_trailer_positions) ──
  { table: "trailer_positions", module: "dispatch", custom: trailerPositionsCase, sweep: true },
  // ── end 0036 ──
  // ── 0037: the last road camera still of each truck (upsert_truck_camera_stills; url is never readable by clients) ──
  { table: "truck_camera_stills", module: "dispatch", custom: truckCameraStillsCase, sweep: true },
  // ── end 0037 ──
  // ── Fix wave D (stream D, dispatch safety): busy crew and papers on a load, search by every stop, one VIN per live unit ──
  // No sweep flag: the rows live in tables earlier cases already sweep (loads before units).
  { table: "loads", module: "loads", custom: crewWarningsCase },
  { table: "loads", module: "loads", custom: loadStopSearchCase },
  // Company rules (2026-11-16): what may be newly put on a load. No sweep flag, as above.
  { table: "loads", module: "loads", custom: companyRulesCase },
  { table: "loads", module: "loads", custom: tooFastCase },
  { table: "trucks", module: "trucks", custom: unitVinCase },
  // ── end Fix wave D ──
  // ── Phase 4 Task 1: load documents and the driver upload link (last: sweep() walks the cases in reverse, so documents go before links, links before loads) ──
  { table: "load_upload_links", module: "loads", custom: uploadLinksCase, sweep: true },
  { table: "load_documents", module: "loads", custom: documentFunctionsCase, sweep: true },
  // ── end Phase 4 Task 1 ──
  // ── Phase 4 Task 5: revoking a driver link; the driver link limiter (service key only) ──
  // No sweep flag: the links live in a table the Task 1 case already sweeps (documents before links).
  { table: "load_upload_links", module: "loads", custom: uploadLinkRevokeCase },
  { table: "upload_link_attempts", module: null, custom: uploadLinkAttemptsCase },
  // ── end Phase 4 Task 5 ──
  // ── Phase 5 Task 1: invoices and accounting settings (last: sweep() walks the cases in reverse, so lines go before invoices, invoices before loads) ──
  { table: "accounting_settings", module: "accounting", custom: accountingSettingsCase, sweep: true },
  { table: "invoices", module: "accounting", custom: invoiceFunctionsCase, sweep: true },
  { table: "invoice_lines", module: "accounting", custom: invoiceViewsCase, sweep: true },
  // ── end Phase 5 Task 1 ──
  // ── QuickBooks file (0022): the export mark and the item names. No sweep flag: its invoices and the settings row are swept by the Phase 5 cases. ──
  { table: "invoices", module: "accounting", custom: qboExportCase },
  // ── end QuickBooks file ──
  // ── Phase 6 Task 1: the report functions (no table of their own; the loads they read are swept with loads) ──
  { table: "report_summary, report_breakdown, report_trend", module: "reports", custom: reportsCase },
  // ── end Phase 6 Task 1 ──
  // ── Safety (Phase 7) Task 1: compliance items, accidents, their views, the crew's papers on loads ──
  // Last: sweep() walks the cases in reverse, so items and accidents go before drivers, units and loads.
  { table: "compliance_items", module: "safety", prepare: loadFixtures, insertRow: complianceItemRow, patch: { note: "qa" } },
  { table: "accidents", module: "safety", prepare: loadFixtures, insertRow: accidentRow, patch: { notes: "qa" } },
  { table: "compliance_items", module: "safety", custom: safetyRulesCase, sweep: true },
  { table: "accidents", module: "safety", custom: safetyViewsCase, sweep: true },
  // 0034: the case status and status_changed_at
  { table: "accidents", module: "safety", custom: accidentStatusCase, sweep: true },
  { table: "compliance_items", module: "safety", custom: safetyCrewPapersCase },
  // ── end Safety ──
  // ── Maintenance (Phase 8): repair orders (last: sweep() walks the cases in reverse, so history goes before repair orders, repair orders before units) ──
  { table: "repair_order_number_counters", module: "maintenance", custom: repairCountersCase, sweep: true },
  { table: "repair_orders", module: "maintenance", prepare: loadFixtures, insertRow: repairRow, patch: { notes: "qa" } },
  { table: "repair_orders", module: "maintenance", custom: repairFunctionsCase, sweep: true },
  { table: "repair_order_events", module: "maintenance", custom: repairViewsCase, sweep: true },
  // ── end Maintenance ──
  // ── Planner (Phase 9): the two read-only views of the board ──
  // No sweep flag: its rows live in tables earlier cases already sweep (stops and assignments before loads, drivers and units).
  { table: "planner_driver_list, planner_load_list", module: "dispatch", custom: plannerViewsCase },
  // ── end Planner ──
  // ── Stats charts (Phase 6b): the stats functions (no table of their own; the loads, units and repair orders they read are swept with theirs) ──
  { table: "stats_entered, stats_moved, stats_weekly, stats_sales, stats_fleet_ownership, stats_trucks_by_hour, stats_maintenance", module: "reports", custom: statsCase },
  // ── end Stats charts (Phase 6b) ──
  // ── Payroll (Phase 10): last, so sweep() empties lines before items, items before settlements, settlements before drivers and loads.
  // `module: null` on purpose: room B keeps payroll switched off (qa-rls.mjs's platform checks name payroll as the off module); the cases set member A's rights.
  { table: "settlement_number_counters", module: null, custom: payrollCountersCase, sweep: true },
  { table: "driver_pay_terms", module: null, custom: payrollTermsCase, sweep: true },
  { table: "driver_settlements", module: null, custom: payrollSettlementsCase, sweep: true },
  { table: "driver_pay_items", module: null, custom: payrollItemsCase, sweep: true },
  { table: "driver_settlement_lines", module: null, custom: payrollViewsCase, sweep: true },
  // ── end Payroll ──
  // ── Truck expenses (Phase 11): last, so sweep() empties expenses before the trucks, drivers and loads they name.
  // `module: null`: the cases set member A's rights themselves (accounting view or edit, reports view).
  { table: "unit_expenses", module: null, custom: expensesCase, sweep: true },
  { table: "stats_expenses, stats_expenses_monthly, report_truck_costs, stats_delivering_fuel", module: null, custom: expenseReportsCase },
  // ── end Truck expenses ──
  // ── Imports (Phase 12): the journal, the snapshots and the bucket "imports". Runs before snapshots, so sweep()
  // (reverse order) empties snapshots first. `module: null`: the cases set member A's rights themselves.
  { table: "import_runs", module: null, custom: importRunsCase, sweep: true },
  { table: "import_row_snapshots", module: null, custom: importSnapshotsCase, sweep: true },
  // ── end Imports ──
  // ── Load history (0031): import_load_history, undo_load_history and the guard on imported loads.
  // No table of its own; the case removes the loads and runs it made (sweep() empties import_runs before loads).
  { table: "import_load_history, undo_load_history", module: null, custom: loadHistoryCase },
  // ── end Load history ──
  // ── Room files (0035): last, so sweep() (reverse order) empties room_files before the trucks, trailers and accidents it names.
  // `module: null`: the case sets member A's rights itself (trucks, trailers or safety view or edit; none).
  { table: "room_files", module: null, custom: roomFilesCase, sweep: true },
  // ── end Room files ──
  // ── Fuel card (0043): after unit_expenses, so sweep() (reverse order) empties the lines before the expenses they name.
  // `module: null`: the case sets member A's rights itself (accounting view or edit; none).
  { table: "fuel_card_lines", module: null, custom: fuelCardCase, sweep: true },
  // ── end Fuel card ──
  // ── Company files and load comments (0048): last, files after categories, so sweep() (reverse order) empties files before the
  // categories, drivers, trucks, trailers and loads they name. `module: null`: the cases set member A's rights themselves.
  { table: "company_folders", module: null, custom: companyFoldersCase, sweep: true },
  { table: "company_file_categories", module: null, custom: companyCategoriesCase, sweep: true },
  { table: "company_files", module: null, custom: companyFilesCase, sweep: true },
  { table: "load_comments", module: null, custom: loadCommentsCase, sweep: true },
  // ── end Company files and load comments ──
  // ── Brokers and notifications (0049). `module: null`: the case sets member A's rights itself. ──
  { table: "notifications", module: null, custom: notificationsCase, sweep: true },
  { table: "notification_runs", module: null, custom: notificationRunsCase, sweep: true },
  { table: "customers (broker fields, 0049)", module: null, custom: brokerFieldsCase },
  // ── end Brokers and notifications ──
  // ── Home time (0051): last, so sweep() (reverse order) empties the periods before the drivers they name.
  // `module: null`: the case sets member A's rights itself (dispatch view; loads only).
  { table: "driver_home_time", module: null, custom: homeTimeCase, sweep: true },
  // ── end Home time ──
  // ── Photo requests (0052). `module: null`: the case sets member A's rights itself. ──
  { table: "truck_photo_requests", module: null, custom: photoRequestsCase, sweep: true },
  // ── end Photo requests ──
];

async function memberRow(ctx, orgId, userId) {
  const { data, error } = await ctx.svc
    .from("organization_members")
    .select("*")
    .eq("organization_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

async function membersCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, count, none } = ctx.expect;
  const T = "organization_members";
  const memberA = await memberRow(ctx, A, u.memberA.id);
  const ownerA = await memberRow(ctx, A, u.ownerA.id);
  const adminA = await memberRow(ctx, A, u.adminA.id);

  await check("member reads every member of own room", async () =>
    rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 4));
  await check("owner B reads 0 members of A", async () =>
    rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0));
  await check("owner B cannot insert themselves into A", async () =>
    denied(await u.ownerB.db.from(T).insert({ organization_id: A, user_id: u.ownerB.id })));
  await check("owner B cannot insert themselves into A as owner", async () =>
    denied(await u.ownerB.db.from(T).insert({ organization_id: A, user_id: u.ownerB.id, is_owner: true })));
  await check("member cannot add someone to own room", async () =>
    denied(await u.memberA.db.from(T).insert({ organization_id: A, user_id: u.ownerB.id })));
  await check("member cannot set is_owner on own row", async () => {
    count(await u.memberA.db.from(T).update({ is_owner: true }, { count: "exact" }).eq("id", memberA.id), 0);
    if ((await memberRow(ctx, A, u.memberA.id)).is_owner) throw new Error("is_owner changed");
  });
  await check("member cannot give themselves admin", async () => {
    count(
      await u.memberA.db.from(T).update({ module_access: { admin: "edit" } }, { count: "exact" }).eq("id", memberA.id),
      0,
    );
    const now = await memberRow(ctx, A, u.memberA.id);
    if (now.module_access.admin) throw new Error("module_access changed");
  });
  await check("viewer cannot raise own rights", async () => {
    count(
      await u.viewerA.db
        .from(T)
        .update({ module_access: { loads: "edit" } }, { count: "exact" })
        .eq("user_id", u.viewerA.id),
      0,
    );
    const now = await memberRow(ctx, A, u.viewerA.id);
    if (now.module_access.loads !== "view") throw new Error(`module_access changed: ${JSON.stringify(now.module_access)}`);
  });
  await check("admin edits a member's title", async () =>
    count(await u.adminA.db.from(T).update({ title: "Dispatcher" }, { count: "exact" }).eq("id", memberA.id), 1));
  await check("admin (not owner) cannot make themselves owner", async () =>
    denied(await u.adminA.db.from(T).update({ is_owner: true }).eq("id", adminA.id)));
  await check("admin (not owner) cannot add an owner", async () =>
    denied(await u.adminA.db.from(T).insert({ organization_id: A, user_id: u.ownerB.id, is_owner: true })));
  await check("admin (not owner) cannot deactivate or demote an owner", async () => {
    // A second owner first, so the refusal comes from the owner guard, not the last-owner guard.
    const viewer = await memberRow(ctx, A, u.viewerA.id);
    ok(await svc.from(T).update({ is_owner: true }).eq("id", viewer.id));
    try {
      denied(await u.adminA.db.from(T).update({ is_active: false }).eq("id", ownerA.id));
      denied(await u.adminA.db.from(T).update({ is_owner: false }).eq("id", ownerA.id));
      denied(await u.adminA.db.from(T).update({ title: "Former owner" }).eq("id", ownerA.id));
    } finally {
      ok(await svc.from(T).update({ is_owner: false }).eq("id", viewer.id));
    }
  });
  // Memberships are created only by the server with the service key (no insert grant).
  await check("admin cannot add a member directly", async () => {
    denied(await u.adminA.db.from(T).insert({ organization_id: A, user_id: u.ownerB.id, module_access: { loads: "view" } }));
    if (await memberRow(ctx, A, u.ownerB.id)) throw new Error("membership created");
  });
  await check("owner cannot add a member directly", async () => {
    denied(await u.ownerA.db.from(T).insert({ organization_id: A, user_id: u.ownerB.id }));
    if (await memberRow(ctx, A, u.ownerB.id)) throw new Error("membership created");
  });
  await check("platform admin cannot add a member directly", async () =>
    denied(await u.platform.db.from(T).insert({ organization_id: A, user_id: u.ownerB.id })));
  await check("owner cannot insert a member into room B", async () =>
    denied(await u.ownerA.db.from(T).insert({ organization_id: B, user_id: u.memberA.id })));
  for (const [label, value] of [
    ["an unknown access level", { loads: "owner" }],
    ["an array as access level", { loads: ["edit"] }],
    ["an object as access level", { loads: {} }],
    ["a boolean as access level", { loads: true }],
  ]) {
    await check(`owner cannot store ${label}`, async () =>
      denied(await u.ownerA.db.from(T).update({ module_access: value }).eq("id", memberA.id), ["23514"]));
  }
  await check("owner can store view and edit levels", async () => {
    count(
      await u.ownerA.db.from(T).update({ module_access: { loads: "edit", reports: "view" } }, { count: "exact" }).eq("id", memberA.id),
      1,
    );
    ok(await svc.from(T).update({ module_access: {} }).eq("id", memberA.id));
  });
  await check("owner makes another member owner", async () => {
    count(await u.ownerA.db.from(T).update({ is_owner: true }, { count: "exact" }).eq("id", adminA.id), 1);
    ok(await svc.from(T).update({ is_owner: false }).eq("id", adminA.id));
  });
  await check("last owner cannot demote themselves", async () =>
    denied(await u.ownerA.db.from(T).update({ is_owner: false }).eq("id", ownerA.id), ["23514"]));
  await check("last owner cannot deactivate themselves", async () =>
    denied(await u.ownerA.db.from(T).update({ is_active: false }).eq("id", ownerA.id), ["23514"]));
  await check("service key cannot remove the last owner either", async () => {
    denied(await svc.from(T).update({ is_owner: false }).eq("id", ownerA.id), ["23514"]);
    denied(await svc.from(T).delete().eq("id", ownerA.id), ["23514"]);
  });
  await check("owner cannot delete a member", async () => {
    denied(await u.ownerA.db.from(T).delete().eq("id", memberA.id));
    if (!(await memberRow(ctx, A, u.memberA.id))) throw new Error("row deleted");
  });
  await check("owner cannot repoint a membership to another user", async () =>
    denied(await u.ownerA.db.from(T).update({ user_id: u.ownerB.id }).eq("id", memberA.id)));
  await check("owner cannot move a member to room B", async () =>
    denied(await u.ownerA.db.from(T).update({ organization_id: B }).eq("id", memberA.id)));
  await check("platform admin cannot move a member to room B", async () =>
    denied(await u.platform.db.from(T).update({ organization_id: B }).eq("id", memberA.id)));
  await check("service key cannot move a member to room B (prevent_org_change)", async () =>
    denied(await svc.from(T).update({ organization_id: B }).eq("id", memberA.id)));
  await check("platform admin edits a member of a room they are not in", async () =>
    count(await u.platform.db.from(T).update({ title: "Driver manager" }, { count: "exact" }).eq("id", memberA.id), 1));
  await check("anon reads nothing", async () => none(await anon.from(T).select("id")));
  await memberRightsChecks(ctx);
}

// Team settings (Task 7): direct PostgREST attacks on members and rights that
// the server actions must never be the only defence against. Every temporary
// change is undone in `finally`, so later sections see the original users.
async function memberRightsChecks(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { denied, ok, rows, count } = ctx.expect;
  const T = "organization_members";
  const memberA = await memberRow(ctx, A, u.memberA.id);
  const ownerA = await memberRow(ctx, A, u.ownerA.id);
  const adminA = await memberRow(ctx, A, u.adminA.id);
  const viewerA = await memberRow(ctx, A, u.viewerA.id);
  const ownerB = await memberRow(ctx, B, u.ownerB.id);
  const unchanged = async (row, what) => {
    const now = await memberRow(ctx, row.organization_id, row.user_id);
    for (const k of ["is_owner", "is_active", "title"]) if (now[k] !== row[k]) throw new Error(`${what}: ${k} changed to ${JSON.stringify(now[k])}`);
    if (JSON.stringify(now.module_access) !== JSON.stringify(row.module_access)) throw new Error(`${what}: module_access changed to ${JSON.stringify(now.module_access)}`);
  };

  await check("member without admin cannot update their own row (title, active)", async () => {
    count(await u.memberA.db.from(T).update({ title: "Self-titled" }, { count: "exact" }).eq("id", memberA.id), 0);
    count(await u.memberA.db.from(T).update({ is_active: false }, { count: "exact" }).eq("id", memberA.id), 0);
    await unchanged(memberA, "member row");
  });
  await check("member without admin cannot update anyone else's row", async () => {
    count(await u.memberA.db.from(T).update({ title: "Forged" }, { count: "exact" }).eq("id", ownerA.id), 0);
    count(await u.memberA.db.from(T).update({ is_active: false }, { count: "exact" }).eq("id", adminA.id), 0);
    count(await u.viewerA.db.from(T).update({ module_access: {} }, { count: "exact" }).eq("organization_id", A), 0);
    await unchanged(ownerA, "owner row");
    await unchanged(adminA, "admin row");
  });
  await check("admin of A cannot read or touch a member of room B by id", async () => {
    rows(await u.adminA.db.from(T).select("id").eq("id", ownerB.id), 0);
    count(await u.adminA.db.from(T).update({ title: "Hijacked" }, { count: "exact" }).eq("id", ownerB.id), 0);
    count(await u.adminA.db.from(T).update({ module_access: {} }, { count: "exact" }).eq("id", ownerB.id), 0);
    count(await u.ownerA.db.from(T).update({ is_active: false }, { count: "exact" }).eq("id", ownerB.id), 0);
    await unchanged(ownerB, "room B owner");
  });
  await check("admin (not owner) cannot remove the last owner directly", async () => {
    denied(await u.adminA.db.from(T).update({ is_active: false }).eq("id", ownerA.id), ["23514", "42501"]);
    denied(await u.adminA.db.from(T).update({ is_owner: false }).eq("id", ownerA.id), ["23514", "42501"]);
    await unchanged(ownerA, "owner row");
  });
  await check("admin (not owner) cannot make a roommate owner", async () => {
    denied(await u.adminA.db.from(T).update({ is_owner: true }).eq("id", memberA.id));
    await unchanged(memberA, "member row");
  });

  await check("a viewer of admin (admin: view) cannot edit members or raise their own rights", async () => {
    ok(await svc.from(T).update({ module_access: { ...viewerA.module_access, admin: "view" } }).eq("id", viewerA.id));
    try {
      count(await u.viewerA.db.from(T).update({ title: "Promoted" }, { count: "exact" }).eq("id", memberA.id), 0);
      count(await u.viewerA.db.from(T).update({ module_access: { admin: "edit" } }, { count: "exact" }).eq("id", viewerA.id), 0);
      count(await u.viewerA.db.from(T).update({ is_owner: true }, { count: "exact" }).eq("id", viewerA.id), 0);
      const now = await memberRow(ctx, A, u.viewerA.id);
      if (now.module_access.admin !== "view" || now.is_owner) throw new Error(`rights changed: ${JSON.stringify(now)}`);
      await unchanged(memberA, "member row");
    } finally {
      ok(await svc.from(T).update({ module_access: viewerA.module_access }).eq("id", viewerA.id));
    }
  });

  await check("a deactivated admin can neither edit members nor re-activate themselves", async () => {
    ok(await svc.from(T).update({ is_active: false }).eq("id", adminA.id));
    try {
      count(await u.adminA.db.from(T).update({ title: "Still here" }, { count: "exact" }).eq("id", memberA.id), 0);
      count(await u.adminA.db.from(T).update({ is_active: true }, { count: "exact" }).eq("id", adminA.id), 0);
      rows(await u.adminA.db.from(T).select("id").eq("organization_id", A), 0);
      if ((await memberRow(ctx, A, u.adminA.id)).is_active) throw new Error("admin re-activated");
      await unchanged(memberA, "member row");
    } finally {
      ok(await svc.from(T).update({ is_active: true }).eq("id", adminA.id));
    }
  });

  await check("crafted module_access shapes are rejected, not stored", async () => {
    for (const value of [{ admin: "owner" }, { admin: "EDIT" }, { loads: null }, ["admin"], "edit"]) {
      denied(await u.adminA.db.from(T).update({ module_access: value }).eq("id", memberA.id), ["23514"]);
    }
    await unchanged(memberA, "member row");
  });

  await check("a deactivated member loses every member row and can rejoin only through an admin", async () => {
    ok(await svc.from(T).update({ is_active: false }).eq("id", memberA.id));
    try {
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
      count(await u.memberA.db.from(T).update({ is_active: true }, { count: "exact" }).eq("id", memberA.id), 0);
      if ((await memberRow(ctx, A, u.memberA.id)).is_active) throw new Error("member re-activated themselves");
      count(await u.adminA.db.from(T).update({ is_active: true }, { count: "exact" }).eq("id", memberA.id), 1);
    } finally {
      ok(await svc.from(T).update({ is_active: true }).eq("id", memberA.id));
    }
  });

  // The directory function (migration 0001c) is scoped to the room asked for.
  await check("team_auth_directory returns only members of the room asked for", async () => {
    const res = await svc.rpc("team_auth_directory", { p_org: A, p_user_ids: [u.ownerA.id, u.ownerB.id, u.platform.id] });
    ok(res);
    const ids = res.data.map((r) => r.user_id);
    if (ids.length !== 1 || ids[0] !== u.ownerA.id) throw new Error(`got ${JSON.stringify(ids)}`);
    const keys = Object.keys(res.data[0]).sort().join(",");
    if (keys !== "claim_state,email,full_name,in_other_room,is_platform_admin,last_sign_in_at,user_id") throw new Error(`unexpected columns ${keys}`);
    if (res.data[0].claim_state !== "none") throw new Error(`a seeded account has a claim: ${res.data[0].claim_state}`);
  });
  await check("auth_user_by_email: case-insensitive, null for an unknown email", async () => {
    const { data: user } = await svc.auth.admin.getUserById(u.ownerA.id);
    const res = await svc.rpc("auth_user_by_email", { p_email: `  ${user.user.email.toUpperCase()} ` });
    ok(res);
    if (res.data !== u.ownerA.id) throw new Error(JSON.stringify(res.data));
    const nobody = await svc.rpc("auth_user_by_email", { p_email: "nobody-qa-rls@example.test" });
    ok(nobody);
    if (nobody.data !== null) throw new Error(JSON.stringify(nobody.data));
  });
}

// Invite claims (migration 0001c): service key only. Signed-in users (ordinary,
// owner, platform admin) and anon can neither read nor write the table nor run
// the invite functions; each refusal is a permission error (42501). The invite
// flow itself is exercised by scripts/qa-invites.ts.
// 0029 (review C2): the platform's own record of a room (a takeover's detail). Service key only:
// no signed-in user, a platform admin included, reads or writes it, and the room's admins never see it.
async function platformAuditLogCase(ctx) {
  const { svc, anon, A, u, check } = ctx;
  const { denied, ok } = ctx.expect;
  const T = "platform_audit_log";
  const seeded = await svc.from(T).insert({ organization_id: A, entity_type: "member", entity_id: u.ownerA.id, action: "member.takeover", payload: { outcome: "takeover", credentials_voided: true } }).select("id").single();
  ok(seeded);
  for (const [who, db] of [["member", u.memberA.db], ["owner", u.ownerA.db], ["admin", u.adminA.db], ["platform admin", u.platform.db], ["anon", anon]]) {
    await check(`${who} cannot read, insert, update or delete platform_audit_log`, async () => {
      denied(await db.from(T).select("id"));
      denied(await db.from(T).insert({ organization_id: A, entity_type: "member", action: "x" }));
      denied(await db.from(T).update({ action: "y" }).eq("id", seeded.data.id));
      denied(await db.from(T).delete().eq("id", seeded.data.id));
    });
  }
  await check("the row is not in the room's audit_log, and is untouched after the refused calls", async () => {
    const r = await svc.from(T).select("action, organization_id").eq("id", seeded.data.id).single();
    ok(r);
    if (r.data.action !== "member.takeover" || r.data.organization_id !== A) throw new Error(JSON.stringify(r.data));
    const room = await u.ownerA.db.from("audit_log").select("id").eq("organization_id", A).eq("action", "member.takeover");
    ok(room);
    if (room.data.length !== 0) throw new Error("a takeover row reached the room's audit_log");
  });
  await check("not even the service key moves a platform_audit_log row to another room (no update grant)", async () => {
    denied(await svc.from(T).update({ organization_id: ctx.B }).eq("id", seeded.data.id));
  });
}

async function inviteClaimsCase(ctx) {
  const { svc, anon, A, u, check } = ctx;
  const { denied, ok } = ctx.expect;
  const T = "invite_claims";
  const email = `qa-rls-claim-${Date.now()}@example.test`;
  const seeded = await svc.from(T).insert({ email, organization_id: A }).select("id").single();
  ok(seeded);
  try {
    const fns = [
      ["auth_user_by_email", { p_email: email }],
      ["team_auth_directory", { p_org: A, p_user_ids: [u.ownerA.id] }],
      ["invite_account_state", { p_email: email, p_user_id: null }],
      ["invite_issue", { p_user_id: u.ownerA.id, p_org: A, p_by: u.ownerA.id, p_actor: "platform", p_purpose: "invite", p_link_hash: "0".repeat(64) }],
      ["invite_prepare", { p_link_hash: "0".repeat(64), p_min_age_s: 0, p_max_age_s: 1 }],
      ["invite_finish", { p_link_hash: "0".repeat(64), p_min_age_s: 0, p_max_age_s: 1 }],
      ["invite_bind_session", { p_user_id: u.ownerA.id, p_session_id: u.ownerA.id }],
      ["invite_enroll_check", { p_user_id: u.ownerA.id, p_session_id: u.ownerA.id }],
      ["invite_enroll", { p_user_id: u.ownerA.id, p_session_id: u.ownerA.id }],
      ["invite_end_sessions", { p_user_id: u.ownerA.id }],
      ["invite_random_password", { p_user_id: u.ownerA.id }],
      ["invite_strip_routes", { p_user_id: u.ownerA.id }],
      // Deactivation with the claim's link (W1a item 4): service key only.
      ["member_deactivate", { p_org: A, p_member_id: u.ownerA.id, p_expected_updated_at: new Date().toISOString(), p_by: u.ownerA.id }],
      // The audit mapping is internal to record_audit_event.
      ["audit_required_rights", { p_entity_type: "truck", p_action: "update" }],
      // The platform's cross-room list (0001d): service key only, a platform admin's own client included.
      ["platform_room_list", { p_archived: false, p_q: "", p_sort: "name", p_desc: false, p_limit: 50, p_offset: 0 }],
    ];
    for (const [who, db] of [["member", u.memberA.db], ["owner", u.ownerA.db], ["platform admin", u.platform.db], ["anon", anon]]) {
      await check(`${who} cannot read invite_claims or its fingerprint column`, async () => {
        denied(await db.from(T).select("id"));
        denied(await db.from(T).select("link_hash"));
      });
      await check(`${who} cannot insert into invite_claims`, async () => denied(await db.from(T).insert({ email: `x-${email}`, organization_id: A })));
      await check(`${who} cannot update invite_claims`, async () => denied(await db.from(T).update({ link_hash: "0".repeat(64) }).eq("id", seeded.data.id)));
      await check(`${who} cannot delete from invite_claims`, async () => denied(await db.from(T).delete().eq("id", seeded.data.id)));
      await check(`${who} cannot execute the invite and lookup functions`, async () => {
        for (const [fn, args] of fns) denied(await db.rpc(fn, args));
      });
    }
    await check("the claim is untouched after the refused calls", async () => {
      const r = await svc.from(T).select("link_hash, user_id, organization_id").eq("id", seeded.data.id).single();
      ok(r);
      if (r.data.link_hash !== null || r.data.user_id !== null || r.data.organization_id !== A) throw new Error("claim changed");
    });
    await check("a second claim for the same email is refused (unique)", async () =>
      denied(await svc.from(T).insert({ email, organization_id: A }), ["23505"]));
    await check("a link hash needs a bound user and an issue time, and must be a sha256", async () => {
      denied(await svc.from(T).update({ link_hash: "a".repeat(64) }).eq("id", seeded.data.id), ["23514"]);
      denied(await svc.from(T).update({ link_hash: "not-a-hash" }).eq("id", seeded.data.id), ["23514"]);
    });
    await check("an email that is not normalised is rejected", async () =>
      denied(await svc.from(T).insert({ email: ` Mixed-${email.toUpperCase()}`, organization_id: A }), ["23514"]));
    await check("service key cannot move a claim to another room (prevent_org_change)", async () =>
      denied(await svc.from(T).update({ organization_id: ctx.B }).eq("id", seeded.data.id)));
  } finally {
    await svc.from(T).delete().eq("id", seeded.data.id);
  }
}

// The live catalog (fix round 1, review I4): what src/lib/qa/migrations.test.ts
// asserts from the migrations' text, asserted on the database itself. Read as
// the local superuser inside the stack's own container (the stack is checked
// to be the one the API URL belongs to, as scripts/qa-invites.ts does).
function catalogSql(statement) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const stack = resolveStack({ env: process.env, cwd: process.cwd(), repoRoot: process.cwd() });
  let port = null;
  if (!stackMismatch(stack, url, stack.dbPort)) {
    try {
      port = publishedPort(execFileSync("docker", ["port", stack.dbContainer, "5432/tcp"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
    } catch {
      port = null;
    }
  }
  const problem = stackMismatch(stack, url, port);
  if (problem) throw new Error(problem);
  return execFileSync("docker", ["exec", "-i", stack.dbContainer, "psql", "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atq", "-c", statement], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

async function catalogCase(ctx) {
  const { check } = ctx;
  const lines = (statement) => catalogSql(statement).split("\n").filter(Boolean);
  await check("no security definer function in public without search_path exactly '' (and there are some)", async () => {
    const bad = lines(`select p.oid::regprocedure::text from pg_proc p
                        where p.pronamespace = 'public'::regnamespace and p.prosecdef
                          and not (coalesce(p.proconfig, '{}') @> array['search_path=""'])`);
    if (bad.length) throw new Error(bad.join(", "));
    const other = lines(`select p.oid::regprocedure::text from pg_proc p
                          where p.pronamespace = 'public'::regnamespace
                            and exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%' and c <> 'search_path=""')`);
    if (other.length) throw new Error(`a search_path other than '': ${other.join(", ")}`);
    if (Number(catalogSql("select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef")) < 20) throw new Error("too few definer functions: the query reads the wrong database");
  });
  await check("no view or materialized view in public without security_invoker = true outside the owner-rights allow-list", async () => {
    const allow = Object.keys(OWNER_RIGHTS_VIEWS).map((v) => `'${v}'`).join(", ");
    const bad = lines(`select c.relname from pg_class c
                        where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm')
                          and not (coalesce(c.reloptions, '{}') @> array['security_invoker=true'])
                          and c.relname not in (${allow})`);
    if (bad.length) throw new Error(bad.join(", "));
    const listed = lines(`select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v' and c.relname in (${allow})`);
    if (listed.length !== Object.keys(OWNER_RIGHTS_VIEWS).length) throw new Error(`allow-listed views missing: ${listed.join(", ")}`);
  });
}

// The audit log (final review A-I2): no client inserts into audit_log; rows are
// written by record_audit_event, which takes the actor from the session and
// asks for the right the recorded entity needs (audit_required_rights).
// One entity of each family the app records, with the right that guards it.
const AUDIT_FAMILIES = [
  { entity: "truck", action: "update", module: "trucks" },
  { entity: "trailer", action: "update", module: "trailers" },
  { entity: "driver", action: "equipment_assigned", module: "drivers" },
  { entity: "team", action: "update", module: "drivers" },
  { entity: "customer", action: "update", module: "customers" },
  { entity: "place", action: "update", module: "places" },
  { entity: "load", action: "advance", module: "loads" },
  { entity: "load", action: "billing_status", module: "accounting" },
  { entity: "member", action: "member.updated", module: "admin" },
  { entity: "organization", action: "organization.updated", module: "admin" },
  { entity: "telematics_connection", action: "update", module: "admin" },
  // Phase 4 Task 5: the driver upload link's issue and revoke (src/lib/actions/upload-links.ts).
  { entity: "load_upload_link", action: "issue", module: "loads" },
  { entity: "load_upload_link", action: "revoke", module: "loads" },
  // Phase 5 Tasks 1–3: invoices (src/lib/actions/accounting.ts) and the accounting settings.
  { entity: "invoice", action: "create", module: "accounting" },
  { entity: "invoice", action: "mark_paid", module: "accounting" },
  { entity: "invoice", action: "void", module: "accounting" },
  { entity: "accounting_settings", action: "update", module: "admin" },
  // Safety (Phase 7): src/lib/actions/safety.ts.
  { entity: "compliance_item", action: "update", module: "safety" },
  { entity: "accident", action: "close", module: "safety" },
  // Maintenance (Phase 8): repair orders (src/lib/actions/maintenance.ts).
  { entity: "repair_order", action: "create", module: "maintenance" },
  { entity: "repair_order", action: "advance", module: "maintenance" },
  { entity: "repair_order", action: "cancel", module: "maintenance" },
  // Payroll (Phase 10): src/lib/actions/payroll.ts.
  { entity: "driver_pay_terms", action: "update", module: "payroll" },
  { entity: "driver_pay_item", action: "create", module: "payroll" },
  { entity: "driver_settlement", action: "create", module: "payroll" },
  { entity: "driver_settlement", action: "void", module: "payroll" },
  // Truck expenses (Phase 11): src/lib/actions/expenses.ts.
  { entity: "unit_expense", action: "create", module: "accounting" },
  { entity: "unit_expense", action: "archive", module: "accounting" },
  // QuickBooks file (0022): markInvoicesInQboFile.
  { entity: "invoice", action: "qbo_exported", module: "accounting" },
  // Charges and factoring (0047): src/lib/actions/pending-charges.ts and accounting.ts.
  { entity: "load", action: "pending_add", module: "loads" },
  { entity: "load", action: "pending_approve", module: "loads" },
  { entity: "load", action: "pending_reject", module: "loads" },
  { entity: "invoice", action: "factor", module: "accounting" },
  { entity: "invoice", action: "unfactor", module: "accounting" },
];
/** A refusal whose message is exactly the stable code `want`. */
function auditRefused(res, want) {
  if (!res.error) throw new Error(`expected ${want}, got success`);
  if (res.error.message !== want) throw new Error(`expected ${want}, got ${res.error.code} ${res.error.message}`);
}

async function auditCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, atLeast, none } = ctx.expect;
  const T = "audit_log";
  const row = (orgId, actorId, extra = {}) => ({
    organization_id: orgId,
    entity_type: "truck",
    entity_id: null,
    action: "qa.check",
    actor_id: actorId,
    payload: { by: "qa-rls" },
    ...extra,
  });
  const record = (db, orgId, f, extra = {}) =>
    db.rpc("record_audit_event", { p_org: orgId, p_entity_type: f.entity, p_entity_id: null, p_action: f.action, p_payload: { by: "qa-rls" }, ...extra });
  const marker = () => `qa-${Math.random().toString(16).slice(2)}`;
  /** The one row written with payload marker `m`: its actor and room. */
  const written = async (m) => loadMust(await svc.from(T).select("actor_id, organization_id, entity_type, action").eq("payload->>m", m), "read audit row");

  for (const [who, db, actor] of [["member", u.memberA.db, u.memberA.id], ["owner", u.ownerA.db, u.ownerA.id], ["platform admin", u.platform.db, u.platform.id]]) {
    await check(`${who} cannot insert into audit_log directly (as themselves, in their own room)`, async () => denied(await db.from(T).insert(row(A, actor))));
  }
  await check("member cannot append as another user", async () => denied(await u.memberA.db.from(T).insert(row(A, u.ownerA.id))));
  await check("owner B cannot append into room A", async () => denied(await u.ownerB.db.from(T).insert(row(A, u.ownerB.id))));
  await check("anon cannot append", async () => denied(await anon.from(T).insert(row(A, null))));

  // Each family: no rights, view only, another room's owner → forbidden; the owner → one row, actor = caller.
  for (const f of AUDIT_FAMILIES) {
    await check(`record_audit_event ${f.entity}/${f.action}: member without rights, viewer and room B's owner are refused`, async () => {
      auditRefused(await record(u.memberA.db, A, f), "forbidden");
      auditRefused(await record(u.viewerA.db, A, f), "forbidden");
      auditRefused(await record(u.ownerB.db, A, f), "forbidden");
      auditRefused(await record(u.memberA.db, B, f), "forbidden");
    });
    await check(`record_audit_event ${f.entity}/${f.action}: the owner writes one row as himself`, async () => {
      const m = marker();
      ok(await record(u.ownerA.db, A, f, { p_payload: { m } }));
      const r = await written(m);
      if (r.length !== 1 || r[0].actor_id !== u.ownerA.id || r[0].organization_id !== A || r[0].entity_type !== f.entity || r[0].action !== f.action) throw new Error(JSON.stringify(r));
    });
  }

  // The right itself, one module at a time (member A's rights changed per step).
  const asMemberWith = async (access, f, want) => {
    await setMemberAAccess(ctx, access);
    const res = await record(u.memberA.db, A, f, { p_payload: { m: marker() } });
    if (want === "ok") ok(res);
    else auditRefused(res, want);
  };
  try {
    await check("a member with trucks: edit records a truck and nothing of another module", async () => {
      await asMemberWith({ trucks: "edit" }, AUDIT_FAMILIES[0], "ok");
      for (const f of AUDIT_FAMILIES.slice(1)) await asMemberWith({ trucks: "edit" }, f, "forbidden");
    });
    await check("each family is accepted from a member holding exactly its edit right", async () => {
      for (const f of AUDIT_FAMILIES.filter((x) => x.module !== "accounting")) await asMemberWith({ [f.module]: "edit" }, f, "ok");
    });
    await check("a load's billing status needs accounting edit and loads view; loads edit alone is refused", async () => {
      const billing = AUDIT_FAMILIES.find((x) => x.action === "billing_status");
      await asMemberWith({ loads: "view", accounting: "edit" }, billing, "ok");
      await asMemberWith({ loads: "edit" }, billing, "forbidden");
      await asMemberWith({ accounting: "edit" }, billing, "forbidden");
      await asMemberWith({ loads: "edit", accounting: "view" }, billing, "forbidden");
    });
    // admin: edit carries edit on every module of the room (edit_org_ids), so the pair's trucks half can only refuse a non-admin.
    await check("adding trucks from the provider (telematics_connection/import_trucks) needs admin edit; trucks edit alone is refused", async () => {
      const f = { entity: "telematics_connection", action: "import_trucks" };
      await asMemberWith({ admin: "edit", trucks: "edit" }, f, "ok");
      await asMemberWith({ admin: "edit" }, f, "ok");
      await asMemberWith({ trucks: "edit" }, f, "forbidden");
      await asMemberWith({ admin: "view", trucks: "edit" }, f, "forbidden");
    });
    await check("a deactivated member with the right is refused", async () => {
      await setMemberAAccess(ctx, { trucks: "edit" });
      loadMust(await svc.from("organization_members").update({ is_active: false }).eq("organization_id", A).eq("user_id", u.memberA.id).select("id").single(), "deactivate");
      try {
        auditRefused(await record(u.memberA.db, A, AUDIT_FAMILIES[0]), "forbidden");
      } finally {
        await svc.from("organization_members").update({ is_active: true }).eq("organization_id", A).eq("user_id", u.memberA.id);
      }
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }

  await check("the admin (admin: edit) records a member change", async () => ok(await record(u.adminA.db, A, AUDIT_FAMILIES.find((x) => x.entity === "member"))));
  await check("a platform admin outside the room records as himself", async () => {
    const m = marker();
    ok(await record(u.platform.db, A, AUDIT_FAMILIES.find((x) => x.entity === "load"), { p_payload: { m } }));
    const r = await written(m);
    if (r.length !== 1 || r[0].actor_id !== u.platform.id) throw new Error(JSON.stringify(r));
  });
  await check("an archived room: refused to its owner and to a platform admin (as before: only the service key writes there)", async () => {
    ok(await svc.from("organizations").update({ archived_at: new Date().toISOString() }).eq("id", B));
    try {
      auditRefused(await record(u.ownerB.db, B, AUDIT_FAMILIES[0]), "forbidden");
      auditRefused(await record(u.platform.db, B, AUDIT_FAMILIES[0]), "forbidden");
    } finally {
      ok(await svc.from("organizations").update({ archived_at: null }).eq("id", B));
    }
  });
  await check("an unknown entity type is refused, even to the owner", async () => {
    auditRefused(await record(u.ownerA.db, A, { entity: "qa", action: "qa.check" }), "invalid_input");
    auditRefused(await record(u.ownerA.db, A, { entity: "TRUCK", action: "update" }), "invalid_input");
  });
  await check("oversize or malformed values are refused: entity type and action over 64 characters, a payload over 32 KB or not an object", async () => {
    const truck = AUDIT_FAMILIES[0];
    auditRefused(await record(u.ownerA.db, A, { entity: "truck", action: "a".repeat(65) }), "invalid_input");
    auditRefused(await record(u.ownerA.db, A, { entity: "t".repeat(65), action: "update" }), "invalid_input");
    auditRefused(await record(u.ownerA.db, A, { entity: "truck", action: "" }), "invalid_input");
    auditRefused(await record(u.ownerA.db, A, truck, { p_payload: { big: "x".repeat(33 * 1024) } }), "invalid_input");
    auditRefused(await record(u.ownerA.db, A, truck, { p_payload: ["x"] }), "invalid_input");
    auditRefused(await record(u.ownerA.db, A, truck, { p_payload: "x" }), "invalid_input");
    ok(await record(u.ownerA.db, A, truck, { p_payload: { fits: "x".repeat(30 * 1024) } }));
  });
  // Fix round 1 (review I3): only the actions the app records, per entity type.
  await check("only the actions the app records are accepted: free text, near misses, odd characters and another type's action are refused, even to the owner", async () => {
    for (const action of ["a".repeat(64), "Sold to Acme for $1", "billing_status ", "Billing_status", "x.billing_status", "billing_status\u200b", "update\u202e",
      "UPDATE", "__proto__", "constructor", "toString", "*", "qa.check", "member.updated", "equipment_assigned", "advance"]) {
      auditRefused(await record(u.ownerA.db, A, { entity: "truck", action }), "invalid_input");
    }
    auditRefused(await record(u.ownerA.db, A, { entity: "load", action: "archive" }), "invalid_input");
    auditRefused(await record(u.ownerA.db, A, { entity: "member", action: "update" }), "invalid_input");
    for (const action of ["create", "update", "archive", "restore"]) ok(await record(u.ownerA.db, A, { entity: "truck", action }));
  });
  // Fix round 2, ruling 2: an update's changes are column-style keys with {from, to} pairs; nothing else is stored.
  await check("record_audit_event refuses a changes object with keys that are not column names or values that are not {from, to} pairs", async () => {
    const pair = { from: "not_ready", to: "paid" };
    for (const changes of [
      { "billing status from Not ready to Paid": 1 },
      { billing_status_from_Not_ready_to_Paid: 1 },
      { "billing_status ": pair },
      { " billing_status": pair },
      { Billing_status: pair },
      { "1status": pair },
      { "_status": pair },
      { "billing-status": pair },
      { "billing.status": pair },
      { "billing_status\u200b": pair },
      { ["a".repeat(64)]: pair },
      { notes: 1 },
      { notes: "x" },
      { notes: null },
      { notes: [1, 2] },
      { notes: { from: 1 } },
      { notes: { to: 1 } },
      { notes: { from: 1, to: 2, note: "Paid in full" } },
    ]) {
      auditRefused(await record(u.ownerA.db, A, { entity: "load", action: "update" }, { p_payload: { changes } }), "invalid_input");
    }
    for (const changes of [[], "x", 1, null]) auditRefused(await record(u.ownerA.db, A, { entity: "truck", action: "update" }, { p_payload: { changes } }), "invalid_input");
    ok(await record(u.ownerA.db, A, { entity: "load", action: "update" }, { p_payload: { changes: { notes: { from: null, to: "x" }, stops: { from: 2, to: 3 }, ["a".repeat(63)]: { from: 1, to: 2 } } } }));
    ok(await record(u.ownerA.db, A, { entity: "load", action: "update" }, { p_payload: { changes: {}, charges_reordered: true } }));
    ok(await record(u.ownerA.db, A, { entity: "truck", action: "archive" }, { p_payload: {} }));
  });

  await check("a loads editor without accounting is refused billing_status and its near misses", async () => {
    await setMemberAAccess(ctx, { loads: "edit" });
    try {
      for (const action of ["billing_status", "billing_status ", "Billing_status", "x.billing_status"]) {
        const res = await record(u.memberA.db, A, { entity: "load", action });
        if (!res.error || !["forbidden", "invalid_input"].includes(res.error.message)) throw new Error(`${action}: ${res.error?.message ?? "accepted"}`);
      }
      ok(await record(u.memberA.db, A, { entity: "load", action: "advance" }));
    } finally {
      await setMemberAAccess(ctx, {});
    }
  });
  await check("the table itself refuses an oversize action or payload, from the service key too", async () => {
    denied(await svc.from(T).insert(row(A, u.ownerA.id, { action: "a".repeat(65) })), ["23514"]);
    denied(await svc.from(T).insert(row(A, u.ownerA.id, { entity_type: "t".repeat(65) })), ["23514"]);
    denied(await svc.from(T).insert(row(A, u.ownerA.id, { payload: { big: "x".repeat(33 * 1024) } })), ["23514"]);
    denied(await svc.from(T).insert(row(A, u.ownerA.id, { payload: ["x"] })), ["23514"]);
    denied(await svc.from(T).insert(row(A, u.ownerA.id, { payload: "x" })), ["23514"]);
  });
  await check("anon cannot call record_audit_event", async () => denied(await record(anon, A, AUDIT_FAMILIES[0])));
  await check("member without admin reads 0 audit rows", async () =>
    rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0));
  await check("viewer reads 0 audit rows", async () =>
    rows(await u.viewerA.db.from(T).select("id").eq("organization_id", A), 0));
  await check("owner reads the room's audit rows", async () =>
    atLeast(await u.ownerA.db.from(T).select("id").eq("organization_id", A), 1));
  await check("admin reads the room's audit rows", async () =>
    atLeast(await u.adminA.db.from(T).select("id").eq("organization_id", A), 1));
  await check("owner B reads 0 audit rows of A", async () =>
    rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0));

  // A row written by the server, so the checks below do not depend on the ones above.
  const { data: one, error } = await svc.from(T).insert(row(A, u.ownerA.id)).select("id").single();
  if (error) throw new Error(`seed audit row: ${error.message}`);
  await check("owner cannot update an audit row", async () =>
    denied(await u.ownerA.db.from(T).update({ action: "qa.forged" }).eq("id", one.id)));
  await check("owner cannot delete an audit row", async () => {
    denied(await u.ownerA.db.from(T).delete().eq("id", one.id));
    rows(await svc.from(T).select("id").eq("id", one.id), 1);
  });
  await check("service key cannot move an audit row to room B (prevent_org_change)", async () =>
    denied(await svc.from(T).update({ organization_id: B }).eq("id", one.id)));
  await check("platform admin cannot append as another user", async () =>
    denied(await u.platform.db.from(T).insert(row(A, u.ownerA.id))));
  await check("platform admin reads audit of a room they are not in", async () =>
    atLeast(await u.platform.db.from(T).select("id").eq("actor_id", u.platform.id).eq("organization_id", A), 1));
  await check("anon reads nothing", async () => none(await anon.from(T).select("id")));

  await auditFeedChecks(ctx);
}

// The Changes feed (final review B-I4 / C-I3): audit_entity_feed names the
// actor by the rule of load_event_list (room_actor_name): a current or former
// member of the room by name, anyone else (a platform admin outside the room)
// as "Platform support". Room admins only, bound to p_org.
async function auditFeedChecks(ctx) {
  const { svc, A, B, u, check } = ctx;
  const entity = "00000000-0000-4000-8000-0000000a0d17";
  const feed = (db, orgId = A) => db.rpc("audit_entity_feed", { p_org: orgId, p_entity_type: "truck", p_entity_id: entity, p_limit: 20 });
  // The writer is marked in the payload (only the app's actions are accepted, so every row is an "update").
  const write = (db, who) => db.rpc("record_audit_event", { p_org: A, p_entity_type: "truck", p_entity_id: entity, p_action: "update", p_payload: { qa: who } });
  await setMemberAAccess(ctx, { trucks: "edit" });
  try {
    await check("audit_entity_feed: a member with trucks: edit, a platform admin and the owner record a truck change", async () => {
      loadMust(await write(u.memberA.db, "feed.member"), "member writes");
      loadMust(await write(u.platform.db, "feed.platform"), "platform admin writes");
      loadMust(await write(u.ownerA.db, "feed.owner"), "owner writes");
    });
    const names = async (db) => Object.fromEntries(loadMust(await feed(db), "feed").map((r) => [r.payload.qa, r.actor_name]));
    await check("audit_entity_feed: names of members, Platform support for a platform admin outside the room", async () => {
      const n = await names(u.ownerA.db);
      if (n["feed.member"] !== "QA Member A" || n["feed.owner"] !== "QA Owner A" || n["feed.platform"] !== "Platform support") throw new Error(JSON.stringify(n));
    });
    await check("audit_entity_feed: a former (deactivated) member keeps their name for the room admin", async () => {
      loadMust(await svc.from("organization_members").update({ is_active: false }).eq("organization_id", A).eq("user_id", u.memberA.id).select("id").single(), "deactivate");
      try {
        const n = await names(u.adminA.db);
        if (n["feed.member"] !== "QA Member A") throw new Error(JSON.stringify(n));
      } finally {
        await svc.from("organization_members").update({ is_active: true }).eq("organization_id", A).eq("user_id", u.memberA.id);
      }
    });
    await check("audit_entity_feed: newest first, at most p_limit rows, no actor id handed out", async () => {
      const r = loadMust(await u.ownerA.db.rpc("audit_entity_feed", { p_org: A, p_entity_type: "truck", p_entity_id: entity, p_limit: 2 }), "feed");
      if (r.length !== 2 || r[0].payload.qa !== "feed.owner" || r[0].action !== "update" || "actor_id" in r[0]) throw new Error(JSON.stringify(r));
    });
    await check("audit_entity_feed: nothing for a member without admin, a viewer, room B's owner, or with p_org B", async () => {
      for (const db of [u.memberA.db, u.viewerA.db, u.ownerB.db]) ctx.expect.rows(await feed(db), 0);
      ctx.expect.rows(await feed(u.ownerA.db, B), 0);
      ctx.expect.rows(await feed(u.ownerB.db, B), 0);
    });
    await check("room_actor_name: a member's name only for the room's loads viewers and admins", async () => {
      if (loadMust(await u.viewerA.db.rpc("room_actor_name", { p_org: A, p_user: u.memberA.id }), "viewer") !== "QA Member A") throw new Error("viewer");
      if (loadMust(await u.memberA.db.rpc("room_actor_name", { p_org: A, p_user: u.ownerA.id }), "member without loads") !== null) throw new Error("member without rights read a name");
      if (loadMust(await u.ownerB.db.rpc("room_actor_name", { p_org: A, p_user: u.ownerA.id }), "owner B") !== null) throw new Error("owner B read a name of A");
    });
    await check("anon cannot call audit_entity_feed or room_actor_name", async () => {
      ctx.expect.denied(await feed(ctx.anon));
      ctx.expect.denied(await ctx.anon.rpc("room_actor_name", { p_org: A, p_user: u.ownerA.id }));
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}

// Migration 0019: profiles.release_seen, the newest release a person marked as
// read. Protected as full_name and theme: a column grant plus the own-row
// "profiles update" policy. memberA writes it; nobody writes anyone else's.
async function releaseSeenCase(ctx) {
  const { svc, anon, u, check } = ctx;
  const { denied, count, none } = ctx.expect;
  const T = "profiles";
  const seen = async (id) => {
    const { data, error } = await svc.from(T).select("release_seen, full_name, created_at").eq("id", id).single();
    if (error) throw new Error(error.message);
    return data;
  };
  const ownerBefore = await seen(u.ownerA.id);

  await check("member sets own release_seen", async () => {
    count(await u.memberA.db.from(T).update({ release_seen: "2026-11-17.1" }, { count: "exact" }).eq("id", u.memberA.id), 1);
    const now = await seen(u.memberA.id);
    if (now.release_seen !== "2026-11-17.1") throw new Error(`release_seen is ${now.release_seen}`);
  });
  await check("member clears own release_seen", async () =>
    count(await u.memberA.db.from(T).update({ release_seen: null }, { count: "exact" }).eq("id", u.memberA.id), 1));
  await check("a value that is not a release id is refused by the check", async () => {
    for (const bad of ["", "latest", "2026-11-17", "2026-11-17.1234", "2026-11-17.1 ", "x".repeat(200)]) {
      denied(await u.memberA.db.from(T).update({ release_seen: bad }).eq("id", u.memberA.id), ["23514"]);
    }
  });
  await check("member cannot set a roommate's release_seen", async () => {
    count(await u.memberA.db.from(T).update({ release_seen: "2099-01-01.1" }, { count: "exact" }).eq("id", u.ownerA.id), 0);
    if ((await seen(u.ownerA.id)).release_seen !== ownerBefore.release_seen) throw new Error("owner's release_seen changed");
  });
  await check("owner of the room cannot set a member's release_seen", async () => {
    count(await u.ownerA.db.from(T).update({ release_seen: "2099-01-01.1" }, { count: "exact" }).eq("id", u.memberA.id), 0);
    if ((await seen(u.memberA.id)).release_seen !== null) throw new Error("member's release_seen changed");
  });
  await check("owner B cannot set release_seen in room A", async () =>
    count(await u.ownerB.db.from(T).update({ release_seen: "2099-01-01.1" }, { count: "exact" }).eq("id", u.memberA.id), 0));
  await check("platform admin cannot set another user's release_seen", async () => {
    count(await u.platform.db.from(T).update({ release_seen: "2099-01-01.1" }, { count: "exact" }).eq("id", u.memberA.id), 0);
    if ((await seen(u.memberA.id)).release_seen !== null) throw new Error("member's release_seen changed");
  });
  await check("release_seen does not open the other columns: id and timestamps stay closed", async () => {
    const before = await seen(u.memberA.id);
    denied(await u.memberA.db.from(T).update({ release_seen: "2026-11-17.1", id: u.ownerA.id }).eq("id", u.memberA.id));
    denied(await u.memberA.db.from(T).update({ release_seen: "2026-11-17.1", created_at: "2000-01-01T00:00:00Z" }).eq("id", u.memberA.id));
    const after = await seen(u.memberA.id);
    if (after.release_seen !== before.release_seen || after.created_at !== before.created_at) throw new Error("profile changed by a refused update");
  });
  await check("member cannot insert a profile with release_seen", async () =>
    denied(await u.memberA.db.from(T).insert({ id: u.memberA.id, release_seen: "2026-11-17.1" })));
  await check("anon cannot set release_seen", async () => {
    const res = await anon.from(T).update({ release_seen: "2099-01-01.1" }, { count: "exact" }).eq("id", u.memberA.id);
    if (!res.error && res.count !== 0) throw new Error(`anon updated ${res.count} rows`);
    if ((await seen(u.memberA.id)).release_seen !== null) throw new Error("member's release_seen changed");
  });
  await check("anon reads nothing", async () => none(await anon.from(T).select("release_seen")));
}

async function prefsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, count, none } = ctx.expect;
  const T = "user_table_prefs";
  const pref = (userId, orgId, key = "loads.list") => ({
    user_id: userId,
    organization_id: orgId,
    table_key: key,
    columns: [{ key: "load_number", visible: true }],
  });

  await check("member saves own prefs in own room", async () => ok(await u.memberA.db.from(T).insert(pref(u.memberA.id, A))));
  await check("member reads own prefs", async () => rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 1));
  await check("member updates own prefs", async () =>
    count(await u.memberA.db.from(T).update({ columns: [] }, { count: "exact" }).eq("organization_id", A), 1));
  await check("member cannot save prefs for another user", async () =>
    denied(await u.memberA.db.from(T).insert(pref(u.ownerA.id, A, "other"))));
  await check("member cannot save prefs in room B", async () =>
    denied(await u.memberA.db.from(T).insert(pref(u.memberA.id, B, "other"))));
  await check("owner of the room reads 0 of another user's prefs", async () =>
    rows(await u.ownerA.db.from(T).select("id").eq("user_id", u.memberA.id), 0));
  const memberPrefs = async () => {
    const { data, error } = await svc.from(T).select("columns").eq("user_id", u.memberA.id).eq("organization_id", A);
    if (error) throw new Error(error.message);
    return data;
  };
  await check("owner of the room cannot update another user's prefs", async () => {
    count(await u.ownerA.db.from(T).update({ columns: [{ key: "forged" }] }, { count: "exact" }).eq("user_id", u.memberA.id), 0);
    const now = await memberPrefs();
    if (now.length !== 1 || JSON.stringify(now[0].columns).includes("forged")) throw new Error(`prefs changed: ${JSON.stringify(now)}`);
  });
  await check("owner of the room cannot delete another user's prefs", async () => {
    count(await u.ownerA.db.from(T).delete({ count: "exact" }).eq("user_id", u.memberA.id), 0);
    if ((await memberPrefs()).length !== 1) throw new Error("prefs deleted");
  });
  await check("owner B reads 0 prefs of A", async () => rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0));
  await check("member cannot move own prefs to room B", async () =>
    denied(await u.memberA.db.from(T).update({ organization_id: B }).eq("user_id", u.memberA.id)));
  await check("member cannot hand own prefs to another user", async () =>
    denied(await u.memberA.db.from(T).update({ user_id: u.ownerA.id }).eq("user_id", u.memberA.id)));
  await check("service key cannot move prefs to room B (prevent_org_change)", async () =>
    denied(await svc.from(T).update({ organization_id: B }).eq("user_id", u.memberA.id)));
  await check("platform admin saves own prefs in a room they are not in", async () =>
    ok(await u.platform.db.from(T).insert(pref(u.platform.id, A))));
  await check("anon reads nothing", async () => none(await anon.from(T).select("id")));
  await check("member deletes own prefs", async () =>
    count(await u.memberA.db.from(T).delete({ count: "exact" }).eq("user_id", u.memberA.id), 1));
}

// Sign-in limiter (migration 0001b): service key only. Neither a signed-in user
// (ordinary or platform admin) nor anon may touch the table or call its
// functions. The reserve step is atomic: concurrent bursts get exactly the limit.
async function loginAttemptsCase(ctx) {
  const { svc, anon, u, check } = ctx;
  const { denied, ok } = ctx.expect;
  const T = "login_attempts";
  const run = `qa-rls-${Date.now()}`;
  const hash = (n) => n.toString(16).padStart(64, "0");
  const since = () => new Date(Date.now() - 15 * 60_000).toISOString();
  const reserve = (db, h, ip) => db.rpc("login_attempt_reserve", { p_email_hash: h, p_ip: ip, p_since: since(), p_pair_limit: 8, p_ip_limit: 40 }).single();
  const cleanup = async (ip) => {
    const { error } = await svc.from(T).delete().eq("ip", ip);
    if (error) throw new Error(`clean ${T}: ${error.message}`);
  };

  const ip0 = `${run}-basic`;
  try {
    await check("service key reserves, releases and clears", async () => {
      const r = await reserve(svc, hash(1), ip0);
      ok(r);
      if (!r.data.attempt_id || r.data.refused) throw new Error(JSON.stringify(r.data));
      ok(await svc.rpc("login_attempt_release", { p_attempt_id: r.data.attempt_id }));
      const after = await svc.from(T).select("id").eq("ip", ip0);
      if (after.data.length !== 0) throw new Error(`release left ${after.data.length} rows`);
      ok(await reserve(svc, hash(1), ip0));
      ok(await svc.rpc("login_failures_clear", { p_email_hash: hash(1), p_ip: ip0 }));
      const cleared = await svc.from(T).select("id").eq("ip", ip0);
      if (cleared.data.length !== 0) throw new Error(`clear left ${cleared.data.length} rows`);
    });
    const kept = await reserve(svc, hash(1), ip0);

    for (const [who, db] of [["member", u.memberA.db], ["platform admin", u.platform.db], ["anon", anon]]) {
      await check(`${who} cannot read the table`, async () => denied(await db.from(T).select("id")));
      await check(`${who} cannot insert`, async () => denied(await db.from(T).insert({ email_hash: hash(1), ip: ip0 })));
      await check(`${who} cannot update`, async () => denied(await db.from(T).update({ ip: "x" }).eq("ip", ip0)));
      await check(`${who} cannot delete`, async () => denied(await db.from(T).delete().eq("ip", ip0)));
      await check(`${who} cannot call login_attempt_reserve`, async () => denied(await reserve(db, hash(1), ip0)));
      await check(`${who} cannot call login_attempt_release`, async () =>
        denied(await db.rpc("login_attempt_release", { p_attempt_id: kept.data.attempt_id })));
      await check(`${who} cannot call login_failures_clear`, async () =>
        denied(await db.rpc("login_failures_clear", { p_email_hash: hash(1), p_ip: ip0 })));
    }
    await check("the reservation is still there after the refused calls", async () => {
      const r = await svc.from(T).select("id").eq("ip", ip0);
      if (r.error || r.data.length !== 1) throw new Error(JSON.stringify(r));
    });
  } finally {
    await cleanup(ip0);
  }

  // Real concurrency: all calls in flight at once against the local database.
  const ipPair = `${run}-pair`;
  try {
    await check("30 simultaneous reserves for one pair: exactly 8 granted", async () => {
      const results = await Promise.all(Array.from({ length: 30 }, () => reserve(svc, hash(2), ipPair)));
      for (const r of results) ok(r);
      const granted = results.filter((r) => r.data.attempt_id).length;
      const refused = results.filter((r) => r.data.refused === "pair").length;
      console.log(`      pair burst: ${granted} granted, ${refused} refused (pair)`);
      if (granted !== 8 || refused !== 22) throw new Error(`granted ${granted}, refused ${refused}`);
    });
  } finally {
    await cleanup(ipPair);
  }

  const ipBurst = `${run}-ip`;
  try {
    await check("60 simultaneous reserves from one IP, distinct emails: exactly 40 granted", async () => {
      const results = await Promise.all(Array.from({ length: 60 }, (_, i) => reserve(svc, hash(1000 + i), ipBurst)));
      for (const r of results) ok(r);
      const granted = results.filter((r) => r.data.attempt_id).length;
      const refused = results.filter((r) => r.data.refused === "ip").length;
      console.log(`      IP burst: ${granted} granted, ${refused} refused (ip)`);
      if (granted !== 40 || refused !== 20) throw new Error(`granted ${granted}, refused ${refused}`);
    });
  } finally {
    await cleanup(ipBurst);
  }

  await check("no limiter rows left behind", async () => {
    const r = await svc.from(T).select("id").like("ip", `${run}%`);
    if (r.error || r.data.length !== 0) throw new Error(JSON.stringify(r.data ?? r.error));
  });
}

// Forgot password (migration 0021): service key only. Clients can neither touch
// the table nor call its functions. The limiter counts 3 per address and 10
// per IP in its own table (sign-in attempts are untouched), atomically under
// bursts. password_reset_begin refuses unknown, expired, platform-admin and
// address-changed links without touching the account, and for an eligible
// account locks it down and turns the same hash into an ordinary claim link,
// killing the account's other pending self-service links. Throwaway users only.
async function passwordResetCase(ctx) {
  const { svc, anon, A, u, check } = ctx;
  const { denied, ok } = ctx.expect;
  const T = "password_reset_requests";
  const run = `qa-rls-reset-${Date.now()}`;
  const sha = (v) => createHash("sha256").update(v, "utf8").digest("hex");
  const since = () => new Date(Date.now() - 60 * 60_000).toISOString();
  const reserve = (db, h, ip) => db.rpc("password_reset_reserve", { p_email_hash: h, p_ip: ip, p_since: since(), p_email_limit: 3, p_ip_limit: 10 }).single();
  const begin = (db, h) => db.rpc("password_reset_begin", { p_link_hash: h, p_max_age_s: 3600 });
  const cleanup = async () => {
    const { error } = await svc.from(T).delete().like("ip", `${run}%`);
    if (error) throw new Error(`clean ${T}: ${error.message}`);
  };

  try {
    const kept = await reserve(svc, sha(`${run}-a`), `${run}-basic`);
    ok(kept);
    for (const [who, db] of [["member", u.memberA.db], ["platform admin", u.platform.db], ["anon", anon]]) {
      await check(`${who} cannot read ${T}`, async () => denied(await db.from(T).select("id")));
      await check(`${who} cannot insert into ${T}`, async () => denied(await db.from(T).insert({ email_hash: sha("x"), ip: `${run}-x` })));
      await check(`${who} cannot update ${T}`, async () => denied(await db.from(T).update({ ip: "x" }).eq("id", kept.data.request_id)));
      await check(`${who} cannot delete from ${T}`, async () => denied(await db.from(T).delete().eq("id", kept.data.request_id)));
      await check(`${who} cannot call password_reset_reserve`, async () => denied(await reserve(db, sha("y"), `${run}-y`)));
      await check(`${who} cannot call password_reset_begin`, async () => denied(await begin(db, sha("z"))));
    }

    await check("8 simultaneous requests for one address from different IPs: exactly 3 granted", async () => {
      const h = sha(`${run}-email`);
      const results = await Promise.all(Array.from({ length: 8 }, (_, i) => reserve(svc, h, `${run}-e${i}`)));
      for (const r of results) ok(r);
      const granted = results.filter((r) => r.data.request_id).length;
      const refused = results.filter((r) => r.data.refused === "email").length;
      if (granted !== 3 || refused !== 5) throw new Error(`granted ${granted}, refused ${refused}`);
    });
    await check("25 simultaneous requests from one IP, distinct addresses: exactly 10 granted", async () => {
      const results = await Promise.all(Array.from({ length: 25 }, (_, i) => reserve(svc, sha(`${run}-ip-${i}`), `${run}-ip`)));
      for (const r of results) ok(r);
      const granted = results.filter((r) => r.data.request_id).length;
      const refused = results.filter((r) => r.data.refused === "ip").length;
      if (granted !== 10 || refused !== 15) throw new Error(`granted ${granted}, refused ${refused}`);
    });
    await check("requests leave the sign-in limiter alone", async () => {
      const r = await svc.from("login_attempts").select("id").like("ip", `${run}%`);
      if (r.error || r.data.length !== 0) throw new Error(JSON.stringify(r.data ?? r.error));
    });
    await check("begin: an unknown or malformed hash is 'invalid'", async () => {
      const a = await begin(svc, sha(`${run}-unknown`));
      ok(a);
      if (a.data !== "invalid") throw new Error(JSON.stringify(a.data));
      const b = await begin(svc, "not-a-hash");
      ok(b);
      if (b.data !== "invalid") throw new Error(JSON.stringify(b.data));
    });
  } finally {
    await cleanup();
  }

  // Throwaway accounts: an eligible member of A, and a platform admin.
  const made = [];
  const account = async (tag) => {
    const email = `${run}-${tag}@example.test`;
    const { data, error } = await svc.auth.admin.createUser({ email, password: `${run}-pw-${randomUUID()}`, email_confirm: true });
    if (error) throw new Error(error.message);
    made.push(data.user.id);
    ok(await svc.from("organization_members").insert({ organization_id: A, user_id: data.user.id, module_access: {} }));
    return { id: data.user.id, email };
  };
  /** A request row carrying a pending self-service link, as the server stores it. */
  const pending = async (who, ageS = 0) => {
    const token = randomBytes(32).toString("base64url");
    const issued = new Date(Date.now() - ageS * 1000).toISOString();
    ok(await svc.from(T).insert({ email_hash: sha(who.email), ip: `${run}-link`, user_id: who.id, link_hash: sha(token), link_issued_at: issued }));
    return sha(token);
  };
  try {
    const person = await account("person");
    await check("asking for a link changes nothing on the account", async () => {
      const before = await svc.auth.admin.getUserById(person.id);
      await pending(person);
      const after = await svc.auth.admin.getUserById(person.id);
      if (after.data.user.banned_until && new Date(after.data.user.banned_until) > new Date()) throw new Error("banned at request time");
      if (before.data.user.updated_at !== after.data.user.updated_at) throw new Error("account changed at request time");
    });
    await check("begin: an expired link is 'expired' and leaves the account alone", async () => {
      const h = await pending(person, 2 * 3600);
      const r = await begin(svc, h);
      ok(r);
      if (r.data !== "expired") throw new Error(JSON.stringify(r.data));
      const claim = await svc.from("invite_claims").select("id").eq("user_id", person.id);
      if (claim.data.length !== 0) throw new Error("claim written for an expired link");
    });
    await check("begin: an address that changed since the request is 'invalid'", async () => {
      const token = randomBytes(32).toString("base64url");
      ok(await svc.from(T).insert({ email_hash: sha(`old-${person.email}`), ip: `${run}-link`, user_id: person.id, link_hash: sha(token), link_issued_at: new Date().toISOString() }));
      const r = await begin(svc, sha(token));
      ok(r);
      if (r.data !== "invalid") throw new Error(JSON.stringify(r.data));
    });
    await check("begin: locks the account and turns the hash into an ordinary claim link; other pending links die", async () => {
      const other = await pending(person);
      const h = await pending(person);
      const r = await begin(svc, h);
      ok(r);
      if (r.data !== "ok") throw new Error(JSON.stringify(r.data));
      const claim = await svc.from("invite_claims").select("organization_id, link_hash, enrolled_at, created_by").eq("user_id", person.id).single();
      ok(claim);
      if (claim.data.link_hash !== h || claim.data.organization_id !== A || claim.data.enrolled_at !== null || claim.data.created_by !== null) throw new Error(JSON.stringify(claim.data));
      const user = await svc.auth.admin.getUserById(person.id);
      if (!user.data.user.banned_until || new Date(user.data.user.banned_until) <= new Date()) throw new Error("not banned after begin");
      const again = await begin(svc, h);
      if (again.data !== "invalid") throw new Error(`second begin: ${JSON.stringify(again.data)}`);
      const otherNow = await begin(svc, other);
      if (otherNow.data !== "invalid") throw new Error(`other link: ${JSON.stringify(otherNow.data)}`);
      const left = await svc.from(T).select("id").eq("user_id", person.id).not("link_hash", "is", null);
      if (left.data.length !== 0) throw new Error(`${left.data.length} pending links left`);
    });
    await check("begin: a pending claim (an admin's link outstanding) is 'invalid'", async () => {
      const h = await pending(person);
      const r = await begin(svc, h);
      if (r.data !== "invalid") throw new Error(JSON.stringify(r.data));
    });

    const admin = await account("admin");
    ok(await svc.from("platform_admins").insert({ user_id: admin.id }));
    await check("begin: never a platform administrator's account", async () => {
      const h = await pending(admin);
      const r = await begin(svc, h);
      ok(r);
      if (r.data !== "invalid") throw new Error(JSON.stringify(r.data));
      const user = await svc.auth.admin.getUserById(admin.id);
      if (user.data.user.banned_until && new Date(user.data.user.banned_until) > new Date()) throw new Error("platform admin banned");
    });
  } finally {
    await svc.from("platform_admins").delete().in("user_id", made);
    for (const id of made) await svc.auth.admin.deleteUser(id);
    await cleanup();
  }
}

// Room invitations (migration 0026): an existing account invited into another
// room. Service key only for the table and every function; a pending
// invitation grants the person nothing in the room and gives the room nothing
// of the person; Join only for the invited account, once, within the link's
// lifetime; Decline leaves nothing in the room's audit; the open-invitation
// and daily caps send nothing over them; a platform admin's address gets
// nothing. The server's flow is exercised by scripts/qa-invites.ts.
async function roomInvitationsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, includes, equals } = ctx.expect;
  const T = "room_invitations";
  const run = `qa-rls-inv-${Date.now()}`;
  const sha = (v) => createHash("sha256").update(v, "utf8").digest("hex");
  const newHash = () => sha(randomBytes(32).toString("base64url"));
  const MAX_AGE = 7 * 24 * 3600;
  const emailOf = async (id) => (await svc.auth.admin.getUserById(id)).data.user.email.toLowerCase();
  const create = (db, org, email, userId, by, extra = {}) =>
    db.rpc("room_invitation_create", {
      p_org: org, p_email: email, p_user_id: userId, p_by: by, p_full_name: "Typed Name", p_title: null,
      p_is_owner: false, p_module_access: { loads: "view" }, p_inviter_name: "QA Inviter", ...extra,
    });
  const link = (db, org, id, hash, caps = {}) =>
    db.rpc("room_invitation_link", { p_org: org, p_id: id, p_link_hash: hash, p_max_age_s: MAX_AGE, p_open_cap: caps.open ?? 20, p_daily_cap: caps.daily ?? 3 });
  const accept = (db, hash, userId) => db.rpc("room_invitation_accept", { p_link_hash: hash, p_user_id: userId, p_max_age_s: MAX_AGE });
  const decline = (db, hash, userId) => db.rpc("room_invitation_decline", { p_link_hash: hash, p_user_id: userId, p_max_age_s: MAX_AGE });
  const statusOf = (res) => (Array.isArray(res.data) ? res.data[0]?.status : res.data);
  const rooms = [];
  const invitations = [];
  const memberships = [];
  const users = [];
  const throwaway = async (tag) => {
    const email = `${run}-${tag}@example.test`;
    const { data, error } = await svc.auth.admin.createUser({ email, password: `${run}-pw-${randomUUID()}`, email_confirm: true });
    if (error) throw new Error(error.message);
    users.push(data.user.id);
    return { id: data.user.id, email };
  };

  try {
    const ownerBEmail = await emailOf(u.ownerB.id);
    const pending = await create(svc, A, ownerBEmail, u.ownerB.id, u.ownerA.id);
    ok(pending);
    invitations.push(pending.data);
    const hash = newHash();

    const fns = [
      ["room_invitation_create", { p_org: A, p_email: `x-${ownerBEmail}`, p_user_id: null, p_by: u.ownerA.id, p_full_name: "X", p_title: null, p_is_owner: false, p_module_access: {}, p_inviter_name: "" }],
      ["room_invitation_link", { p_org: A, p_id: pending.data, p_link_hash: hash, p_max_age_s: MAX_AGE, p_open_cap: 5, p_daily_cap: 3 }],
      ["room_invitation_by_link", { p_link_hash: hash, p_max_age_s: MAX_AGE }],
      ["room_invitation_accept", { p_link_hash: hash, p_user_id: u.ownerB.id, p_max_age_s: MAX_AGE }],
      ["room_invitation_decline", { p_link_hash: hash, p_user_id: u.ownerB.id, p_max_age_s: MAX_AGE }],
      ["room_invitation_update", { p_org: A, p_id: pending.data, p_expected_updated_at: new Date().toISOString(), p_by: u.ownerA.id, p_is_owner: false, p_is_active: false, p_title: null, p_module_access: {} }],
      ["room_invitation_delivery", { p_user_id: u.ownerB.id, p_email: ownerBEmail, p_org: A }],
      ["room_live_owner_count", { p_org: A, p_except_member: null, p_except_invitation: null }],
      ["room_invitation_bind_new", { p_org: A, p_id: pending.data, p_user_id: u.ownerB.id }],
      ["room_invitation_touch", { p_org: A, p_id: pending.data, p_by: u.ownerA.id }],
      ["invite_link_grant_holds", { p_link_hash: hash }],
    ];
    for (const [who, db] of [["member", u.memberA.db], ["owner of the inviting room", u.ownerA.db], ["the invited person", u.ownerB.db], ["platform admin", u.platform.db], ["anon", anon]]) {
      await check(`${who} cannot read ${T} or its link hashes`, async () => {
        denied(await db.from(T).select("id"));
        denied(await db.from(T).select("link_hash"));
      });
      await check(`${who} cannot insert, update or delete ${T}`, async () => {
        denied(await db.from(T).insert({ organization_id: A, email: `y-${ownerBEmail}`, full_name: "Y" }));
        denied(await db.from(T).update({ status: "accepted" }).eq("id", pending.data));
        denied(await db.from(T).delete().eq("id", pending.data));
      });
      await check(`${who} cannot execute the invitation functions`, async () => {
        for (const [fn, args] of fns) denied(await db.rpc(fn, args));
      });
    }

    await check("the internal delivery rule is not even the server's", async () => denied(await svc.rpc("room_invitation_delivery", fns[6][1])));

    await check("a pending invitation gives the person nothing of the room", async () => {
      ok(await link(svc, A, pending.data, hash));
      includes(await u.ownerB.db.rpc("member_org_ids"), A, false);
      includes(await u.ownerB.db.rpc("module_org_ids", { p_module: "loads" }), A, false);
      includes(await u.ownerB.db.rpc("edit_org_ids", { p_module: "loads" }), A, false);
      includes(await u.ownerB.db.rpc("admin_org_ids"), A, false);
      rows(await u.ownerB.db.from("organizations").select("id").eq("id", A), 0);
      rows(await u.ownerB.db.from("organization_members").select("id").eq("organization_id", A), 0);
      rows(await u.ownerB.db.from("audit_log").select("id").eq("organization_id", A), 0);
      equals(await u.ownerB.db.rpc("shares_org_with", { p_user: u.ownerA.id }), false);
    });
    await check("a pending invitation gives the room nothing of the person", async () => {
      rows(await u.ownerA.db.from("profiles").select("id").eq("id", u.ownerB.id), 0);
      rows(await u.ownerA.db.from("organization_members").select("id").eq("user_id", u.ownerB.id), 0);
      equals(await u.ownerA.db.rpc("shares_org_with", { p_user: u.ownerB.id }), false);
      const directory = await svc.rpc("team_auth_directory", { p_org: A, p_user_ids: [u.ownerB.id] });
      rows(directory, 0);
    });
    await check("the link's page read: the room's name and the inviter's, state open, nothing changed", async () => {
      const r = await svc.rpc("room_invitation_by_link", { p_link_hash: hash, p_max_age_s: MAX_AGE });
      ok(r);
      if (r.data.length !== 1 || r.data[0].state !== "open" || r.data[0].user_id !== u.ownerB.id || r.data[0].inviter_name !== "QA Inviter") throw new Error(JSON.stringify(r.data));
    });
    await check("another account cannot accept or decline it", async () => {
      const a = await accept(svc, hash, u.ownerA.id);
      ok(a);
      if (statusOf(a) !== "wrong_account") throw new Error(JSON.stringify(a.data));
      const d = await decline(svc, hash, u.adminA.id);
      ok(d);
      if (statusOf(d) !== "wrong_account") throw new Error(JSON.stringify(d.data));
      rows(await svc.from("organization_members").select("id").eq("organization_id", A).eq("user_id", u.ownerB.id), 0);
    });
    await check("Join: the membership with the invitation's id and rights, an audit row, the account untouched; a second use is refused", async () => {
      const before = (await svc.auth.admin.getUserById(u.ownerB.id)).data.user;
      const r = await accept(svc, hash, u.ownerB.id);
      ok(r);
      if (statusOf(r) !== "joined" || r.data[0].member_id !== pending.data) throw new Error(JSON.stringify(r.data));
      memberships.push(pending.data);
      const m = await svc.from("organization_members").select("id, is_active, is_owner, module_access").eq("organization_id", A).eq("user_id", u.ownerB.id).single();
      ok(m);
      if (m.data.id !== pending.data || !m.data.is_active || m.data.is_owner || m.data.module_access.loads !== "view") throw new Error(JSON.stringify(m.data));
      const audit = await svc.from("audit_log").select("action, actor_id").eq("organization_id", A).eq("entity_id", pending.data);
      ok(audit);
      if (!audit.data.some((a) => a.action === "member.joined" && a.actor_id === u.ownerB.id)) throw new Error(JSON.stringify(audit.data));
      const after = (await svc.auth.admin.getUserById(u.ownerB.id)).data.user;
      if (after.encrypted_password !== before.encrypted_password || after.updated_at !== before.updated_at || after.banned_until !== before.banned_until) throw new Error("the account changed");
      if (!(await u.ownerB.db.auth.getUser()).data.user) throw new Error("the person's session ended");
      includes(await u.ownerB.db.rpc("member_org_ids"), A);
      includes(await u.ownerB.db.rpc("member_org_ids"), B);
      const again = await accept(svc, hash, u.ownerB.id);
      if (statusOf(again) !== "invalid") throw new Error(`second use: ${JSON.stringify(again.data)}`);
      const late = await decline(svc, hash, u.ownerB.id);
      if (statusOf(late) !== "invalid") throw new Error(`decline after join: ${JSON.stringify(late.data)}`);
    });
    // The person leaves A again before the next checks (the case's own row).
    ok(await svc.from("organization_members").delete().eq("organization_id", A).eq("user_id", u.ownerB.id));

    const memberAEmail = await emailOf(u.memberA.id);
    await check("an expired link is 'expired' for Join and Decline, and the page says so", async () => {
      const inv = await create(svc, B, memberAEmail, u.memberA.id, u.ownerB.id);
      ok(inv);
      invitations.push(inv.data);
      const h = newHash();
      equals(await link(svc, B, inv.data, h), "issued");
      ok(await svc.from(T).update({ link_issued_at: new Date(Date.now() - (MAX_AGE + 60) * 1000).toISOString() }).eq("id", inv.data));
      if (statusOf(await accept(svc, h, u.memberA.id)) !== "expired") throw new Error("accepted an expired link");
      if (statusOf(await decline(svc, h, u.memberA.id)) !== "expired") throw new Error("declined an expired link");
      const page = await svc.rpc("room_invitation_by_link", { p_link_hash: h, p_max_age_s: MAX_AGE });
      if (page.data[0]?.state !== "expired") throw new Error(JSON.stringify(page.data));
      rows(await svc.from("organization_members").select("id").eq("organization_id", B).eq("user_id", u.memberA.id), 0);
    });

    const adminAEmail = await emailOf(u.adminA.id);
    await check("Decline: the invitation is spent, nothing in the room's audit, the account and its room untouched", async () => {
      const inv = await create(svc, B, adminAEmail, u.adminA.id, u.ownerB.id);
      ok(inv);
      invitations.push(inv.data);
      const h = newHash();
      equals(await link(svc, B, inv.data, h), "issued");
      equals(await decline(svc, h, u.adminA.id), "declined");
      if (statusOf(await accept(svc, h, u.adminA.id)) !== "invalid") throw new Error("joined after declining");
      rows(await svc.from("audit_log").select("id").eq("organization_id", B).eq("entity_id", inv.data), 0);
      includes(await u.adminA.db.rpc("member_org_ids"), A);
      includes(await u.adminA.db.rpc("member_org_ids"), B, false);
      const page = await svc.rpc("room_invitation_by_link", { p_link_hash: h, p_max_age_s: MAX_AGE });
      if (page.data[0]?.state !== "used") throw new Error(JSON.stringify(page.data));
    });

    await check("a deactivated invitation cannot be joined, and gets no new link", async () => {
      const inv = await create(svc, B, `deact-${run}@example.test`, null, u.ownerB.id);
      ok(inv);
      invitations.push(inv.data);
      const row = await svc.from(T).select("updated_at").eq("id", inv.data).single();
      ok(await svc.rpc("room_invitation_update", { p_org: B, p_id: inv.data, p_expected_updated_at: row.data.updated_at, p_by: u.ownerB.id, p_is_owner: false, p_is_active: false, p_title: null, p_module_access: {} }));
      equals(await link(svc, B, inv.data, newHash()), "inactive");
    });

    await check("the same address twice in one room, or a member's address: already_member", async () => {
      denied(await create(svc, B, adminAEmail, u.adminA.id, u.ownerB.id), ["23505"]);
      denied(await create(svc, A, adminAEmail, u.adminA.id, u.ownerA.id), ["23505"]);
    });
    await check("another room's admin cannot invite into this room", async () => {
      denied(await create(svc, A, `other-${run}@example.test`, null, u.ownerB.id));
    });

    await check("a platform administrator's address is recorded and never sent", async () => {
      const inv = await create(svc, A, await emailOf(u.platform.id), u.platform.id, u.ownerA.id);
      ok(inv);
      invitations.push(inv.data);
      equals(await link(svc, A, inv.data, newHash()), "suppressed");
      const r = await svc.from(T).select("link_hash").eq("id", inv.data).single();
      if (r.data.link_hash !== null) throw new Error("a link was stored");
    });

    await check("the open-link cap per account: over it the OLDEST link expires, the new one is sent (other rooms cannot starve it)", async () => {
      const made = await svc.from("organizations").insert(Array.from({ length: 3 }, (_, i) => ({ name: `${run} cap ${i}` }))).select("id, name").order("name");
      ok(made);
      const capRooms = made.data.map((r) => r.id);
      rooms.push(...capRooms);
      const person = await throwaway("capped");
      const hashes = [];
      for (const room of capRooms) {
        const inv = await create(svc, room, person.email, person.id, u.platform.id);
        ok(inv);
        invitations.push(inv.data);
        const h = newHash();
        hashes.push(h);
        equals(await link(svc, room, inv.data, h, { open: 2 }), "issued");
      }
      const first = await svc.rpc("room_invitation_by_link", { p_link_hash: hashes[0], p_max_age_s: MAX_AGE });
      if (first.data.length !== 0) throw new Error("the oldest link did not expire");
      for (const h of hashes.slice(1)) {
        const page = await svc.rpc("room_invitation_by_link", { p_link_hash: h, p_max_age_s: MAX_AGE });
        if (page.data[0]?.state !== "open") throw new Error("a newer link died");
      }
    });
    await check("L2: an owner invitation counts as an owner only within a link's lifetime of the room's last request, whatever its kind or fate (declined, held back, never bound)", async () => {
      const made = await svc.from("organizations").insert({ name: `${run} owners` }).select("id").single();
      ok(made);
      const R = made.data.id;
      rooms.push(R);
      const owner = await throwaway("l2-owner");
      ok(await svc.from("organization_members").insert({ organization_id: R, user_id: owner.id, is_owner: true, module_access: {} }));
      const count = async () => (await svc.rpc("room_live_owner_count", { p_org: R, p_except_member: null, p_except_invitation: null })).data;
      const declinedPerson = await throwaway("l2-decliner");
      const placeholders = [];
      // An existing account that declines.
      const d = await create(svc, R, declinedPerson.email, declinedPerson.id, u.platform.id, { p_is_owner: true });
      ok(d);
      placeholders.push(d.data);
      const h = newHash();
      equals(await link(svc, R, d.data, h), "issued");
      equals(await decline(svc, h, declinedPerson.id), "declined");
      // A platform administrator's address: never sent.
      const pa = await create(svc, R, await emailOf(u.platform.id), u.platform.id, u.platform.id, { p_is_owner: true });
      ok(pa);
      placeholders.push(pa.data);
      equals(await link(svc, R, pa.data, newHash()), "suppressed");
      // An address nobody has: never bound.
      const nb = await create(svc, R, `${run}-nobody@example.test`, null, u.platform.id, { p_is_owner: true });
      ok(nb);
      placeholders.push(nb.data);
      invitations.push(...placeholders);
      if ((await count()) !== 4) throw new Error(`fresh: ${await count()} live owners, expected 4 (a decline or a held-back send must not show)`);
      // 0029: a pending owner row never keeps the last real owner removable, whatever the count says.
      {
        const m0 = await svc.from("organization_members").select("id").eq("organization_id", R).eq("user_id", owner.id).single();
        ok(m0);
        denied(await svc.from("organization_members").update({ is_active: false }).eq("id", m0.data.id), ["23514"]);
        denied(await svc.from("organization_members").update({ is_owner: false }).eq("id", m0.data.id), ["23514"]);
      }
      ok(await svc.from(T).update({ link_requested_at: new Date(Date.now() - 8 * 86400_000).toISOString() }).in("id", placeholders));
      if ((await count()) !== 1) throw new Error(`after a link's lifetime: ${await count()} live owners, expected 1`);
      const m = await svc.from("organization_members").select("id, updated_at").eq("organization_id", R).eq("user_id", owner.id).single();
      ok(m);
      denied(await svc.from("organization_members").update({ is_active: false }).eq("id", m.data.id), ["23514"]);
      // A new request for one of them makes it count again, as for any row (the server touches the row first, whatever comes after).
      ok(await svc.rpc("room_invitation_touch", { p_org: R, p_id: nb.data, p_by: u.platform.id }));
      equals(await link(svc, R, nb.data, newHash()), "suppressed");
      if ((await count()) !== 2) throw new Error(`after a new request: ${await count()} live owners, expected 2`);
    });
    await check("the daily cap: a fourth link for one invitation in a day is not sent; the third still works", async () => {
      const made = await svc.from("organizations").insert({ name: `${run} daily` }).select("id").single();
      ok(made);
      rooms.push(made.data.id);
      const person = await throwaway("daily");
      const inv = await create(svc, made.data.id, person.email, person.id, u.platform.id);
      ok(inv);
      invitations.push(inv.data);
      const answers = [];
      const hashes = [];
      for (let i = 0; i < 4; i++) {
        const h = newHash();
        hashes.push(h);
        answers.push((await link(svc, made.data.id, inv.data, h)).data);
      }
      if (JSON.stringify(answers) !== JSON.stringify(["issued", "issued", "issued", "suppressed"])) throw new Error(JSON.stringify(answers));
      const page = await svc.rpc("room_invitation_by_link", { p_link_hash: hashes[2], p_max_age_s: MAX_AGE });
      if (page.data[0]?.state !== "open") throw new Error("the last issued link died");
    });
    await check("after a decline the room's new links send nothing for 30 days; then a new link re-opens it", async () => {
      const person = await throwaway("decliner");
      const inv = await create(svc, B, person.email, person.id, u.ownerB.id);
      ok(inv);
      invitations.push(inv.data);
      const h = newHash();
      equals(await link(svc, B, inv.data, h), "issued");
      equals(await decline(svc, h, person.id), "declined");
      equals(await link(svc, B, inv.data, newHash()), "suppressed");
      const row = await svc.from(T).select("status, link_hash").eq("id", inv.data).single();
      if (row.data.status !== "declined" || row.data.link_hash !== h) throw new Error(`quiet period changed the row: ${JSON.stringify(row.data)}`);
      ok(await svc.from(T).update({ decided_at: new Date(Date.now() - 31 * 86400_000).toISOString() }).eq("id", inv.data));
      equals(await link(svc, B, inv.data, newHash()), "issued");
      const after = await svc.from(T).select("status").eq("id", inv.data).single();
      if (after.data.status !== "pending") throw new Error("not re-opened after the quiet period");
    });
    await check("room_invitation_create refuses an owner flag from an admin who is not an owner (owner_only); an owner may give it", async () => {
      const person = await throwaway("owner-flag");
      denied(await create(svc, A, person.email, person.id, u.adminA.id, { p_is_owner: true }));
      const byOwner = await create(svc, A, person.email, person.id, u.ownerA.id, { p_is_owner: true });
      ok(byOwner);
      invitations.push(byOwner.data);
    });
    await check("I1: an account already invited here under another address is not named by the new address: the row is recorded unbound", async () => {
      const person = await throwaway("renamed");
      const first = await create(svc, B, person.email, person.id, u.ownerB.id);
      ok(first);
      invitations.push(first.data);
      const second = await create(svc, B, `other-${person.email}`, person.id, u.ownerB.id);
      ok(second);
      invitations.push(second.data);
      const row = await svc.from(T).select("user_id").eq("id", second.data).single();
      if (row.data.user_id !== null) throw new Error("bound to an account whose address it is not");
    });
    await check("Join re-checks the grant: refused once the inviter is no longer an admin; modules switched off since are dropped", async () => {
      const person = await throwaway("regrant");
      const inv = await create(svc, A, person.email, person.id, u.adminA.id, { p_module_access: { loads: "view" } });
      ok(inv);
      invitations.push(inv.data);
      const h = newHash();
      equals(await link(svc, A, inv.data, h), "issued");
      ok(await svc.from("organization_members").update({ module_access: {} }).eq("organization_id", A).eq("user_id", u.adminA.id));
      try {
        if (statusOf(await accept(svc, h, person.id)) !== "revoked") throw new Error("joined on a grant its admin may no longer give");
      } finally {
        ok(await svc.from("organization_members").update({ module_access: { admin: "edit" } }).eq("organization_id", A).eq("user_id", u.adminA.id));
      }
      const made = await svc.from("organizations").insert({ name: `${run} modules`, enabled_modules: ["loads"] }).select("id").single();
      ok(made);
      rooms.push(made.data.id);
      const inv2 = await create(svc, made.data.id, person.email, person.id, u.platform.id, { p_module_access: { loads: "view", trucks: "edit", admin: "view" } });
      ok(inv2);
      invitations.push(inv2.data);
      const h2 = newHash();
      equals(await link(svc, made.data.id, inv2.data, h2), "issued");
      const r = await accept(svc, h2, person.id);
      if (statusOf(r) !== "joined") throw new Error(JSON.stringify(r.data));
      memberships.push(inv2.data);
      const m = await svc.from("organization_members").select("module_access").eq("id", inv2.data).single();
      if (JSON.stringify(m.data.module_access) !== JSON.stringify({ admin: "view", loads: "view" })) throw new Error(JSON.stringify(m.data.module_access));
    });
  } finally {
    for (const id of memberships) await svc.from("organization_members").delete().eq("id", id);
    if (invitations.length) await svc.from(T).delete().in("id", invitations);
    if (rooms.length) await svc.from("organizations").delete().in("id", rooms);
    for (const id of users) await svc.auth.admin.deleteUser(id);
  }
}

// Security review H1 (0026): after inviting (a) a new address and (b) an
// account that already exists elsewhere, everything the room's people can read
// through RLS and the pickers is the same as before either invite, so the two
// cannot be told apart: the members, the profiles, load_form_options' members
// (the Dispatcher and Sales rep pickers; member-options.ts reads the same two
// tables), the audit log, the helper answers; and the two pending rows carry
// the same room-visible facts. Each invite is made as the server makes it
// (src/lib/platform/invite-core.ts startInvite + completeInvite), through the
// same database functions.
async function inviteIndistinguishableCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { ok, equals, denied } = ctx.expect;
  const run = `qa-rls-same-${Date.now()}`;
  const sha = (v) => createHash("sha256").update(v, "utf8").digest("hex");
  const MAX_AGE = 7 * 24 * 3600;
  const viewers = [["owner", u.ownerA], ["admin", u.adminA], ["viewer", u.viewerA], ["member", u.memberA]];
  const users = [];
  const rows = [];
  const answer = (r) => (r.error ? `error ${r.error.code}` : r.data);
  const snapshot = async () => {
    const out = {};
    for (const [who, x] of viewers) {
      out[who] = {
        members: answer(await x.db.from("organization_members").select("id, user_id, is_owner, is_active, title, module_access, created_at, updated_at").eq("organization_id", A).order("id")),
        profiles: answer(await x.db.from("profiles").select("id, full_name, timezone").order("id")),
        pickers: answer(await x.db.rpc("load_form_options", { p_org: A })),
        audit: answer(await x.db.from("audit_log").select("id, action, entity_type, entity_id, payload").eq("organization_id", A).order("id")),
        memberOrgs: answer(await x.db.rpc("member_org_ids")),
        invitations: answer(await x.db.from("room_invitations").select("id")),
      };
      if (out[who].pickers && typeof out[who].pickers === "object") out[who].pickers = out[who].pickers.members ?? out[who].pickers;
    }
    return JSON.stringify(out);
  };
  const create = async (email, name) => {
    const r = await svc.rpc("room_invitation_create", {
      p_org: A, p_email: email, p_user_id: null, p_by: u.ownerA.id, p_full_name: name, p_title: "Dispatcher",
      p_is_owner: false, p_module_access: { loads: "view" }, p_inviter_name: "QA Owner A",
    });
    ok(r);
    rows.push(r.data);
    return r.data;
  };
  try {
    const before = await snapshot();
    let newRow;
    let newUser;
    await check("inviting a new address changes nothing any member of the room can read", async () => {
      const email = `${run}-new@example.test`;
      newRow = await create(email, "Typed New");
      ok(await svc.from("invite_claims").insert({ email, organization_id: A, created_by: u.ownerA.id }));
      const made = await svc.auth.admin.createUser({ email, email_confirm: false, user_metadata: { full_name: "Typed New" } });
      if (made.error) throw new Error(made.error.message);
      newUser = made.data.user.id;
      users.push(newUser);
      ok(await svc.rpc("room_invitation_bind_new", { p_org: A, p_id: newRow, p_user_id: newUser }));
      ok(await svc.rpc("invite_issue", { p_user_id: newUser, p_org: A, p_by: u.ownerA.id, p_actor: "room_admin", p_purpose: "invite", p_link_hash: sha(randomBytes(32).toString("base64url")) }));
      const after = await snapshot();
      if (after !== before) throw new Error("the room can see the new address's invite");
    });
    let exRow;
    let exUser;
    await check("inviting an account that exists in another room changes nothing any member of the room can read either", async () => {
      const email = `${run}-existing@example.test`;
      const made = await svc.auth.admin.createUser({ email, password: `${run}-pw-${randomUUID()}`, email_confirm: true, user_metadata: { full_name: "Own Name" } });
      if (made.error) throw new Error(made.error.message);
      exUser = made.data.user.id;
      users.push(exUser);
      ok(await svc.from("organization_members").insert({ organization_id: B, user_id: exUser, module_access: { loads: "edit" } }, { defaultToNull: false }));
      const mid = await snapshot();
      exRow = await create(email, "Typed Existing");
      equals(await svc.rpc("room_invitation_link", { p_org: A, p_id: exRow, p_link_hash: sha(randomBytes(32).toString("base64url")), p_max_age_s: MAX_AGE, p_open_cap: 20, p_daily_cap: 3 }), "issued");
      const after = await snapshot();
      if (after !== mid) throw new Error("the room can see the existing account's invitation");
      if (mid !== before) throw new Error("the account's membership elsewhere changed what this room reads");
    });
    await check("the two pending rows carry the same facts the team screen shows (status, active, owner, title, rights, versions)", async () => {
      const r = await svc.from("room_invitations").select("id, status, is_active, is_owner, title, module_access, created_at, updated_at, link_requested_at, decided_at").in("id", [newRow, exRow]).order("created_at");
      ok(r);
      const shape = (x) => JSON.stringify({ status: x.status, is_active: x.is_active, is_owner: x.is_owner, title: x.title, module_access: x.module_access, decided_at: x.decided_at, versioned: x.updated_at === x.created_at, requested: x.link_requested_at !== null });
      if (r.data.length !== 2 || shape(r.data[0]) !== shape(r.data[1])) throw new Error(JSON.stringify(r.data));
    });
    await check("deactivating either row answers the same (link_voided) and still shows the room nothing", async () => {
      const before2 = await snapshot();
      const answers = [];
      for (const id of [newRow, exRow]) {
        const v = await svc.from("room_invitations").select("updated_at").eq("id", id).single();
        ok(v);
        const r = await svc.rpc("room_invitation_update", { p_org: A, p_id: id, p_expected_updated_at: v.data.updated_at, p_by: u.ownerA.id, p_is_owner: false, p_is_active: false, p_title: "Dispatcher", p_module_access: { loads: "view" } });
        ok(r);
        answers.push(r.data[0].link_voided);
      }
      if (JSON.stringify(answers) !== JSON.stringify([true, true])) throw new Error(`link_voided ${JSON.stringify(answers)}`);
      if ((await snapshot()) !== before2) throw new Error("a deactivation showed the room something");
    });
    await check("the room's own admins cannot read either pending row, nor tell them apart through the owner count", async () => {
      for (const [, x] of viewers) denied(await x.db.from("room_invitations").select("id").in("id", [newRow, exRow]));
      const count = async () => {
        const r = await svc.rpc("room_live_owner_count", { p_org: A, p_except_member: null, p_except_invitation: null });
        ok(r);
        return r.data;
      };
      // Neither non-owner row counted; then an owner row of each kind counts exactly one, the same.
      const base = await count();
      const members = await svc.from("organization_members").select("id", { count: "exact", head: true }).eq("organization_id", A).eq("is_owner", true).eq("is_active", true);
      if (base !== members.count) throw new Error(`non-owner rows changed the owner count: ${base} vs ${members.count} owner members`);
      const ownerNew = `${run}-owner-new@example.test`;
      const r1 = await svc.rpc("room_invitation_create", { p_org: A, p_email: ownerNew, p_user_id: null, p_by: u.ownerA.id, p_full_name: "Owner New", p_title: null, p_is_owner: true, p_module_access: {}, p_inviter_name: "" });
      ok(r1);
      rows.push(r1.data);
      ok(await svc.from("invite_claims").insert({ email: ownerNew, organization_id: A, created_by: u.ownerA.id }));
      const made = await svc.auth.admin.createUser({ email: ownerNew, email_confirm: false });
      if (made.error) throw new Error(made.error.message);
      users.push(made.data.user.id);
      ok(await svc.rpc("room_invitation_bind_new", { p_org: A, p_id: r1.data, p_user_id: made.data.user.id }));
      ok(await svc.rpc("invite_issue", { p_user_id: made.data.user.id, p_org: A, p_by: u.ownerA.id, p_actor: "room_admin", p_purpose: "invite", p_link_hash: sha(randomBytes(32).toString("base64url")) }));
      const afterNew = await count();
      const exOwner = await svc.auth.admin.createUser({ email: `${run}-owner-ex@example.test`, password: `${run}-pw-${randomUUID()}`, email_confirm: true });
      if (exOwner.error) throw new Error(exOwner.error.message);
      users.push(exOwner.data.user.id);
      const r2 = await svc.rpc("room_invitation_create", { p_org: A, p_email: `${run}-owner-ex@example.test`, p_user_id: null, p_by: u.ownerA.id, p_full_name: "Owner Existing", p_title: null, p_is_owner: true, p_module_access: {}, p_inviter_name: "" });
      ok(r2);
      rows.push(r2.data);
      equals(await svc.rpc("room_invitation_link", { p_org: A, p_id: r2.data, p_link_hash: sha(randomBytes(32).toString("base64url")), p_max_age_s: MAX_AGE, p_open_cap: 20, p_daily_cap: 3 }), "issued");
      const afterExisting = await count();
      if (afterNew !== base + 1 || afterExisting !== afterNew + 1) throw new Error(`owner counts ${base} → ${afterNew} (new) → ${afterExisting} (existing): not one each`);
    });
    await check("neither pending person is a member of the room", async () => {
      const own = await svc.from("organization_members").select("organization_id").in("user_id", [newUser, exUser]);
      ok(own);
      if (own.data.some((m) => m.organization_id === A)) throw new Error("a pending person is a member of A");
    });
  } finally {
    if (rows.length) await svc.from("room_invitations").delete().in("id", rows);
    await svc.from("invite_claims").delete().like("email", `${run}%`);
    for (const id of users) await svc.auth.admin.deleteUser(id);
  }
}

// D5: RLS honours revocation at once. An access token stays valid for up to an
// hour, but verified_uid() answers null when the token's session row is gone or
// the user is banned, so every policy refuses it immediately. Throwaway users
// (qa-rls- prefix) so the shared ones keep their sessions.
async function revocationCase(ctx) {
  const { svc, A, check } = ctx;
  const { ok, rows, count } = ctx.expect;
  const { createClient } = await import("@supabase/supabase-js");
  const o = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const password = `qa-rls-rev-${Date.now()}-pw`;
  const made = [];
  const signedIn = async (tag) => {
    const email = `qa-rls-rev-${tag}-${Date.now()}@example.test`;
    const { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw new Error(error.message);
    made.push(data.user.id);
    ok(await svc.from("organization_members").insert({ organization_id: A, user_id: data.user.id, module_access: { admin: "edit" } }));
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, o);
    const s = await db.auth.signInWithPassword({ email, password });
    if (s.error) throw new Error(s.error.message);
    return { id: data.user.id, db };
  };
  const reads = async (db) => (await db.from("organization_members").select("id").eq("organization_id", A)).data?.length ?? 0;
  const writes = async (db) => (await db.from("organizations").update({ name: `qa-rls revoked ${Date.now()}` }, { count: "exact" }).eq("id", A)).count ?? 0;
  const roomName = async () => (await svc.from("organizations").select("name").eq("id", A).single()).data.name;
  try {
    const normal = await signedIn("normal");
    const gone = await signedIn("gone");
    const banned = await signedIn("banned");
    await check("a normal session reads and is still admitted", async () => {
      if ((await reads(normal.db)) < 1) throw new Error("normal session reads nothing");
      rows(await normal.db.rpc("member_org_ids"), 1);
    });
    await check("after its session row is deleted, the still-unexpired access token reads and writes nothing", async () => {
      if ((await reads(gone.db)) < 1) throw new Error("did not read before");
      // Auth's own global sign-out deletes every session row of the user; the access token itself stays unexpired.
      const signedOut = await svc.auth.admin.signOut((await gone.db.auth.getSession()).data.session.access_token, "global");
      if (signedOut.error) throw new Error(signedOut.error.message);
      const before = await roomName();
      if ((await reads(gone.db)) !== 0) throw new Error("revoked token still reads members");
      count({ data: null, error: null, count: await writes(gone.db) }, 0);
      if ((await roomName()) !== before) throw new Error("revoked token renamed the room");
      rows(await gone.db.rpc("member_org_ids"), 0);
    });
    await check("a banned user's live access token reads and writes nothing", async () => {
      ok(await svc.auth.admin.updateUserById(banned.id, { ban_duration: "100h" }));
      const before = await roomName();
      if ((await reads(banned.db)) !== 0) throw new Error("banned token still reads members");
      count({ data: null, error: null, count: await writes(banned.db) }, 0);
      if ((await roomName()) !== before) throw new Error("banned token renamed the room");
      ok(await svc.auth.admin.updateUserById(banned.id, { ban_duration: "none" }));
      if ((await reads(banned.db)) < 1) throw new Error("lifting the ban did not restore access");
    });
    await check("the normal session is unaffected by the others' revocation", async () => {
      if ((await reads(normal.db)) < 1) throw new Error("normal session lost access");
    });
  } finally {
    for (const id of made) await svc.auth.admin.deleteUser(id);
  }
}

// ── Phase 1 Task 1: trucks ──────────────────────────────────────────────────

let truckSeq = 0;
/** A fresh unit number on every call: the matrix inserts several trucks per room. */
function truckRow(orgId) {
  truckSeq += 1;
  return { organization_id: orgId, unit_number: `QA-${truckSeq}` };
}

// Review Focus 1: unit numbers are normalised and unique per room among live
// trucks; the same number in another room is fine; restoring a truck whose
// number was reused is refused by the database. Plus the column checks, the
// missing delete right and the state function's grants.
async function trucksUnitNumberCase(ctx) {
  const { anon, A, B, u, check } = ctx;
  const { denied, ok, count, equals } = ctx.expect;
  const T = "trucks";
  const insert = (db, row) => db.from(T).insert(row).select("id").single();

  const first = await insert(u.ownerA.db, { organization_id: A, unit_number: "1041" });
  await check("owner A inserts unit 1041", async () => ok(first));
  await check("a second live 1041 in room A is refused", async () =>
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "1041" }), ["23505"]));
  await check("an untrimmed unit number is refused", async () =>
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: " 1041" }), ["23514"]));
  await check("a lower-case unit number is refused", async () =>
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "t-1041" }), ["23514"]));
  await check("owner B inserts 1041 in room B", async () => ok(await insert(u.ownerB.db, { organization_id: B, unit_number: "1041" })));
  await check("archive A's 1041, insert a new 1041, restoring the old one is refused", async () => {
    count(await u.ownerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 1);
    ok(await insert(u.ownerA.db, { organization_id: A, unit_number: "1041" }));
    denied(await u.ownerA.db.from(T).update({ archived_at: null }).eq("id", first.data.id), ["23505"]);
  });
  for (const [label, row] of [
    ["a VIN with an O", { vin: "1FUJHHDR2NLMK123O" }],
    ["an unknown plate state", { plate_state: "XX" }],
    ["a lower-case plate state", { plate_state: "il" }],
    ["an unknown status", { status: "parked" }],
    ["a negative odometer", { odometer_mi: -1 }],
  ]) {
    await check(`${label} is refused`, async () =>
      denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "QA-CHK", ...row }), ["23514"]));
  }
  await check("a valid plate state is accepted", async () =>
    ok(await insert(u.ownerA.db, { organization_id: A, unit_number: "QA-IL", plate_state: "IL" })));
  await check("viewer cannot archive", async () =>
    count(await u.viewerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 0));
  await check("owner cannot delete a truck", async () => denied(await u.ownerA.db.from(T).delete().eq("id", first.data.id)));
  await check("owner cannot set created_at or updated_at", async () => {
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "QA-TS", created_at: "2000-01-01T00:00:00Z" }));
    denied(await u.ownerA.db.from(T).update({ updated_at: "2000-01-01T00:00:00Z" }).eq("id", first.data.id));
  });
  await check("member calls is_us_state; anon cannot", async () => {
    equals(await u.memberA.db.rpc("is_us_state", { code: "IL" }), true);
    denied(await anon.rpc("is_us_state", { code: "IL" }));
  });
}

// R1 (fix round 1): RLS shows a member every room they may view; the list
// layer binds each query to the active room. One member with trucks view in A
// and B, the same unit in each. The queries below reproduce exactly the filter
// set src/lib/masterdata/run-list.ts emits for a page of the "all" tab with a
// unit-number search (its unit test with a recording builder proves the layer
// emits it), and the detail lookup of truck-detail.tsx's loadTruck.
// Plus R2: the PostgREST answer to a page past the end, which runList handles.
async function trucksRoomScopeCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { ok } = ctx.expect;
  const { createClient } = await import("@supabase/supabase-js");
  const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const email = `qa-rls-tworooms-${crypto.randomUUID()}@example.test`;
  const password = `qa-rls-${crypto.randomUUID()}`;
  const T = "trucks";
  const unit = "QA-ROOM";
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };

  const user = must(await svc.auth.admin.createUser({ email, password, email_confirm: true }), "create two-room user").user;
  try {
    must(
      await svc.from("organization_members").insert([
        { organization_id: A, user_id: user.id, module_access: { trucks: "view" } },
        { organization_id: B, user_id: user.id, module_access: { trucks: "view" } },
      ]),
      "memberships",
    );
    const [tA, tB] = [
      must(await svc.from(T).insert({ organization_id: A, unit_number: unit }).select("id").single(), "truck A"),
      must(await svc.from(T).insert({ organization_id: B, unit_number: unit }).select("id").single(), "truck B"),
    ];
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, opts);
    must(await db.auth.signInWithPassword({ email, password }), "sign in two-room user");

    // runList(A, planList(TRUCK_LIST, { tab: "all", q: unit }), { page: 1 }) without the search's or(): room, live rows, unit, order, range.
    const page = (bound) => {
      let q = db.from(T).select("id", { count: "exact" });
      if (bound) q = q.eq("organization_id", A);
      return q.is("archived_at", null).eq("unit_number", unit).order("unit_number", { ascending: true }).order("id", { ascending: true }).range(0, 49);
    };
    await check("without the room filter a two-room member sees both rooms (why the layer binds it)", async () => {
      const r = await page(false);
      ok(r);
      if (r.data.length !== 2) throw new Error(`expected 2 rows, got ${r.data.length}`);
    });
    await check("the list layer's room-A query returns only A's truck, count 1", async () => {
      const r = await page(true);
      ok(r);
      if (r.data.length !== 1 || r.count !== 1 || r.data[0].id !== tA.id) throw new Error(JSON.stringify({ rows: r.data, count: r.count }));
    });
    await check("the detail lookup of B's truck under room A finds nothing", async () => {
      const r = await db.from(T).select("id").eq("id", tB.id).eq("organization_id", A).maybeSingle();
      ok(r);
      if (r.data !== null) throw new Error(`found ${JSON.stringify(r.data)}`);
    });
  } finally {
    await svc.from(T).delete().eq("unit_number", unit).in("organization_id", [A, B]);
    await svc.from("organization_members").delete().eq("user_id", user.id);
    await svc.auth.admin.deleteUser(user.id);
  }

  // R2: what runList meets on a page past the end.
  const total = (await u.ownerA.db.from(T).select("id", { count: "exact", head: true }).eq("organization_id", A)).count;
  await check("PostgREST: a range starting past the total is 416 PGRST103 without a count (runList re-queries the last page)", async () => {
    const r = await u.ownerA.db.from(T).select("id", { count: "exact" }).eq("organization_id", A).order("id").range(total + 50, total + 99);
    if (r.status !== 416 || r.error?.code !== "PGRST103") throw new Error(`got ${r.status} ${r.error?.code}`);
  });
  await check("PostgREST: a range starting at the total is an empty page with the count", async () => {
    const r = await u.ownerA.db.from(T).select("id", { count: "exact" }).eq("organization_id", A).order("id").range(total, total + 49);
    ok(r);
    if (r.data.length !== 0 || r.count !== total) throw new Error(JSON.stringify({ rows: r.data.length, count: r.count }));
  });
}
// ── end Phase 1 Task 1 ──

// ── Phase 1 Task 2: trailers ────────────────────────────────────────────────

let trailerSeq = 0;
/** A fresh unit number on every call: the matrix inserts several trailers per room. */
function trailerRow(orgId) {
  trailerSeq += 1;
  return { organization_id: orgId, unit_number: `QA-T${trailerSeq}` };
}

// The trucks rules, for trailers: unit numbers normalised and unique per room
// among live trailers, the same number in another room is fine, restoring a
// trailer whose number was reused is refused; the column checks (equipment
// type, length 10..60 ft, the trailer statuses), no delete, no timestamps.
async function trailersRulesCase(ctx) {
  const { A, B, u, check } = ctx;
  const { denied, ok, count } = ctx.expect;
  const T = "trailers";
  const insert = (db, row) => db.from(T).insert(row).select("id").single();

  const first = await insert(u.ownerA.db, { organization_id: A, unit_number: "27734" });
  await check("owner A inserts trailer 27734", async () => ok(first));
  await check("a second live trailer 27734 in room A is refused", async () =>
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "27734" }), ["23505"]));
  await check("an untrimmed trailer unit number is refused", async () =>
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: " 27734" }), ["23514"]));
  await check("a lower-case trailer unit number is refused", async () =>
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "r-27734" }), ["23514"]));
  await check("owner B inserts trailer 27734 in room B", async () => ok(await insert(u.ownerB.db, { organization_id: B, unit_number: "27734" })));
  await check("archive A's trailer 27734, insert a new one, restoring the old one is refused", async () => {
    count(await u.ownerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 1);
    ok(await insert(u.ownerA.db, { organization_id: A, unit_number: "27734" }));
    denied(await u.ownerA.db.from(T).update({ archived_at: null }).eq("id", first.data.id), ["23505"]);
  });
  for (const [label, row] of [
    ["a trailer status trucks have but trailers do not (on_hold)", { status: "on_hold" }],
    ["an unknown equipment type", { equipment_type: "tanker" }],
    ["a length of 61 ft", { length_ft: 61 }],
    ["a length of 9 ft", { length_ft: 9 }],
    ["a trailer VIN with an O", { vin: "1JJV532D8KL12345O" }],
    ["an unknown trailer plate state", { plate_state: "XX" }],
  ]) {
    await check(`${label} is refused`, async () =>
      denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "QA-TCHK", ...row }), ["23514"]));
  }
  await check("a 53 ft reefer with plate state IN is accepted, defaults dry_van otherwise", async () => {
    ok(await insert(u.ownerA.db, { organization_id: A, unit_number: "QA-TOK", equipment_type: "reefer", length_ft: 53, plate_state: "IN" }));
    const r = await insert(u.ownerA.db, { organization_id: A, unit_number: "QA-TDEF" });
    ok(r);
    const row = await u.ownerA.db.from(T).select("status, equipment_type, ownership").eq("id", r.data.id).eq("organization_id", A).single();
    ok(row);
    if (row.data.status !== "active" || row.data.equipment_type !== "dry_van" || row.data.ownership !== "owned") throw new Error(JSON.stringify(row.data));
  });
  await check("viewer cannot archive a trailer", async () =>
    count(await u.viewerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 0));
  await check("owner cannot delete a trailer", async () => denied(await u.ownerA.db.from(T).delete().eq("id", first.data.id)));
  await check("owner cannot set a trailer's created_at or updated_at", async () => {
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "QA-TTS", created_at: "2000-01-01T00:00:00Z" }));
    denied(await u.ownerA.db.from(T).update({ updated_at: "2000-01-01T00:00:00Z" }).eq("id", first.data.id));
  });
}

// Room binding for trailers, as trucksRoomScopeCase: one member with trailers
// view in A and B, the same unit in each. The page query reproduces the filter
// set runList emits for the "all" tab with a unit search (without the or());
// the detail lookup is trailer-detail.tsx's loadTrailer.
async function trailersRoomScopeCase(ctx) {
  const { svc, A, B, check } = ctx;
  const { ok } = ctx.expect;
  const { createClient } = await import("@supabase/supabase-js");
  const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const email = `qa-rls-tworooms-trailers-${crypto.randomUUID()}@example.test`;
  const password = `qa-rls-${crypto.randomUUID()}`;
  const T = "trailers";
  const unit = "QA-TROOM";
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };

  const user = must(await svc.auth.admin.createUser({ email, password, email_confirm: true }), "create two-room user").user;
  try {
    must(
      await svc.from("organization_members").insert([
        { organization_id: A, user_id: user.id, module_access: { trailers: "view" } },
        { organization_id: B, user_id: user.id, module_access: { trailers: "view" } },
      ]),
      "memberships",
    );
    const [tA, tB] = [
      must(await svc.from(T).insert({ organization_id: A, unit_number: unit }).select("id").single(), "trailer A"),
      must(await svc.from(T).insert({ organization_id: B, unit_number: unit }).select("id").single(), "trailer B"),
    ];
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, opts);
    must(await db.auth.signInWithPassword({ email, password }), "sign in two-room user");

    const page = (bound) => {
      let q = db.from(T).select("id", { count: "exact" });
      if (bound) q = q.eq("organization_id", A);
      return q.is("archived_at", null).eq("unit_number", unit).order("unit_number", { ascending: true }).order("id", { ascending: true }).range(0, 49);
    };
    await check("without the room filter a two-room member sees trailers of both rooms (why the layer binds it)", async () => {
      const r = await page(false);
      ok(r);
      if (r.data.length !== 2) throw new Error(`expected 2 rows, got ${r.data.length}`);
    });
    await check("the list layer's room-A query returns only A's trailer, count 1", async () => {
      const r = await page(true);
      ok(r);
      if (r.data.length !== 1 || r.count !== 1 || r.data[0].id !== tA.id) throw new Error(JSON.stringify({ rows: r.data, count: r.count }));
    });
    await check("the detail lookup of B's trailer under room A finds nothing", async () => {
      const r = await db.from(T).select("id").eq("id", tB.id).eq("organization_id", A).maybeSingle();
      ok(r);
      if (r.data !== null) throw new Error(`found ${JSON.stringify(r.data)}`);
    });
  } finally {
    await svc.from(T).delete().eq("unit_number", unit).in("organization_id", [A, B]);
    await svc.from("organization_members").delete().eq("user_id", user.id);
    await svc.auth.admin.deleteUser(user.id);
  }
}
// ── end Phase 1 Task 2 ──

// ── Phase 1 Task 3: teams and drivers ───────────────────────────────────────

let teamSeq = 0;
/** A fresh name on every call: the matrix inserts several teams per room. */
function teamRow(orgId) {
  teamSeq += 1;
  return { organization_id: orgId, name: `QA team ${teamSeq}` };
}

let driverSeq = 0;
/** A fresh driver number on every call: the matrix inserts several drivers per room. */
function driverRow(orgId) {
  driverSeq += 1;
  return { organization_id: orgId, driver_number: `QA-D${driverSeq}`, first_name: "Quinn", last_name: `Tester ${driverSeq}` };
}

/** The membership id of `userId` in `orgId` (service key). */
async function memberIdOf(ctx, orgId, userId) {
  const { data, error } = await ctx.svc.from("organization_members").select("id").eq("organization_id", orgId).eq("user_id", userId).single();
  if (error) throw new Error(`member of ${userId}: ${error.message}`);
  return data.id;
}

// Driver numbers and team names: normalised, unique per room among live rows,
// the same in another room is fine, restoring over a reused one is refused.
// The column checks (status, type, states, phone, email, termination dates),
// the default status, no delete, no timestamps, no user_id from clients.
async function driversRulesCase(ctx) {
  const { A, B, u, check } = ctx;
  const { denied, ok, count } = ctx.expect;
  const insert = (db, T, row) => db.from(T).insert(row).select("id").single();
  const driver = (row) => ({ organization_id: A, first_name: "Ray", last_name: "Okafor", ...row });

  const first = await insert(u.ownerA.db, "drivers", driver({ driver_number: "D-107" }));
  await check("owner A inserts driver D-107", async () => ok(first));
  await check("a second live D-107 in room A is refused", async () => denied(await insert(u.ownerA.db, "drivers", driver({ driver_number: "D-107" })), ["23505"]));
  await check("an untrimmed or lower-case driver number is refused", async () => {
    denied(await insert(u.ownerA.db, "drivers", driver({ driver_number: " D-107" })), ["23514"]);
    denied(await insert(u.ownerA.db, "drivers", driver({ driver_number: "d-108" })), ["23514"]);
  });
  await check("owner B inserts D-107 in room B", async () =>
    ok(await insert(u.ownerB.db, "drivers", { organization_id: B, driver_number: "D-107", first_name: "Ray", last_name: "Okafor" })));
  await check("archive A's D-107, insert a new one, restoring the old one is refused", async () => {
    count(await u.ownerA.db.from("drivers").update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 1);
    ok(await insert(u.ownerA.db, "drivers", driver({ driver_number: "D-107" })));
    denied(await u.ownerA.db.from("drivers").update({ archived_at: null }).eq("id", first.data.id), ["23505"]);
  });
  for (const [label, row] of [
    ["an unknown driver status", { status: "retired" }],
    ["an unknown driver type", { driver_type: "lease" }],
    ["an unknown CDL state", { cdl_state: "XX" }],
    ["a lower-case home state", { home_state: "il" }],
    ["a phone not stored as +1XXXXXXXXXX", { phone: "312-555-0143" }],
    ["an upper-case email", { email: "Ray@Example.test" }],
    ["terminated without a date", { status: "terminated" }],
    ["a termination before the hire date", { hired_on: "2026-05-01", terminated_on: "2026-04-30" }],
  ]) {
    await check(`${label} is refused`, async () => denied(await insert(u.ownerA.db, "drivers", driver({ driver_number: "QA-DCHK", ...row })), ["23514"]));
  }
  await check("a full valid driver is accepted; status defaults to pre_hire, type to company", async () => {
    ok(
      await insert(
        u.ownerA.db,
        "drivers",
        driver({ driver_number: "QA-DOK", phone: "+13125550143", email: "ray@example.test", cdl_state: "IL", home_state: "IN", status: "terminated", hired_on: "2024-01-02", terminated_on: "2026-01-02" }),
      ),
    );
    const r = await insert(u.ownerA.db, "drivers", driver({ driver_number: "QA-DDEF" }));
    ok(r);
    const row = await u.ownerA.db.from("drivers").select("status, driver_type").eq("id", r.data.id).eq("organization_id", A).single();
    ok(row);
    if (row.data.status !== "pre_hire" || row.data.driver_type !== "company") throw new Error(JSON.stringify(row.data));
  });
  await check("viewer cannot archive a driver", async () =>
    count(await u.viewerA.db.from("drivers").update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 0));
  await check("owner cannot delete a driver or a team", async () => {
    denied(await u.ownerA.db.from("drivers").delete().eq("id", first.data.id));
    denied(await u.ownerA.db.from("teams").delete().eq("organization_id", A));
  });
  await check("owner cannot set a driver's timestamps or user_id", async () => {
    denied(await insert(u.ownerA.db, "drivers", driver({ driver_number: "QA-DTS", created_at: "2000-01-01T00:00:00Z" })));
    denied(await u.ownerA.db.from("drivers").update({ updated_at: "2000-01-01T00:00:00Z" }).eq("id", first.data.id));
    denied(await insert(u.ownerA.db, "drivers", driver({ driver_number: "QA-DUID", user_id: u.ownerA.id })));
    denied(await u.ownerA.db.from("drivers").update({ user_id: u.ownerA.id }).eq("id", first.data.id));
  });

  const north = await insert(u.ownerA.db, "teams", { organization_id: A, name: "North" });
  await check("owner A inserts team North", async () => ok(north));
  await check("a second live team named north (any case) in room A is refused", async () =>
    denied(await insert(u.ownerA.db, "teams", { organization_id: A, name: "north" }), ["23505"]));
  await check("an untrimmed team name is refused", async () => denied(await insert(u.ownerA.db, "teams", { organization_id: A, name: " North" }), ["23514"]));
  await check("owner B inserts team North in room B", async () => ok(await insert(u.ownerB.db, "teams", { organization_id: B, name: "North" })));
  await check("archive North, create another North, restoring the old one is refused", async () => {
    count(await u.ownerA.db.from("teams").update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", north.data.id), 1);
    ok(await insert(u.ownerA.db, "teams", { organization_id: A, name: "NORTH" }));
    denied(await u.ownerA.db.from("teams").update({ archived_at: null }).eq("id", north.data.id), ["23505"]);
  });
  await check("viewer cannot insert or rename a team", async () => {
    denied(await insert(u.viewerA.db, "teams", { organization_id: A, name: "Viewer team" }));
    count(await u.viewerA.db.from("teams").update({ name: "x" }, { count: "exact" }).eq("id", north.data.id), 0);
  });
}

// References stay in the room: a driver (or team) of room A cannot point at a
// team or a member of room B, also with the key of a user who is in both
// rooms; references inside the room are accepted.
async function driversReferencesCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { denied, ok } = ctx.expect;
  const insert = (db, T, row) => db.from(T).insert(row).select("id").single();
  const teamB = (await insert(svc, "teams", { organization_id: B, name: "QA ref team B" })).data;
  const teamA = (await insert(svc, "teams", { organization_id: A, name: "QA ref team A" })).data;
  const memberB = await memberIdOf(ctx, B, u.ownerB.id);
  const memberA = await memberIdOf(ctx, A, u.viewerA.id);
  const base = { organization_id: A, first_name: "Ref", last_name: "Driver" };

  await check("a driver in room A cannot reference a team of room B", async () =>
    denied(await insert(u.ownerA.db, "drivers", { ...base, driver_number: "QA-REF1", team_id: teamB.id }), ["23503"]));
  await check("a driver in room A cannot reference a member of room B", async () =>
    denied(await insert(u.ownerA.db, "drivers", { ...base, driver_number: "QA-REF2", fleet_manager_member_id: memberB }), ["23503"]));
  await check("a team in room A cannot have a manager of room B", async () =>
    denied(await insert(u.ownerA.db, "teams", { organization_id: A, name: "QA ref bad", manager_member_id: memberB }), ["23503"]));
  await check("even the service key cannot point a driver of A at B's team", async () =>
    denied(await insert(svc, "drivers", { ...base, driver_number: "QA-REF3", team_id: teamB.id }), ["23503"]));
  const good = await insert(u.ownerA.db, "drivers", { ...base, driver_number: "QA-REF4", team_id: teamA.id, fleet_manager_member_id: memberA });
  await check("a driver in room A may reference A's team and A's member", async () => ok(good));
  await check("moving that driver to B's team by update is refused", async () =>
    denied(await u.ownerA.db.from("drivers").update({ team_id: teamB.id }).eq("id", good.data.id), ["23503"]));
  await check("a team in room A may have A's member as manager", async () =>
    ok(await insert(u.ownerA.db, "teams", { organization_id: A, name: "QA ref good", manager_member_id: memberA })));
}

// The views: security_invoker (the caller's RLS applies), names of the team
// and the fleet manager, the live-driver count of the same room, a
// deactivated manager's name read as null without an error, read-only.
async function driversViewsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none, ok } = ctx.expect;
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };
  const email = `qa-rls-manager-${crypto.randomUUID()}@example.test`;
  const manager = must(await svc.auth.admin.createUser({ email, password: `qa-rls-${crypto.randomUUID()}`, email_confirm: true, user_metadata: { full_name: "Dana Whitfield" } }), "create manager").user;
  try {
    const managerMember = must(await svc.from("organization_members").insert({ organization_id: A, user_id: manager.id, module_access: {} }).select("id").single(), "manager membership").id;
    const team = must(await svc.from("teams").insert({ organization_id: A, name: "QA view team", manager_member_id: managerMember }).select("id").single(), "team");
    const teamB = must(await svc.from("teams").insert({ organization_id: B, name: "QA view team" }).select("id").single(), "team B");
    const d = (n, row = {}) => ({ organization_id: A, driver_number: `QA-V${n}`, first_name: "View", last_name: `Driver ${n}`, team_id: team.id, ...row });
    const d1 = must(await svc.from("drivers").insert(d(1, { fleet_manager_member_id: managerMember })).select("id").single(), "driver 1");
    must(await svc.from("drivers").insert([d(2), d(3, { archived_at: new Date().toISOString() })]), "drivers 2 and 3");
    must(await svc.from("drivers").insert({ organization_id: B, driver_number: "QA-V1", first_name: "B", last_name: "Driver", team_id: teamB.id }), "driver B");

    await check("viewer reads driver_list with the team and fleet manager names", async () => {
      const r = await u.viewerA.db.from("driver_list").select("id, team_name, fleet_manager_name").eq("organization_id", A).eq("id", d1.id).single();
      ok(r);
      if (r.data.team_name !== "QA view team" || r.data.fleet_manager_name !== "Dana Whitfield") throw new Error(JSON.stringify(r.data));
    });
    await check("team_list counts the room's live drivers only (2 of 3; B's driver not counted) and names the manager", async () => {
      const r = await u.viewerA.db.from("team_list").select("driver_count, manager_name").eq("organization_id", A).eq("id", team.id).single();
      ok(r);
      if (r.data.driver_count !== 2 || r.data.manager_name !== "Dana Whitfield") throw new Error(JSON.stringify(r.data));
    });
    await check("member without the module reads 0 rows of both views", async () => {
      rows(await u.memberA.db.from("driver_list").select("id").eq("organization_id", A), 0);
      rows(await u.memberA.db.from("team_list").select("id").eq("organization_id", A), 0);
    });
    await check("owner B reads 0 rows of A through both views", async () => {
      rows(await u.ownerB.db.from("driver_list").select("id").eq("organization_id", A), 0);
      rows(await u.ownerB.db.from("team_list").select("id").eq("organization_id", A), 0);
    });
    await check("anon reads nothing from both views", async () => {
      none(await anon.from("driver_list").select("id"));
      none(await anon.from("team_list").select("id"));
    });
    // No insert or update grant on the views (0004 self-test); Postgres may first answer that a joined view is not updatable (55000).
    await check("the views are read-only for the owner", async () => {
      denied(await u.ownerA.db.from("driver_list").update({ notes: "x" }).eq("id", d1.id), ["42501", "55000"]);
      denied(await u.ownerA.db.from("team_list").insert({ organization_id: A, name: "x" }), ["42501", "55000"]);
    });
    await check("a deactivated manager's name reads as null in both views, without an error", async () => {
      must(await svc.from("organization_members").update({ is_active: false }).eq("id", managerMember), "deactivate");
      const dl = await u.viewerA.db.from("driver_list").select("fleet_manager_name, fleet_manager_member_id").eq("organization_id", A).eq("id", d1.id).single();
      ok(dl);
      if (dl.data.fleet_manager_name !== null || dl.data.fleet_manager_member_id !== managerMember) throw new Error(JSON.stringify(dl.data));
      const tl = await u.viewerA.db.from("team_list").select("manager_name").eq("organization_id", A).eq("id", team.id).single();
      ok(tl);
      if (tl.data.manager_name !== null) throw new Error(JSON.stringify(tl.data));
    });
  } finally {
    await svc.from("drivers").delete().like("driver_number", "QA-V%").in("organization_id", [A, B]);
    await svc.from("teams").delete().eq("name", "QA view team").in("organization_id", [A, B]);
    await svc.from("organization_members").delete().eq("user_id", manager.id);
    await svc.auth.admin.deleteUser(manager.id);
  }
}

// Room binding for drivers and teams, as trucksRoomScopeCase, on the views the
// screens read: one member with drivers view in A and B, the same driver
// number and team name in each. The page query reproduces the filter set
// runList emits for the "all" tab (without the search's or()); the detail
// lookups are driver-detail.tsx's loadDriver and team-detail.tsx's loadTeam.
async function driversRoomScopeCase(ctx) {
  const { svc, A, B, check } = ctx;
  const { ok } = ctx.expect;
  const { createClient } = await import("@supabase/supabase-js");
  const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const email = `qa-rls-tworooms-drivers-${crypto.randomUUID()}@example.test`;
  const password = `qa-rls-${crypto.randomUUID()}`;
  const number = "QA-DROOM";
  const teamName = "QA room team";
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };

  const user = must(await svc.auth.admin.createUser({ email, password, email_confirm: true }), "create two-room user").user;
  try {
    must(
      await svc.from("organization_members").insert([
        { organization_id: A, user_id: user.id, module_access: { drivers: "view" } },
        { organization_id: B, user_id: user.id, module_access: { drivers: "view" } },
      ]),
      "memberships",
    );
    const [tA, tB] = [
      must(await svc.from("teams").insert({ organization_id: A, name: teamName }).select("id").single(), "team A"),
      must(await svc.from("teams").insert({ organization_id: B, name: teamName }).select("id").single(), "team B"),
    ];
    const [dA, dB] = [
      must(await svc.from("drivers").insert({ organization_id: A, driver_number: number, first_name: "Room", last_name: "A", team_id: tA.id }).select("id").single(), "driver A"),
      must(await svc.from("drivers").insert({ organization_id: B, driver_number: number, first_name: "Room", last_name: "B", team_id: tB.id }).select("id").single(), "driver B"),
    ];
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, opts);
    must(await db.auth.signInWithPassword({ email, password }), "sign in two-room user");

    for (const [view, column, value, sortColumn, idA, idB] of [
      ["driver_list", "driver_number", number, "last_name", dA.id, dB.id],
      ["team_list", "name", teamName, "name", tA.id, tB.id],
    ]) {
      const page = (bound) => {
        let q = db.from(view).select("id", { count: "exact" });
        if (bound) q = q.eq("organization_id", A);
        return q.is("archived_at", null).eq(column, value).order(sortColumn, { ascending: true }).order("id", { ascending: true }).range(0, 49);
      };
      await check(`${view}: without the room filter a two-room member sees both rooms (why the layer binds it)`, async () => {
        const r = await page(false);
        ok(r);
        if (r.data.length !== 2) throw new Error(`expected 2 rows, got ${r.data.length}`);
      });
      await check(`${view}: the list layer's room-A query returns only A's row, count 1`, async () => {
        const r = await page(true);
        ok(r);
        if (r.data.length !== 1 || r.count !== 1 || r.data[0].id !== idA) throw new Error(JSON.stringify({ rows: r.data, count: r.count }));
      });
      await check(`${view}: the detail lookup of B's row under room A finds nothing`, async () => {
        const r = await db.from(view).select("id").eq("id", idB).eq("organization_id", A).maybeSingle();
        ok(r);
        if (r.data !== null) throw new Error(`found ${JSON.stringify(r.data)}`);
      });
    }
    await check("the team options and the team panel's drivers, bound to room A, hold only A's rows", async () => {
      const teams = await db.from("teams").select("id").eq("organization_id", A).is("archived_at", null).eq("name", teamName);
      ok(teams);
      if (teams.data.length !== 1 || teams.data[0].id !== tA.id) throw new Error(JSON.stringify(teams.data));
      const drivers = await db.from("drivers").select("id").eq("organization_id", A).eq("team_id", tB.id).is("archived_at", null);
      ok(drivers);
      if (drivers.data.length !== 0) throw new Error(JSON.stringify(drivers.data));
    });
  } finally {
    await svc.from("drivers").delete().eq("driver_number", number).in("organization_id", [A, B]);
    await svc.from("teams").delete().eq("name", teamName).in("organization_id", [A, B]);
    await svc.from("organization_members").delete().eq("user_id", user.id);
    await svc.auth.admin.deleteUser(user.id);
  }
}
// ── end Phase 1 Task 3 ──

// ── Phase 1 Task 5: customers ───────────────────────────────────────────────

let customerSeq = 0;
/** A fresh name on every call and no MC number, so repeated inserts never collide. */
function customerRow(orgId) {
  customerSeq += 1;
  return { organization_id: orgId, name: `QA customer ${customerSeq}` };
}

// MC numbers are digits only and unique per room among live customers; the
// same MC number in another room is fine; restoring a customer whose MC number
// was reused is refused by the database. Plus the column checks and the
// missing delete right.
async function customersMcNumberCase(ctx) {
  const { A, B, u, check } = ctx;
  const { denied, ok, count } = ctx.expect;
  const T = "customers";
  const insert = (db, row) => db.from(T).insert(row).select("id, payment_terms_days, status").single();

  const first = await insert(u.ownerA.db, { organization_id: A, name: "QA Northline", mc_number: "0451230" });
  await check("owner A inserts MC 0451230; defaults are Net 30 and active", async () => {
    ok(first);
    if (first.data.payment_terms_days !== 30 || first.data.status !== "active") throw new Error(JSON.stringify(first.data));
  });
  await check("a second live MC 0451230 in room A is refused", async () =>
    denied(await insert(u.ownerA.db, { organization_id: A, name: "QA Other", mc_number: "0451230" }), ["23505"]));
  await check("two customers without an MC number are fine", async () => {
    ok(await insert(u.ownerA.db, { organization_id: A, name: "QA No MC 1" }));
    ok(await insert(u.ownerA.db, { organization_id: A, name: "QA No MC 2" }));
  });
  await check("owner B inserts MC 0451230 in room B", async () =>
    ok(await insert(u.ownerB.db, { organization_id: B, name: "QA Northline", mc_number: "0451230" })));
  await check("leading zeros do not make another MC: 451230 next to a live 0451230 in room A is refused; 000777 in A and 777 in B are fine", async () => {
    denied(await insert(u.ownerA.db, { organization_id: A, name: "QA Unpadded", mc_number: "451230" }), ["23505"]);
    ok(await insert(u.ownerA.db, { organization_id: A, name: "QA Padded 777", mc_number: "000777" }));
    ok(await insert(u.ownerB.db, { organization_id: B, name: "QA Unpadded 777", mc_number: "777" }));
  });
  await check("archive A's customer, insert a new one with its MC, restoring the old one is refused", async () => {
    count(await u.ownerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 1);
    ok(await insert(u.ownerA.db, { organization_id: A, name: "QA Northline 2", mc_number: "0451230" }));
    denied(await u.ownerA.db.from(T).update({ archived_at: null }).eq("id", first.data.id), ["23505"]);
  });
  for (const [label, row] of [
    ["an MC number with a prefix", { mc_number: "MC-123456" }],
    ["an MC number of 9 digits", { mc_number: "123456789" }],
    ["a DOT number with letters", { dot_number: "12A" }],
    ["an unknown status", { status: "potential" }],
    ["payment terms of 181 days", { payment_terms_days: 181 }],
    ["negative payment terms", { payment_terms_days: -1 }],
    ["a 4-digit ZIP", { zip: "4312" }],
    ["a lower-case state", { state: "oh" }],
    ["a phone not in +1XXXXXXXXXX form", { phone: "(614) 555-0188" }],
    ["an email without a domain", { billing_email: "ap@" }],
    ["an untrimmed name", { name: " QA " }],
    ["an empty name", { name: "" }],
  ]) {
    await check(`${label} is refused`, async () => denied(await insert(u.ownerA.db, { organization_id: A, name: "QA-CHK", ...row }), ["23514"]));
  }
  await check("a full valid customer is accepted", async () =>
    ok(
      await insert(u.ownerA.db, {
        organization_id: A,
        name: "QA Full",
        status: "prospect",
        dot_number: "2213456",
        phone: "+16145550188",
        email: "dispatch@example.test",
        billing_email: "ap@example.test",
        state: "OH",
        zip: "43125-1234",
        payment_terms_days: 0,
      }),
    ));
  await check("viewer cannot archive", async () =>
    count(await u.viewerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 0));
  await check("owner cannot delete a customer", async () => denied(await u.ownerA.db.from(T).delete().eq("id", first.data.id)));
  await check("owner cannot set created_at or updated_at", async () => {
    denied(await insert(u.ownerA.db, { organization_id: A, name: "QA-TS", created_at: "2000-01-01T00:00:00Z" }));
    denied(await u.ownerA.db.from(T).update({ updated_at: "2000-01-01T00:00:00Z" }).eq("id", first.data.id));
  });
}

// Every read is bound to the active room: one member with customers view in A
// and B, a customer of the same name in each. The queries reproduce the filter
// set run-list.ts emits for a page of the "all" tab (the search's or() replaced
// by an eq on name), and the detail lookup of customer-detail.tsx's loadCustomer.
async function customersRoomScopeCase(ctx) {
  const { svc, A, B, check } = ctx;
  const { ok } = ctx.expect;
  const { createClient } = await import("@supabase/supabase-js");
  const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const email = `qa-rls-tworooms-customers-${crypto.randomUUID()}@example.test`;
  const password = `qa-rls-${crypto.randomUUID()}`;
  const T = "customers";
  const name = "QA Room Customer";
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };

  const user = must(await svc.auth.admin.createUser({ email, password, email_confirm: true }), "create two-room user").user;
  try {
    must(
      await svc.from("organization_members").insert([
        { organization_id: A, user_id: user.id, module_access: { customers: "view" } },
        { organization_id: B, user_id: user.id, module_access: { customers: "view" } },
      ]),
      "memberships",
    );
    const [cA, cB] = [
      must(await svc.from(T).insert({ organization_id: A, name }).select("id").single(), "customer A"),
      must(await svc.from(T).insert({ organization_id: B, name }).select("id").single(), "customer B"),
    ];
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, opts);
    must(await db.auth.signInWithPassword({ email, password }), "sign in two-room user");

    const page = (bound) => {
      let q = db.from(T).select("id", { count: "exact" });
      if (bound) q = q.eq("organization_id", A);
      return q.is("archived_at", null).eq("name", name).order("name", { ascending: true }).order("id", { ascending: true }).range(0, 49);
    };
    await check("without the room filter a two-room member sees both rooms", async () => {
      const r = await page(false);
      ok(r);
      if (r.data.length !== 2) throw new Error(`expected 2 rows, got ${r.data.length}`);
    });
    await check("the list layer's room-A query returns only A's customer, count 1", async () => {
      const r = await page(true);
      ok(r);
      if (r.data.length !== 1 || r.count !== 1 || r.data[0].id !== cA.id) throw new Error(JSON.stringify({ rows: r.data, count: r.count }));
    });
    await check("the detail lookup of B's customer under room A finds nothing", async () => {
      const r = await db.from(T).select("id").eq("id", cB.id).eq("organization_id", A).maybeSingle();
      ok(r);
      if (r.data !== null) throw new Error(`found ${JSON.stringify(r.data)}`);
    });
  } finally {
    await svc.from(T).delete().eq("name", name).in("organization_id", [A, B]);
    await svc.from("organization_members").delete().eq("user_id", user.id);
    await svc.auth.admin.deleteUser(user.id);
  }
}
// ── end Phase 1 Task 5 ──

// ── Phase 1 Task 6: places ──────────────────────────────────────────────────

let placeSeq = 0;
/** A fresh name on every call; address and time zone are required, coordinates are not. */
function placeRow(orgId) {
  placeSeq += 1;
  return { organization_id: orgId, name: `QA place ${placeSeq}`, address_line1: "1200 W Fulton St", city: "Chicago", state: "IL", timezone: "America/Chicago" };
}

// Coordinates come in pairs and inside the US bounds; the time zone is one of
// the seven US zones; the defaults; the column checks and the missing delete right.
async function placesChecksCase(ctx) {
  const { A, u, check } = ctx;
  const { denied, ok, count } = ctx.expect;
  const T = "places";
  const base = { organization_id: A, name: "QA Prairie Foods DC", address_line1: "1200 W Fulton St", city: "Chicago", state: "IL", timezone: "America/Chicago" };
  const insert = (row) => u.ownerA.db.from(T).insert(row).select("id, lat, lng, geofence_radius_m, is_banned, overnight_parking, tags").single();

  const first = await insert(base);
  await check("owner A inserts a place without coordinates; defaults are 500 m, not banned, parking unknown, no tags", async () => {
    ok(first);
    const d = first.data;
    if (d.lat !== null || d.lng !== null || d.geofence_radius_m !== 500 || d.is_banned !== false || d.overnight_parking !== "unknown" || d.tags.length !== 0) {
      throw new Error(JSON.stringify(d));
    }
  });
  await check("a place with both coordinates is accepted", async () => ok(await insert({ ...base, lat: 41.8781, lng: -87.6298, tags: ["lumper", "drop yard"] })));
  for (const [label, row] of [
    ["latitude without longitude", { lat: 41.8781 }],
    ["longitude without latitude", { lng: -87.6298 }],
    ["a longitude east of Greenwich (87.63)", { lat: 41.88, lng: 87.63 }],
    ["a latitude south of 18", { lat: 17.9, lng: -87.63 }],
    ["a time zone outside the US list", { timezone: "Europe/Berlin" }],
    ["a lower-case state", { state: "il" }],
    ["a 4-digit ZIP", { zip: "6060" }],
    ["a geofence radius of 49 m", { geofence_radius_m: 49 }],
    ["a geofence radius of 5001 m", { geofence_radius_m: 5001 }],
    ["an unknown overnight parking value", { overnight_parking: "maybe" }],
    ["11 tags", { tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }],
    ["a tag of 31 characters", { tags: ["x".repeat(31)] }],
    ["an empty tag", { tags: [""] }],
    ["a tag with a comma", { tags: ["a,b"] }],
    ["an empty address", { address_line1: "" }],
    ["an untrimmed name", { name: " QA " }],
  ]) {
    await check(`${label} is refused`, async () => denied(await insert({ ...base, ...row }), ["23514"]));
  }
  await check("a place without a time zone is refused", async () => {
    const noTz = { ...base };
    delete noTz.timezone;
    denied(await insert(noTz), ["23502"]);
  });
  await check("setting only one coordinate on an existing place is refused", async () =>
    denied(await u.ownerA.db.from(T).update({ lat: 41.8781 }).eq("id", first.data.id), ["23514"]));
  await check("viewer cannot archive", async () =>
    count(await u.viewerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 0));
  await check("owner archives and restores a place", async () => {
    count(await u.ownerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 1);
    count(await u.ownerA.db.from(T).update({ archived_at: null }, { count: "exact" }).eq("id", first.data.id), 1);
  });
  await check("owner cannot delete a place", async () => denied(await u.ownerA.db.from(T).delete().eq("id", first.data.id)));
  await check("owner cannot set created_at or updated_at", async () => {
    denied(await insert({ ...base, name: "QA-TS", created_at: "2000-01-01T00:00:00Z" }));
    denied(await u.ownerA.db.from(T).update({ updated_at: "2000-01-01T00:00:00Z" }).eq("id", first.data.id));
  });
}

// Every read is bound to the active room: one member with places view in A and
// B, a place of the same name in each. The queries reproduce the filter set
// run-list.ts emits for a page of the "missing_coordinates" tab (the search's
// or() replaced by an eq on name), and the lookup of place-detail.tsx's loadPlace.
async function placesRoomScopeCase(ctx) {
  const { svc, A, B, check } = ctx;
  const { ok } = ctx.expect;
  const { createClient } = await import("@supabase/supabase-js");
  const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const email = `qa-rls-tworooms-places-${crypto.randomUUID()}@example.test`;
  const password = `qa-rls-${crypto.randomUUID()}`;
  const T = "places";
  const name = "QA Room Place";
  const row = (orgId) => ({ organization_id: orgId, name, address_line1: "500 Industrial Pkwy", city: "Joliet", state: "IL", timezone: "America/Chicago" });
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };

  const user = must(await svc.auth.admin.createUser({ email, password, email_confirm: true }), "create two-room user").user;
  try {
    must(
      await svc.from("organization_members").insert([
        { organization_id: A, user_id: user.id, module_access: { places: "view" } },
        { organization_id: B, user_id: user.id, module_access: { places: "view" } },
      ]),
      "memberships",
    );
    const [pA, pB] = [must(await svc.from(T).insert(row(A)).select("id").single(), "place A"), must(await svc.from(T).insert(row(B)).select("id").single(), "place B")];
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, opts);
    must(await db.auth.signInWithPassword({ email, password }), "sign in two-room user");

    const page = (bound) => {
      let q = db.from(T).select("id", { count: "exact" });
      if (bound) q = q.eq("organization_id", A);
      return q.is("archived_at", null).is("lat", null).eq("name", name).order("name", { ascending: true }).order("id", { ascending: true }).range(0, 49);
    };
    await check("without the room filter a two-room member sees both rooms' places", async () => {
      const r = await page(false);
      ok(r);
      if (r.data.length !== 2) throw new Error(`expected 2 rows, got ${r.data.length}`);
    });
    await check("the list layer's room-A query returns only A's place, count 1", async () => {
      const r = await page(true);
      ok(r);
      if (r.data.length !== 1 || r.count !== 1 || r.data[0].id !== pA.id) throw new Error(JSON.stringify({ rows: r.data, count: r.count }));
    });
    await check("the detail lookup of B's place under room A finds nothing", async () => {
      const r = await db.from(T).select("id").eq("id", pB.id).eq("organization_id", A).maybeSingle();
      ok(r);
      if (r.data !== null) throw new Error(`found ${JSON.stringify(r.data)}`);
    });
  } finally {
    await svc.from(T).delete().eq("name", name).in("organization_id", [A, B]);
    await svc.from("organization_members").delete().eq("user_id", user.id);
    await svc.auth.admin.deleteUser(user.id);
  }
}
// ── end Phase 1 Task 6 ──

// ── Phase 2 Task 1: loads ───────────────────────────────────────────────────
// Loads, stops, charges, the status history, documents and the number
// counters (migration 0008). Clients never write a load's status, billing
// status, number, delivered/cancelled stamps or updated_at, nor a stop's
// arrival or departure, nor any row of the history, documents or counters:
// every such attempt is refused with 42501 and the row is re-read unchanged.

const loadMust = ({ data, error }, what) => {
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
};

/** Parent rows per room, created once with the service key: a customer, two places, one load, a driver, a truck and a trailer. */
const loadFx = {};
async function loadFixtures(ctx) {
  const { svc, A, B } = ctx;
  if (loadFx[A] && loadFx[B]) return;
  for (const [org, tag] of [
    [A, "A"],
    [B, "B"],
  ]) {
    const one = async (T, row) => loadMust(await svc.from(T).insert({ organization_id: org, ...row }).select("id").single(), `${T} ${tag}`).id;
    const customer = await one("customers", { name: `QA Lakeshore Grain ${tag}` });
    const pickup = await one("places", {
      name: `QA Prairie Mill ${tag}`, address_line1: "2400 Mound Rd", city: "Joliet", state: "IL", zip: "60436",
      timezone: "America/Chicago", lat: 41.5067, lng: -88.0817,
    });
    const delivery = await one("places", {
      name: `QA Front Range DC ${tag}`, address_line1: "4800 Dahlia St", city: "Denver", state: "CO", zip: "80216",
      timezone: "America/Denver", lat: 39.7817, lng: -104.9305,
    });
    // Active (company rules, 2026-11-16: a pre-hire driver, the column's default, is never put on a load by a client).
    const driver = await one("drivers", { driver_number: `QA-LD${tag}`, first_name: "Mara", last_name: `Ellison ${tag}`, status: "active" });
    const truck = await one("trucks", { unit_number: `QA-LT${tag}` });
    const trailer = await one("trailers", { unit_number: `QA-LR${tag}` });
    const load = await one("loads", { customer_id: customer });
    // The stop matrix puts each stop on a load of its own at sequence 1 (Task 3: a load's sequences are 1..n, no gaps).
    const stopLoads = [];
    for (let i = 0; i < 8; i++) stopLoads.push(await one("loads", { customer_id: customer }));
    loadFx[org] = { customer, pickup, delivery, driver, truck, trailer, load, stopLoads };
  }
}

/** A minimal new load of the room: the customer only; the number comes from the trigger. */
function loadRow(orgId) {
  return { organization_id: orgId, customer_id: loadFx[orgId].customer };
}

const loadStopUse = {};
/** A fresh load on every call, the stop at sequence 1: a load's sequences are 1..n without gaps (Task 3), and refused attempts must not leave one. */
function loadStopRow(orgId) {
  loadStopUse[orgId] = (loadStopUse[orgId] ?? -1) + 1;
  return {
    organization_id: orgId, load_id: loadFx[orgId].stopLoads[loadStopUse[orgId] % loadFx[orgId].stopLoads.length], sequence: 1, stop_type: "pickup",
    place_id: loadFx[orgId].pickup, appointment_start: "2030-03-04T14:00:00Z",
  };
}

function loadChargeRow(orgId) {
  return { organization_id: orgId, load_id: loadFx[orgId].load, kind: "misc", amount_cents: 1500 };
}

/** Sets member A's rights in room A (service key); the cases restore `{}` afterwards. */
async function setMemberAAccess(ctx, access) {
  loadMust(await ctx.svc.from("organization_members").update({ module_access: access }).eq("organization_id", ctx.A).eq("user_id", ctx.u.memberA.id).select("id").single(), "set member A rights");
}

// Review Focus 2: numbers come from the database only, per room and per month
// of the room's time zone, padded to five digits and never truncated; only the
// service key may call next_load_number; parallel inserts get distinct
// consecutive numbers; a refused insert consumes no number.
async function loadNumbersCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, equals } = ctx.expect;
  await loadFixtures(ctx);
  const n = (org, at) => svc.rpc("next_load_number", { p_org: org, p_at: at });
  const tzB = loadMust(await svc.from("organizations").select("timezone").eq("id", B).single(), "read B timezone").timezone;
  try {
    loadMust(await svc.from("organizations").update({ timezone: "America/Los_Angeles" }).eq("id", B).select("id").single(), "set B timezone");
    await check("room A (Chicago): 05:59Z on Dec 1 is still November, 06:00Z is December, each month counts on its own", async () => {
      equals(await n(A, "2030-12-01T05:59:00Z"), "3011-00001");
      equals(await n(A, "2030-12-01T06:00:00Z"), "3012-00001");
      equals(await n(A, "2030-12-01T05:59:30Z"), "3011-00002");
    });
    await check("room B (Pacific): 07:59Z on Dec 1 is still November, 08:00Z is December; B's counter is its own", async () => {
      equals(await n(B, "2030-12-01T07:59:00Z"), "3011-00001");
      equals(await n(B, "2030-12-01T08:00:00Z"), "3012-00001");
    });
    await check("the number after 99999 has six digits, never truncated", async () => {
      ok(await svc.from("load_number_counters").upsert({ organization_id: A, period: "3101", last_value: 99999 }));
      equals(await n(A, "2031-01-15T18:00:00Z"), "3101-100000");
    });
    await check("owner A, viewer A and anon cannot call next_load_number", async () => {
      denied(await u.ownerA.db.rpc("next_load_number", { p_org: A, p_at: "2031-02-01T18:00:00Z" }));
      denied(await u.viewerA.db.rpc("next_load_number", { p_org: A }));
      denied(await anon.rpc("next_load_number", { p_org: A }));
      const c = loadMust(await svc.from("load_number_counters").select("period").eq("organization_id", A).eq("period", "3102"), "read counters");
      if (c.length !== 0) throw new Error("a refused call created a counter");
    });
    await check("owner A cannot name the load number on insert (42501)", async () =>
      denied(await u.ownerA.db.from("loads").insert({ ...loadRow(A), load_number: "2611-00001" })));
    await check("a service-key insert naming 9999-99999 gets an issued number instead", async () => {
      const r = loadMust(await svc.from("loads").insert({ ...loadRow(A), load_number: "9999-99999" }).select("load_number").single(), "svc insert");
      if (r.load_number === "9999-99999" || !/^\d{4}-\d{5,}$/.test(r.load_number)) throw new Error(`got ${r.load_number}`);
    });
    await check("an owner's insert gets the next number of the current month in the room's zone", async () => {
      const r = await u.ownerA.db.from("loads").insert(loadRow(A)).select("load_number").single();
      ok(r);
      if (!/^\d{4}-\d{5,}$/.test(r.data.load_number)) throw new Error(`got ${r.data.load_number}`);
    });
    await check("a refused insert consumes no number (the counter rolls back with it)", async () => {
      const before = loadMust(await svc.from("load_number_counters").select("period, last_value").eq("organization_id", A), "counters before");
      denied(await u.ownerA.db.from("loads").insert({ ...loadRow(A), weight_lb: -1 }), ["23514"]);
      denied(await u.ownerB.db.from("loads").insert(loadRow(A)));
      const after = loadMust(await svc.from("load_number_counters").select("period, last_value").eq("organization_id", A), "counters after");
      if (JSON.stringify(before.sort((x, y) => x.period.localeCompare(y.period))) !== JSON.stringify(after.sort((x, y) => x.period.localeCompare(y.period)))) {
        throw new Error(`counters moved: ${JSON.stringify({ before, after })}`);
      }
    });
    await check("20 parallel inserts by a member with loads edit get distinct consecutive numbers; the counter grows by 20", async () => {
      await setMemberAAccess(ctx, { loads: "edit" });
      try {
        const before = new Map(loadMust(await svc.from("load_number_counters").select("period, last_value").eq("organization_id", A), "counters before").map((c) => [c.period, c.last_value]));
        const results = await Promise.all(Array.from({ length: 20 }, () => u.memberA.db.from("loads").insert(loadRow(A)).select("load_number").single()));
        for (const r of results) ok(r);
        const numbers = results.map((r) => r.data.load_number);
        const periods = new Set(numbers.map((x) => x.slice(0, 4)));
        if (periods.size !== 1) throw new Error(`numbers span months: ${numbers.join(", ")}`);
        const [period] = periods;
        const start = before.get(period) ?? 0;
        const values = numbers.map((x) => Number(x.slice(5))).sort((x, y) => x - y);
        const want = Array.from({ length: 20 }, (_, i) => start + i + 1);
        if (JSON.stringify(values) !== JSON.stringify(want)) throw new Error(`got ${values.join(",")}, want ${want.join(",")}`);
        const after = loadMust(await svc.from("load_number_counters").select("last_value").eq("organization_id", A).eq("period", period).single(), "counter after");
        if (after.last_value !== start + 20) throw new Error(`counter ${after.last_value}, want ${start + 20}`);
      } finally {
        await setMemberAAccess(ctx, {});
      }
    });
  } finally {
    await svc.from("organizations").update({ timezone: tzB }).eq("id", B);
  }
}

// Item 7: the columns clients may not write, on insert and on update, each
// refused with 42501 and the row re-read unchanged; the column checks; the
// delete rights (stops and charges yes, loads no).
async function loadColumnsCase(ctx) {
  const { svc, A, u, check } = ctx;
  const { denied, ok, count } = ctx.expect;
  await loadFixtures(ctx);
  const fx = loadFx[A];
  const load = loadMust(await svc.from("loads").insert(loadRow(A)).select("*").single(), "load");
  const stop = loadMust(
    await svc.from("load_stops").insert({ organization_id: A, load_id: load.id, sequence: 1, stop_type: "pickup", place_id: fx.pickup, appointment_start: "2030-03-04T14:00:00Z" }).select("*").single(),
    "stop",
  );
  const charge = loadMust(await svc.from("load_charges").insert({ organization_id: A, load_id: load.id, kind: "linehaul", amount_cents: 180000 }).select("*").single(), "charge");
  const now = new Date().toISOString();
  const same = async (T, before) => {
    const after = loadMust(await svc.from(T).select("*").eq("id", before.id).single(), `re-read ${T}`);
    if (JSON.stringify(after) !== JSON.stringify(before)) throw new Error(`${T} changed: ${JSON.stringify(after)}`);
  };

  for (const [col, value] of [
    ["status", "delivered"], ["billing_status", "billed"], ["load_number", "2611-99999"], ["delivered_at", now], ["cancelled_at", now],
    ["updated_at", "2000-01-01T00:00:00Z"], ["created_at", "2000-01-01T00:00:00Z"], ["archived_at", now], ["id", crypto.randomUUID()], ["organization_id", ctx.B],
  ]) {
    await check(`owner A cannot update loads.${col} (42501), the row is unchanged`, async () => {
      denied(await u.ownerA.db.from("loads").update({ [col]: value }).eq("id", load.id));
      await same("loads", load);
    });
  }
  for (const [col, value] of [
    ["status", "assigned"], ["billing_status", "billed"], ["delivered_at", now], ["cancelled_at", now],
    ["updated_at", "2000-01-01T00:00:00Z"], ["created_at", "2000-01-01T00:00:00Z"], ["archived_at", now], ["id", crypto.randomUUID()],
  ]) {
    await check(`owner A cannot insert a load naming ${col} (42501)`, async () => denied(await u.ownerA.db.from("loads").insert({ ...loadRow(A), [col]: value })));
  }
  for (const [col, value] of [
    ["arrived_at", now], ["departed_at", now], ["load_id", fx.load], ["organization_id", ctx.B], ["updated_at", "2000-01-01T00:00:00Z"], ["created_at", "2000-01-01T00:00:00Z"],
  ]) {
    await check(`owner A cannot update load_stops.${col} (42501), the stop is unchanged`, async () => {
      denied(await u.ownerA.db.from("load_stops").update({ [col]: value }).eq("id", stop.id));
      await same("load_stops", stop);
    });
  }
  await check("owner A cannot insert a stop naming arrived_at or departed_at (42501)", async () => {
    const base = { organization_id: A, load_id: load.id, sequence: 9, stop_type: "delivery", place_id: fx.delivery, appointment_start: "2030-03-05T14:00:00Z" };
    denied(await u.ownerA.db.from("load_stops").insert({ ...base, arrived_at: now }));
    denied(await u.ownerA.db.from("load_stops").insert({ ...base, departed_at: now }));
  });
  for (const [col, value] of [["load_id", fx.load], ["organization_id", ctx.B], ["updated_at", "2000-01-01T00:00:00Z"]]) {
    await check(`owner A cannot update load_charges.${col} (42501), the charge is unchanged`, async () => {
      denied(await u.ownerA.db.from("load_charges").update({ [col]: value }).eq("id", charge.id));
      await same("load_charges", charge);
    });
  }
  await check("owner A cannot delete a load (42501)", async () => {
    denied(await u.ownerA.db.from("loads").delete().eq("id", load.id));
    await same("loads", load);
  });
  await check("a new load is booked, not ready to bill, spot, with no estimated miles", async () => {
    const r = await u.ownerA.db.from("loads").insert(loadRow(A)).select("status, billing_status, load_type, loaded_mi_estimated, empty_mi_estimated").single();
    ok(r);
    const d = r.data;
    if (d.status !== "booked" || d.billing_status !== "not_ready" || d.load_type !== "spot" || d.loaded_mi_estimated !== false || d.empty_mi_estimated !== false) throw new Error(JSON.stringify(d));
  });
  // Booked: without a truck (Task 3: a direct insert with driver and truck would be assigned without a route, which is refused at commit).
  await check("a full valid load is accepted from owner A", async () =>
    ok(await u.ownerA.db.from("loads").insert({
      ...loadRow(A), customer_ref: "PO-44817", load_type: "contract", driver_id: fx.driver, trailer_id: fx.trailer,
      commodity: "Bagged feed", weight_lb: 42000, loaded_mi: 1012.4, empty_mi: 38.5, loaded_mi_estimated: true, notes: "Lumper at receiver",
    })));
  for (const [label, row] of [
    ["a weight over 100,000 lb", { weight_lb: 100001 }],
    ["a negative weight", { weight_lb: -1 }],
    ["loaded miles over 10,000", { loaded_mi: 10000.1 }],
    ["negative empty miles", { empty_mi: -0.1 }],
    ["an unknown load type", { load_type: "charter" }],
    ["a customer reference of 101 characters", { customer_ref: "x".repeat(101) }],
    ["a commodity of 201 characters", { commodity: "x".repeat(201) }],
    ["notes of 2001 characters", { notes: "x".repeat(2001) }],
  ]) {
    await check(`${label} is refused (23514)`, async () => denied(await u.ownerA.db.from("loads").insert({ ...loadRow(A), ...row }), ["23514"]));
  }
  const stopBase = { organization_id: A, load_id: load.id, stop_type: "delivery", place_id: fx.delivery, appointment_start: "2030-03-05T14:00:00Z" };
  for (const [label, row] of [
    ["a stop sequence of 0", { sequence: 0 }],
    ["an unknown stop type", { sequence: 20, stop_type: "relay" }],
    ["an appointment that ends before it starts", { sequence: 21, appointment_end: "2030-03-05T13:59:00Z" }],
    ["a stop reference of 101 characters", { sequence: 22, reference: "x".repeat(101) }],
  ]) {
    await check(`${label} is refused (23514)`, async () => denied(await u.ownerA.db.from("load_stops").insert({ ...stopBase, ...row }), ["23514"]));
  }
  await check("a stop without an appointment start is refused (23502)", async () => {
    const row = { ...stopBase, sequence: 23 };
    delete row.appointment_start;
    denied(await u.ownerA.db.from("load_stops").insert(row), ["23502"]);
  });
  // Task 3's deferred sequence check fires before the unique key's (its trigger name sorts first): stops_invalid, not 23505.
  await check("two stops with the same sequence on one load are refused (stops_invalid)", async () => {
    const r = await u.ownerA.db.from("load_stops").insert([{ ...stopBase, sequence: 30 }, { ...stopBase, sequence: 30 }]);
    denied(r, ["P0001"]);
    if (r.error.message !== "stops_invalid") throw new Error(`got ${r.error.message}`);
  });
  for (const [label, row] of [
    ["a negative charge", { amount_cents: -1 }],
    ["an unknown charge kind", { kind: "tip" }],
    ["a charge description of 201 characters", { description: "x".repeat(201) }],
  ]) {
    await check(`${label} is refused (23514)`, async () =>
      denied(await u.ownerA.db.from("load_charges").insert({ organization_id: A, load_id: load.id, kind: "misc", amount_cents: 100, ...row }), ["23514"]));
  }
  await check("the database refuses inconsistent states even from the service key (23514)", async () => {
    denied(await svc.from("loads").update({ status: "assigned" }).eq("id", load.id), ["23514"]);
    denied(await svc.from("loads").update({ status: "delivered" }).eq("id", load.id), ["23514"]);
    denied(await svc.from("loads").update({ cancelled_at: now }).eq("id", load.id), ["23514"]);
    denied(await svc.from("loads").update({ billing_status: "ready_to_bill" }).eq("id", load.id), ["23514"]);
    denied(await svc.from("load_stops").update({ departed_at: now }).eq("id", stop.id), ["23514"]);
    await same("loads", load);
  });
  await check("viewer cannot delete a stop or a charge; owner deletes both", async () => {
    count(await u.viewerA.db.from("load_stops").delete({ count: "exact" }).eq("id", stop.id), 0);
    count(await u.viewerA.db.from("load_charges").delete({ count: "exact" }).eq("id", charge.id), 0);
    count(await u.ownerA.db.from("load_stops").delete({ count: "exact" }).eq("id", stop.id), 1);
    count(await u.ownerA.db.from("load_charges").delete({ count: "exact" }).eq("id", charge.id), 1);
  });
  await check("owner B cannot delete A's stops or charges", async () => {
    count(await u.ownerB.db.from("load_stops").delete({ count: "exact" }).eq("organization_id", A), 0);
    count(await u.ownerB.db.from("load_charges").delete({ count: "exact" }).eq("organization_id", A), 0);
  });
}

// References stay in the room: a load, stop or charge of room A cannot point
// at a customer, driver, truck, trailer, member, place or load of room B (23503),
// also with the service key; moving a load to B's customer by update is refused.
async function loadReferencesCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { denied, ok } = ctx.expect;
  await loadFixtures(ctx);
  const a = loadFx[A];
  const b = loadFx[B];
  const memberB = await memberIdOf(ctx, B, u.ownerB.id);
  const memberA = await memberIdOf(ctx, A, u.ownerA.id);
  const insert = (db, row) => db.from("loads").insert({ ...loadRow(A), ...row }).select("id").single();

  // Task 3 fix round 1 (F6): a customer of another room is answered invalid_choice (P0001) before the foreign key.
  await check("owner A inserts a load with room B's customer → invalid_choice on customer_id", async () => {
    const r = await insert(u.ownerA.db, { customer_id: b.customer });
    denied(r, ["P0001"]);
    if (r.error.message !== "invalid_choice" || r.error.details !== "customer_id") throw new Error(JSON.stringify(r.error));
  });
  for (const [label, row] of [
    ["driver", { driver_id: b.driver }],
    ["truck", { truck_id: b.truck }],
    ["trailer", { trailer_id: b.trailer }],
    ["dispatcher", { dispatcher_member_id: memberB }],
    ["sales rep", { sales_rep_member_id: memberB }],
  ]) {
    await check(`owner A inserts a load with room B's ${label} → 23503`, async () => denied(await insert(u.ownerA.db, row), ["23503"]));
  }
  await check("even the service key cannot give a load of A room B's customer", async () => denied(await insert(svc, { customer_id: b.customer }), ["23503"]));
  // Without a truck, so it stays booked (Task 3 refuses an assigned load without a route at commit).
  const good = await insert(u.ownerA.db, { driver_id: a.driver, trailer_id: a.trailer, dispatcher_member_id: memberA, sales_rep_member_id: memberA });
  await check("a load of A with A's driver, trailer and members is accepted", async () => ok(good));
  await check("a booked load of A with A's truck and no driver is accepted", async () => ok(await insert(u.ownerA.db, { truck_id: a.truck })));
  await check("moving that load to room B's customer (invalid_choice) or driver (23503) by update is refused", async () => {
    const moved = await u.ownerA.db.from("loads").update({ customer_id: b.customer }).eq("id", good.data.id);
    denied(moved, ["P0001"]); // invalid_choice (Task 3 F6)
    if (moved.error.message !== "invalid_choice") throw new Error(JSON.stringify(moved.error));
    denied(await u.ownerA.db.from("loads").update({ driver_id: b.driver }).eq("id", good.data.id), ["23503"]);
  });
  const stop = { organization_id: A, load_id: good.data.id, sequence: 1, stop_type: "pickup", place_id: a.pickup, appointment_start: "2030-03-04T14:00:00Z" };
  await check("a stop of A at room B's place is refused (invalid_choice, Task 3 F6)", async () => {
    const r = await u.ownerA.db.from("load_stops").insert({ ...stop, place_id: b.pickup });
    denied(r, ["P0001"]);
    if (r.error.message !== "invalid_choice") throw new Error(JSON.stringify(r.error));
  });
  await check("a stop of A on room B's load is refused (23503)", async () => denied(await u.ownerA.db.from("load_stops").insert({ ...stop, load_id: b.load }), ["23503"]));
  await check("a stop or charge filed under room B is refused for owner A (42501)", async () => {
    denied(await u.ownerA.db.from("load_stops").insert({ ...stop, organization_id: B, load_id: b.load, place_id: b.pickup }));
    denied(await u.ownerA.db.from("load_charges").insert({ organization_id: B, load_id: b.load, kind: "misc", amount_cents: 1 }));
  });
  await check("a charge of A on room B's load is refused (23503)", async () =>
    denied(await u.ownerA.db.from("load_charges").insert({ organization_id: A, load_id: b.load, kind: "misc", amount_cents: 1 }), ["23503"]));
  const placed = await u.ownerA.db.from("load_stops").insert(stop).select("id").single();
  await check("a stop of A at A's place is accepted; moving it to B's place is refused (invalid_choice, Task 3 F6)", async () => {
    ok(placed);
    const r = await u.ownerA.db.from("load_stops").update({ place_id: b.pickup }).eq("id", placed.data.id);
    denied(r, ["P0001"]);
    if (r.error.message !== "invalid_choice") throw new Error(JSON.stringify(r.error));
  });
}

// Item 4: the three list views run with their owner's rights on purpose (a
// loads viewer sees customer, driver, truck and place names without those
// modules), so each view's own where clause is the gate: the loads module in
// the load's room. Proven for a loads-only viewer, a member without the module,
// a member with every other module, a deactivated member, a room with loads
// disabled, another room's owner, the platform admin and anon.
async function loadViewsCase(ctx) {
  const { svc, anon, A, u, check } = ctx;
  const { denied, rows, none, ok } = ctx.expect;
  await loadFixtures(ctx);
  const fx = loadFx[A];
  const dispatcher = await memberIdOf(ctx, A, u.ownerA.id);
  const views = ["load_list", "load_stop_list", "load_event_list"];
  const ins = async (T, row) => loadMust(await svc.from(T).insert({ organization_id: A, ...row }).select("id").single(), T).id;

  const load = await ins("loads", {
    customer_id: fx.customer, driver_id: fx.driver, truck_id: fx.truck, trailer_id: fx.trailer, dispatcher_member_id: dispatcher, status: "en_route_to_shipper",
  });
  const s1 = await ins("load_stops", {
    load_id: load, sequence: 1, stop_type: "pickup", place_id: fx.pickup, appointment_start: "2030-03-04T14:00:00Z", appointment_end: "2030-03-04T16:00:00Z",
    arrived_at: "2030-03-04T14:10:00Z", departed_at: "2030-03-04T15:05:00Z",
  });
  const s2 = await ins("load_stops", { load_id: load, sequence: 2, stop_type: "pickup", place_id: fx.delivery, appointment_start: "2030-03-04T20:00:00Z" });
  await ins("load_stops", { load_id: load, sequence: 3, stop_type: "delivery", place_id: fx.delivery, appointment_start: "2030-03-05T15:00:00Z", appointment_end: "2030-03-05T17:00:00Z" });
  for (const [kind, amount_cents] of [["linehaul", 250000], ["fuel_surcharge", 30000], ["detention", 5000]]) await ins("load_charges", { load_id: load, kind, amount_cents });
  const event = await ins("load_status_events", { load_id: load, from_status: "assigned", to_status: "en_route_to_shipper", stop_id: s1, actor_id: u.ownerA.id });
  const bare = await ins("loads", { customer_id: fx.customer });
  const archived = await ins("loads", { customer_id: fx.customer, archived_at: new Date().toISOString() });
  const modulesA = loadMust(await svc.from("organizations").select("enabled_modules").eq("id", A).single(), "modules").enabled_modules;
  const readAll = async (db) => {
    const out = {};
    out.load_list = await db.from("load_list").select("id").eq("organization_id", A).in("id", [load, bare]);
    out.load_stop_list = await db.from("load_stop_list").select("id").eq("organization_id", A).eq("load_id", load);
    out.load_event_list = await db.from("load_event_list").select("id").eq("organization_id", A).eq("id", event);
    return out;
  };
  const allZero = async (db) => {
    const r = await readAll(db);
    for (const v of views) rows(r[v], 0);
  };

  try {
    await setMemberAAccess(ctx, { loads: "view" });
    await check("a loads-only member reads load_list with customer, driver, truck, trailer and dispatcher names", async () => {
      const r = await u.memberA.db.from("load_list").select("*").eq("organization_id", A).eq("id", load).single();
      ok(r);
      const d = r.data;
      const want = {
        customer_name: "QA Lakeshore Grain A", driver_name: "Mara Ellison A", driver_number: "QA-LDA", driver_status: "active", driver_archived_at: null,
        truck_unit: "QA-LTA", truck_archived_at: null, trailer_unit: "QA-LRA", trailer_archived_at: null, dispatcher_name: "QA Owner A",
        first_pickup_place_name: "QA Prairie Mill A", first_pickup_city: "Joliet", first_pickup_state: "IL", first_pickup_tz: "America/Chicago",
        last_delivery_place_name: "QA Front Range DC A", last_delivery_city: "Denver", last_delivery_state: "CO", last_delivery_tz: "America/Denver",
        current_stop_id: s2, current_stop_sequence: 2, current_stop_type: "pickup", current_stop_place_name: "QA Front Range DC A", current_stop_tz: "America/Denver",
        current_stop_lat: 39.7817, current_stop_lng: -104.9305, stop_count: 3, total_cents: 285000, linehaul_cents: 250000, fuel_surcharge_cents: 30000, status_rank: 3,
      };
      for (const [k, v] of Object.entries(want)) if (d[k] !== v) throw new Error(`${k}: got ${JSON.stringify(d[k])}, want ${JSON.stringify(v)}`);
      if (Date.parse(d.first_pickup_at) !== Date.parse("2030-03-04T14:00:00Z") || Date.parse(d.first_pickup_end) !== Date.parse("2030-03-04T16:00:00Z")) throw new Error(`first pickup ${d.first_pickup_at}..${d.first_pickup_end}`);
      if (Date.parse(d.last_delivery_at) !== Date.parse("2030-03-05T15:00:00Z") || Date.parse(d.last_delivery_end) !== Date.parse("2030-03-05T17:00:00Z")) throw new Error(`last delivery ${d.last_delivery_at}..${d.last_delivery_end}`);
      if (Date.parse(d.current_stop_appointment_start) !== Date.parse("2030-03-04T20:00:00Z") || d.current_stop_appointment_end !== null) throw new Error("current stop window");
      if (!/^\d{4}-\d{5,}$/.test(d.load_number) || d.organization_id !== A) throw new Error(JSON.stringify(d));
    });
    await check("the same member reads no drivers, customers or trucks directly", async () => {
      rows(await u.memberA.db.from("drivers").select("id").eq("organization_id", A), 0);
      rows(await u.memberA.db.from("customers").select("id").eq("organization_id", A), 0);
      rows(await u.memberA.db.from("trucks").select("id").eq("organization_id", A), 0);
    });
    await check("a load without charges or stops totals 0 and has no stop columns; an archived load is not listed", async () => {
      const r = await u.memberA.db.from("load_list").select("id, total_cents, linehaul_cents, fuel_surcharge_cents, stop_count, current_stop_id, first_pickup_at, status_rank").eq("organization_id", A).in("id", [bare, archived]);
      ok(r);
      if (r.data.length !== 1) throw new Error(`expected only the live load, got ${JSON.stringify(r.data)}`);
      const d = r.data[0];
      if (d.total_cents !== 0 || d.linehaul_cents !== 0 || d.fuel_surcharge_cents !== 0 || d.stop_count !== 0 || d.current_stop_id !== null || d.first_pickup_at !== null || d.status_rank !== 1) throw new Error(JSON.stringify(d));
    });
    await check("load_stop_list gives the place's name, city, state, zone, coordinates and ban flag, in sequence", async () => {
      const r = await u.memberA.db.from("load_stop_list").select("sequence, place_name, place_city, place_state, place_timezone, place_lat, place_lng, place_is_banned").eq("organization_id", A).eq("load_id", load).order("sequence");
      ok(r);
      const d = r.data;
      if (d.length !== 3 || d[0].place_name !== "QA Prairie Mill A" || d[0].place_city !== "Joliet" || d[0].place_state !== "IL" || d[0].place_timezone !== "America/Chicago" || d[0].place_lat !== 41.5067 || d[0].place_lng !== -88.0817 || d[0].place_is_banned !== false || d[2].place_name !== "QA Front Range DC A") {
        throw new Error(JSON.stringify(d));
      }
    });
    await check("load_event_list gives the actor's name", async () => {
      const r = await u.memberA.db.from("load_event_list").select("actor_name, to_status, stop_id").eq("organization_id", A).eq("id", event).single();
      ok(r);
      if (r.data.actor_name !== "QA Owner A" || r.data.to_status !== "en_route_to_shipper" || r.data.stop_id !== s1) throw new Error(JSON.stringify(r.data));
    });
    await check("viewer A and the platform admin read all three views", async () => {
      for (const db of [u.viewerA.db, u.platform.db]) {
        const r = await readAll(db);
        rows(r.load_list, 2);
        rows(r.load_stop_list, 3);
        rows(r.load_event_list, 1);
      }
    });
    await check("a deactivated loads member reads 0 rows of each view", async () => {
      loadMust(await svc.from("organization_members").update({ is_active: false }).eq("organization_id", A).eq("user_id", u.memberA.id).select("id").single(), "deactivate");
      try {
        await allZero(u.memberA.db);
      } finally {
        loadMust(await svc.from("organization_members").update({ is_active: true }).eq("organization_id", A).eq("user_id", u.memberA.id).select("id").single(), "reactivate");
      }
    });
    await setMemberAAccess(ctx, {});
    await check("a member without the loads module reads 0 rows of each view", async () => allZero(u.memberA.db));
    await setMemberAAccess(ctx, { drivers: "edit", customers: "edit", places: "edit", trucks: "edit", trailers: "edit", dispatch: "edit", accounting: "edit" });
    await check("a member with every other module but loads reads 0 rows of each view", async () => allZero(u.memberA.db));
    await setMemberAAccess(ctx, {});
    await check("owner B reads 0 of A's rows in each view, with or without the room filter", async () => {
      await allZero(u.ownerB.db);
      rows(await u.ownerB.db.from("load_list").select("id").in("id", [load, bare]), 0);
      rows(await u.ownerB.db.from("load_stop_list").select("id").eq("load_id", load), 0);
      rows(await u.ownerB.db.from("load_event_list").select("id").eq("id", event), 0);
    });
    await check("with loads disabled in room A even its owner reads 0 rows of each view", async () => {
      loadMust(await svc.from("organizations").update({ enabled_modules: modulesA.filter((m) => m !== "loads") }).eq("id", A).select("id").single(), "disable loads");
      try {
        await allZero(u.ownerA.db);
      } finally {
        loadMust(await svc.from("organizations").update({ enabled_modules: modulesA }).eq("id", A).select("id").single(), "restore modules");
      }
    });
    await check("anon reads nothing from the views", async () => {
      for (const v of views) none(await anon.from(v).select("id"));
    });
    await check("the views are read-only for the owner", async () => {
      denied(await u.ownerA.db.from("load_list").update({ notes: "x" }).eq("id", load), ["42501", "55000"]);
      denied(await u.ownerA.db.from("load_stop_list").update({ notes: "x" }).eq("id", s1), ["42501", "55000"]);
      denied(await u.ownerA.db.from("load_event_list").insert({ organization_id: A, load_id: load, to_status: "booked" }), ["42501", "55000"]);
      denied(await u.ownerA.db.from("load_list").delete().eq("id", load), ["42501", "55000"]);
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}

// Every read is bound to the active room: member A, with loads view in A and
// in B, sees both rooms' loads through load_list without the room filter and
// only A's with it (the app's filter, not RLS, picks the room).
async function loadRoomScopeCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { ok } = ctx.expect;
  await loadFixtures(ctx);
  const [a, b] = [loadFx[A].load, loadFx[B].load];
  try {
    await setMemberAAccess(ctx, { loads: "view" });
    loadMust(await svc.from("organization_members").insert({ organization_id: B, user_id: u.memberA.id, module_access: { loads: "view" } }).select("id").single(), "membership in B");
    await check("load_list bound to room A returns only A's loads", async () => {
      const r = await u.memberA.db.from("load_list").select("id, organization_id").eq("organization_id", A).order("load_number").order("id").range(0, 199);
      ok(r);
      if (!r.data.some((x) => x.id === a) || r.data.some((x) => x.organization_id !== A || x.id === b)) throw new Error(JSON.stringify(r.data.slice(0, 5)));
    });
    await check("load_list without the room filter returns both rooms' loads (why the app binds the room)", async () => {
      const r = await u.memberA.db.from("load_list").select("id").in("id", [a, b]);
      ok(r);
      if (r.data.length !== 2) throw new Error(`expected 2 rows, got ${r.data.length}`);
    });
    await check("the detail lookup of B's load under room A finds nothing", async () => {
      const r = await u.memberA.db.from("load_list").select("id").eq("id", b).eq("organization_id", A).maybeSingle();
      ok(r);
      if (r.data !== null) throw new Error(`found ${JSON.stringify(r.data)}`);
    });
  } finally {
    await svc.from("organization_members").delete().eq("organization_id", B).eq("user_id", u.memberA.id);
    await setMemberAAccess(ctx, {});
  }
}

/** Read for loads viewers of the room, never written by a client: insert, update and delete are refused (42501). */
async function appendOnlyChecks(ctx, T, row, patch) {
  const { svc, anon, A, u, check } = ctx;
  const { denied, rows, none } = ctx.expect;
  const made = loadMust(await svc.from(T).insert(row).select("*").single(), `seed ${T}`);
  await check("viewer A reads the row", async () => rows(await u.viewerA.db.from(T).select("id").eq("organization_id", A).eq("id", made.id), 1));
  await check("member A without the module and owner B read 0 rows", async () => {
    rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
    rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0);
  });
  await check("owner A cannot insert, update or delete (42501); the row is unchanged", async () => {
    denied(await u.ownerA.db.from(T).insert(row));
    denied(await u.ownerA.db.from(T).update(patch).eq("id", made.id));
    denied(await u.ownerA.db.from(T).delete().eq("id", made.id));
    denied(await u.platform.db.from(T).insert(row));
    const after = loadMust(await svc.from(T).select("*").eq("id", made.id).single(), "re-read");
    if (JSON.stringify(after) !== JSON.stringify(made)) throw new Error(`changed: ${JSON.stringify(after)}`);
  });
  await check("service key cannot move the row to room B", async () => denied(await svc.from(T).update({ organization_id: ctx.B }).eq("id", made.id)));
  await check("anon reads nothing", async () => none(await anon.from(T).select("id")));
  return made;
}

async function loadEventsCase(ctx) {
  await loadFixtures(ctx);
  const { A, u } = ctx;
  await appendOnlyChecks(ctx, "load_status_events", { organization_id: A, load_id: loadFx[A].load, to_status: "booked", actor_id: u.ownerA.id }, { note: "forged" });
}

async function loadDocumentsCase(ctx) {
  await loadFixtures(ctx);
  const { A, u } = ctx;
  const load = loadFx[A].load;
  await appendOnlyChecks(ctx, "load_documents", {
    organization_id: A, load_id: load, kind: "bol", file_path: `${A}/${load}/${randomUUID()}.pdf`, original_name: "bol.pdf", size_bytes: 1200,
    mime: "application/pdf", uploaded_by: u.ownerA.id,
  }, { review_status: "rejected", review_note: "forged" });
}

// The counters belong to next_load_number(): no client role reads or writes
// them, not even the owner (no grant: 42501).
// 0046: trip numbers come only from next_trip_number(); clients neither read nor write the counters.
async function tripCountersCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, none } = ctx.expect;
  const T = "trip_number_counters";
  ok(await svc.from(T).upsert({ organization_id: A, period: "2911", last_value: 7 }));
  await check("owner A and the platform admin cannot read trip counters (42501)", async () => {
    denied(await u.ownerA.db.from(T).select("period").eq("organization_id", A));
    denied(await u.platform.db.from(T).select("period").eq("organization_id", A));
  });
  await check("owner A cannot insert, update or delete trip counters (42501); the counter is unchanged", async () => {
    denied(await u.ownerA.db.from(T).insert({ organization_id: A, period: "2912", last_value: 1 }));
    denied(await u.ownerA.db.from(T).update({ last_value: 0 }).eq("organization_id", A).eq("period", "2911"));
    denied(await u.ownerA.db.from(T).delete().eq("organization_id", A));
    const c = loadMust(await svc.from(T).select("last_value").eq("organization_id", A).eq("period", "2911").single(), "re-read");
    if (c.last_value !== 7) throw new Error(`counter ${c.last_value}`);
  });
  await check("service key cannot move a trip counter to room B", async () => denied(await svc.from(T).update({ organization_id: B }).eq("organization_id", A).eq("period", "2911")));
  await check("anon reads no trip counters", async () => none(await anon.from(T).select("period")));
  ok(await svc.from(T).delete().eq("organization_id", A).eq("period", "2911"));
}

async function loadCountersCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, none } = ctx.expect;
  const T = "load_number_counters";
  ok(await svc.from(T).upsert({ organization_id: A, period: "2901", last_value: 7 }));
  await check("owner A, viewer A and the platform admin cannot read counters (42501)", async () => {
    denied(await u.ownerA.db.from(T).select("period").eq("organization_id", A));
    denied(await u.viewerA.db.from(T).select("period").eq("organization_id", A));
    denied(await u.platform.db.from(T).select("period").eq("organization_id", A));
  });
  await check("owner A cannot insert, update or delete counters (42501); the counter is unchanged", async () => {
    denied(await u.ownerA.db.from(T).insert({ organization_id: A, period: "2902", last_value: 1 }));
    denied(await u.ownerA.db.from(T).update({ last_value: 0 }).eq("organization_id", A).eq("period", "2901"));
    denied(await u.ownerA.db.from(T).delete().eq("organization_id", A));
    const c = loadMust(await svc.from(T).select("last_value").eq("organization_id", A).eq("period", "2901").single(), "re-read");
    if (c.last_value !== 7) throw new Error(`counter ${c.last_value}`);
  });
  await check("service key cannot move a counter to room B", async () => denied(await svc.from(T).update({ organization_id: B }).eq("organization_id", A).eq("period", "2901")));
  await check("anon reads nothing", async () => none(await anon.from(T).select("period")));
}

// Item 5: the private bucket load-documents. Policies on storage.objects read
// the first folder of the path as the room: read with loads view; no insert,
// update or delete for any client (Phase 4 review, ruling 1: objects come only
// through upload URLs the server signs with the service key); nothing for
// anon. Malformed paths are refused, never a server error.
async function loadStorageCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  await loadFixtures(ctx);
  const bucket = "load-documents";
  const load = loadFx[A].load;
  const pdf = () => new Blob(["%PDF-1.4\n% qa-rls\n"], { type: "application/pdf" });
  const made = [];
  const st = (db) => db.storage.from(bucket);
  /** A refusal from the storage API: an error with a 4xx status, never success and never a 5xx. */
  const refused = (res) => {
    if (!res.error) throw new Error(`expected a refusal, got ${JSON.stringify(res.data)}`);
    const status = Number(res.error.status ?? res.error.statusCode);
    if (!(status >= 400 && status < 500)) throw new Error(`expected a 4xx refusal, got ${status} ${res.error.message}`);
  };
  const listed = async (db, prefix) => {
    const r = await st(db).list(prefix);
    if (r.error) throw new Error(`list ${prefix}: ${r.error.message}`);
    return r.data.length;
  };
  const exists = async (path) => {
    const slash = path.lastIndexOf("/");
    const r = await st(svc).list(path.slice(0, slash), { search: path.slice(slash + 1) });
    if (r.error) throw new Error(`svc list: ${r.error.message}`);
    return r.data.some((o) => o.name === path.slice(slash + 1));
  };
  const upload = async (db, path) => {
    const r = await st(db).upload(path, pdf(), { contentType: "application/pdf" });
    if (!r.error) made.push(path);
    return r;
  };

  try {
    const bucketRow = await svc.storage.getBucket(bucket);
    await check("the bucket exists and is private", async () => {
      if (bucketRow.error) throw new Error(bucketRow.error.message);
      if (bucketRow.data.public !== false) throw new Error("bucket is public");
    });
    const seeded = `${A}/x/a.pdf`;
    const up = await upload(svc, seeded);
    if (up.error) throw new Error(`svc upload: ${up.error.message}`);
    await check("viewer A lists and downloads A's file", async () => {
      if ((await listed(u.viewerA.db, `${A}/x`)) !== 1) throw new Error("viewer A does not see the file");
      const d = await st(u.viewerA.db).download(seeded);
      if (d.error) throw new Error(d.error.message);
    });
    await check("owner B and member A without the module list 0 objects under A's folder and cannot download", async () => {
      for (const db of [u.ownerB.db, u.memberA.db]) {
        if ((await listed(db, A)) !== 0 || (await listed(db, `${A}/x`)) !== 0) throw new Error("listed A's objects");
        refused(await st(db).download(seeded));
      }
    });
    await check("anon lists nothing and cannot download, even through a public URL", async () => {
      const r = await st(anon).list(`${A}/x`);
      if (!r.error && r.data.length !== 0) throw new Error("anon listed objects");
      refused(await st(anon).download(seeded));
      const pub = await fetch(st(anon).getPublicUrl(seeded).data.publicUrl);
      if (pub.ok) throw new Error(`public URL answered ${pub.status}`);
    });
    await check("no client uploads into A's folder, not even owner A or the platform admin (ruling 1)", async () => {
      for (const db of [u.ownerA.db, u.adminA.db, u.platform.db, u.viewerA.db, u.memberA.db]) refused(await upload(db, `${A}/${load}/${randomUUID()}.pdf`));
      if ((await listed(svc, `${A}/${load}`)) !== 0) throw new Error("an object was written");
    });
    await check("no client signs an upload URL; one signed by the service key takes one upload of an allowed type", async () => {
      for (const db of [u.ownerA.db, u.platform.db, anon]) refused(await st(db).createSignedUploadUrl(`${A}/${load}/${randomUUID()}.pdf`));
      const path = `${A}/${load}/${randomUUID()}.pdf`;
      const signed = await st(svc).createSignedUploadUrl(path);
      if (signed.error) throw new Error(signed.error.message);
      const html = await fetch(signed.data.signedUrl, { method: "PUT", headers: { "content-type": "text/html" }, body: "<html></html>" });
      if (html.ok) throw new Error("an html upload was taken");
      const put = await fetch(signed.data.signedUrl, { method: "PUT", headers: { "content-type": "application/pdf" }, body: "%PDF-1.7\n% signed\n" });
      if (!put.ok) throw new Error(`signed upload answered ${put.status}`);
      made.push(path);
      const again = await fetch(signed.data.signedUrl, { method: "PUT", headers: { "content-type": "application/pdf" }, body: "%PDF-1.7\n% again\n" });
      if (again.ok) throw new Error("the signed URL overwrote the object");
      const info = await st(svc).info(path);
      if (info.error || info.data.contentType !== "application/pdf" || info.data.size !== 18) throw new Error(JSON.stringify(info.data ?? info.error));
    });
    await check("owner A, an editor of A, cannot upload into room B's folder", async () => {
      refused(await upload(u.ownerA.db, `${B}/${loadFx[B].load}/evil.pdf`));
      if (await exists(`${B}/${loadFx[B].load}/evil.pdf`)) throw new Error("object written");
    });
    await check("owner B cannot upload into room A's folder", async () => refused(await upload(u.ownerB.db, `${A}/${load}/evil.pdf`)));
    await check("a first folder that is not a room id is refused, not a server error", async () => {
      refused(await upload(u.ownerA.db, `not-a-uuid/${load}/x.pdf`));
      refused(await upload(u.ownerA.db, `${A.toUpperCase()}/${load}/x.pdf`));
      refused(await upload(u.ownerA.db, "loose.pdf"));
    });
    await check("path traversal is refused: ../ in front, and room B's editor writing ../ into A", async () => {
      refused(await upload(u.ownerA.db, `../${B}/${load}/x.pdf`));
      refused(await upload(u.ownerB.db, `${B}/../${A}/x/b.pdf`));
      refused(await upload(u.ownerB.db, `${B}/%2e%2e/${A}/x/c.pdf`));
      if ((await listed(svc, `${A}/x`)) !== 1) throw new Error("A's folder gained an object");
    });
    await check("owner A cannot overwrite, move or delete A's file (no update or delete policy)", async () => {
      const over = await st(u.ownerA.db).upload(seeded, pdf(), { contentType: "application/pdf", upsert: true });
      refused(over);
      refused(await st(u.ownerA.db).move(seeded, `${A}/x/moved.pdf`));
      const del = await st(u.ownerA.db).remove([seeded]);
      if (!del.error && del.data.length !== 0) throw new Error(`removed ${JSON.stringify(del.data)}`);
      if (!(await exists(seeded))) throw new Error("the file is gone");
    });
    await check("anon cannot upload", async () => refused(await upload(anon, `${A}/${load}/anon.pdf`)));
  } finally {
    if (made.length) await st(svc).remove(made);
  }
}
// ── end Phase 2 Task 1 ──

// ── Phase 1 Task 4: equipment assignments ───────────────────────────────────

let eqSeq = 0;
const eqMust = ({ data, error }, what) => {
  if (error) throw new Error(`${what}: ${error.code} ${error.message}`);
  return data;
};
/** Fixtures of the equipment cases: fresh unit and driver numbers on every call. */
const eqFixture = {
  truck: async (db, org) => eqMust(await db.from("trucks").insert({ organization_id: org, unit_number: `QA-EQT${++eqSeq}` }).select("id, unit_number").single(), "truck"),
  trailer: async (db, org) => eqMust(await db.from("trailers").insert({ organization_id: org, unit_number: `QA-EQR${++eqSeq}` }).select("id, unit_number").single(), "trailer"),
  driver: async (db, org) =>
    eqMust(
      await db.from("drivers").insert({ organization_id: org, driver_number: `QA-EQD${++eqSeq}`, first_name: "Eq", last_name: `Driver ${eqSeq}`, status: "active" }).select("id").single(),
      "driver",
    ),
};
const STABLE = ["asset_taken", "driver_inactive", "asset_archived", "not_found", "already_closed"];
const assignRpc = (db, org, driverId, type, assetId, takeOver = false) =>
  db.rpc("assign_equipment", { p_organization_id: org, p_driver_id: driverId, p_asset_type: type, p_asset_id: assetId, p_take_over: takeOver });
const releaseRpc = (db, org, assignmentId) => db.rpc("release_equipment", { p_organization_id: org, p_assignment_id: assignmentId });
// ── Trailer hooks (0054): a trailer hooks to a truck; hook_trailer returns the open hook's id ──
const hookRpc = (db, org, truckId, trailerId, takeOver = false) =>
  db.rpc("hook_trailer", { p_organization_id: org, p_truck_id: truckId, p_trailer_id: trailerId, p_take_over: takeOver });
/** 0057: the call carries what the person saw — the trailer's truck and the truck's trailer (null = none). */
const seenHookRpc = (db, org, truckId, trailerId, takeOver, seenTrailerTruck, seenTruckTrailer) =>
  db.rpc("hook_trailer", {
    p_organization_id: org,
    p_truck_id: truckId,
    p_trailer_id: trailerId,
    p_take_over: takeOver,
    p_seen: true,
    p_seen_trailer_truck: seenTrailerTruck,
    p_seen_truck_trailer: seenTruckTrailer,
  });
const unhookRpc = (db, org, hookId) => db.rpc("unhook_trailer", { p_organization_id: org, p_hook_id: hookId });
/** Open hooks of a truck or a trailer, read with the service key. */
const openHooksOf = async (svc, column, id) => eqMust(await svc.from("truck_trailer_hooks").select("id, truck_id, trailer_id").eq(column, id).is("ended_at", null), "open hooks");
/** Success, or one of the hook functions' stable refusals: nothing else may reach a caller. */
function hookOkOrStable(res) {
  if (!res.error) return;
  const { code, message } = res.error;
  const stable = (code === "P0001" && ["trailer_taken", "asset_archived", "hook_changed"].includes(message)) || (code === "P0002" && message === "not_found");
  if (!stable) throw new Error(`unexpected error ${code} ${message}`);
}
// ── end Trailer hooks ──

/** The refusal `code` with exactly `message` (the functions' stable codes travel in the message). */
function refusedWith(expect, res, code, message) {
  expect.denied(res, [code]);
  if (res.error.message !== message) throw new Error(`expected "${message}", got "${res.error.message}"`);
}
/** Success, or one of the stable codes: nothing else may reach a caller. */
function okOrStable(res) {
  if (!res.error) return;
  if (res.error.code !== "P0001" || !STABLE.includes(res.error.message)) throw new Error(`unexpected error ${res.error.code} ${res.error.message}`);
}

// Review Focus 2 and 3 of the brief: the RPCs, the guard, the automatic
// release, the rights (written with drivers:edit only; read with any of
// drivers|trucks|trailers view), the rooms. As owner A unless stated.
async function equipmentAssignmentsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, none } = ctx.expect;
  const T = "equipment_assignments";
  const db = u.ownerA.db;
  const read = async (id) => eqMust(await svc.from(T).select("*").eq("id", id).single(), "read assignment");
  const openOf = async (column, id) => eqMust(await svc.from(T).select("id, driver_id").eq(column, id).is("ended_at", null), "open rows");

  const [t1, t2, t3, t4, t6] = [await eqFixture.truck(db, A), await eqFixture.truck(db, A), await eqFixture.truck(db, A), await eqFixture.truck(db, A), await eqFixture.truck(db, A)];
  const r2 = await eqFixture.trailer(db, A);
  const drivers = [];
  for (let i = 0; i < 7; i++) drivers.push(await eqFixture.driver(db, A));
  const [D1, D2, D3, D4, D5, D6, D7] = drivers;

  // ── assign, idempotence, take-over, release ──
  const first = await assignRpc(db, A, D1.id, "truck", t1.id);
  await check("assign T1 → D1 returns an id", async () => {
    ok(first);
    if (typeof first.data !== "string") throw new Error(JSON.stringify(first.data));
  });
  await check("assign T1 → D1 again returns the same id", async () => {
    const again = await assignRpc(db, A, D1.id, "truck", t1.id);
    ok(again);
    if (again.data !== first.data) throw new Error(`${again.data} ≠ ${first.data}`);
    if ((await openOf("truck_id", t1.id)).length !== 1) throw new Error("more than one open row");
  });
  await check("assign T1 → D2 without take-over fails asset_taken", async () => {
    refusedWith(ctx.expect, await assignRpc(db, A, D2.id, "truck", t1.id), "P0001", "asset_taken");
    const open = await openOf("truck_id", t1.id);
    if (open.length !== 1 || open[0].driver_id !== D1.id) throw new Error(JSON.stringify(open));
  });
  const taken = await assignRpc(db, A, D2.id, "truck", t1.id, true);
  await check("with take-over D1's row has ended_at and D2's is open", async () => {
    ok(taken);
    if ((await read(first.data)).ended_at === null) throw new Error("D1's row still open");
    const open = await openOf("truck_id", t1.id);
    if (open.length !== 1 || open[0].id !== taken.data || open[0].driver_id !== D2.id) throw new Error(JSON.stringify(open));
  });
  await check("release_equipment closes D2's row; assigning T1 → D1 again makes a third row; the closed rows are unchanged", async () => {
    const before = await read(first.data);
    ok(await releaseRpc(db, A, taken.data));
    const releasedRow = await read(taken.data);
    if (releasedRow.ended_at === null) throw new Error("not closed");
    const third = await assignRpc(db, A, D1.id, "truck", t1.id);
    ok(third);
    if (third.data === first.data || third.data === taken.data) throw new Error("not a new row");
    const [a, b] = [await read(first.data), await read(taken.data)];
    if (a.ended_at !== before.ended_at || a.updated_at !== before.updated_at || b.ended_at !== releasedRow.ended_at || b.updated_at !== releasedRow.updated_at)
      throw new Error("a closed row changed");
  });
  await check("releasing a closed row again is not_found", async () => refusedWith(ctx.expect, await releaseRpc(db, A, taken.data), "P0001", "not_found"));

  // ── append-only for clients ──
  await check("direct update setting ended_at = null on a closed row: already_closed, row unchanged", async () => {
    const before = await read(first.data);
    refusedWith(ctx.expect, await db.from(T).update({ ended_at: null }).eq("id", first.data), "P0001", "already_closed");
    if ((await read(first.data)).ended_at !== before.ended_at) throw new Error("row changed");
  });
  await check("direct update moving the end of a closed row: already_closed", async () => {
    const before = await read(first.data);
    refusedWith(ctx.expect, await db.from(T).update({ ended_at: new Date().toISOString() }).eq("id", first.data), "P0001", "already_closed");
    if ((await read(first.data)).ended_at !== before.ended_at) throw new Error("row changed");
  });
  await check("direct update of started_at: no column grant (42501), row unchanged", async () => {
    const before = await read(first.data);
    denied(await db.from(T).update({ started_at: "2020-01-01T00:00:00Z" }).eq("id", first.data));
    if ((await read(first.data)).started_at !== before.started_at) throw new Error("row changed");
  });
  await check("direct delete: no grant (42501), row still there", async () => {
    denied(await db.from(T).delete().eq("id", first.data));
    await read(first.data);
  });
  // Fix round 1: the database, not the client, decides when a row closes. Whatever end a
  // client sends (near or far, past or future) is replaced by the database's clock, so the
  // next period of the unit and of the driver's asset type never overlaps the closed one.
  const historyOverlap = async (filters) => {
    let q = svc.from(T).select("started_at, ended_at").eq("organization_id", A);
    for (const [c, v] of Object.entries(filters)) q = q.eq(c, v);
    const h = eqMust(await q.order("started_at").order("id"), "history");
    for (let k = 0; k + 1 < h.length; k++) {
      if (h[k].ended_at === null || new Date(h[k].ended_at) > new Date(h[k + 1].started_at)) return JSON.stringify(h);
    }
    return null;
  };
  for (const [label, sent] of [
    ["4 minutes in the future", () => new Date(Date.now() + 240_000).toISOString()],
    ["4 minutes in the past", () => new Date(Date.now() - 240_000).toISOString()],
    ["far in the past (2020)", () => "2020-01-01T00:00:00Z"],
    ["an hour in the future", () => new Date(Date.now() + 3_600_000).toISOString()],
  ]) {
    await check(`a direct close sent ${label} stores the database's time; the unit's and the driver's next periods do not overlap`, async () => {
      const [da, dn] = [await eqFixture.driver(db, A), await eqFixture.driver(db, A)];
      const [ta, tn] = [await eqFixture.truck(db, A), await eqFixture.truck(db, A)];
      const row = eqMust(await assignRpc(db, A, da.id, "truck", ta.id), "assign");
      ctx.expect.count(await db.from(T).update({ ended_at: sent() }, { count: "exact" }).eq("id", row).eq("organization_id", A), 1);
      const closed = await read(row);
      const end = new Date(closed.ended_at).getTime();
      if (closed.ended_at === null || Math.abs(end - Date.now()) > 5000 || end < new Date(closed.started_at).getTime())
        throw new Error(`stored ${closed.ended_at} (started ${closed.started_at})`);
      eqMust(await assignRpc(db, A, dn.id, "truck", ta.id), "next driver of the unit");
      eqMust(await assignRpc(db, A, da.id, "truck", tn.id), "next truck of the driver");
      const unit = await historyOverlap({ truck_id: ta.id });
      if (unit) throw new Error(`the unit's history overlaps: ${unit}`);
      const driverType = await historyOverlap({ driver_id: da.id, asset_type: "truck" });
      if (driverType) throw new Error(`the driver's truck history overlaps: ${driverType}`);
    });
  }
  await check("an update of an already archived unit closes nothing (transition-only release)", async () => {
    const d = await eqFixture.driver(db, A);
    const t = await eqFixture.truck(db, A);
    eqMust(await db.from("trucks").update({ archived_at: new Date().toISOString() }).eq("id", t.id).eq("organization_id", A).select("id").single(), "archive");
    // Only the service key can leave an open row on an archived unit (the guard and the RPC refuse it).
    const row = eqMust(await svc.from(T).insert({ organization_id: A, driver_id: d.id, asset_type: "truck", truck_id: t.id }).select("id").single(), "service row").id;
    eqMust(await db.from("trucks").update({ notes: "touched while archived" }).eq("id", t.id).eq("organization_id", A).select("id").single(), "touch");
    if ((await read(row)).ended_at !== null) throw new Error("closed by an update that archived nothing");
    eqMust(await svc.from(T).update({ ended_at: new Date().toISOString() }).eq("id", row).select("id"), "tidy");
  });
  await check("an update of an already terminated driver closes nothing (transition-only release)", async () => {
    const d = await eqFixture.driver(db, A);
    const t = await eqFixture.truck(db, A);
    eqMust(await db.from("drivers").update({ status: "terminated", terminated_on: "2026-11-14" }).eq("id", d.id).eq("organization_id", A).select("id").single(), "terminate");
    const row = eqMust(await svc.from(T).insert({ organization_id: A, driver_id: d.id, asset_type: "truck", truck_id: t.id }).select("id").single(), "service row").id;
    eqMust(await db.from("drivers").update({ notes: "touched while terminated" }).eq("id", d.id).eq("organization_id", A).select("id").single(), "touch");
    if ((await read(row)).ended_at !== null) throw new Error("closed by an update that terminated nobody");
    eqMust(await svc.from(T).update({ ended_at: new Date().toISOString() }).eq("id", row).select("id"), "tidy");
  });
  await check("a direct insert naming started_at fails 42501", async () =>
    denied(await db.from(T).insert({ organization_id: A, driver_id: D6.id, asset_type: "truck", truck_id: t6.id, started_at: "2020-01-01T00:00:00Z" })));
  await check("a direct insert without it stores started_at within 5 s of now and created_by = the caller", async () => {
    const res = await db.from(T).insert({ organization_id: A, driver_id: D6.id, asset_type: "truck", truck_id: t6.id }).select("id").single();
    ok(res);
    const r = await read(res.data.id);
    if (Math.abs(new Date(r.started_at).getTime() - Date.now()) > 5000 || r.created_by !== u.ownerA.id || r.ended_at !== null) throw new Error(JSON.stringify(r));
  });
  await check("a direct insert of a second open row for a held truck fails 23505", async () =>
    denied(await db.from(T).insert({ organization_id: A, driver_id: D7.id, asset_type: "truck", truck_id: t6.id }), ["23505"]));
  await check("a direct insert whose type does not match the id is refused (23514)", async () =>
    denied(await db.from(T).insert({ organization_id: A, driver_id: D7.id, asset_type: "trailer", truck_id: t6.id }), ["23514"]));

  // ── concurrency: two assigns of the same unit ──
  await check("two concurrent assigns of T3 (to D3 and D4, no take-over): exactly one succeeds, one open row", async () => {
    const res = await Promise.all([assignRpc(db, A, D3.id, "truck", t3.id), assignRpc(db, A, D4.id, "truck", t3.id)]);
    res.forEach(okOrStable);
    const okCount = res.filter((r) => !r.error).length;
    if (okCount !== 1) throw new Error(`${okCount} succeeded: ${res.map((r) => r.error?.message ?? "ok").join(", ")}`);
    if (res.find((r) => r.error).error.message !== "asset_taken") throw new Error("the loser did not get asset_taken");
    if ((await openOf("truck_id", t3.id)).length !== 1) throw new Error("not exactly one open row");
  });

  // ── driver exit ──
  // 0054: the trailer hangs on the truck, not on the driver, so a driver's exit leaves it hooked.
  await check("D2 holds T2 and T2 pulls R2; terminating D2 closes D2's row and R2 stays on T2; assigning T2 → D2 then fails driver_inactive", async () => {
    ok(await assignRpc(db, A, D2.id, "truck", t2.id));
    ok(await hookRpc(db, A, t2.id, r2.id));
    eqMust(await db.from("drivers").update({ status: "terminated", terminated_on: "2026-11-14" }).eq("id", D2.id).eq("organization_id", A).select("id").single(), "terminate D2");
    if ((await openOf("driver_id", D2.id)).length !== 0) throw new Error("D2 still holds equipment");
    const hooks = await openHooksOf(svc, "trailer_id", r2.id);
    if (hooks.length !== 1 || hooks[0].truck_id !== t2.id) throw new Error(`the hook did not stay: ${JSON.stringify(hooks)}`);
    refusedWith(ctx.expect, await assignRpc(db, A, D2.id, "truck", t2.id), "P0001", "driver_inactive");
  });
  await check("a direct insert for a terminated driver fails driver_inactive", async () =>
    refusedWith(ctx.expect, await db.from(T).insert({ organization_id: A, driver_id: D2.id, asset_type: "truck", truck_id: t2.id }), "P0001", "driver_inactive"));
  await check("archiving a driver closes the driver's rows", async () => {
    const d = await eqFixture.driver(db, A);
    const t = await eqFixture.truck(db, A);
    ok(await assignRpc(db, A, d.id, "truck", t.id));
    eqMust(await db.from("drivers").update({ archived_at: new Date().toISOString() }).eq("id", d.id).eq("organization_id", A).select("id").single(), "archive driver");
    if ((await openOf("driver_id", d.id)).length !== 0) throw new Error("still open");
  });

  // ── unit archive ──
  await check("D5 holds T4; archiving T4 closes the row; assigning T4 → D5 then fails asset_archived", async () => {
    const res = await assignRpc(db, A, D5.id, "truck", t4.id);
    ok(res);
    eqMust(await db.from("trucks").update({ archived_at: new Date().toISOString() }).eq("id", t4.id).eq("organization_id", A).select("id").single(), "archive T4");
    if ((await read(res.data)).ended_at === null) throw new Error("still open");
    refusedWith(ctx.expect, await assignRpc(db, A, D5.id, "truck", t4.id), "P0001", "asset_archived");
  });
  await check("archiving a hooked trailer, or the truck pulling one, ends the hook (0054)", async () => {
    for (const archived of ["trailers", "trucks"]) {
      const t = await eqFixture.truck(db, A);
      const r = await eqFixture.trailer(db, A);
      const res = await hookRpc(db, A, t.id, r.id);
      ok(res);
      const id = archived === "trailers" ? r.id : t.id;
      eqMust(await db.from(archived).update({ archived_at: new Date().toISOString() }).eq("id", id).eq("organization_id", A).select("id").single(), `archive ${archived}`);
      if (eqMust(await svc.from("truck_trailer_hooks").select("ended_at").eq("id", res.data).single(), "hook").ended_at === null) throw new Error(`still open after archiving the ${archived}`);
    }
  });
  await check("an unknown asset type is invalid_input (22023); a trailer is trailer_hooks_to_truck (22023, 0054); an unknown driver or unit is not_found", async () => {
    refusedWith(ctx.expect, await assignRpc(db, A, D5.id, "tractor", t1.id), "22023", "invalid_input");
    refusedWith(ctx.expect, await assignRpc(db, A, crypto.randomUUID(), "truck", t1.id), "P0001", "not_found");
    refusedWith(ctx.expect, await assignRpc(db, A, D5.id, "truck", crypto.randomUUID()), "P0001", "not_found");
    refusedWith(ctx.expect, await assignRpc(db, A, D5.id, "trailer", r2.id), "22023", "trailer_hooks_to_truck");
  });

  // ── rights ──
  await check("viewer A reads rows; assign and release fail forbidden (42501)", async () => {
    rows(await u.viewerA.db.from(T).select("id").eq("organization_id", A).eq("id", first.data), 1);
    refusedWith(ctx.expect, await assignRpc(u.viewerA.db, A, D5.id, "truck", t1.id, true), "42501", "forbidden");
    const open = (await openOf("truck_id", t1.id))[0];
    refusedWith(ctx.expect, await releaseRpc(u.viewerA.db, A, open.id), "42501", "forbidden");
    if ((await read(open.id)).ended_at !== null) throw new Error("closed by the viewer");
  });
  await check("viewer A cannot close a row directly (0 rows)", async () => {
    const open = (await openOf("truck_id", t1.id))[0];
    const res = await u.viewerA.db.from(T).update({ ended_at: new Date().toISOString() }, { count: "exact" }).eq("id", open.id);
    ctx.expect.count(res, 0);
  });
  const setMember = async (access) => eqMust(await svc.from("organization_members").update({ module_access: access }).eq("organization_id", A).eq("user_id", u.memberA.id).select("id"), "member access");
  try {
    await check("member A with { trucks: view } reads truck rows (not trailer rows) and cannot assign", async () => {
      await setMember({ trucks: "view" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A).eq("id", first.data), 1);
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A).eq("asset_type", "trailer"), 0);
      refusedWith(ctx.expect, await assignRpc(u.memberA.db, A, D5.id, "truck", t1.id, true), "42501", "forbidden");
    });
    await check("member A with { trucks: view } gets the driver's name and the unit through the labels", async () => {
      const res = await u.memberA.db.rpc("equipment_assignment_labels", { p_organization_id: A, p_assignment_ids: [first.data] });
      ok(res);
      if (res.data.length !== 1 || !res.data[0].driver_name?.startsWith("Eq Driver") || res.data[0].unit_number !== t1.unit_number) throw new Error(JSON.stringify(res.data));
    });
    await check("member A with { drivers: edit } only: the unit is invisible, assign is not_found", async () => {
      await setMember({ drivers: "edit" });
      refusedWith(ctx.expect, await assignRpc(u.memberA.db, A, D5.id, "truck", t1.id, true), "P0001", "not_found");
    });
    await check("member A with { drivers: view }: driver_list keeps the row with empty truck cells; labels give no unit", async () => {
      await setMember({ drivers: "view" });
      const r = await u.memberA.db.from("driver_list").select("id, truck_id, truck_unit, truck_since").eq("organization_id", A).eq("id", D1.id).single();
      ok(r);
      if (r.data.truck_id !== null || r.data.truck_unit !== null || r.data.truck_since !== null) throw new Error(JSON.stringify(r.data));
      const owner = await db.from("driver_list").select("truck_id, truck_unit, truck_since").eq("organization_id", A).eq("id", D1.id).single();
      ok(owner);
      if (owner.data.truck_id !== t1.id || owner.data.truck_unit !== t1.unit_number || owner.data.truck_since === null) throw new Error(JSON.stringify(owner.data));
      const res = await u.memberA.db.rpc("equipment_assignment_labels", { p_organization_id: A, p_assignment_ids: [first.data] });
      ok(res);
      if (res.data.length !== 1 || res.data[0].unit_number !== null || !res.data[0].driver_name) throw new Error(JSON.stringify(res.data));
    });
    await check("member A with { drivers: edit, trucks: view } assigns successfully", async () => {
      await setMember({ drivers: "edit", trucks: "view" });
      const t = await eqFixture.truck(db, A);
      const res = await assignRpc(u.memberA.db, A, D7.id, "truck", t.id);
      ok(res);
      if ((await read(res.data)).created_by !== u.memberA.id) throw new Error("created_by is not the member");
    });
    await check("member A without modules reads nothing and gets no labels", async () => {
      await setMember({});
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
      const res = await u.memberA.db.rpc("equipment_assignment_labels", { p_organization_id: A, p_assignment_ids: [first.data] });
      ok(res);
      if (res.data.length !== 0) throw new Error(JSON.stringify(res.data));
    });
  } finally {
    await setMember({});
  }

  // ── rooms ──
  const tB = await eqFixture.truck(u.ownerB.db, B);
  const dB = await eqFixture.driver(u.ownerB.db, B);
  await check("owner B cannot assign A's truck (forbidden in room A, not_found from room B)", async () => {
    refusedWith(ctx.expect, await assignRpc(u.ownerB.db, A, D5.id, "truck", t1.id, true), "42501", "forbidden");
    refusedWith(ctx.expect, await assignRpc(u.ownerB.db, B, dB.id, "truck", t1.id, true), "P0001", "not_found");
    refusedWith(ctx.expect, await assignRpc(u.ownerB.db, B, D5.id, "truck", tB.id), "P0001", "not_found");
  });
  await check("A cannot assign B's truck to A's driver", async () => {
    refusedWith(ctx.expect, await assignRpc(db, A, D5.id, "truck", tB.id), "P0001", "not_found");
    refusedWith(ctx.expect, await assignRpc(db, B, dB.id, "truck", tB.id), "42501", "forbidden");
  });
  await check("even the service key cannot store a row pointing at another room's truck (23503)", async () =>
    denied(await svc.from(T).insert({ organization_id: A, driver_id: D5.id, asset_type: "truck", truck_id: tB.id }), ["23503"]));
  await check("owner B reads 0 rows of A; anon reads nothing and cannot call the functions", async () => {
    rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0);
    none(await anon.from(T).select("id"));
    denied(await anon.rpc("assign_equipment", { p_organization_id: A, p_driver_id: D5.id, p_asset_type: "truck", p_asset_id: t1.id }));
    denied(await anon.rpc("release_equipment", { p_organization_id: A, p_assignment_id: first.data }));
    denied(await anon.rpc("equipment_assignment_labels", { p_organization_id: A, p_assignment_ids: [first.data] }));
  });
  await check("owner B gets no labels of A's rows", async () => {
    const res = await u.ownerB.db.rpc("equipment_assignment_labels", { p_organization_id: A, p_assignment_ids: [first.data] });
    ok(res);
    if (res.data.length !== 0) throw new Error(JSON.stringify(res.data));
  });
}

// Ruling 8: races. Each runs a few rounds on fresh fixtures (both orders get a
// chance); after each, the three open-row rules hold and every error is a
// stable code. Outcomes are tallied in the check's label output on failure.
async function equipmentConcurrencyCase(ctx) {
  const { svc, A, u, check } = ctx;
  const db = u.ownerA.db;
  const T = "equipment_assignments";
  const ROUNDS = 4;
  const openOf = async (column, id) => eqMust(await svc.from(T).select("id, driver_id, truck_id, trailer_id").eq(column, id).is("ended_at", null), "open rows");
  /** The three open-row rules over the room's open rows. */
  const rulesHold = async () => {
    const open = eqMust(await svc.from(T).select("driver_id, asset_type, truck_id, trailer_id").eq("organization_id", A).is("ended_at", null), "open rows");
    const seen = new Set();
    for (const r of open) {
      for (const key of [`d:${r.driver_id}:${r.asset_type}`, r.truck_id ? `t:${r.truck_id}` : null, r.trailer_id ? `r:${r.trailer_id}` : null]) {
        if (!key) continue;
        if (seen.has(key)) throw new Error(`two open rows for ${key}`);
        seen.add(key);
      }
    }
  };
  const tally = (res) => res.map((r) => r.error?.message ?? "ok").join("+");
  /** 0054: at most one open hook per truck and per trailer in the room. */
  const hookRulesHold = async () => {
    const open = eqMust(await svc.from("truck_trailer_hooks").select("truck_id, trailer_id").eq("organization_id", A).is("ended_at", null), "open hooks");
    const seen = new Set();
    for (const h of open) {
      for (const key of [`t:${h.truck_id}`, `r:${h.trailer_id}`]) {
        if (seen.has(key)) throw new Error(`two open hooks for ${key}`);
        seen.add(key);
      }
    }
  };

  await check("two concurrent assigns of two trucks to one driver: both succeed in turn, one open truck row, the other closed", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const d = await eqFixture.driver(db, A);
      const [ta, tb] = [await eqFixture.truck(db, A), await eqFixture.truck(db, A)];
      const res = await Promise.all([assignRpc(db, A, d.id, "truck", ta.id), assignRpc(db, A, d.id, "truck", tb.id)]);
      res.forEach(okOrStable);
      if (res.some((r) => r.error)) throw new Error(`round ${i}: ${tally(res)}`);
      const open = await openOf("driver_id", d.id);
      if (open.length !== 1) throw new Error(`round ${i}: ${open.length} open rows`);
      await rulesHold();
    }
  });
  await check("an assign racing a release of the driver's row: the row ends closed, the driver holds only the new unit", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const d = await eqFixture.driver(db, A);
      const [ta, tb] = [await eqFixture.truck(db, A), await eqFixture.truck(db, A)];
      const held = eqMust(await assignRpc(db, A, d.id, "truck", ta.id), "assign");
      const res = await Promise.all([releaseRpc(db, A, held), assignRpc(db, A, d.id, "truck", tb.id)]);
      res.forEach(okOrStable);
      if (res[1].error) throw new Error(`round ${i}: the assign failed: ${tally(res)}`);
      const open = await openOf("driver_id", d.id);
      if (open.length !== 1 || open[0].truck_id !== tb.id) throw new Error(`round ${i}: ${JSON.stringify(open)}`);
      await rulesHold();
    }
  });
  await check("a take-over racing a release of the holder's row: one open row for the unit, the new driver's", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [d1, d2] = [await eqFixture.driver(db, A), await eqFixture.driver(db, A)];
      const t = await eqFixture.truck(db, A);
      const held = eqMust(await assignRpc(db, A, d1.id, "truck", t.id), "assign");
      const res = await Promise.all([releaseRpc(db, A, held), assignRpc(db, A, d2.id, "truck", t.id, true)]);
      res.forEach(okOrStable);
      if (res[1].error) throw new Error(`round ${i}: the take-over failed: ${tally(res)}`);
      const open = await openOf("truck_id", t.id);
      if (open.length !== 1 || open[0].driver_id !== d2.id) throw new Error(`round ${i}: ${JSON.stringify(open)}`);
      await rulesHold();
    }
  });
  await check("an assign racing the driver's termination: the driver ends with no open row; the assign succeeds or gets driver_inactive", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const d = await eqFixture.driver(db, A);
      const t = await eqFixture.truck(db, A);
      const [res, term] = await Promise.all([
        assignRpc(db, A, d.id, "truck", t.id),
        db.from("drivers").update({ status: "terminated", terminated_on: "2026-11-14" }).eq("id", d.id).eq("organization_id", A).select("id"),
      ]);
      okOrStable(res);
      if (res.error && res.error.message !== "driver_inactive") throw new Error(`round ${i}: ${res.error.message}`);
      eqMust(term, "terminate");
      if ((await openOf("driver_id", d.id)).length !== 0) throw new Error(`round ${i}: the terminated driver holds a unit`);
      await rulesHold();
    }
  });
  await check("an assign racing the unit's archive: the unit ends with no open row; the assign succeeds or gets asset_archived", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const d = await eqFixture.driver(db, A);
      const t = await eqFixture.truck(db, A);
      const [res, arch] = await Promise.all([
        assignRpc(db, A, d.id, "truck", t.id),
        db.from("trucks").update({ archived_at: new Date().toISOString() }).eq("id", t.id).eq("organization_id", A).select("id"),
      ]);
      okOrStable(res);
      if (res.error && res.error.message !== "asset_archived") throw new Error(`round ${i}: ${res.error.message}`);
      eqMust(arch, "archive");
      if ((await openOf("truck_id", t.id)).length !== 0) throw new Error(`round ${i}: the archived unit is held`);
      await rulesHold();
    }
  });
  // 0054: a trailer moves between trucks through hook_trailer's take-over.
  await check("a hook take-over racing another take-over: both succeed in turn, exactly one open hook (the later truck's), the first one ended", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [t0, t1, t2] = [await eqFixture.truck(db, A), await eqFixture.truck(db, A), await eqFixture.truck(db, A)];
      const r = await eqFixture.trailer(db, A);
      const held = eqMust(await hookRpc(db, A, t0.id, r.id), "hook");
      const res = await Promise.all([hookRpc(db, A, t1.id, r.id, true), hookRpc(db, A, t2.id, r.id, true)]);
      res.forEach(hookOkOrStable);
      if (res.some((x) => x.error)) throw new Error(`round ${i}: ${tally(res)}`);
      const open = await openHooksOf(svc, "trailer_id", r.id);
      if (open.length !== 1 || ![t1.id, t2.id].includes(open[0].truck_id)) throw new Error(`round ${i}: ${JSON.stringify(open)}`);
      if (eqMust(await svc.from("truck_trailer_hooks").select("ended_at").eq("id", held).single(), "first hook").ended_at === null) throw new Error("first hook still open");
      // The trailer's history does not overlap: each hook ends no later than the next one starts.
      const history = eqMust(await svc.from("truck_trailer_hooks").select("started_at, ended_at").eq("trailer_id", r.id).order("started_at").order("id"), "history");
      for (let k = 0; k + 1 < history.length; k++) {
        if (history[k].ended_at === null || new Date(history[k].ended_at) > new Date(history[k + 1].started_at)) throw new Error(`round ${i}: overlap ${JSON.stringify(history)}`);
      }
      await hookRulesHold();
    }
  });
  // 0057: a hook made on what the person saw is refused when it is no longer so.
  await check("a hook on stale data is refused with hook_changed and changes nothing; on current data it goes through", async () => {
    const [t1, t2] = [await eqFixture.truck(db, A), await eqFixture.truck(db, A)];
    const [x, y] = [await eqFixture.trailer(db, A), await eqFixture.trailer(db, A)];
    const held = eqMust(await hookRpc(db, A, t1.id, x.id), "hook X to 1");
    // Race 1: seen X free, it is on truck 1 now; a take-over to truck 2 must not take it.
    refusedWith(ctx.expect, await seenHookRpc(db, A, t2.id, x.id, true, null, null), "P0001", "hook_changed");
    // Race 2: seen truck 1 empty, X is on it now; hooking Y there must not unhook X.
    refusedWith(ctx.expect, await seenHookRpc(db, A, t1.id, y.id, false, null, null), "P0001", "hook_changed");
    const open = await openHooksOf(svc, "trailer_id", x.id);
    if (open.length !== 1 || open[0].id !== held || (await openHooksOf(svc, "trailer_id", y.id)).length !== 0) throw new Error(`changed: ${JSON.stringify(open)}`);
    // As it is: Y replaces X on truck 1, then truck 2 takes Y from truck 1.
    eqMust(await seenHookRpc(db, A, t1.id, y.id, false, null, x.id), "hook Y seen right");
    eqMust(await seenHookRpc(db, A, t2.id, y.id, true, t1.id, null), "take Y seen right");
    const y2 = await openHooksOf(svc, "trailer_id", y.id);
    if (y2.length !== 1 || y2[0].truck_id !== t2.id || (await openHooksOf(svc, "trailer_id", x.id)).length !== 0) throw new Error(`after: ${JSON.stringify(y2)}`);
    await hookRulesHold();
  });
  await check("a take-over seen on a free trailer racing a plain hook of it: never takes it from the other truck", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [t1, t2] = [await eqFixture.truck(db, A), await eqFixture.truck(db, A)];
      const r = await eqFixture.trailer(db, A);
      const [plain, seen] = await Promise.all([hookRpc(db, A, t1.id, r.id), seenHookRpc(db, A, t2.id, r.id, true, null, null)]);
      hookOkOrStable(plain);
      hookOkOrStable(seen);
      const open = await openHooksOf(svc, "trailer_id", r.id);
      if (open.length !== 1) throw new Error(`round ${i}: ${JSON.stringify(open)}`);
      // The plain hook first: the seen take-over is refused. The seen one first: the plain one finds it taken.
      const ok = (!plain.error && seen.error?.message === "hook_changed" && open[0].truck_id === t1.id) || (!seen.error && plain.error?.message === "trailer_taken" && open[0].truck_id === t2.id);
      if (!ok) throw new Error(`round ${i}: ${tally([plain, seen])} open on ${open[0].truck_id === t1.id ? "1" : "2"}`);
      await hookRulesHold();
    }
  });
  await check("a driver exit racing an archive of the driver's truck and a take-over of the truck's trailer: nothing open on them, the trailer on the other truck, no deadlock", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const d = await eqFixture.driver(db, A);
      const [t, other, r] = [await eqFixture.truck(db, A), await eqFixture.truck(db, A), await eqFixture.trailer(db, A)];
      eqMust(await assignRpc(db, A, d.id, "truck", t.id), "assign truck");
      eqMust(await hookRpc(db, A, t.id, r.id), "hook trailer");
      const [exit, arch, take] = await Promise.all([
        db.from("drivers").update({ status: "terminated", terminated_on: "2026-11-14" }).eq("id", d.id).eq("organization_id", A).select("id"),
        db.from("trucks").update({ archived_at: new Date().toISOString() }).eq("id", t.id).eq("organization_id", A).select("id"),
        hookRpc(db, A, other.id, r.id, true),
      ]);
      eqMust(exit, "terminate");
      eqMust(arch, "archive");
      hookOkOrStable(take);
      if (take.error) throw new Error(`round ${i}: take-over ${take.error.message}`);
      if ((await openOf("driver_id", d.id)).length !== 0 || (await openOf("truck_id", t.id)).length !== 0) throw new Error(`round ${i}: rows left open`);
      const hooks = await openHooksOf(svc, "trailer_id", r.id);
      if ((await openHooksOf(svc, "truck_id", t.id)).length !== 0 || hooks.length !== 1 || hooks[0].truck_id !== other.id) throw new Error(`round ${i}: hooks ${JSON.stringify(hooks)}`);
      await rulesHold();
      await hookRulesHold();
    }
  });
}

// Ruling 2: the functions act only inside the room they are given, and the
// screens' reads are bound to the active room. One member with drivers:edit
// and trucks:view in A and B.
async function equipmentRoomScopeCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { ok } = ctx.expect;
  const { createClient } = await import("@supabase/supabase-js");
  const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const email = `qa-rls-tworooms-equipment-${crypto.randomUUID()}@example.test`;
  const password = `qa-rls-${crypto.randomUUID()}`;
  const T = "equipment_assignments";
  const user = eqMust(await svc.auth.admin.createUser({ email, password, email_confirm: true }), "create two-room user").user;
  try {
    eqMust(
      await svc.from("organization_members").insert([
        { organization_id: A, user_id: user.id, module_access: { drivers: "edit", trucks: "view" } },
        { organization_id: B, user_id: user.id, module_access: { drivers: "edit", trucks: "view" } },
      ]),
      "memberships",
    );
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, opts);
    eqMust(await db.auth.signInWithPassword({ email, password }), "sign in two-room user");
    const [dA, tA] = [await eqFixture.driver(u.ownerA.db, A), await eqFixture.truck(u.ownerA.db, A)];
    const [dB, tB] = [await eqFixture.driver(u.ownerB.db, B), await eqFixture.truck(u.ownerB.db, B)];
    const rowA = eqMust(await assignRpc(db, A, dA.id, "truck", tA.id), "assign in A");
    const rowB = eqMust(await assignRpc(db, B, dB.id, "truck", tB.id), "assign in B (the member may, acting in B)");

    await check("acting in room A, the two-room member cannot assign B's truck (to A's or B's driver)", async () => {
      refusedWith(ctx.expect, await assignRpc(db, A, dA.id, "truck", tB.id, true), "P0001", "not_found");
      refusedWith(ctx.expect, await assignRpc(db, A, dB.id, "truck", tB.id, true), "P0001", "not_found");
      refusedWith(ctx.expect, await assignRpc(db, A, dB.id, "truck", tA.id, true), "P0001", "not_found");
    });
    await check("acting in room A, the two-room member cannot release B's assignment; it stays open", async () => {
      refusedWith(ctx.expect, await releaseRpc(db, A, rowB), "P0001", "not_found");
      if (eqMust(await svc.from(T).select("ended_at").eq("id", rowB).single(), "row B").ended_at !== null) throw new Error("closed");
    });
    await check("without the room filter the member sees both rooms' rows (why the reads bind it)", async () => {
      const r = await db.from(T).select("id").in("id", [rowA, rowB]);
      ok(r);
      if (r.data.length !== 2) throw new Error(`expected 2, got ${r.data.length}`);
    });
    // listAssignments({ truckId }) and listAssignableAssets() of src/lib/equipment/queries.ts, bound to room A.
    await check("A's lists show nothing of B: history by B's truck or driver, the open rows, the assignable trucks, the labels", async () => {
      for (const [column, id] of [["truck_id", tB.id], ["driver_id", dB.id]]) {
        const r = await db.from(T).select("id").eq("organization_id", A).eq(column, id).order("started_at", { ascending: false }).order("id", { ascending: false }).limit(20);
        ok(r);
        if (r.data.length !== 0) throw new Error(`${column}: ${JSON.stringify(r.data)}`);
      }
      const open = await db.from(T).select("id").eq("organization_id", A).eq("asset_type", "truck").is("ended_at", null).order("id").range(0, 499);
      ok(open);
      if (open.data.some((x) => x.id === rowB)) throw new Error("B's open row in A's list");
      const units = await db.from("trucks").select("id").eq("organization_id", A).is("archived_at", null).order("unit_number").order("id").range(0, 499);
      ok(units);
      if (units.data.some((x) => x.id === tB.id)) throw new Error("B's truck in A's picker");
      const labels = await db.rpc("equipment_assignment_labels", { p_organization_id: A, p_assignment_ids: [rowA, rowB] });
      ok(labels);
      if (labels.data.length !== 1 || labels.data[0].assignment_id !== rowA) throw new Error(JSON.stringify(labels.data));
    });
    await check("driver_list bound to A shows A's truck on A's driver and nothing of B", async () => {
      const r = await db.from("driver_list").select("id, truck_id").eq("organization_id", A).in("id", [dA.id, dB.id]);
      ok(r);
      if (r.data.length !== 1 || r.data[0].truck_id !== tA.id) throw new Error(JSON.stringify(r.data));
    });
  } finally {
    await svc.from("organization_members").delete().eq("user_id", user.id);
    await svc.auth.admin.deleteUser(user.id);
  }
}
// Fix round 2: periods never overlap, declaratively (exclusion constraints on
// tstzrange(started_at, ended_at)), for every role and in any writer order.
// Written with the service key and explicit dates: the guard does not apply to
// the service role by design, the constraints do.
async function equipmentPeriodConstraintsCase(ctx) {
  const { svc, A, check } = ctx;
  const { ok, denied } = ctx.expect;
  const T = "equipment_assignments";
  const at = (d) => `2025-${d}T12:00:00Z`;
  const row = (driver, type, unit, from, to) => ({
    organization_id: A,
    driver_id: driver.id,
    asset_type: type,
    truck_id: type === "truck" ? unit.id : null,
    trailer_id: type === "trailer" ? unit.id : null,
    started_at: at(from),
    ended_at: to === null ? null : at(to),
  });
  const insert = (r) => svc.from(T).insert(r).select("id").single();
  const overlap = (res, constraint) => {
    denied(res, ["23P01"]);
    if (!res.error.message.includes(`"${constraint}"`)) throw new Error(`expected ${constraint}, got ${res.error.message}`);
  };
  const driver = () => eqFixture.driver(svc, A);

  await check("two closed periods of one truck that overlap: 23P01 on equipment_assignments_truck_period_excl", async () => {
    const t = await eqFixture.truck(svc, A);
    ok(await insert(row(await driver(), "truck", t, "01-01", "01-10")));
    overlap(await insert(row(await driver(), "truck", t, "01-05", "01-15")), "equipment_assignments_truck_period_excl");
  });
  await check("adjacent periods of one truck (one ends when the next starts) are accepted", async () => {
    const t = await eqFixture.truck(svc, A);
    ok(await insert(row(await driver(), "truck", t, "01-01", "01-10")));
    ok(await insert(row(await driver(), "truck", t, "01-10", "01-20")));
  });
  await check("a zero-length period inside another period of the truck is accepted (it is empty)", async () => {
    const t = await eqFixture.truck(svc, A);
    ok(await insert(row(await driver(), "truck", t, "01-01", "01-10")));
    ok(await insert(row(await driver(), "truck", t, "01-05", "01-05")));
  });
  await check("an open row of a truck and a closed row that overlaps it: 23P01", async () => {
    const t = await eqFixture.truck(svc, A);
    ok(await insert(row(await driver(), "truck", t, "02-01", null)));
    overlap(await insert(row(await driver(), "truck", t, "01-25", "02-05")), "equipment_assignments_truck_period_excl");
  });
  // 0054: no trailer row is open any more; the check comes before the exclusion, so an open
  // trailer row is 23514 on equipment_assignments_trailer_closed even where it would overlap.
  await check("two overlapping periods of one trailer: 23P01 on equipment_assignments_trailer_period_excl; an open trailer row: 23514 on equipment_assignments_trailer_closed (0054)", async () => {
    const r = await eqFixture.trailer(svc, A);
    const openRefused = (res) => {
      denied(res, ["23514"]);
      if (!res.error.message.includes('"equipment_assignments_trailer_closed"')) throw new Error(`expected equipment_assignments_trailer_closed, got ${res.error.message}`);
    };
    ok(await insert(row(await driver(), "trailer", r, "03-01", "03-10")));
    overlap(await insert(row(await driver(), "trailer", r, "03-09", "03-12")), "equipment_assignments_trailer_period_excl");
    openRefused(await insert(row(await driver(), "trailer", r, "03-02", null)));
    openRefused(await insert(row(await driver(), "trailer", r, "03-10", null)));
    ok(await insert(row(await driver(), "trailer", r, "03-10", "03-20")));
  });
  await check("one driver's two trucks with overlapping periods: 23P01 on equipment_assignments_driver_type_period_excl", async () => {
    const d = await driver();
    const [t1, t2] = [await eqFixture.truck(svc, A), await eqFixture.truck(svc, A)];
    ok(await insert(row(d, "truck", t1, "04-01", "04-10")));
    overlap(await insert(row(d, "truck", t2, "04-09", "04-20")), "equipment_assignments_driver_type_period_excl");
    ok(await insert(row(d, "truck", t2, "04-10", "04-20")));
  });
  await check("one driver's truck and trailer at the same time, and two trucks with two drivers at the same time, are accepted", async () => {
    const [d1, d2] = [await driver(), await driver()];
    const [t1, t2] = [await eqFixture.truck(svc, A), await eqFixture.truck(svc, A)];
    const r = await eqFixture.trailer(svc, A);
    ok(await insert(row(d1, "truck", t1, "05-01", "05-10")));
    ok(await insert(row(d1, "trailer", r, "05-01", "05-10")));
    ok(await insert(row(d2, "truck", t2, "05-01", "05-10")));
  });
  await check("closing cannot create an overlap either: an end past a later period of the unit is refused", async () => {
    const t = await eqFixture.truck(svc, A);
    const first = eqMust(await insert(row(await driver(), "truck", t, "06-01", null)), "open");
    // A later closed period can only be stored while the first is still open if it does not overlap: so close it by update instead.
    eqMust(await svc.from(T).update({ ended_at: at("06-10") }).eq("id", first.id).select("id"), "close at 06-10");
    ok(await insert(row(await driver(), "truck", t, "06-10", "06-20")));
    overlap(await svc.from(T).update({ ended_at: at("06-15") }).eq("id", first.id), "equipment_assignments_truck_period_excl");
  });
}
// ── end Phase 1 Task 4 ──

// ── Trailer hooks (0054): truck_trailer_hooks ──────────────────────────────
// Read by trucks or trailers viewers of its room; written only by hook_trailer and unhook_trailer
// (trucks edit plus trailers view); a truck and a trailer each have at most one open hook.
// As owner A unless stated; the case removes its own rows in its `finally`.
async function trailerHooksCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, none } = ctx.expect;
  const T = "truck_trailer_hooks";
  const db = u.ownerA.db;
  const made = { trucks: [], trailers: [] };
  const truck = async (org) => {
    const t = await eqFixture.truck(svc, org);
    made.trucks.push(t.id);
    return t.id;
  };
  const trailer = async (org) => {
    const r = await eqFixture.trailer(svc, org);
    made.trailers.push(r.id);
    return r.id;
  };
  const ended = async (id) => eqMust(await svc.from(T).select("ended_at").eq("id", id).single(), "hook").ended_at !== null;
  try {
    const [t1, t2, t3, r1, r2, r3] = [await truck(A), await truck(A), await truck(A), await trailer(A), await trailer(A), await trailer(A)];
    const [tB, rB] = [await truck(B), await trailer(B)];
    let first;

    await check("an owner hooks a trailer; hooking the same pair again returns the same open hook", async () => {
      first = eqMust(await hookRpc(db, A, t1, r1), "hook");
      const again = eqMust(await hookRpc(db, A, t1, r1), "hook again");
      if (again !== first) throw new Error(`a second hook ${again} for the same pair`);
      const open = await openHooksOf(svc, "truck_id", t1);
      if (open.length !== 1 || open[0].id !== first || open[0].trailer_id !== r1) throw new Error(JSON.stringify(open));
      const row = eqMust(await svc.from(T).select("organization_id, created_by").eq("id", first).single(), "row");
      if (row.organization_id !== A || row.created_by !== u.ownerA.id) throw new Error(JSON.stringify(row));
    });
    await check("a trailer on another truck is trailer_taken without take-over; with it the trailer moves and the old hook ends", async () => {
      refusedWith(ctx.expect, await hookRpc(db, A, t2, r1), "P0001", "trailer_taken");
      if (await ended(first)) throw new Error("the refusal ended the hook");
      const moved = eqMust(await hookRpc(db, A, t2, r1, true), "take over");
      if (!(await ended(first))) throw new Error("the old hook is still open");
      const open = await openHooksOf(svc, "trailer_id", r1);
      if (open.length !== 1 || open[0].id !== moved || open[0].truck_id !== t2) throw new Error(JSON.stringify(open));
    });
    await check("a new trailer on a truck ends the truck's old hook; unhook ends the new one; unhooking again is not_found", async () => {
      const id = eqMust(await hookRpc(db, A, t2, r2), "change");
      if ((await openHooksOf(svc, "trailer_id", r1)).length !== 0) throw new Error("r1 is still on t2");
      ok(await unhookRpc(db, A, id));
      if (!(await ended(id))) throw new Error("still open");
      refusedWith(ctx.expect, await unhookRpc(db, A, id), "P0002", "not_found");
      refusedWith(ctx.expect, await unhookRpc(db, A, crypto.randomUUID()), "P0002", "not_found");
    });
    await check("an unknown unit, a unit of another room or of the wrong kind is not_found; an archived trailer is asset_archived", async () => {
      refusedWith(ctx.expect, await hookRpc(db, A, crypto.randomUUID(), r3), "P0002", "not_found");
      refusedWith(ctx.expect, await hookRpc(db, A, t3, crypto.randomUUID()), "P0002", "not_found");
      refusedWith(ctx.expect, await hookRpc(db, A, tB, r3), "P0002", "not_found");
      refusedWith(ctx.expect, await hookRpc(db, A, t3, rB), "P0002", "not_found");
      refusedWith(ctx.expect, await hookRpc(db, A, t3, t3), "P0002", "not_found");
      const gone = await trailer(A);
      eqMust(await svc.from("trailers").update({ archived_at: new Date().toISOString() }).eq("id", gone).select("id"), "archive");
      refusedWith(ctx.expect, await hookRpc(db, A, t3, gone), "P0001", "asset_archived");
      if ((await openHooksOf(svc, "truck_id", t3)).length !== 0) throw new Error("hooked anyway");
    });
    await check("a note longer than 500 characters is refused and nothing is hooked", async () => {
      denied(await db.rpc("hook_trailer", { p_organization_id: A, p_truck_id: t3, p_trailer_id: r3, p_note: "x".repeat(501) }), ["22023", "23514"]);
      if ((await openHooksOf(svc, "truck_id", t3)).length !== 0) throw new Error("hooked anyway");
    });
    await check("a note of 500 characters between spaces is taken: the limit counts the trimmed note, stored without the spaces", async () => {
      const id = eqMust(await db.rpc("hook_trailer", { p_organization_id: A, p_truck_id: t3, p_trailer_id: r3, p_note: ` ${"n".repeat(500)} ` }), "hook");
      const { note } = eqMust(await svc.from(T).select("note").eq("id", id).single(), "hook note");
      if (note !== "n".repeat(500)) throw new Error(`stored note: ${note === null ? "null" : `${note.length} characters`}`);
      eqMust(await unhookRpc(db, A, id), "unhook");
      if ((await openHooksOf(svc, "truck_id", t3)).length !== 0) throw new Error("still hooked");
    });
    await check("trucks view or trailers view reads the room's hooks; no rights or loads only reads none", async () => {
      const open = eqMust(await hookRpc(db, A, t3, r3), "hook");
      rows(await u.viewerA.db.from(T).select("id").eq("organization_id", A).eq("id", open), 1);
      for (const access of [{ trucks: "view" }, { trailers: "view" }]) {
        await setMemberAAccess(ctx, access);
        rows(await u.memberA.db.from(T).select("id").eq("organization_id", A).eq("id", open), 1);
      }
      for (const access of [{}, { loads: "edit" }]) {
        await setMemberAAccess(ctx, access);
        rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
      }
    });
    await check("hooking and unhooking need trucks edit plus trailers view (42501 forbidden otherwise)", async () => {
      const open = (await openHooksOf(svc, "truck_id", t3))[0];
      for (const access of [{ trucks: "view", trailers: "view" }, { trucks: "edit" }, { trailers: "edit" }, { loads: "edit" }]) {
        await setMemberAAccess(ctx, access);
        refusedWith(ctx.expect, await hookRpc(u.memberA.db, A, t1, r2), "42501", "forbidden");
        refusedWith(ctx.expect, await unhookRpc(u.memberA.db, A, open.id), "42501", "forbidden");
      }
      refusedWith(ctx.expect, await hookRpc(u.viewerA.db, A, t1, r2), "42501", "forbidden");
      if (await ended(open.id)) throw new Error("ended by a reader");
      await setMemberAAccess(ctx, { trucks: "edit", trailers: "view" });
      const id = eqMust(await hookRpc(u.memberA.db, A, t1, r2), "hook as member");
      ok(await unhookRpc(u.memberA.db, A, id));
    });
    await check("room B's owner reads none of room A's hooks, cannot hook in room A, and finds room A's units and hooks not_found in room B", async () => {
      const open = (await openHooksOf(svc, "truck_id", t3))[0];
      rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0);
      refusedWith(ctx.expect, await hookRpc(u.ownerB.db, A, t1, r2), "42501", "forbidden");
      refusedWith(ctx.expect, await unhookRpc(u.ownerB.db, A, open.id), "42501", "forbidden");
      refusedWith(ctx.expect, await hookRpc(u.ownerB.db, B, tB, r2), "P0002", "not_found");
      refusedWith(ctx.expect, await unhookRpc(u.ownerB.db, B, open.id), "P0002", "not_found");
      if (await ended(open.id)) throw new Error("ended from room B");
    });
    await check("anon reads nothing and cannot call the functions", async () => {
      none(await anon.from(T).select("id"));
      denied(await hookRpc(anon, A, t1, r2));
      denied(await unhookRpc(anon, A, crypto.randomUUID()));
    });
    await check("no client writes the table directly (42501)", async () => {
      const open = (await openHooksOf(svc, "truck_id", t3))[0];
      denied(await db.from(T).insert({ organization_id: A, truck_id: t1, trailer_id: r2 }));
      denied(await db.from(T).update({ ended_at: new Date().toISOString() }).eq("id", open.id));
      denied(await db.from(T).delete().eq("id", open.id));
      if (await ended(open.id)) throw new Error("ended by a direct update");
    });
    await check("every open hook's truck and trailer are live and in the hook's room (the seed's too)", async () => {
      const open = eqMust(await svc.from(T).select("organization_id, truck_id, trailer_id").is("ended_at", null).order("id").limit(1000), "open hooks");
      if (open.length === 0) return;
      const byId = async (table, ids) => new Map(eqMust(await svc.from(table).select("id, organization_id, archived_at").in("id", [...new Set(ids)]), table).map((x) => [x.id, x]));
      const [trucks, trailers] = [await byId("trucks", open.map((h) => h.truck_id)), await byId("trailers", open.map((h) => h.trailer_id))];
      for (const h of open) {
        const [t, r] = [trucks.get(h.truck_id), trailers.get(h.trailer_id)];
        if (!t || !r || t.archived_at || r.archived_at || t.organization_id !== h.organization_id || r.organization_id !== h.organization_id) throw new Error(`a broken hook: ${JSON.stringify(h)}`);
      }
    });
    await trailerHookReadersChecks(ctx, made);
  } finally {
    await setMemberAAccess(ctx, {});
    if (made.drivers?.length) await svc.from("equipment_assignments").delete().in("driver_id", made.drivers);
    if (made.trucks.length) await svc.from(T).delete().in("truck_id", made.trucks);
    if (made.trailers.length) await svc.from(T).delete().in("trailer_id", made.trailers);
    if (made.trucks.length) await svc.from("trucks").delete().in("id", made.trucks);
    if (made.trailers.length) await svc.from("trailers").delete().in("id", made.trailers);
    if (made.drivers?.length) await svc.from("drivers").delete().in("id", made.drivers);
  }
}
/** 0055: the five readers show the trailer of the truck's open hook, for both seats; unhooking clears it. */
async function trailerHookReadersChecks(ctx, made) {
  const { svc, A, u, check } = ctx;
  const db = u.ownerA.db;
  made.drivers = made.drivers ?? [];
  const mk = async (table, push) => {
    const f = await eqFixture[table](svc, A);
    push.push(f.id);
    return f.id;
  };
  const T = await mk("truck", made.trucks);
  const X = await mk("trailer", made.trailers);
  const Y = await mk("trailer", made.trailers);
  const P = await mk("driver", made.drivers);
  const C = await mk("driver", made.drivers);
  const seat = async (driver, s) =>
    ltOk(await db.rpc("assign_equipment", { p_organization_id: A, p_driver_id: driver, p_asset_type: "truck", p_asset_id: T, p_take_over: false, p_seat: s }), `${s} seat`);
  await seat(P, "primary");
  await seat(C, "co");
  const pName = eqMust(await svc.from("drivers").select("first_name, last_name").eq("id", P).single(), "primary driver");
  const hookId = eqMust(await hookRpc(db, A, T, X), "hook X");
  const started = eqMust(await svc.from("truck_trailer_hooks").select("started_at").eq("id", hookId).single(), "hook").started_at;
  const read = async (view, col, ids, cols) => ltOk(await db.from(view).select(cols).eq("organization_id", A).in(col, ids), view);
  const options = async () => ltOk(await db.rpc("load_form_options", { p_org: A }), "load_form_options");
  const pick = (list, id) => (list ?? []).find((x) => x.id === id);
  const need = (cond, what) => {
    if (!cond) throw new Error(what);
  };

  await check("fleet_board shows the hooked trailer on the truck's row", async () => {
    const [row] = await read("fleet_board", "id", [T], "id, trailer_id");
    need(row && row.trailer_id === X, JSON.stringify(row));
  });
  await check("fleet_unattached_trailers leaves out the hooked trailer, lists the free one with no driver", async () => {
    const list = await read("fleet_unattached_trailers", "id", [X, Y], "id, driver_id");
    need(!list.some((r) => r.id === X), `X listed: ${JSON.stringify(list)}`);
    const y = list.find((r) => r.id === Y);
    need(y && y.driver_id === null, JSON.stringify(list));
  });
  await check("driver_list gives both seats the hooked trailer and the hook's start", async () => {
    const list = await read("driver_list", "id", [P, C], "id, trailer_id, trailer_since");
    need(list.length === 2, JSON.stringify(list));
    for (const r of list) need(r.trailer_id === X && new Date(r.trailer_since).getTime() === new Date(started).getTime(), `${JSON.stringify(r)} vs ${started}`);
  });
  await check("planner_driver_list gives both seats the hooked trailer", async () => {
    const list = await read("planner_driver_list", "driver_id", [P, C], "driver_id, trailer_id");
    need(list.length === 2, JSON.stringify(list));
    for (const r of list) need(r.trailer_id === X, JSON.stringify(r));
  });
  await check("load_form_options puts the trailer on both drivers and the truck, and names the primary driver as its holder", async () => {
    const o = await options();
    for (const id of [P, C]) need(pick(o.drivers, id)?.trailer_id === X, `driver ${id}: ${JSON.stringify(pick(o.drivers, id))}`);
    need(pick(o.trucks, T)?.trailer_id === X, JSON.stringify(pick(o.trucks, T)));
    const holder = pick(o.trailers, X)?.holder_name;
    need(holder === `${pName.first_name} ${pName.last_name}`, `holder ${holder}`);
  });

  ltOk(await unhookRpc(db, A, hookId), "unhook X");
  await check("after unhooking, fleet_board shows no trailer and the trailer is unattached again", async () => {
    const [row] = await read("fleet_board", "id", [T], "id, trailer_id");
    need(row && row.trailer_id === null, JSON.stringify(row));
    const list = await read("fleet_unattached_trailers", "id", [X], "id");
    need(list.length === 1, JSON.stringify(list));
  });
  await check("after unhooking, driver_list has no trailer for either seat and load_form_options has none on the truck", async () => {
    const list = await read("driver_list", "id", [P, C], "id, trailer_id");
    need(list.length === 2 && list.every((r) => r.trailer_id === null), JSON.stringify(list));
    need(pick((await options()).trucks, T)?.trailer_id == null, "truck still shows a trailer");
  });
}
// ── end Trailer hooks ──

// ── Phase 2 Task 3: what changes a load ────────────────────────────────────
// The functions save_load, assign_load, advance_load, step_back_load,
// cancel_load, set_load_billing_status, the pickers and load_form_options,
// and the database rules that hold for every client route (rulings 3–7): a
// direct PostgREST write may not do what the functions refuse. Stable codes
// travel in the error message (P0001), as for the equipment functions.

const LOAD_STABLE = new Set([
  "driver_home_time", // 0051: the driver or co-driver is on home time on a trip day
  "stale_record", "not_found", "forbidden", "load_cancelled", "stop_locked", "stops_invalid", "charges_locked", "crew_required",
  "driver_inactive", "asset_archived", "note_required", "no_next_step", "no_previous_step", "billing_started", "not_cancellable",
  "not_delivered", "invalid_transition", "invalid_money", "time_in_future", "time_before_previous", "invalid_choice", "invalid_input",
  // Phase 5: the billing rule and the invoice functions (migration 0010).
  "pod_required", "invoice_required", "not_ready_to_bill", "invoice_exists", "no_charges", "issue_date_invalid", "invoice_not_issued",
  "paid_date_invalid", "amount_mismatch", "reason_required", "reason_too_long",
  // Company rules (2026-11-16): what may be put on a load (0008 rule e), the papers of an invoice (0010).
  "driver_not_active", "driver_cdl_expired", "driver_medical_card_expired", "unit_inspection_expired", "unit_registration_expired", "place_banned",
  "rate_confirmation_missing", "bol_missing", "pod_missing",
  // Decisions 2026-11-17 (migration 0027): unit statuses (11), a too-fast arrival not confirmed (12).
  "unit_out_of_service", "unit_for_sale", "unit_inactive", "step_too_fast",
]);
/** The stable code of a failed call: the message of a raised code, crew_required for its check constraint; null on success. */
function ltCode(res) {
  if (!res.error) return null;
  if (res.error.code === "23514" && /loads_crew_required/.test(res.error.message)) return "crew_required";
  return res.error.message;
}
function ltRefused(res, want) {
  if (!res.error) throw new Error(`expected ${want}, got success ${JSON.stringify(res.data)}`);
  if (ltCode(res) !== want) throw new Error(`expected ${want}, got ${res.error.code} ${res.error.message}`);
}
function ltOk(res, what = "call") {
  if (res.error) throw new Error(`${what}: ${res.error.code} ${res.error.message}`);
  return res.data;
}
/** Success or a stable code; nothing else may reach a caller. */
function ltOkOrStable(res) {
  if (res.error && !LOAD_STABLE.has(ltCode(res))) throw new Error(`unstable error ${res.error.code} ${res.error.message}`);
}

/** Null when (load, stops) is a state the status machine can produce; else why not. Stops by sequence. */
function ltConsistent(load, stops) {
  if (!stops.every((s, i) => s.sequence === i + 1)) return `sequences ${stops.map((s) => s.sequence)}`;
  if (load.status === "cancelled") return null;
  const stamped = (s) => s.arrived_at !== null || s.departed_at !== null;
  if (load.status === "booked" || load.status === "assigned") return stops.some(stamped) ? `stamps while ${load.status}` : null;
  if (load.driver_id === null || load.truck_id === null) return "no crew";
  if (!(stops.length >= 2 && stops[0].stop_type === "pickup" && stops.at(-1).stop_type === "delivery")) return "route";
  const i = stops.findIndex((s) => s.departed_at === null);
  if (load.status === "delivered") return i === -1 && load.delivered_at !== null ? null : "delivered with a stop left";
  if (i === -1) return `${load.status} with every stop departed`;
  if (stops.slice(i + 1).some(stamped)) return "a stamp after the current stop";
  const c = stops[i];
  const want = { en_route_to_shipper: [false, "pickup"], en_route_to_receiver: [false, "delivery"], at_shipper: [true, "pickup"], loaded: [true, "pickup"], at_receiver: [true, "delivery"] }[load.status];
  return want && want[0] === (c.arrived_at !== null) && want[1] === c.stop_type ? null : `${load.status} at a ${c.stop_type}, arrived ${c.arrived_at !== null}`;
}

let ltSeq = 0;
const ltFx = {};
/** Room A's (or B's) fixtures for the behaviour cases: a customer, 4 pickup and 4 delivery places, 3 active drivers, 3 trucks, 2 trailers. */
async function ltFixtures(ctx, org = ctx.A) {
  if (ltFx[org]) return ltFx[org];
  const { svc } = ctx;
  const one = async (T, row) => loadMust(await svc.from(T).insert({ organization_id: org, ...row }).select("id").single(), `${T}`).id;
  const fx = { customer: await one("customers", { name: "QA Harbor Feed" }), pickups: [], deliveries: [], drivers: [], trucks: [], trailers: [] };
  for (let i = 0; i < 4; i++) {
    fx.pickups.push(await one("places", { name: `QA Elevator ${i}`, address_line1: "1 Grain Rd", city: "Peoria", state: "IL", timezone: "America/Chicago", lat: 40.69, lng: -89.59 }));
    fx.deliveries.push(await one("places", { name: `QA Mill ${i}`, address_line1: "9 Mill St", city: "Omaha", state: "NE", timezone: "America/Chicago", lat: 41.26, lng: -95.93 }));
  }
  for (let i = 0; i < 3; i++) {
    fx.drivers.push(await one("drivers", { driver_number: `QA-LB${++ltSeq}`, first_name: "Lee", last_name: `Brand ${ltSeq}`, status: "active" }));
    fx.trucks.push(await one("trucks", { unit_number: `QA-LBT${++ltSeq}` }));
  }
  for (let i = 0; i < 2; i++) fx.trailers.push(await one("trailers", { unit_number: `QA-LBR${++ltSeq}` }));
  ltFx[org] = fx;
  return fx;
}

const ltAt = (h) => new Date(Date.UTC(2030, 4, 1, h)).toISOString();
const ltStop = (type, place, h, id = null) => ({ id, stop_type: type, place_id: place, appointment_start: ltAt(h), appointment_end: null, reference: null, notes: null });
const ltSave = (db, org, id, expected, load, stops, charges = []) =>
  db.rpc("save_load", { p_org: org, p_load_id: id, p_expected_updated_at: expected, p_load: load, p_stops: stops, p_charges: charges });
const ltRow = async (ctx, id) => loadMust(await ctx.svc.from("loads").select("*").eq("id", id).single(), "read load");
const ltStops = async (ctx, id) => loadMust(await ctx.svc.from("load_stops").select("*").eq("load_id", id).order("sequence"), "read stops");
const ltCharges = async (ctx, id) => loadMust(await ctx.svc.from("load_charges").select("*").eq("load_id", id).order("sequence"), "read charges");
const ltEvents = async (ctx, id) => loadMust(await ctx.svc.from("load_status_events").select("*").eq("load_id", id).order("occurred_at").order("created_at"), "read events");
const ltIso = (msFromNow) => new Date(Date.now() + msFromNow).toISOString();
const MIN = 60_000;

/** A new load of room A saved by `db` (owner A): pickup then delivery unless given, with driver 0 and truck 0 unless crew is false. */
async function ltNew(ctx, { stops, crew = true, db = ctx.u.ownerA.db, extra = {}, charges = [], fx: given } = {}) {
  const fx = given ?? (await ltFixtures(ctx));
  const load = { customer_id: fx.customer, load_type: "spot", ...(crew ? { driver_id: fx.drivers[0], truck_id: fx.trucks[0] } : {}), ...extra };
  return ltOk(await ltSave(db, ctx.A, null, null, load, stops ?? [ltStop("pickup", fx.pickups[0], 1), ltStop("delivery", fx.deliveries[0], 9)], charges), "save_load create");
}
/**
 * advance_load with the load's current updated_at. Confirmed by default (decision 12, 0027): the
 * fixtures' pickups and deliveries are hundreds of miles apart, and the cases walk loads in
 * seconds; tooFastCase checks the question itself.
 */
async function ltAdvance(ctx, id, at = null, db = ctx.u.ownerA.db, org = ctx.A, confirmed = true) {
  const { updated_at } = await ltRow(ctx, id);
  return db.rpc("advance_load", { p_org: org, p_load_id: id, p_expected_updated_at: updated_at, p_at: at, p_confirmed: confirmed });
}
async function ltWalk(ctx, id, n) {
  for (let i = 0; i < n; i++) ltOk(await ltAdvance(ctx, id), `advance ${i + 1}`);
}
async function ltStepBack(ctx, id, note = "Wrong button", db = ctx.u.ownerA.db) {
  const { updated_at } = await ltRow(ctx, id);
  return db.rpc("step_back_load", { p_org: ctx.A, p_load_id: id, p_expected_updated_at: updated_at, p_note: note });
}
async function ltCancel(ctx, id, note = "Customer cancelled", db = ctx.u.ownerA.db) {
  const { updated_at } = await ltRow(ctx, id);
  return db.rpc("cancel_load", { p_org: ctx.A, p_load_id: id, p_expected_updated_at: updated_at, p_note: note });
}
async function ltBilling(ctx, id, to, note = null, db = ctx.u.viewerA.db, podOverride = false) {
  const { updated_at } = await ltRow(ctx, id);
  return db.rpc("set_load_billing_status", { p_org: ctx.A, p_load_id: id, p_expected_updated_at: updated_at, p_to: to, p_note: note, p_pod_override: podOverride });
}
/** Phase 5: ready_to_bill for a load without a POD, through the override with its note. */
async function ltReady(ctx, id, db = ctx.u.viewerA.db) {
  return ltBilling(ctx, id, "ready_to_bill", "No POD in the qa run", db, true);
}
/**
 * Company rules (2026-11-16): the papers an invoice needs (rate confirmation,
 * BOL, POD), written with the service key as document rows (no stored file:
 * invoice_papers_missing reads the rows only), accepted unless `review` says.
 */
async function qaPapers(ctx, org, loadId, kinds = ["rate_confirmation", "bol", "pod"], review = "accepted", extra = {}) {
  for (const kind of kinds) {
    loadMust(
      await ctx.svc
        .from("load_documents")
        .insert({
          organization_id: org, load_id: loadId, kind, file_path: `${org}/${loadId}/${randomUUID()}.pdf`, original_name: `${kind}.pdf`, size_bytes: 10, mime: "application/pdf",
          review_status: review, review_note: review === "rejected" ? "QA rejected" : null, reviewed_at: review === "pending" ? null : new Date().toISOString(), ...extra,
        })
        .select("id")
        .single(),
      `${kind} paper`,
    );
  }
}
/** Phase 5: billed is reached only by issuing the invoice (invoice_create), with the three papers on file (qaPapers); returns the call's result (data: the invoice id). */
async function ltInvoice(ctx, id, db = ctx.u.viewerA.db, org = ctx.A) {
  await qaPapers(ctx, org, id);
  const { updated_at } = await ltRow(ctx, id);
  return db.rpc("invoice_create", { p_org: org, p_load_id: id, p_expected_updated_at: updated_at });
}
/** Phase 5: leaves billed by voiding the load's live invoice. */
async function ltVoid(ctx, invoiceId, reason, db = ctx.u.viewerA.db, org = ctx.A) {
  const inv = loadMust(await ctx.svc.from("invoices").select("load_id").eq("id", invoiceId).single(), "read invoice");
  const { updated_at } = await ltRow(ctx, inv.load_id);
  return db.rpc("invoice_void", { p_org: org, p_invoice_id: invoiceId, p_expected_updated_at: updated_at, p_reason: reason });
}
async function ltAssign(ctx, id, driver, truck, trailer, db = ctx.u.ownerA.db) {
  const { updated_at } = await ltRow(ctx, id);
  return db.rpc("assign_load", { p_org: ctx.A, p_load_id: id, p_expected_updated_at: updated_at, p_driver_id: driver, p_truck_id: truck, p_trailer_id: trailer });
}
async function ltSetViewerAccess(ctx, access) {
  loadMust(await ctx.svc.from("organization_members").update({ module_access: access }).eq("organization_id", ctx.A).eq("user_id", ctx.u.viewerA.id).select("id").single(), "set viewer rights");
}
async function ltViewerAccess(ctx) {
  return loadMust(await ctx.svc.from("organization_members").select("module_access").eq("organization_id", ctx.A).eq("user_id", ctx.u.viewerA.id).single(), "viewer rights").module_access;
}
async function ltAssertConsistent(ctx, id) {
  const why = ltConsistent(await ltRow(ctx, id), await ltStops(ctx, id));
  if (why) throw new Error(`state the machine cannot produce: ${why}`);
}

// The brief's case "load workflow" (owner A unless stated).
async function loadWorkflowCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const fx = await ltFixtures(ctx);
  const P = fx.pickups, D = fx.deliveries;

  await check("save_load creates P, P, D, D, D with driver and truck: assigned, one event null → assigned; 13 advances to delivered; 14 events; every stop stamped", async () => {
    const id = await ltNew(ctx, { stops: [ltStop("pickup", P[0], 1), ltStop("pickup", P[1], 2), ltStop("delivery", D[0], 3), ltStop("delivery", D[1], 4), ltStop("delivery", D[2], 5)] });
    const l = await ltRow(ctx, id);
    if (l.status !== "assigned" || !/^\d{4}-\d{5,}$/.test(l.load_number)) throw new Error(JSON.stringify(l));
    const e0 = await ltEvents(ctx, id);
    if (e0.length !== 1 || e0[0].from_status !== null || e0[0].to_status !== "assigned" || e0[0].actor_id !== u.ownerA.id) throw new Error(JSON.stringify(e0));
    const seen = [];
    for (let i = 0; i < 13; i++) seen.push(ltOk(await ltAdvance(ctx, id), `advance ${i + 1}`));
    const want = ["en_route_to_shipper", "at_shipper", "loaded", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver",
      "en_route_to_receiver", "at_receiver", "en_route_to_receiver", "at_receiver", "delivered"];
    if (JSON.stringify(seen) !== JSON.stringify(want)) throw new Error(`got ${seen.join(", ")}`);
    const ev = await ltEvents(ctx, id);
    if (ev.length !== 14) throw new Error(`${ev.length} events`);
    const stops = await ltStops(ctx, id);
    if (!stops.every((s) => s.arrived_at && s.departed_at)) throw new Error("a stop is not stamped");
    const done = await ltRow(ctx, id);
    if (done.delivered_at === null || Date.parse(done.delivered_at) !== Date.parse(stops[4].departed_at)) throw new Error("delivered_at is not the last departure");
    ltRefused(await ltAdvance(ctx, id), "no_next_step");
  });

  await check("a load inserted by the service key gets no event; the same insert by owner A gets one", async () => {
    const s = loadMust(await svc.from("loads").insert({ organization_id: A, customer_id: fx.customer }).select("id").single(), "svc insert");
    const o = loadMust(await u.ownerA.db.from("loads").insert({ organization_id: A, customer_id: fx.customer }).select("id").single(), "owner insert");
    if ((await ltEvents(ctx, s.id)).length !== 0) throw new Error("service-key load has an event");
    const e = await ltEvents(ctx, o.id);
    if (e.length !== 1 || e[0].to_status !== "booked" || e[0].from_status !== null) throw new Error(JSON.stringify(e));
  });

  await check("Review Focus 1: two advance_load with the same expected value → one succeeds, one stale_record; 2 events", async () => {
    const id = await ltNew(ctx);
    const { updated_at } = await ltRow(ctx, id);
    const call = () => u.ownerA.db.rpc("advance_load", { p_org: A, p_load_id: id, p_expected_updated_at: updated_at, p_at: null });
    const rs = await Promise.all([call(), call()]);
    const codes = rs.map(ltCode).sort();
    if (JSON.stringify(codes) !== JSON.stringify([null, "stale_record"].sort())) throw new Error(`got ${JSON.stringify(rs.map((r) => r.error ?? r.data))}`);
    if ((await ltEvents(ctx, id)).length !== 2) throw new Error("expected 2 events");
  });

  await check("Review Focus 1: two save_load edits with the same expected value → one stale_record", async () => {
    const id = await ltNew(ctx);
    const l = await ltRow(ctx, id);
    const stops = (await ltStops(ctx, id)).map((s) => ({ ...ltStop(s.stop_type, s.place_id, 1), id: s.id, appointment_start: s.appointment_start }));
    const call = (notes) => ltSave(u.ownerA.db, A, id, l.updated_at, { customer_id: fx.customer, load_type: "spot", driver_id: l.driver_id, truck_id: l.truck_id, notes }, stops);
    const rs = await Promise.all([call("one"), call("two")]);
    const codes = rs.map(ltCode).sort();
    if (JSON.stringify(codes) !== JSON.stringify([null, "stale_record"].sort())) throw new Error(`got ${JSON.stringify(rs.map((r) => r.error ?? r.data))}`);
  });

  await check("entered times: arrival 30 min ago stamps arrived_at and occurred_at; recorded_at is now; actor owner A", async () => {
    const id = await ltNew(ctx);
    for (const at of [ltIso(-120 * MIN), ltIso(-90 * MIN), ltIso(-80 * MIN), ltIso(-60 * MIN)]) ltOk(await ltAdvance(ctx, id, at), "walk");
    if ((await ltRow(ctx, id)).status !== "en_route_to_receiver") throw new Error("setup");
    const at = ltIso(-30 * MIN);
    if (ltOk(await ltAdvance(ctx, id, at)) !== "at_receiver") throw new Error("not at_receiver");
    const s = (await ltStops(ctx, id))[1];
    const e = (await ltEvents(ctx, id)).find((x) => x.to_status === "at_receiver");
    if (Date.parse(s.arrived_at) !== Date.parse(at) || Date.parse(e.occurred_at) !== Date.parse(at)) throw new Error(`stamp ${s.arrived_at}, occurred ${e.occurred_at}, want ${at}`);
    if (Math.abs(Date.parse(e.recorded_at) - Date.now()) > 5000) throw new Error(`recorded_at ${e.recorded_at}`);
    if (e.actor_id !== u.ownerA.id || e.stop_id !== s.id) throw new Error(JSON.stringify(e));
    ltOk(await ltStepBack(ctx, id), "step back");
    if ((await ltStops(ctx, id))[1].arrived_at !== null) throw new Error("step back kept the arrival");
  });

  await check("entered times: 10 minutes ahead → time_in_future; before the pickup's departure → time_before_previous", async () => {
    const id = await ltNew(ctx);
    for (const at of [ltIso(-120 * MIN), ltIso(-90 * MIN), ltIso(-80 * MIN), ltIso(-60 * MIN)]) ltOk(await ltAdvance(ctx, id, at), "walk");
    ltRefused(await ltAdvance(ctx, id, ltIso(10 * MIN)), "time_in_future");
    ltRefused(await ltAdvance(ctx, id, ltIso(-61 * MIN)), "time_before_previous");
    ltOk(await ltAdvance(ctx, id, ltIso(4 * MIN)), "4 minutes ahead is within the tolerance");
  });

  await check("step_back_load with note \" \" → note_required; with \"Wrong button\" → previous status, the stamp cleared, the event carries the note", async () => {
    const id = await ltNew(ctx);
    await ltWalk(ctx, id, 2);
    ltRefused(await ltStepBack(ctx, id, " "), "note_required");
    if (ltOk(await ltStepBack(ctx, id, "Wrong button")) !== "en_route_to_shipper") throw new Error("not back");
    if ((await ltStops(ctx, id))[0].arrived_at !== null) throw new Error("stamp kept");
    const e = (await ltEvents(ctx, id)).at(-1);
    if (e.note !== "Wrong button" || e.from_status !== "at_shipper" || e.to_status !== "en_route_to_shipper") throw new Error(JSON.stringify(e));
  });

  const delivered = await ltNew(ctx);
  await ltWalk(ctx, delivered, 6);
  await check("cancel_load on the delivered load → not_cancellable; on an assigned load with a note → cancelled; save_load on it → load_cancelled", async () => {
    if ((await ltRow(ctx, delivered)).status !== "delivered") throw new Error("setup");
    ltRefused(await ltCancel(ctx, delivered), "not_cancellable");
    const id = await ltNew(ctx);
    ltRefused(await ltCancel(ctx, id, ""), "note_required");
    ltOk(await ltCancel(ctx, id, "Customer cancelled"));
    const l = await ltRow(ctx, id);
    if (l.status !== "cancelled" || l.cancelled_at === null) throw new Error(JSON.stringify(l));
    if ((await ltEvents(ctx, id)).at(-1).note !== "Customer cancelled") throw new Error("note missing");
    const stops = (await ltStops(ctx, id)).map((s) => ({ ...ltStop(s.stop_type, s.place_id, 1), id: s.id }));
    ltRefused(await ltSave(u.ownerA.db, A, id, l.updated_at, { customer_id: fx.customer, load_type: "spot", driver_id: l.driver_id, truck_id: l.truck_id, notes: "x" }, stops), "load_cancelled");
    ltRefused(await ltStepBack(ctx, id), "no_previous_step");
  });

  const access = await ltViewerAccess(ctx);
  try {
    await check("billing: not delivered → not_delivered; viewer (loads view) → forbidden; with accounting edit: not_ready → ready_to_bill without a POD → pod_required, the override without a note → note_required, with one → ok; ready_to_bill → paid or billed by hand → invoice_required; step back → billing_started", async () => {
      const open = await ltNew(ctx);
      ltRefused(await ltBilling(ctx, open, "ready_to_bill", null, u.ownerA.db), "not_delivered");
      ltRefused(await ltBilling(ctx, delivered, "ready_to_bill"), "forbidden");
      await ltSetViewerAccess(ctx, { ...access, accounting: "edit" });
      ltRefused(await ltBilling(ctx, delivered, "ready_to_bill", "Has a note"), "pod_required");
      ltRefused(await ltBilling(ctx, delivered, "ready_to_bill", "  ", u.viewerA.db, true), "note_required");
      ltOk(await ltReady(ctx, delivered), "to ready_to_bill with the override");
      ltRefused(await ltBilling(ctx, delivered, "paid"), "invoice_required");
      ltRefused(await ltBilling(ctx, delivered, "billed"), "invoice_required");
      ltRefused(await ltStepBack(ctx, delivered), "billing_started");
      const e = (await ltEvents(ctx, delivered)).at(-1);
      if (e.field !== "billing_status" || e.from_status !== "not_ready" || e.to_status !== "ready_to_bill" || e.actor_id !== u.viewerA.id || e.note !== "No POD in the qa run") throw new Error(JSON.stringify(e));
    });
    await check("billing corrections backwards need a note (P4): ready_to_bill → not_ready without a note → note_required, with one → ok; then a step back works", async () => {
      ltRefused(await ltBilling(ctx, delivered, "not_ready", "  "), "note_required");
      ltOk(await ltBilling(ctx, delivered, "not_ready", "Wrong load"), "reset");
      if ((await ltEvents(ctx, delivered)).at(-1).note !== "Wrong load") throw new Error("note missing");
      ltOk(await ltStepBack(ctx, delivered), "step back after the reset");
      ltOk(await ltAdvance(ctx, delivered), "advance again");
    });
    await check("an unknown billing status is invalid_transition, not an error of the table", async () => ltRefused(await ltBilling(ctx, delivered, "written_off"), "invalid_transition"));
  } finally {
    await ltSetViewerAccess(ctx, access);
  }

  await check("Review Focus 3: on a load en route to the receiver, save_load without the departed pickup, or with another place for it, → stop_locked", async () => {
    const id = await ltNew(ctx, { stops: [ltStop("pickup", P[0], 1), ltStop("delivery", D[0], 2)] });
    await ltWalk(ctx, id, 4); // start, arrive, loaded, depart
    const l = await ltRow(ctx, id);
    const [p, d] = await ltStops(ctx, id);
    const load = { customer_id: fx.customer, load_type: "spot", driver_id: l.driver_id, truck_id: l.truck_id };
    const keep = (s, extra = {}) => ({ id: s.id, stop_type: s.stop_type, place_id: s.place_id, appointment_start: s.appointment_start, appointment_end: null, reference: null, notes: null, ...extra });
    ltRefused(await ltSave(u.ownerA.db, A, id, l.updated_at, load, [keep(d)]), "stop_locked");
    ltRefused(await ltSave(u.ownerA.db, A, id, l.updated_at, load, [keep(p, { place_id: P[1] }), keep(d)]), "stop_locked");
    ltRefused(await ltSave(u.ownerA.db, A, id, l.updated_at, load, [keep(p), ltStop("delivery", D[1], 2), keep(d)]), "stop_locked");
    ltRefused(await ltSave(u.ownerA.db, A, id, l.updated_at, load, [keep(p), keep(d, { stop_type: "pickup" }), ltStop("delivery", D[1], 4)]), "stop_locked");
    ltRefused(await ltSave(u.ownerA.db, A, id, l.updated_at, load, [keep(p), keep(d), keep(p)]), "stop_locked");
    // A direct delete of the visited stop.
    ltRefused(await u.ownerA.db.from("load_stops").delete().eq("id", p.id), "stop_locked");
    const after = await ltRow(ctx, id);
    if (after.updated_at !== l.updated_at) throw new Error("a refused save changed the load");
    ltOk(await ltSave(u.ownerA.db, A, id, l.updated_at, load, [keep(p), keep(d, { appointment_start: ltAt(5) }), ltStop("delivery", D[1], 7)]), "append and move the current window");
    const stops = await ltStops(ctx, id);
    if (stops.length !== 3 || Date.parse(stops[1].appointment_start) !== Date.parse(ltAt(5)) || stops[2].place_id !== D[1]) throw new Error(JSON.stringify(stops));
    await ltAssertConsistent(ctx, id);
  });

  await check("Review Focus 5: D1 terminated → advance driver_inactive, step back ok, assign D1 again driver_inactive, assign D2/T2 ok and advance works; T2 archived → asset_archived", async () => {
    const d1 = loadMust(await svc.from("drivers").insert({ organization_id: A, driver_number: `QA-LB${++ltSeq}`, first_name: "Ida", last_name: "Rowe", status: "active" }).select("id").single(), "d1").id;
    const t2 = loadMust(await svc.from("trucks").insert({ organization_id: A, unit_number: `QA-LBT${++ltSeq}` }).select("id").single(), "t2").id;
    const id = await ltNew(ctx, { extra: { driver_id: d1, truck_id: fx.trucks[1], trailer_id: fx.trailers[0] } });
    loadMust(await svc.from("drivers").update({ status: "terminated", terminated_on: "2026-11-01" }).eq("id", d1).select("id").single(), "terminate");
    ltRefused(await ltAdvance(ctx, id), "driver_inactive");
    if (ltOk(await ltStepBack(ctx, id)) !== "booked") throw new Error("not booked");
    ltRefused(await ltAssign(ctx, id, d1, fx.trucks[1], fx.trailers[0]), "driver_inactive");
    ltOk(await ltAssign(ctx, id, fx.drivers[1], t2, fx.trailers[1]), "assign D2/T2");
    if ((await ltRow(ctx, id)).status !== "assigned") throw new Error("not assigned");
    ltOk(await ltAdvance(ctx, id), "advance with D2/T2");
    loadMust(await svc.from("trucks").update({ archived_at: new Date().toISOString() }).eq("id", t2).select("id").single(), "archive T2");
    ltRefused(await ltAdvance(ctx, id), "asset_archived");
  });

  await check("assign_load clearing the truck of an assigned load → booked with one event; on an en-route load → crew_required", async () => {
    const id = await ltNew(ctx);
    const before = (await ltEvents(ctx, id)).length;
    ltOk(await ltAssign(ctx, id, fx.drivers[0], null, null));
    if ((await ltRow(ctx, id)).status !== "booked") throw new Error("not booked");
    const ev = await ltEvents(ctx, id);
    if (ev.length !== before + 1 || ev.at(-1).to_status !== "booked") throw new Error(JSON.stringify(ev.at(-1)));
    const moving = await ltNew(ctx);
    await ltWalk(ctx, moving, 1);
    ltRefused(await ltAssign(ctx, moving, fx.drivers[0], null, null), "crew_required");
  });

  await check("money: a charge of -100 → 23514; 1.5 → 22P02; above $10,000,000.00 → 23514", async () => {
    const stops = [ltStop("pickup", P[0], 1), ltStop("delivery", D[0], 2)];
    const load = { customer_id: fx.customer, load_type: "spot" };
    ctx.expect.denied(await ltSave(u.ownerA.db, A, null, null, load, stops, [{ id: null, kind: "misc", amount_cents: -100, description: null }]), ["23514"]);
    ctx.expect.denied(await ltSave(u.ownerA.db, A, null, null, load, stops, [{ id: null, kind: "misc", amount_cents: 1.5, description: null }]), ["22P02"]);
    ctx.expect.denied(await ltSave(u.ownerA.db, A, null, null, load, stops, [{ id: null, kind: "misc", amount_cents: 1000000001, description: null }]), ["23514"]);
  });

  await check("owner B advance_load on A's load → not_found (with p_org A or B); member A save_load → error; load_form_options(A) as owner B → forbidden", async () => {
    const id = await ltNew(ctx);
    ltRefused(await ltAdvance(ctx, id, null, u.ownerB.db, A), "not_found");
    ltRefused(await ltAdvance(ctx, id, null, u.ownerB.db, B), "not_found");
    const r = await ltSave(u.memberA.db, A, null, null, { customer_id: fx.customer, load_type: "spot" }, [ltStop("pickup", P[0], 1), ltStop("delivery", D[0], 2)]);
    if (!r.error) throw new Error("member A saved a load");
    ltRefused(await u.ownerB.db.rpc("load_form_options", { p_org: A }), "forbidden");
  });

  await check("load_form_options(A) as viewer A lists drivers without the terminated one, with trucks, trailers and members", async () => {
    const d = loadMust(await svc.from("drivers").insert({ organization_id: A, driver_number: `QA-LB${++ltSeq}`, first_name: "Gone", last_name: "Driver", status: "terminated", terminated_on: "2026-10-01" }).select("id").single(), "terminated").id;
    const o = ltOk(await u.viewerA.db.rpc("load_form_options", { p_org: A }));
    if (o.drivers.some((x) => x.id === d) || !o.drivers.some((x) => x.id === fx.drivers[0])) throw new Error("drivers list wrong");
    if (!o.trucks.some((x) => x.id === fx.trucks[0]) || !o.trailers.some((x) => x.id === fx.trailers[0])) throw new Error("units missing");
    if (!o.members.some((m) => m.name === "QA Owner A")) throw new Error("members missing");
    const t = o.trucks.find((x) => x.id === fx.trucks[0]);
    if (!("last_drop" in t) || !("holder_name" in t)) throw new Error(JSON.stringify(t));
  });

  await check("load_form_options: every driver, truck and trailer option carries its status (interface for the pickers); the exact keys", async () => {
    const d = loadMust(await svc.from("drivers").insert({ organization_id: A, driver_number: `QA-LS${++ltSeq}`, first_name: "Held", last_name: "Driver", status: "suspended" }).select("id").single(), "suspended").id;
    const t = loadMust(await svc.from("trucks").insert({ organization_id: A, unit_number: `QA-LS${ltSeq}`, status: "needs_repair" }).select("id").single(), "truck").id;
    const r = loadMust(await svc.from("trailers").insert({ organization_id: A, unit_number: `QA-LS${ltSeq}`, status: "out_of_service" }).select("id").single(), "trailer").id;
    try {
      const o = ltOk(await u.viewerA.db.rpc("load_form_options", { p_org: A }));
      const keys = (x) => Object.keys(x).sort().join(",");
      // Keys later phases add to every driver, truck and trailer option, each phase its own line.
      const added = [
        "compliance_expired", // Safety (Phase 7)
      ];
      // Keys later phases add to the driver options only.
      const driverAdded = [
        "seat", "fleet_manager_member_id", // Dispatchers (0042)
      ];
      // Keys later phases add to the truck and trailer options only.
      const unitAdded = [
        "in_repair", // Maintenance (Phase 8)
      ];
      // Keys later phases add to the truck options only.
      const truckAdded = [
        "primary_driver_id", "co_driver_id",
        "trailer_id", // Trailer hooks (0055): the truck's open hook; the load form takes it with the truck
      ];
      const want = (base, more = []) => [...base.split(","), ...added, ...more].sort().join(",");
      if (o.drivers.find((x) => x.id === d)?.status !== "suspended" || o.trucks.find((x) => x.id === t)?.status !== "needs_repair" || o.trailers.find((x) => x.id === r)?.status !== "out_of_service") throw new Error("status missing");
      if (o.drivers.find((x) => x.id === fx.drivers[0])?.status !== "active") throw new Error("active driver");
      if (keys(o.drivers[0]) !== want("busy,driver_number,expired,id,name,status,trailer_id,truck_id", driverAdded)) throw new Error(`driver keys ${keys(o.drivers[0])}`);
      // Decision 11 (0027): repair_problem only on a unit with an open repair the caller may know of (unit_open_repair), never otherwise.
      const unitKeys = (x) => Object.keys(x).filter((k) => !(k === "repair_problem" && x.in_repair === true)).sort().join(",");
      if ([...o.trucks, ...o.trailers].some((x) => "repair_problem" in x && (x.in_repair !== true || typeof x.repair_problem !== "string"))) throw new Error("repair_problem without an open repair");
      if (unitKeys(o.trucks[0]) !== want("busy,expired,holder_name,id,last_drop,status,unit_number", [...unitAdded, ...truckAdded])) throw new Error(`truck keys ${keys(o.trucks[0])}`);
      if (unitKeys(o.trailers[0]) !== want("busy,expired,holder_name,id,status,unit_number", unitAdded)) throw new Error(`trailer keys ${keys(o.trailers[0])}`);
    } finally {
      await svc.from("drivers").delete().eq("id", d);
      await svc.from("trucks").delete().eq("id", t);
      await svc.from("trailers").delete().eq("id", r);
    }
  });
}

// Fix round 1, ruling 8 (asked for by the product stream):
//   * search_load_customers returns each customer's status and, since 0049, the risk
//     fields (credit, factoring, rating, limit, open amount); do-not-use stays excluded;
//   * load_list carries truck_status and trailer_status;
//   * archiving a driver, truck or trailer that a booked or active load names is
//     refused by the database for every client (<kind>_on_active_load, the load
//     number in the detail), whatever the archiver's loads rights; delivered and
//     cancelled loads do not hold it. An assign racing the archive waits on the
//     unit's row (sync_load_assignment takes it FOR SHARE, the archive's UPDATE
//     holds it), so only stable outcomes reach either side.
async function crewOnLoadCase(ctx) {
  const { svc, A, u, check } = ctx;
  const fx = await ltFixtures(ctx);
  const one = async (T, row) => loadMust(await svc.from(T).insert({ organization_id: A, ...row }).select("id").single(), T).id;
  const newDriver = () => one("drivers", { driver_number: `QA-AR${++ltSeq}`, first_name: "Arch", last_name: `Ive ${ltSeq}`, status: "active" });
  const newTruck = () => one("trucks", { unit_number: `QA-ART${++ltSeq}` });
  const newTrailer = () => one("trailers", { unit_number: `QA-ARR${++ltSeq}` });
  const archive = (db, T, id) => db.from(T).update({ archived_at: new Date().toISOString() }).eq("organization_id", A).eq("id", id).select("id");
  const refusedWith = (res, code, loadNumber) => {
    if (!res.error) throw new Error(`expected ${code}, got success ${JSON.stringify(res.data)}`);
    if (res.error.message !== code || res.error.details !== loadNumber) throw new Error(`expected ${code} (${loadNumber}), got ${res.error.code} ${res.error.message} (${res.error.details})`);
  };

  await check("search_load_customers returns each customer's status; prospects and inactive customers are offered, do-not-use is not", async () => {
    const access = await ltViewerAccess(ctx);
    await one("customers", { name: "Zed Prospect Co", status: "prospect" });
    await one("customers", { name: "Zed Idle Co", status: "inactive" });
    await one("customers", { name: "Zed Live Co" });
    await one("customers", { name: "Zed Banned Co", status: "do_not_use" });
    try {
      await setMemberAAccess(ctx, { loads: "edit" });
      const r = ltOk(await u.memberA.db.rpc("search_load_customers", { p_org: A, p_q: "zed" }));
      const got = r.map((c) => `${c.name}:${c.status}`).join(", ");
      if (got !== "Zed Idle Co:inactive, Zed Live Co:active, Zed Prospect Co:prospect") throw new Error(got);
      if (Object.keys(r[0]).sort().join(",") !== "credit_limit_cents,credit_status,factoring_status,id,mc_number,name,open_cents,rating,status") throw new Error(`keys ${Object.keys(r[0])}`);
    } finally {
      await setMemberAAccess(ctx, {});
      void access;
    }
  });

  await check("load_list carries the truck's and the trailer's status (null without one)", async () => {
    const t = await newTruck();
    const r = await newTrailer();
    const withUnits = await ltNew(ctx, { extra: { truck_id: t, trailer_id: r } });
    const without = await ltNew(ctx, { crew: false });
    loadMust(await svc.from("trucks").update({ status: "needs_repair" }).eq("id", t).select("id").single(), "truck status");
    loadMust(await svc.from("trailers").update({ status: "out_of_service" }).eq("id", r).select("id").single(), "trailer status");
    const rows = ltOk(await u.viewerA.db.from("load_list").select("id, truck_status, trailer_status").eq("organization_id", A).in("id", [withUnits, without]));
    const by = Object.fromEntries(rows.map((x) => [x.id, x]));
    if (by[withUnits]?.truck_status !== "needs_repair" || by[withUnits]?.trailer_status !== "out_of_service") throw new Error(JSON.stringify(by[withUnits]));
    if (by[without]?.truck_status !== null || by[without]?.trailer_status !== null) throw new Error(JSON.stringify(by[without]));
  });

  for (const [T, kind] of [["drivers", "driver"], ["trucks", "truck"], ["trailers", "trailer"]]) {
    await check(`archiving a ${kind} on a booked or active load is refused (${kind}_on_active_load, the load number in the detail), for the owner and for a ${T} editor without loads`, async () => {
      const unit = kind === "driver" ? await newDriver() : kind === "truck" ? await newTruck() : await newTrailer();
      const booked = await ltNew(ctx, { crew: false, extra: { [`${kind}_id`]: unit } });
      const number = (await ltRow(ctx, booked)).load_number;
      refusedWith(await archive(u.ownerA.db, T, unit), `${kind}_on_active_load`, number);
      await setMemberAAccess(ctx, { [T]: "edit" });
      try {
        refusedWith(await archive(u.memberA.db, T, unit), `${kind}_on_active_load`, number);
      } finally {
        await setMemberAAccess(ctx, {});
      }
      if ((await svc.from(T).select("archived_at").eq("id", unit).single()).data.archived_at !== null) throw new Error("archived");
    });
  }

  await check("an active (en route) load holds its crew too; a cancelled or delivered one does not", async () => {
    const d = await newDriver();
    const t = await newTruck();
    const r = await newTrailer();
    const id = await ltNew(ctx, { extra: { driver_id: d, truck_id: t, trailer_id: r } });
    await ltWalk(ctx, id, 1);
    const number = (await ltRow(ctx, id)).load_number;
    refusedWith(await archive(u.ownerA.db, "trucks", t), "truck_on_active_load", number);
    ltOk(await ltCancel(ctx, id), "cancel");
    ltOk(await archive(u.ownerA.db, "trucks", t), "archive after cancel");
    // Delivered: walk a fresh load to the end.
    const d2 = await newDriver();
    const t2 = await newTruck();
    const id2 = await ltNew(ctx, { extra: { driver_id: d2, truck_id: t2 } });
    await ltWalk(ctx, id2, 6);
    if ((await ltRow(ctx, id2)).status !== "delivered") throw new Error(`not delivered: ${(await ltRow(ctx, id2)).status}`);
    ltOk(await archive(u.ownerA.db, "drivers", d2), "archive driver after delivery");
    ltOk(await archive(u.ownerA.db, "trucks", t2), "archive truck after delivery");
    // Restoring is never refused, and an already archived unit's further updates are not judged again.
    ltOk(await u.ownerA.db.from("trucks").update({ archived_at: null }).eq("id", t2).select("id"), "restore");
    void r;
    void d;
  });

  // Fix round 2, ruling 1: a delivered load does not return to an active status with crew that cannot haul it.
  await check("a delivered load whose truck, trailer or driver became unusable afterwards cannot step back (asset_archived / driver_inactive); restored, it can", async () => {
    const delivered = async () => {
      const d = await newDriver();
      const t = await newTruck();
      const r = await newTrailer();
      const id = await ltNew(ctx, { extra: { driver_id: d, truck_id: t, trailer_id: r } });
      await ltWalk(ctx, id, 6);
      if ((await ltRow(ctx, id)).status !== "delivered") throw new Error("not delivered");
      return { id, d, t, r };
    };
    const truck = await delivered();
    ltOk(await archive(u.ownerA.db, "trucks", truck.t), "archive the truck of a delivered load");
    ltRefused(await ltStepBack(ctx, truck.id), "asset_archived");
    if ((await ltRow(ctx, truck.id)).status !== "delivered") throw new Error("moved");
    ltOk(await u.ownerA.db.from("trucks").update({ archived_at: null }).eq("id", truck.t).select("id"), "restore");
    if (ltOk(await ltStepBack(ctx, truck.id)) !== "at_receiver") throw new Error("restored truck: no step back");
    const trailer = await delivered();
    ltOk(await archive(u.ownerA.db, "trailers", trailer.r), "archive the trailer");
    ltRefused(await ltStepBack(ctx, trailer.id), "asset_archived");
    const driver = await delivered();
    ltOk(await u.ownerA.db.from("drivers").update({ status: "terminated", terminated_on: "2026-11-01" }).eq("id", driver.d).select("id"), "terminate");
    ltRefused(await ltStepBack(ctx, driver.id), "driver_inactive");
    const archivedDriver = await delivered();
    ltOk(await archive(u.ownerA.db, "drivers", archivedDriver.d), "archive the driver");
    const res = await ltStepBack(ctx, archivedDriver.id);
    ltRefused(res, "driver_inactive");
    if (res.error.details !== "driver_id") throw new Error(`detail ${res.error.details}`);
  });

  await check("race, 24 rounds: archiving a truck against assign_load putting it on a booked load — archived and assign refused (asset_archived), or assigned and archive refused (truck_on_active_load)", async () => {
    const outcomes = { "archived, assign refused": 0, "assigned, archive refused": 0 };
    for (let round = 0; round < 24; round++) {
      const t = await newTruck();
      const id = await ltNew(ctx, { crew: false });
      const { updated_at } = await ltRow(ctx, id);
      const [a, z] = await Promise.all([
        u.ownerA.db.rpc("assign_load", { p_org: A, p_load_id: id, p_expected_updated_at: updated_at, p_driver_id: fx.drivers[2], p_truck_id: t, p_trailer_id: null }),
        archive(u.ownerA.db, "trucks", t),
      ]);
      const assigned = !a.error;
      const archived = !z.error;
      if (assigned && archived) throw new Error(`round ${round}: both succeeded`);
      if (!assigned && !archived) throw new Error(`round ${round}: both refused: ${a.error.message} / ${z.error.message}`);
      if (assigned && z.error.message !== "truck_on_active_load") throw new Error(`round ${round}: archive refused with ${z.error.code} ${z.error.message}`);
      if (archived && ltCode(a) !== "asset_archived") throw new Error(`round ${round}: assign refused with ${a.error.code} ${a.error.message}`);
      outcomes[assigned ? "assigned, archive refused" : "archived, assign refused"]++;
      // Free the load for the next round's driver: cancel it.
      if (assigned) ltOk(await ltCancel(ctx, id), "cancel");
    }
    console.log(`  race outcomes: ${JSON.stringify(outcomes)}`);
  });
}

// The pickers: owner rights, so a loads editor without customers or places can
// pick; the room is always p_org, checked against the caller's edit right
// there; %, _ and \ are taken literally; at most 20.
async function loadPickersCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  await ltFixtures(ctx);
  const one = async (org, T, row) => loadMust(await svc.from(T).insert({ organization_id: org, ...row }).select("id").single(), T).id;
  const freight = await one(A, "customers", { name: "100% Freight" });
  const lake = await one(A, "customers", { name: "Lake_Side Foods" });
  await one(A, "customers", { name: "Acme Haul", status: "do_not_use" });
  await one(A, "customers", { name: "Old Co", archived_at: new Date().toISOString() });
  for (let i = 1; i <= 25; i++) await one(A, "places", { name: `Dock ${String(i).padStart(2, "0")}`, address_line1: "5 Pier Rd", city: "Duluth", state: "MN", timezone: "America/Chicago" });
  const names = (res) => ltOk(res).map((r) => r.name);
  const same = (got, want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  };
  const access = await ltViewerAccess(ctx);
  try {
    await setMemberAAccess(ctx, { loads: "edit" });
    await check("member A (loads edit only) reads no customers directly, but finds them through search_load_customers", async () => {
      ctx.expect.rows(await u.memberA.db.from("customers").select("id").eq("organization_id", A), 0);
      same(names(await u.memberA.db.rpc("search_load_customers", { p_org: A, p_q: "fre" })), ["100% Freight"]);
    });
    await check("% and _ are literal; do-not-use and archived customers are not offered", async () => {
      same(names(await u.memberA.db.rpc("search_load_customers", { p_org: A, p_q: "%" })), ["100% Freight"]);
      same(names(await u.memberA.db.rpc("search_load_customers", { p_org: A, p_q: "_" })), ["Lake_Side Foods"]);
      same(names(await u.memberA.db.rpc("search_load_customers", { p_org: A, p_q: "acme" })), []);
      same(names(await u.memberA.db.rpc("search_load_customers", { p_org: A, p_q: "old" })), []);
      same(names(await u.memberA.db.rpc("search_load_customers", { p_org: A, p_q: "\\" })), []);
    });
    await check("owner B with p_org = A → forbidden; with p_org = B never A's rows", async () => {
      ltRefused(await u.ownerB.db.rpc("search_load_customers", { p_org: A, p_q: "fre" }), "forbidden");
      if (names(await u.ownerB.db.rpc("search_load_customers", { p_org: B, p_q: "" })).some((n) => n === "100% Freight")) throw new Error("A's row in B");
      ltRefused(await u.ownerB.db.rpc("search_load_places", { p_org: A, p_q: "dock" }), "forbidden");
      ltRefused(await u.ownerB.db.rpc("load_places_by_id", { p_org: A, p_ids: [ltFx[A].pickups[0]] }), "forbidden");
      ltRefused(await u.ownerB.db.rpc("load_filter_customers", { p_org: A }), "forbidden");
    });
    await check("two rooms: member A with loads edit in A and B gets only p_org's rows", async () => {
      loadMust(await svc.from("organization_members").insert({ organization_id: B, user_id: u.memberA.id, module_access: { loads: "edit" } }).select("id").single(), "membership B");
      try {
        await one(B, "customers", { name: "100% Freight B" });
        same(names(await u.memberA.db.rpc("search_load_customers", { p_org: A, p_q: "fre" })), ["100% Freight"]);
        same(names(await u.memberA.db.rpc("search_load_customers", { p_org: B, p_q: "fre" })), ["100% Freight B"]);
      } finally {
        await svc.from("organization_members").delete().eq("organization_id", B).eq("user_id", u.memberA.id);
      }
    });
    await check("25 places named Dock 01…Dock 25 → search_load_places returns 20, with the PlaceOption columns", async () => {
      const r = ltOk(await u.memberA.db.rpc("search_load_places", { p_org: A, p_q: "dock" }));
      if (r.length !== 20 || r[0].name !== "Dock 01") throw new Error(`${r.length} rows, first ${r[0]?.name}`);
      for (const k of ["id", "name", "city", "state", "zip", "timezone", "lat", "lng", "is_banned"]) if (!(k in r[0])) throw new Error(`missing ${k}`);
      const byId = ltOk(await u.memberA.db.rpc("load_places_by_id", { p_org: A, p_ids: [ltFx[A].pickups[0], ltFx[A].deliveries[1]] }));
      if (byId.length !== 2 || byId.some((p) => p.timezone !== "America/Chicago")) throw new Error(JSON.stringify(byId));
    });
    await check("viewer A (loads view) → forbidden for the pickers; load_filter_customers lists customers with loads", async () => {
      ltRefused(await u.viewerA.db.rpc("search_load_places", { p_org: A, p_q: "dock" }), "forbidden");
      ltRefused(await u.viewerA.db.rpc("search_load_customers", { p_org: A, p_q: "fre" }), "forbidden");
      const f = ltOk(await u.viewerA.db.rpc("load_filter_customers", { p_org: A }));
      if (!f.some((c) => c.id === ltFx[A].customer) || f.some((c) => c.id === freight || c.id === lake)) throw new Error(JSON.stringify(f));
    });
    await check("anon cannot execute any load function", async () => {
      for (const [fn, args] of [
        ["save_load", { p_org: A, p_load_id: null, p_expected_updated_at: null, p_load: {}, p_stops: [], p_charges: [] }],
        ["advance_load", { p_org: A, p_load_id: A, p_expected_updated_at: null }],
        ["load_form_options", { p_org: A }],
        ["search_load_customers", { p_org: A, p_q: "a" }],
      ]) {
        const r = await ctx.anon.rpc(fn, args);
        if (!r.error || !["42501", "PGRST202"].includes(r.error.code)) throw new Error(`${fn}: ${JSON.stringify(r.error ?? r.data)}`);
      }
    });
    await check("clients cannot call trigger functions or set_config through PostgREST", async () => {
      for (const [fn, args] of [["log_load_status_change", {}], ["sync_load_assignment", {}], ["guard_load_stops", {}], ["set_config", { setting_name: "tms.status_at", new_value: "2000-01-01", is_local: true }]]) {
        const r = await u.ownerA.db.rpc(fn, args);
        if (!r.error) throw new Error(`${fn} answered`);
      }
    });
  } finally {
    await setMemberAAccess(ctx, {});
    await ltSetViewerAccess(ctx, access);
  }
}

// Rulings 1 and 3: the room comes first and bounds every function; the rules
// hold for a direct PostgREST write as well as through the functions.
async function loadDirectWritesCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const fx = await ltFixtures(ctx);
  const P = fx.pickups, D = fx.deliveries;
  const db = u.ownerA.db;
  const access = await ltViewerAccess(ctx);

  await check("ruling 1: a load of A addressed with p_org = B by a member of both is not_found; save_load with another organization_id in the JSON is refused", async () => {
    const id = await ltNew(ctx);
    ltRefused(await db.rpc("advance_load", { p_org: B, p_load_id: id, p_expected_updated_at: (await ltRow(ctx, id)).updated_at }), "not_found");
    ltRefused(await u.platform.db.rpc("cancel_load", { p_org: B, p_load_id: id, p_expected_updated_at: (await ltRow(ctx, id)).updated_at, p_note: "x" }), "not_found");
    ltRefused(await ltSave(db, A, null, null, { organization_id: B, customer_id: fx.customer, load_type: "spot" }, [ltStop("pickup", P[0], 1), ltStop("delivery", D[0], 2)]), "forbidden");
  });

  await check("an archived load is not_found for every function", async () => {
    const id = await ltNew(ctx);
    const { updated_at } = await ltRow(ctx, id);
    loadMust(await svc.from("loads").update({ archived_at: new Date().toISOString() }).eq("id", id).select("id").single(), "archive");
    const exp = (await ltRow(ctx, id)).updated_at;
    ltRefused(await db.rpc("advance_load", { p_org: A, p_load_id: id, p_expected_updated_at: exp }), "not_found");
    ltRefused(await db.rpc("assign_load", { p_org: A, p_load_id: id, p_expected_updated_at: exp, p_driver_id: null, p_truck_id: null, p_trailer_id: null }), "not_found");
    ltRefused(await ltSave(db, A, id, exp, { customer_id: fx.customer, load_type: "spot" }, [ltStop("pickup", P[0], 1), ltStop("delivery", D[0], 2)]), "not_found");
    ltRefused(await db.from("loads").update({ notes: "x" }).eq("id", id).select("id"), "not_found");
    void updated_at;
  });

  await check("3a: reached stops are immutable to direct writes: no delete, no new place, type or sequence; nothing inserted before them", async () => {
    const id = await ltNew(ctx, { stops: [ltStop("pickup", P[0], 1), ltStop("delivery", D[0], 2), ltStop("delivery", D[1], 3)] });
    await ltWalk(ctx, id, 4); // en_route_to_receiver, current stop 2 not yet reached
    const [p, d1, d2] = await ltStops(ctx, id);
    ltRefused(await db.from("load_stops").delete().eq("id", p.id), "stop_locked");
    ltRefused(await db.from("load_stops").update({ place_id: P[1] }).eq("id", p.id), "stop_locked");
    ltRefused(await db.from("load_stops").update({ stop_type: "delivery" }).eq("id", p.id), "stop_locked");
    ltRefused(await db.from("load_stops").update({ sequence: 9 }).eq("id", p.id), "stop_locked");
    // The current stop's type is locked before arrival; its place and window are not.
    ltRefused(await db.from("load_stops").update({ stop_type: "pickup" }).eq("id", d1.id), "stop_locked");
    ltRefused(await db.from("load_stops").update({ sequence: 3 }).eq("id", d1.id), "stop_locked");
    ltRefused(await db.from("load_stops").delete().eq("id", d1.id), "stop_locked");
    ltRefused(await db.from("load_stops").insert({ organization_id: A, load_id: id, sequence: 2, stop_type: "delivery", place_id: D[2], appointment_start: ltAt(2) }), "stop_locked");
    ltRefused(await db.from("load_stops").update({ sequence: 2 }).eq("id", d2.id), "stop_locked");
    ltOk(await db.from("load_stops").update({ place_id: D[2], appointment_start: ltAt(4) }).eq("id", d1.id).select("id"), "current stop's place before arrival");
    ltOk(await db.from("load_stops").update({ notes: "Call ahead" }).eq("id", p.id).select("id"), "notes of a reached stop");
    ltOk(await db.from("load_stops").insert({ organization_id: A, load_id: id, sequence: 4, stop_type: "delivery", place_id: D[3], appointment_start: ltAt(5) }).select("id"), "append after");
    await ltAssertConsistent(ctx, id);
  });

  await check("3a: every stop of a delivered load is locked; no new stop", async () => {
    const id = await ltNew(ctx);
    await ltWalk(ctx, id, 6);
    const [p, d] = await ltStops(ctx, id);
    ltRefused(await db.from("load_stops").insert({ organization_id: A, load_id: id, sequence: 3, stop_type: "delivery", place_id: D[1], appointment_start: ltAt(5) }), "stop_locked");
    ltRefused(await db.from("load_stops").delete().eq("id", d.id), "stop_locked");
    ltRefused(await db.from("load_stops").update({ place_id: D[2] }).eq("id", d.id), "stop_locked");
    ltRefused(await db.from("load_stops").update({ stop_type: "delivery" }).eq("id", p.id), "stop_locked");
  });

  try {
    await ltSetViewerAccess(ctx, { ...access, accounting: "edit" });
    await check("3b: while billed, charges cannot be inserted, changed or deleted (charges_locked); the load and stops only take notes (billing_started); after a reset they can", async () => {
      const id = await ltNew(ctx, { charges: [{ id: null, kind: "linehaul", amount_cents: 250000, description: null }] });
      await ltWalk(ctx, id, 6);
      ltOk(await ltReady(ctx, id), "ready_to_bill");
      const invoiceId = ltOk(await ltInvoice(ctx, id), "billed through the invoice");
      const [c] = await ltCharges(ctx, id);
      const [p] = await ltStops(ctx, id);
      ltRefused(await db.from("load_charges").insert({ organization_id: A, load_id: id, kind: "misc", amount_cents: 100 }), "charges_locked");
      ltRefused(await db.from("load_charges").update({ amount_cents: 1 }).eq("id", c.id), "charges_locked");
      ltRefused(await db.from("load_charges").delete().eq("id", c.id), "charges_locked");
      ltRefused(await db.from("loads").update({ customer_ref: "PO-1" }).eq("id", id), "billing_started");
      ltRefused(await db.from("loads").update({ truck_id: fx.trucks[2] }).eq("id", id), "billing_started");
      ltRefused(await db.from("load_stops").update({ appointment_start: ltAt(3) }).eq("id", p.id), "billing_started");
      ltOk(await db.from("loads").update({ notes: "Invoice 4471" }).eq("id", id).select("id"), "load notes");
      ltOk(await db.from("load_stops").update({ notes: "Gate 4" }).eq("id", p.id).select("id"), "stop notes");
      const l = await ltRow(ctx, id);
      const stops = (await ltStops(ctx, id)).map((s) => ({ id: s.id, stop_type: s.stop_type, place_id: s.place_id, appointment_start: s.appointment_start, appointment_end: null, reference: null, notes: s.notes }));
      const load = { customer_id: fx.customer, load_type: "spot", driver_id: l.driver_id, truck_id: l.truck_id, notes: "Invoice 4471" };
      ltRefused(await ltSave(db, A, id, l.updated_at, load, stops, [{ id: c.id, kind: "linehaul", amount_cents: 260000, description: null }]), "charges_locked");
      ltOk(await ltSave(db, A, id, l.updated_at, { ...load, notes: "Invoice 4471 sent" }, stops, [{ id: c.id, kind: "linehaul", amount_cents: 250000, description: null }]), "notes only through save_load");
      ltRefused(await ltBilling(ctx, id, "ready_to_bill", "Rate corrected"), "invoice_required");
      ltOk(await ltVoid(ctx, invoiceId, "Rate corrected"), "reset by voiding the invoice");
      ltOk(await db.from("load_charges").update({ amount_cents: 260000 }).eq("id", c.id).select("id"), "charge after the reset");
    });
  } finally {
    await ltSetViewerAccess(ctx, access);
  }

  await check("3c: a cancelled load cannot be changed by any route (load_cancelled)", async () => {
    const id = await ltNew(ctx, { charges: [{ id: null, kind: "linehaul", amount_cents: 1000, description: null }] });
    ltOk(await ltCancel(ctx, id));
    const [p] = await ltStops(ctx, id);
    const [c] = await ltCharges(ctx, id);
    ltRefused(await db.from("loads").update({ notes: "x" }).eq("id", id), "load_cancelled");
    ltRefused(await db.from("load_stops").update({ notes: "x" }).eq("id", p.id), "load_cancelled");
    ltRefused(await db.from("load_stops").insert({ organization_id: A, load_id: id, sequence: 3, stop_type: "delivery", place_id: D[1], appointment_start: ltAt(5) }), "load_cancelled");
    ltRefused(await db.from("load_charges").insert({ organization_id: A, load_id: id, kind: "misc", amount_cents: 1 }), "load_cancelled");
    ltRefused(await db.from("load_charges").delete().eq("id", c.id), "load_cancelled");
    ltRefused(await ltAssign(ctx, id, fx.drivers[1], fx.trucks[1], null), "load_cancelled");
    ltRefused(await ltBilling(ctx, id, "ready_to_bill", null, db), "not_delivered");
  });

  await check("3c: a direct write may not leave an active load without a route, or a status its stops contradict (stops_invalid)", async () => {
    const id = await ltNew(ctx);
    await ltWalk(ctx, id, 3); // loaded at the pickup; the delivery is free
    const [, d] = await ltStops(ctx, id);
    ltRefused(await db.from("load_stops").delete().eq("id", d.id), "stops_invalid");
    ltRefused(await db.from("load_stops").update({ stop_type: "pickup" }).eq("id", d.id), "stops_invalid");
    await ltAssertConsistent(ctx, id);
    // A booked load with only a pickup cannot become assigned by a direct crew write.
    const b = loadMust(await db.from("loads").insert({ organization_id: A, customer_id: fx.customer }).select("id").single(), "booked load").id;
    ltOk(await db.from("load_stops").insert({ organization_id: A, load_id: b, sequence: 1, stop_type: "pickup", place_id: P[0], appointment_start: ltAt(1) }).select("id"), "one pickup");
    ltRefused(await db.from("loads").update({ driver_id: fx.drivers[0], truck_id: fx.trucks[0] }).eq("id", b), "stops_invalid");
    // A direct insert with driver and truck would be assigned without a route.
    ltRefused(await db.from("loads").insert({ organization_id: A, customer_id: fx.customer, driver_id: fx.drivers[0], truck_id: fx.trucks[0] }), "stops_invalid");
    // Removing the crew of an active load.
    ltRefused(await db.from("loads").update({ truck_id: null }).eq("id", id), "crew_required");
  });

  await check("3d: a direct write that leaves a gap in the sequences is refused at commit; duplicates too", async () => {
    const id = await ltNew(ctx, { crew: false });
    const [, d] = await ltStops(ctx, id);
    ltRefused(await db.from("load_stops").insert({ organization_id: A, load_id: id, sequence: 4, stop_type: "delivery", place_id: D[1], appointment_start: ltAt(5) }), "stops_invalid");
    ltRefused(await db.from("load_stops").update({ sequence: 5 }).eq("id", d.id), "stops_invalid");
    ltRefused(await db.from("load_stops").insert({ organization_id: A, load_id: id, sequence: 2, stop_type: "delivery", place_id: D[1], appointment_start: ltAt(5) }), "stops_invalid");
    ltOk(await db.from("load_stops").insert({ organization_id: A, load_id: id, sequence: 3, stop_type: "delivery", place_id: D[1], appointment_start: ltAt(5) }).select("id"), "the next number");
  });

  await check("3e: references at save time: a deactivated member, a terminated driver, an archived truck or trailer are field errors; an old one does not block an unrelated edit", async () => {
    const member = await memberIdOf(ctx, A, u.memberA.id);
    // Decision 13 (0027): a load's dispatcher must have the loads right when named, so member A gets loads view
    // for the load's creation; what is checked here is the later deactivation, as before.
    const rightsBefore = loadMust(await svc.from("organization_members").select("module_access").eq("id", member).single(), "member A rights").module_access;
    await setMemberAAccess(ctx, { ...rightsBefore, loads: "view" });
    const term = loadMust(await svc.from("drivers").insert({ organization_id: A, driver_number: `QA-LB${++ltSeq}`, first_name: "Old", last_name: "Hand", status: "active" }).select("id").single(), "driver").id;
    const truck = loadMust(await svc.from("trucks").insert({ organization_id: A, unit_number: `QA-LBT${++ltSeq}` }).select("id").single(), "truck").id;
    const trailer = loadMust(await svc.from("trailers").insert({ organization_id: A, unit_number: `QA-LBR${++ltSeq}` }).select("id").single(), "trailer").id;
    const id = await ltNew(ctx, { extra: { driver_id: term, truck_id: truck, trailer_id: trailer, dispatcher_member_id: member } });
    loadMust(await svc.from("organization_members").update({ is_active: false }).eq("id", member).select("id").single(), "deactivate");
    try {
      loadMust(await svc.from("drivers").update({ status: "terminated", terminated_on: "2026-11-01" }).eq("id", term).select("id").single(), "terminate");
      loadMust(await svc.from("trucks").update({ archived_at: new Date().toISOString() }).eq("id", truck).select("id").single(), "archive truck");
      loadMust(await svc.from("trailers").update({ archived_at: new Date().toISOString() }).eq("id", trailer).select("id").single(), "archive trailer");
      const l = await ltRow(ctx, id);
      const stops = (await ltStops(ctx, id)).map((s) => ({ id: s.id, stop_type: s.stop_type, place_id: s.place_id, appointment_start: s.appointment_start, appointment_end: null, reference: null, notes: null }));
      const load = { customer_id: fx.customer, load_type: "spot", driver_id: term, truck_id: truck, trailer_id: trailer, dispatcher_member_id: member };
      ltOk(await ltSave(db, A, id, l.updated_at, { ...load, notes: "Unrelated" }, stops), "unrelated edit");
      const fresh = await ltNew(ctx, { crew: false });
      const f = await ltRow(ctx, fresh);
      const fStops = (await ltStops(ctx, fresh)).map((s) => ({ id: s.id, stop_type: s.stop_type, place_id: s.place_id, appointment_start: s.appointment_start, appointment_end: null, reference: null, notes: null }));
      const base = { customer_id: fx.customer, load_type: "spot" };
      for (const [extra, code, field] of [
        [{ sales_rep_member_id: member }, "invalid_choice", "sales_rep_member_id"],
        [{ driver_id: term }, "driver_inactive", "driver_id"],
        [{ truck_id: truck }, "asset_archived", "truck_id"],
        [{ trailer_id: trailer }, "asset_archived", "trailer_id"],
      ]) {
        const r = await ltSave(db, A, fresh, f.updated_at, { ...base, ...extra }, fStops);
        ltRefused(r, code);
        if (r.error.details !== field) throw new Error(`field ${r.error.details}, want ${field}`);
      }
      ltRefused(await db.from("loads").update({ driver_id: term }).eq("id", fresh), "driver_inactive");
      ltRefused(await db.from("loads").update({ dispatcher_member_id: member }).eq("id", fresh), "invalid_choice");
    } finally {
      await svc.from("organization_members").update({ is_active: true, module_access: rightsBefore }).eq("id", member);
    }
  });

  await check("a direct stop or charge write of a viewer or of room B's owner is refused (42501)", async () => {
    const id = await ltNew(ctx, { crew: false });
    ctx.expect.denied(await u.viewerA.db.from("load_stops").insert({ organization_id: A, load_id: id, sequence: 3, stop_type: "delivery", place_id: D[1], appointment_start: ltAt(5) }));
    ctx.expect.denied(await u.ownerB.db.from("load_charges").insert({ organization_id: A, load_id: id, kind: "misc", amount_cents: 1 }));
  });
}

// Ruling 4: names in load_event_list. A loads viewer sees the names of current
// and former members of the load's room; any other actor (a platform admin
// acting in a room he is not a member of) reads "Platform support".
// Team loads (0042): loads.co_driver_id needs a driver and someone else, a driver of the room,
// with the driver's checks (sync_load_assignment, DETAIL co_driver_id); assign_load writes it;
// the views name it; a driver on either seat of a live load cannot be archived.
// Dispatchers (0042 §4): who may reassign (drivers edit, plus loads edit when the
// loads move; loads edit for loads), room isolation, the kept count, the target
// check, the board's row details and the summary of the active room only.
let dsSeq = 0;
async function dispatchersCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const n = ++dsSeq;
  const one = async (org, T, row) => loadMust(await svc.from(T).insert({ organization_id: org, ...row }).select("id").single(), T).id;
  const member = async (org, user) => loadMust(await svc.from("organization_members").select("id").eq("organization_id", org).eq("user_id", user).single(), "member").id;
  const mOwner = await member(A, u.ownerA.id);
  const mViewer = await member(A, u.viewerA.id);
  const mMember = await member(A, u.memberA.id);
  const d = await one(A, "drivers", { driver_number: `QA-DS${n}A`, first_name: "Dina", last_name: `Dispatch ${n}`, status: "active", fleet_manager_member_id: mOwner, home_city: "Dayton", home_state: "OH" });
  const dFree = await one(A, "drivers", { driver_number: `QA-DS${n}F`, first_name: "Fay", last_name: `Free ${n}`, status: "active", home_city: "Peoria", home_state: "IL" });
  const dB = await one(B, "drivers", { driver_number: `QA-DS${n}B`, first_name: "Bo", last_name: `Other ${n}`, status: "active" });
  const truck = await one(A, "trucks", { unit_number: `QA-DST${n}` });
  const customer = await one(A, "customers", { name: `QA Dispatch Freight ${n}` });
  const from = await one(A, "places", { name: `QA Dispatch Mill ${n}`, address_line1: "1 Mill Rd", city: "Joliet", state: "IL", timezone: "America/Chicago" });
  const to = await one(A, "places", { name: `QA Dispatch DC ${n}`, address_line1: "2 Dock St", city: "Columbus", state: "OH", timezone: "America/New_York" });
  let day = 0;
  const load = async (row) => {
    const id = await one(A, "loads", { customer_id: customer, status: "assigned", driver_id: d, truck_id: truck, ...row });
    const at = (h) => new Date(Date.UTC(2031, 5, 2 + 2 * day, h)).toISOString();
    const done = row.status === "delivered" ? (h) => ({ arrived_at: at(h), departed_at: at(h + 1) }) : () => ({});
    loadMust(await svc.from("load_stops").insert([
      { organization_id: A, load_id: id, sequence: 1, place_id: from, stop_type: "pickup", appointment_start: at(14), ...done(14) },
      { organization_id: A, load_id: id, sequence: 2, place_id: to, stop_type: "delivery", appointment_start: at(40), ...done(40) },
    ]).select("id"), "stops");
    day += 1;
    return id;
  };
  const lMine = await load({ dispatcher_member_id: mOwner });
  const lOther = await load({ dispatcher_member_id: mViewer });
  const lNone = await load({});
  const lDelivered = await load({ status: "delivered", delivered_at: "2031-12-31T00:00:00Z", dispatcher_member_id: mOwner });
  const lCancelled = await load({ status: "cancelled", cancelled_at: new Date().toISOString(), driver_id: null, truck_id: null, dispatcher_member_id: mOwner });
  const loads = [lMine, lOther, lNone, lDelivered, lCancelled];
  const disp = async (id) => loadMust(await svc.from("loads").select("dispatcher_member_id").eq("id", id).single(), "load").dispatcher_member_id;
  const fm = async (id) => loadMust(await svc.from("drivers").select("fleet_manager_member_id").eq("id", id).single(), "driver").fleet_manager_member_id;
  const code = (r, c, msg) => {
    if (r.error?.code !== c || (msg && r.error.message !== msg)) throw new Error(JSON.stringify(r));
  };
  try {
    await check("drivers edit without loads edit: drivers move, loads do not (42501 with p_move_loads)", async () => {
      await setMemberAAccess(ctx, { drivers: "edit", loads: "view", dispatch: "view" });
      code(await u.memberA.db.rpc("reassign_drivers_dispatcher", { p_org: A, p_driver_ids: [d], p_to: mViewer, p_move_loads: true }), "42501", "forbidden");
      code(await u.memberA.db.rpc("reassign_loads_dispatcher", { p_org: A, p_load_ids: [lMine], p_to: mViewer }), "42501", "forbidden");
      await setMemberAAccess(ctx, { loads: "edit" });
      code(await u.memberA.db.rpc("reassign_drivers_dispatcher", { p_org: A, p_driver_ids: [d], p_to: mViewer, p_move_loads: false }), "42501", "forbidden");
      if ((await fm(d)) !== mOwner || (await disp(lMine)) !== mOwner) throw new Error("changed");
    });
    await check("a loads viewer cannot reassign anything", async () => {
      code(await u.viewerA.db.rpc("reassign_loads_dispatcher", { p_org: A, p_load_ids: [lMine], p_to: mViewer }), "42501", "forbidden");
      code(await u.viewerA.db.rpc("reassign_drivers_dispatcher", { p_org: A, p_driver_ids: [d], p_to: mViewer, p_move_loads: false }), "42501", "forbidden");
    });
    await check("owner B cannot move room A's drivers; owner A's call skips room B's driver", async () => {
      code(await u.ownerB.db.rpc("reassign_drivers_dispatcher", { p_org: A, p_driver_ids: [d], p_to: null, p_move_loads: true }), "42501", "forbidden");
      const r = await u.ownerA.db.rpc("reassign_drivers_dispatcher", { p_org: A, p_driver_ids: [dB], p_to: mViewer, p_move_loads: true });
      if (r.error || r.data.drivers.length !== 0 || r.data.loads.length !== 0) throw new Error(JSON.stringify(r));
      if ((await fm(dB)) !== null) throw new Error("B's driver changed");
    });
    await check("a target without loads access is invalid_choice", async () => {
      await setMemberAAccess(ctx, {});
      code(await u.ownerA.db.rpc("reassign_drivers_dispatcher", { p_org: A, p_driver_ids: [d], p_to: mMember, p_move_loads: false }), "P0001", "invalid_choice");
      code(await u.ownerA.db.rpc("reassign_loads_dispatcher", { p_org: A, p_load_ids: [lMine], p_to: mMember }), "P0001", "invalid_choice");
    });
    await check("to No dispatcher: the previous dispatcher's open load moves, another's is kept, delivered stays", async () => {
      const r = await u.ownerA.db.rpc("reassign_drivers_dispatcher", { p_org: A, p_driver_ids: [d], p_to: null, p_move_loads: true });
      if (r.error) throw new Error(JSON.stringify(r));
      const got = { drivers: r.data.drivers, loads: r.data.loads, loads_kept: r.data.loads_kept };
      const want = { drivers: [{ id: d, from: mOwner }], loads: [{ id: lMine, from: mOwner }], loads_kept: 1 };
      if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(JSON.stringify(r.data));
      if ((await fm(d)) !== null || (await disp(lMine)) !== null || (await disp(lOther)) !== mViewer || (await disp(lDelivered)) !== mOwner) throw new Error("rows");
    });
    await check("back to the owner: loads without a dispatcher follow, the other dispatcher's is kept", async () => {
      const r = await u.ownerA.db.rpc("reassign_drivers_dispatcher", { p_org: A, p_driver_ids: [d], p_to: mOwner, p_move_loads: true });
      if (r.error) throw new Error(JSON.stringify(r));
      const moved = r.data.loads.map((l) => l.id).sort();
      if (JSON.stringify(moved) !== JSON.stringify([lMine, lNone].sort()) || r.data.loads_kept !== 1 || r.data.drivers.length !== 1) throw new Error(JSON.stringify(r.data));
    });
    await check("reassign_loads_dispatcher moves an open and a delivered load, keeps a cancelled one", async () => {
      const r = await u.ownerA.db.rpc("reassign_loads_dispatcher", { p_org: A, p_load_ids: [lOther, lDelivered, lCancelled], p_to: null });
      if (r.error) throw new Error(JSON.stringify(r));
      const moved = r.data.loads.map((l) => l.id).sort();
      if (JSON.stringify(moved) !== JSON.stringify([lOther, lDelivered].sort()) || r.data.loads_kept !== 1) throw new Error(JSON.stringify(r.data));
      if ((await disp(lCancelled)) !== mOwner || (await disp(lDelivered)) !== null) throw new Error("rows");
    });
    await check("planner_driver_list gives the dispatcher and the next availability (home when free)", async () => {
      const rows = loadMust(await u.ownerA.db.from("planner_driver_list").select("driver_id, dispatcher_member_id, dispatcher_name, next_available_city, next_available_state, next_available_at").eq("organization_id", A).in("driver_id", [d, dFree]), "board");
      const free = rows.find((r) => r.driver_id === dFree);
      const busy = rows.find((r) => r.driver_id === d);
      if (!busy || busy.dispatcher_member_id !== mOwner || !busy.dispatcher_name) throw new Error(JSON.stringify(busy));
      if (!free || free.dispatcher_member_id !== null || free.dispatcher_name !== null || free.next_available_city !== "Peoria" || free.next_available_state !== "IL" || !free.next_available_at) throw new Error(JSON.stringify(free));
    });
    await check("dispatcher_summary: room A's members only (and No dispatcher); owner B is refused for room A", async () => {
      const r = await u.ownerA.db.rpc("dispatcher_summary", { p_org: A });
      if (r.error) throw new Error(JSON.stringify(r));
      const members = new Set(loadMust(await svc.from("organization_members").select("id").eq("organization_id", A), "members").map((m) => m.id));
      if (!r.data.every((row) => row.member_id === null || members.has(row.member_id))) throw new Error(JSON.stringify(r.data));
      const mine = r.data.find((row) => row.member_id === mOwner);
      if (!mine || mine.drivers < 1 || mine.open_loads < 2 || !mine.name) throw new Error(JSON.stringify(mine));
      if (!r.data.some((row) => row.member_id === null && row.drivers >= 1 && row.available_now >= 1)) throw new Error("no No-dispatcher row");
      code(await u.ownerB.db.rpc("dispatcher_summary", { p_org: A }), "42501", "forbidden");
    });
    await check("dispatcher_options: room A's members with the loads right; a drivers-only member may read it; owner B is refused", async () => {
      await setMemberAAccess(ctx, { drivers: "view" });
      const r = await u.memberA.db.rpc("dispatcher_options", { p_org: A });
      if (r.error) throw new Error(JSON.stringify(r));
      const ids = r.data.map((x) => x.id);
      if (!ids.includes(mOwner) || ids.includes(mMember) || !r.data.every((x) => x.name)) throw new Error(JSON.stringify(r.data));
      const members = new Set(loadMust(await svc.from("organization_members").select("id").eq("organization_id", A), "members").map((m) => m.id));
      if (!ids.every((id) => members.has(id))) throw new Error("another room's member");
      await setMemberAAccess(ctx, {});
      code(await u.memberA.db.rpc("dispatcher_options", { p_org: A }), "42501", "forbidden");
      code(await u.ownerB.db.rpc("dispatcher_options", { p_org: A }), "42501", "forbidden");
    });
  } finally {
    await setMemberAAccess(ctx, {});
    await svc.from("loads").update({ status: "cancelled", cancelled_at: new Date().toISOString(), archived_at: new Date().toISOString() }).in("id", loads);
    await svc.from("drivers").update({ archived_at: new Date().toISOString() }).in("id", [d, dFree, dB]);
  }
}

async function teamLoadCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const fx = await ltFixtures(ctx);
  const db = u.ownerA.db;
  const extra = [];
  const driver = async (org, row) => {
    const id = loadMust(await svc.from("drivers").insert({ organization_id: org, driver_number: `QA-TM${++ltSeq}`, first_name: "Tess", last_name: `Team ${ltSeq}`, status: "active", ...row }).select("id").single(), "driver").id;
    extra.push(id);
    return id;
  };
  let id = null;
  try {
    await check("save_load keeps a co-driver; load_list and planner_load_list name it", async () => {
      id = await ltNew(ctx, { extra: { co_driver_id: fx.drivers[1] } });
      const row = await ltRow(ctx, id);
      if (row.co_driver_id !== fx.drivers[1] || row.status !== "assigned") throw new Error(JSON.stringify(row));
      const l = loadMust(await db.from("load_list").select("co_driver_id, co_driver_name").eq("organization_id", A).eq("id", id).single(), "list");
      const p = loadMust(await db.from("planner_load_list").select("co_driver_name").eq("organization_id", A).eq("id", id).maybeSingle(), "planner");
      if (l.co_driver_id !== fx.drivers[1] || !l.co_driver_name || (p && p.co_driver_name !== l.co_driver_name)) throw new Error(JSON.stringify({ l, p }));
    });
    await check("the same person on both seats, or a co-driver without a driver, is refused (23514)", async () => {
      const same = await ltSave(db, A, null, null, { customer_id: fx.customer, load_type: "spot", driver_id: fx.drivers[2], co_driver_id: fx.drivers[2] }, [ltStop("pickup", fx.pickups[0], 1), ltStop("delivery", fx.deliveries[0], 9)]);
      if (same.error?.code !== "23514" || !/loads_co_driver_distinct/.test(same.error.message)) throw new Error(JSON.stringify(same));
      const lone = await ltSave(db, A, null, null, { customer_id: fx.customer, load_type: "spot", co_driver_id: fx.drivers[2] }, [ltStop("pickup", fx.pickups[0], 1), ltStop("delivery", fx.deliveries[0], 9)]);
      if (lone.error?.code !== "23514" || !/loads_co_driver_needs_driver/.test(lone.error.message)) throw new Error(JSON.stringify(lone));
    });
    await check("a co-driver of another room is refused by the foreign key (23503)", async () => {
      const other = await driver(B, {});
      const { updated_at } = await ltRow(ctx, id);
      const r = await db.rpc("assign_load", { p_org: A, p_load_id: id, p_expected_updated_at: updated_at, p_driver_id: fx.drivers[0], p_truck_id: fx.trucks[0], p_trailer_id: null, p_co_driver_id: other });
      if (r.error?.code !== "23503") throw new Error(JSON.stringify(r));
    });
    await check("a co-driver with an expired CDL is driver_cdl_expired with DETAIL co_driver_id", async () => {
      const expired = await driver(A, { cdl_expires_on: "2020-01-01" });
      const { updated_at } = await ltRow(ctx, id);
      const r = await db.rpc("assign_load", { p_org: A, p_load_id: id, p_expected_updated_at: updated_at, p_driver_id: fx.drivers[0], p_truck_id: fx.trucks[0], p_trailer_id: null, p_co_driver_id: expired });
      if (r.error?.message !== "driver_cdl_expired" || r.error.details !== "co_driver_id") throw new Error(JSON.stringify(r));
    });
    await check("the co-driver of a live load cannot be archived (driver_on_active_load)", async () => {
      const r = await db.from("drivers").update({ archived_at: new Date().toISOString() }).eq("id", fx.drivers[1]).select("id");
      if (r.error?.message !== "driver_on_active_load") throw new Error(JSON.stringify(r));
    });
    await check("assign_load without p_co_driver_id clears the co-driver; with it, sets one", async () => {
      ltOk(await ltAssign(ctx, id, fx.drivers[0], fx.trucks[0], null), "assign solo");
      if ((await ltRow(ctx, id)).co_driver_id !== null) throw new Error("co-driver kept");
      const { updated_at } = await ltRow(ctx, id);
      ltOk(await db.rpc("assign_load", { p_org: A, p_load_id: id, p_expected_updated_at: updated_at, p_driver_id: fx.drivers[0], p_truck_id: fx.trucks[0], p_trailer_id: null, p_co_driver_id: fx.drivers[2] }), "assign team");
      if ((await ltRow(ctx, id)).co_driver_id !== fx.drivers[2]) throw new Error("co-driver not set");
    });
  } finally {
    if (id) await ltCancel(ctx, id);
    if (extra.length) await svc.from("drivers").delete().in("id", extra);
  }
}

async function loadEventNamesCase(ctx) {
  const { svc, A, u, check } = ctx;
  const fx = await ltFixtures(ctx);
  const member = await memberIdOf(ctx, A, u.memberA.id);
  try {
    await setMemberAAccess(ctx, { loads: "edit" });
    const id = await ltNew(ctx);
    ltOk(await ltAdvance(ctx, id, null, u.memberA.db), "member advances");
    ltOk(await ltAdvance(ctx, id, null, u.platform.db), "platform admin advances");
    const read = async () => ltOk(await u.viewerA.db.from("load_event_list").select("actor_id, actor_name, to_status").eq("organization_id", A).eq("load_id", id).order("occurred_at"));
    await check("a member's name, and Platform support for a platform admin outside the room", async () => {
      const e = await read();
      const by = Object.fromEntries(e.map((x) => [x.to_status, x]));
      if (by.assigned.actor_name !== "QA Owner A" || by.en_route_to_shipper.actor_name !== "QA Member A" || by.at_shipper.actor_name !== "Platform support") throw new Error(JSON.stringify(e));
      if (by.at_shipper.actor_id !== u.platform.id) throw new Error("actor id");
    });
    await check("a former (deactivated) member keeps their name", async () => {
      loadMust(await svc.from("organization_members").update({ is_active: false }).eq("id", member).select("id").single(), "deactivate");
      const e = await read();
      if (e.find((x) => x.to_status === "en_route_to_shipper").actor_name !== "QA Member A") throw new Error(JSON.stringify(e));
    });
    void fx;
  } finally {
    await svc.from("organization_members").update({ is_active: true }).eq("id", member);
    await setMemberAAccess(ctx, {});
  }
}

// Ruling 7: different actions racing on one load end in a state the machine
// can produce, and only stable codes reach the callers.
async function loadConcurrencyCase(ctx) {
  const { svc, A, u, check } = ctx;
  const fx = await ltFixtures(ctx);
  const db = u.ownerA.db;
  const ROUNDS = 6;
  const race = async (label, setup, ops, exactlyOne = true) => {
    await check(label, async () => {
      const outcomes = [];
      for (let r = 0; r < ROUNDS; r++) {
        const id = await setup();
        const l = await ltRow(ctx, id);
        const rs = await Promise.all(ops.map((op) => op(id, l)));
        rs.forEach(ltOkOrStable);
        if (exactlyOne) {
          const okCount = rs.filter((x) => !x.error).length;
          if (okCount !== 1) throw new Error(`round ${r}: ${okCount} succeeded: ${JSON.stringify(rs.map((x) => x.error?.message ?? "ok"))}`);
        }
        await ltAssertConsistent(ctx, id);
        const after = await ltRow(ctx, id);
        if (["billed", "paid"].includes(after.billing_status) && (await ltCharges(ctx, id)).some((c) => c.amount_cents === 123456)) throw new Error("a charge changed on a billed load");
        outcomes.push(rs.map((x) => x.error?.message ?? "ok").join(" / "));
      }
      const tally = Object.entries(outcomes.reduce((m, o) => ({ ...m, [o]: (m[o] ?? 0) + 1 }), {})).map(([o, n]) => `${n}× ${o}`).join("; ");
      console.log(`  outcomes of "${label}": ${tally}`);
    });
  };
  const adv = (id, l) => db.rpc("advance_load", { p_org: A, p_load_id: id, p_expected_updated_at: l.updated_at });
  await race("advance versus cancel (same expected value): exactly one wins", () => ltNew(ctx), [
    adv,
    (id, l) => db.rpc("cancel_load", { p_org: A, p_load_id: id, p_expected_updated_at: l.updated_at, p_note: "Race" }),
  ]);
  await race("advance versus save (same expected value): exactly one wins", () => ltNew(ctx), [
    adv,
    async (id, l) => {
      const stops = (await ltStops(ctx, id)).map((s) => ({ id: s.id, stop_type: s.stop_type, place_id: s.place_id, appointment_start: s.appointment_start, appointment_end: null, reference: null, notes: null }));
      return ltSave(db, A, id, l.updated_at, { customer_id: fx.customer, load_type: "spot", driver_id: l.driver_id, truck_id: l.truck_id, notes: "Race" }, [...stops, ltStop("delivery", fx.deliveries[1], 12)]);
    },
  ]);
  await race("assign versus advance (same expected value): exactly one wins", () => ltNew(ctx), [
    adv,
    (id, l) => db.rpc("assign_load", { p_org: A, p_load_id: id, p_expected_updated_at: l.updated_at, p_driver_id: l.driver_id, p_truck_id: null, p_trailer_id: null }),
  ]);
  // Fix round 1: the two races the reviewer ran by hand.
  const delivered = async (billing = "not_ready") => {
    const id = await ltNew(ctx, { charges: [{ id: null, kind: "linehaul", amount_cents: 100000, description: null }] });
    await ltWalk(ctx, id, 6);
    if (billing !== "not_ready") loadMust(await svc.from("loads").update({ billing_status: billing }).eq("id", id).select("id").single(), "set billing");
    if (billing === "ready_to_bill") await qaPapers(ctx, A, id);
    return id;
  };
  await race("billing versus step back on a delivered load (same expected value): exactly one wins", () => delivered(), [
    (id, l) => db.rpc("set_load_billing_status", { p_org: A, p_load_id: id, p_expected_updated_at: l.updated_at, p_to: "ready_to_bill", p_note: "Race", p_pod_override: true }),
    (id, l) => db.rpc("step_back_load", { p_org: A, p_load_id: id, p_expected_updated_at: l.updated_at, p_note: "Race" }),
  ]);
  await race("a direct charge write versus invoicing it: exactly one wins, never a changed charge on a billed load", () => delivered("ready_to_bill"), [
    (id, l) => db.rpc("invoice_create", { p_org: A, p_load_id: id, p_expected_updated_at: l.updated_at }),
    async (id) => {
      const [c] = await ltCharges(ctx, id);
      const r = await db.from("load_charges").update({ amount_cents: 123456 }).eq("id", c.id).select("id");
      if (!r.error && r.data.length === 0) return { data: null, error: { code: "P0001", message: "not_found" } };
      return r;
    },
  ]);
  await race(
    "the driver terminated while the load advances: advanced before, or driver_inactive",
    async () => {
      const d = loadMust(await svc.from("drivers").insert({ organization_id: A, driver_number: `QA-LB${++ltSeq}`, first_name: "Race", last_name: `Driver ${ltSeq}`, status: "active" }).select("id").single(), "driver").id;
      return ltNew(ctx, { extra: { driver_id: d } });
    },
    [adv, async (id, l) => {
      const r = await svc.from("drivers").update({ status: "terminated", terminated_on: "2026-11-01" }).eq("id", l.driver_id).select("id");
      return r.error ? r : { data: r.data, error: null };
    }],
    false,
  );
  await race(
    "a direct stop delete racing advance_load (depart the middle stop vs delete the last): the load stays producible",
    async () => {
      const id = await ltNew(ctx, { stops: [ltStop("pickup", fx.pickups[0], 1), ltStop("delivery", fx.deliveries[0], 2), ltStop("delivery", fx.deliveries[1], 3)] });
      await ltWalk(ctx, id, 6); // at_receiver at stop 2
      return id;
    },
    [adv, async (id) => {
      const last = (await ltStops(ctx, id))[2];
      return db.from("load_stops").delete().eq("id", last.id).select("id");
    }],
    false,
  );
}

// ── Fix round 1 ──────────────────────────────────────────────────────────

// F1: an entered time is finite, at most 5 minutes ahead, not before the
// latest stamp, and at most 60 days back (time_too_old). Earlier than the load's
// creation or its assigned event is fine (loads are entered after the fact).
async function loadEnteredTimesCase(ctx) {
  const { check } = ctx;
  const DAY = 24 * 60 * MIN;
  await check("60 days back plus a minute → time_too_old; 1900 → time_too_old; minus a minute → ok, earlier than the load's creation", async () => {
    const id = await ltNew(ctx);
    ltRefused(await ltAdvance(ctx, id, ltIso(-60 * DAY - MIN)), "time_too_old");
    ltRefused(await ltAdvance(ctx, id, "1900-01-01T00:00:00Z"), "time_too_old");
    if (ltOk(await ltAdvance(ctx, id, ltIso(-60 * DAY + MIN))) !== "en_route_to_shipper") throw new Error("not advanced");
    const e = (await ltEvents(ctx, id)).find((x) => x.to_status === "en_route_to_shipper");
    if (Date.parse(e.occurred_at) > Date.now() - 59 * DAY) throw new Error(`occurred_at ${e.occurred_at}`);
  });
  await check("non-finite times are refused (invalid_input), whatever the stamps", async () => {
    const id = await ltNew(ctx);
    for (const at of ["-infinity", "infinity"]) ltRefused(await ltAdvance(ctx, id, at), "invalid_input");
    if ((await ltRow(ctx, id)).status !== "assigned") throw new Error("moved");
  });
  await check("order: future before stamp before age", async () => {
    const id = await ltNew(ctx);
    for (const at of [ltIso(-50 * DAY), ltIso(-50 * DAY + MIN)]) ltOk(await ltAdvance(ctx, id, at), "walk");
    ltRefused(await ltAdvance(ctx, id, ltIso(-70 * DAY)), "time_before_previous");
    ltRefused(await ltAdvance(ctx, id, ltIso(10 * MIN)), "time_in_future");
  });
}

// F2: a malformed route does not move from any status, booked included
// (no_next_step); assigning a crew to it is refused at commit (stops_invalid).
async function loadMalformedRouteCase(ctx) {
  const { svc, A, check } = ctx;
  const fx = await ltFixtures(ctx);
  const db = ctx.u.ownerA.db;
  /** A load of A written by the service key: status, crew and the stop types given. */
  const make = async (status, types, crew = true) => {
    const id = loadMust(await svc.from("loads").insert({ organization_id: A, customer_id: fx.customer, ...(crew ? { driver_id: fx.drivers[0], truck_id: fx.trucks[0] } : {}) }).select("id").single(), "load").id;
    for (const [i, t] of types.entries()) {
      loadMust(await svc.from("load_stops").insert({ organization_id: A, load_id: id, sequence: i + 1, stop_type: t, place_id: t === "pickup" ? fx.pickups[0] : fx.deliveries[0], appointment_start: ltAt(i + 1) }).select("id").single(), "stop");
    }
    loadMust(await svc.from("loads").update({ status }).eq("id", id).select("id").single(), "status");
    return id;
  };
  for (const [label, types] of [["delivery first", ["delivery", "pickup", "delivery"]], ["pickups only", ["pickup", "pickup"]], ["one stop", ["pickup"]], ["no stops", []], ["pickup last", ["pickup", "delivery", "pickup"]]]) {
    await check(`${label}: advance_load answers no_next_step from booked (crew set) and from assigned`, async () => {
      ltRefused(await ltAdvance(ctx, await make("booked", types)), "no_next_step");
      ltRefused(await ltAdvance(ctx, await make("assigned", types)), "no_next_step");
    });
  }
  await check("assigning a crew to a booked load with a malformed route: assign_load and a direct write answer stops_invalid", async () => {
    const id = await make("booked", ["delivery", "pickup"], false);
    ltRefused(await ltAssign(ctx, id, fx.drivers[0], fx.trucks[0], null), "stops_invalid");
    ltRefused(await db.from("loads").update({ driver_id: fx.drivers[0], truck_id: fx.trucks[0] }).eq("id", id), "stops_invalid");
  });
}

// F6: references at save time, by any route: a customer neither archived nor
// do-not-use, a place not archived (banned is fine); an id that does not exist
// or is of another room is invalid_choice on its field, not a foreign-key error;
// a reference archived since does not block an unrelated edit.
async function loadReferencesAtSaveCase(ctx) {
  const { svc, A, B, check } = ctx;
  const fx = await ltFixtures(ctx);
  const db = ctx.u.ownerA.db;
  const one = async (org, T, row) => loadMust(await svc.from(T).insert({ organization_id: org, ...row }).select("id").single(), T).id;
  const archivedCustomer = await one(A, "customers", { name: "QA Gone Co", archived_at: new Date().toISOString() });
  const dnu = await one(A, "customers", { name: "QA Never Again", status: "do_not_use" });
  const otherCustomer = await one(B, "customers", { name: "QA B Customer" });
  const placeRow = (name, extra = {}) => ({ name, address_line1: "3 Lot Rd", city: "Gary", state: "IN", timezone: "America/Chicago", ...extra });
  const archivedPlace = await one(A, "places", placeRow("QA Closed Dock", { archived_at: new Date().toISOString() }));
  const bannedPlace = await one(A, "places", placeRow("QA Banned Dock", { is_banned: true }));
  const otherPlace = await one(B, "places", placeRow("QA B Dock"));
  const stops = (deliveryPlace) => [ltStop("pickup", fx.pickups[0], 1), ltStop("delivery", deliveryPlace, 2)];
  const refusedOn = (res, code, field) => {
    ltRefused(res, code);
    if (res.error.details !== field) throw new Error(`field ${res.error.details}, want ${field}`);
  };

  await check("save_load: an archived, do-not-use, unknown or other room's customer is invalid_choice on customer_id", async () => {
    for (const c of [archivedCustomer, dnu, otherCustomer, crypto.randomUUID()]) {
      refusedOn(await ltSave(db, A, null, null, { customer_id: c, load_type: "spot" }, stops(fx.deliveries[0])), "invalid_choice", "customer_id");
    }
  });
  await check("a direct insert or update to such a customer is invalid_choice too", async () => {
    refusedOn(await db.from("loads").insert({ organization_id: A, customer_id: dnu }), "invalid_choice", "customer_id");
    const id = await ltNew(ctx, { crew: false });
    refusedOn(await db.from("loads").update({ customer_id: archivedCustomer }).eq("id", id), "invalid_choice", "customer_id");
    refusedOn(await db.from("loads").update({ customer_id: otherCustomer }).eq("id", id), "invalid_choice", "customer_id");
  });
  await check("save_load: an archived, unknown or other room's place on a new stop is invalid_choice on that stop's place_id; a banned one is place_banned there (company rules)", async () => {
    for (const p of [archivedPlace, otherPlace, crypto.randomUUID()]) {
      refusedOn(await ltSave(db, A, null, null, { customer_id: fx.customer, load_type: "spot" }, stops(p)), "invalid_choice", "stops.1.place_id");
    }
    refusedOn(await ltSave(db, A, null, null, { customer_id: fx.customer, load_type: "spot" }, stops(bannedPlace)), "place_banned", "stops.1.place_id");
  });
  await check("a direct stop insert or place change to an archived place is invalid_choice, to a banned one place_banned, on place_id", async () => {
    const id = await ltNew(ctx, { crew: false });
    const [, d] = await ltStops(ctx, id);
    refusedOn(await db.from("load_stops").insert({ organization_id: A, load_id: id, sequence: 3, stop_type: "delivery", place_id: archivedPlace, appointment_start: ltAt(5) }), "invalid_choice", "place_id");
    refusedOn(await db.from("load_stops").update({ place_id: archivedPlace }).eq("id", d.id), "invalid_choice", "place_id");
    refusedOn(await db.from("load_stops").insert({ organization_id: A, load_id: id, sequence: 3, stop_type: "delivery", place_id: bannedPlace, appointment_start: ltAt(5) }), "place_banned", "place_id");
    refusedOn(await db.from("load_stops").update({ place_id: bannedPlace }).eq("id", d.id), "place_banned", "place_id");
  });
  await check("a customer and a place archived since do not block an unrelated edit", async () => {
    const c = await one(A, "customers", { name: "QA Fading Co" });
    const p = await one(A, "places", placeRow("QA Fading Dock"));
    const id = await ltNew(ctx, { crew: false, extra: { customer_id: c }, stops: stops(p) });
    loadMust(await svc.from("customers").update({ archived_at: new Date().toISOString() }).eq("id", c).select("id").single(), "archive customer");
    loadMust(await svc.from("places").update({ archived_at: new Date().toISOString() }).eq("id", p).select("id").single(), "archive place");
    const l = await ltRow(ctx, id);
    const kept = (await ltStops(ctx, id)).map((x) => ({ id: x.id, stop_type: x.stop_type, place_id: x.place_id, appointment_start: x.appointment_start, appointment_end: null, reference: null, notes: null }));
    ltOk(await ltSave(db, A, id, l.updated_at, { customer_id: c, load_type: "spot", notes: "Still fine" }, kept), "unrelated edit");
    ltOk(await db.from("loads").update({ notes: "Direct" }).eq("id", id).select("id"), "direct unrelated edit");
  });
}

// Company rules (2026-11-16, migration 0008 rule e): a driver who is not
// active, an expired CDL or medical card, an expired annual inspection or
// registration of the truck or trailer, or a banned place is refused when a
// client newly puts it on a load (save_load, assign_load, a direct write),
// the owner included, with the column in DETAIL; a missing date never blocks;
// an unchanged crew or stop is not judged (the same crew assigned again, a
// step, an unrelated edit); the service key is not judged.
async function companyRulesCase(ctx) {
  const { svc, A, check } = ctx;
  const fx = await ltFixtures(ctx);
  const db = ctx.u.ownerA.db;
  const one = async (T, row) => loadMust(await svc.from(T).insert({ organization_id: A, ...row }).select("id").single(), T).id;
  const n = ++ltSeq;
  const past = "2020-01-01";
  const driver = (tag, extra = {}) => one("drivers", { driver_number: `QA-CR${n}${tag}`, first_name: "Cora", last_name: `Rule ${n}${tag}`, status: "active", ...extra });
  const notActive = [await driver("S", { status: "suspended" }), await driver("P", { status: "pre_hire" }), await driver("L", { status: "lead" })];
  const cdl = await driver("C", { cdl_expires_on: past, medical_card_expires_on: "2099-01-01" });
  const medical = await driver("M", { cdl_expires_on: "2099-01-01", medical_card_expires_on: past });
  const undated = await driver("U", { cdl_expires_on: null, medical_card_expires_on: null });
  const unit = (T, tag, extra) => one(T, { unit_number: `QA-CR${n}${tag}`, ...extra });
  const inspTruck = await unit("trucks", "TI", { annual_inspection_expires_on: past });
  const regTruck = await unit("trucks", "TR", { registration_expires_on: past });
  const inspTrailer = await unit("trailers", "RI", { annual_inspection_expires_on: past });
  const regTrailer = await unit("trailers", "RR", { registration_expires_on: past });
  const refusedOn = (res, code, field) => {
    ltRefused(res, code);
    if (res.error.details !== field) throw new Error(`field ${res.error.details}, want ${field}`);
  };
  const base = { customer_id: fx.customer, load_type: "spot" };
  const stops = () => [ltStop("pickup", fx.pickups[0], 1), ltStop("delivery", fx.deliveries[0], 9)];

  await check("a pre-hire, lead or suspended driver is driver_not_active on driver_id: save_load, assign_load and a direct write, the owner included", async () => {
    const id = await ltNew(ctx, { crew: false });
    for (const d of notActive) {
      refusedOn(await ltSave(db, A, null, null, { ...base, driver_id: d }, stops()), "driver_not_active", "driver_id");
      refusedOn(await ltAssign(ctx, id, d, fx.trucks[0], null), "driver_not_active", "driver_id");
      refusedOn(await db.from("loads").update({ driver_id: d }).eq("id", id), "driver_not_active", "driver_id");
    }
    if ((await ltRow(ctx, id)).driver_id !== null) throw new Error("a refused driver was set");
  });
  await check("an expired CDL is driver_cdl_expired and an expired medical card driver_medical_card_expired on driver_id; a driver without dates is fine", async () => {
    refusedOn(await ltSave(db, A, null, null, { ...base, driver_id: cdl }, stops()), "driver_cdl_expired", "driver_id");
    const id = await ltNew(ctx, { crew: false });
    refusedOn(await ltAssign(ctx, id, cdl, fx.trucks[0], null), "driver_cdl_expired", "driver_id");
    refusedOn(await ltAssign(ctx, id, medical, fx.trucks[0], null), "driver_medical_card_expired", "driver_id");
    refusedOn(await db.from("loads").update({ driver_id: medical }).eq("id", id), "driver_medical_card_expired", "driver_id");
    ltOk(await ltAssign(ctx, id, undated, fx.trucks[0], null), "a driver without dates");
  });
  await check("an expired annual inspection or registration is unit_inspection_expired / unit_registration_expired on truck_id or trailer_id", async () => {
    refusedOn(await ltSave(db, A, null, null, { ...base, truck_id: inspTruck }, stops()), "unit_inspection_expired", "truck_id");
    refusedOn(await ltSave(db, A, null, null, { ...base, trailer_id: regTrailer }, stops()), "unit_registration_expired", "trailer_id");
    const id = await ltNew(ctx, { crew: false });
    refusedOn(await ltAssign(ctx, id, fx.drivers[0], regTruck, null), "unit_registration_expired", "truck_id");
    refusedOn(await ltAssign(ctx, id, fx.drivers[0], fx.trucks[0], inspTrailer), "unit_inspection_expired", "trailer_id");
    refusedOn(await db.from("loads").update({ truck_id: inspTruck }).eq("id", id), "unit_inspection_expired", "truck_id");
    refusedOn(await db.from("loads").update({ trailer_id: regTrailer }).eq("id", id), "unit_registration_expired", "trailer_id");
  });
  await check("decision 11 (0027): a truck out of service or for sale, a trailer inactive or for sale is refused on its column; on hold and needs repair are fine", async () => {
    const t = (tag, status) => unit("trucks", tag, { status });
    const r = (tag, status) => unit("trailers", tag, { status });
    refusedOn(await ltSave(db, A, null, null, { ...base, truck_id: await t("SO", "out_of_service") }, stops()), "unit_out_of_service", "truck_id");
    const id = await ltNew(ctx, { crew: false });
    refusedOn(await ltAssign(ctx, id, fx.drivers[0], await t("SF", "for_sale"), null), "unit_for_sale", "truck_id");
    refusedOn(await ltAssign(ctx, id, fx.drivers[0], fx.trucks[0], await r("RX", "inactive")), "unit_inactive", "trailer_id");
    refusedOn(await db.from("loads").update({ trailer_id: await r("RF", "for_sale") }).eq("id", id), "unit_for_sale", "trailer_id");
    ltOk(await ltAssign(ctx, id, fx.drivers[0], await t("SH", "on_hold"), await r("RN", "needs_repair")), "on hold and needs repair are warnings");
  });
  await check("0029: an inactive truck and a trailer out of service are refused on their column too (unit_inactive / unit_out_of_service)", async () => {
    const id = await ltNew(ctx, { crew: false });
    refusedOn(await ltAssign(ctx, id, fx.drivers[0], await unit("trucks", "SN", { status: "inactive" }), null), "unit_inactive", "truck_id");
    refusedOn(await ltSave(db, A, null, null, { ...base, trailer_id: await unit("trailers", "RO", { status: "out_of_service" }) }, stops()), "unit_out_of_service", "trailer_id");
    refusedOn(await db.from("loads").update({ trailer_id: await unit("trailers", "RP", { status: "out_of_service" }) }).eq("id", id), "unit_out_of_service", "trailer_id");
  });
  await check("decision 11: a unit that went out of service on its load is kept: the same crew again and a step", async () => {
    const t = await unit("trucks", "SK", { status: "active" });
    const id = await ltNew(ctx, { extra: { driver_id: fx.drivers[0], truck_id: t } });
    loadMust(await svc.from("trucks").update({ status: "out_of_service" }).eq("id", t).select("id").single(), "truck off the road");
    ltOk(await ltAssign(ctx, id, fx.drivers[0], t, null), "the same crew again");
    ltOk(await ltAdvance(ctx, id), "a step");
  });
  await check("0029: an inactive truck and a trailer out of service on their load are kept: readable, the same crew again, steps to the end", async () => {
    const t = await unit("trucks", "SL", { status: "active" });
    const r = await unit("trailers", "RL", { status: "active" });
    const id = await ltNew(ctx, { extra: { driver_id: fx.drivers[0], truck_id: t, trailer_id: r } });
    loadMust(await svc.from("trucks").update({ status: "inactive" }).eq("id", t).select("id").single(), "truck inactive");
    loadMust(await svc.from("trailers").update({ status: "out_of_service" }).eq("id", r).select("id").single(), "trailer out of service");
    ltOk(await ltAssign(ctx, id, fx.drivers[0], t, r), "the same crew again");
    for (let i = 0; i < 12; i++) {
      const row = await ltRow(ctx, id);
      if (row.status === "delivered") break;
      ltOk(await ltAdvance(ctx, id), `step ${i + 1} from ${row.status}`);
    }
    const end = await ltRow(ctx, id);
    if (end.status !== "delivered" || end.truck_id !== t || end.trailer_id !== r) throw new Error(JSON.stringify({ status: end.status, truck: end.truck_id, trailer: end.trailer_id }));
    const seen = ltOk(await ctx.u.viewerA.db.from("load_list").select("id, truck_status, trailer_status").eq("organization_id", A).eq("id", id));
    if (seen[0]?.truck_status !== "inactive" || seen[0]?.trailer_status !== "out_of_service") throw new Error(JSON.stringify(seen));
  });
  await check("a crew and a place that went bad after they were put on the load are not judged: the same crew again, a step, an unrelated edit", async () => {
    const d = await driver("K", { cdl_expires_on: "2099-01-01" });
    const t = await unit("trucks", "TK", { registration_expires_on: "2099-01-01" });
    const p = await one("places", { name: `QA Rule Dock ${n}`, address_line1: "5 Gate Rd", city: "Gary", state: "IN", timezone: "America/Chicago" });
    const id = await ltNew(ctx, { extra: { driver_id: d, truck_id: t }, stops: [ltStop("pickup", p, 1), ltStop("delivery", fx.deliveries[0], 9)] });
    loadMust(await svc.from("drivers").update({ cdl_expires_on: past, status: "suspended" }).eq("id", d).select("id").single(), "driver went bad");
    loadMust(await svc.from("trucks").update({ registration_expires_on: past }).eq("id", t).select("id").single(), "truck went bad");
    loadMust(await svc.from("places").update({ is_banned: true }).eq("id", p).select("id").single(), "place banned");
    ltOk(await ltAssign(ctx, id, d, t, null), "the same crew again");
    ltOk(await ltAdvance(ctx, id), "a step");
    const l = await ltRow(ctx, id);
    const kept = (await ltStops(ctx, id)).map((x) => ({ id: x.id, stop_type: x.stop_type, place_id: x.place_id, appointment_start: x.appointment_start, appointment_end: null, reference: null, notes: null }));
    ltOk(await ltSave(db, A, id, l.updated_at, { ...base, driver_id: d, truck_id: t, notes: "Still fine" }, kept), "an unrelated edit");
  });
  await check("the service key is not judged (seeds build any state)", async () => {
    loadMust(await svc.from("loads").insert({ organization_id: A, customer_id: fx.customer, driver_id: notActive[0], truck_id: inspTruck, trailer_id: regTrailer }).select("id").single(), "service insert");
  });
  await check("decision 13 (0027): a dispatcher or sales rep newly named must have the loads right (invalid_choice on the column); one who lost it is kept; load_form_options says loads_access", async () => {
    const memberOf = async (user) => loadMust(await svc.from("organization_members").select("id, module_access").eq("organization_id", A).eq("user_id", user.id).single(), "member");
    const noLoads = await memberOf(ctx.u.memberA);
    const viewer = await memberOf(ctx.u.viewerA);
    if (Object.keys(noLoads.module_access ?? {}).length !== 0) loadMust(await svc.from("organization_members").update({ module_access: {} }).eq("id", noLoads.id).select("id").single(), "member A without modules");
    refusedOn(await ltSave(db, A, null, null, { ...base, dispatcher_member_id: noLoads.id }, stops()), "invalid_choice", "dispatcher_member_id");
    refusedOn(await ltSave(db, A, null, null, { ...base, sales_rep_member_id: noLoads.id }, stops()), "invalid_choice", "sales_rep_member_id");
    const id = await ltNew(ctx, { crew: false, extra: { dispatcher_member_id: viewer.id, sales_rep_member_id: viewer.id } });
    refusedOn(await db.from("loads").update({ sales_rep_member_id: noLoads.id }).eq("id", id), "invalid_choice", "sales_rep_member_id");
    const opts = ltOk(await db.rpc("load_form_options", { p_org: A }), "options");
    const flag = (mid) => opts.members.find((m) => m.id === mid)?.loads_access;
    if (flag(noLoads.id) !== false || flag(viewer.id) !== true) throw new Error(JSON.stringify(opts.members));
    // The viewer loses the loads right: the load keeps naming him, an unrelated edit goes through.
    const before = viewer.module_access;
    loadMust(await svc.from("organization_members").update({ module_access: {} }).eq("id", viewer.id).select("id").single(), "viewer loses loads");
    try {
      ltOk(await db.from("loads").update({ notes: "Kept" }).eq("id", id).select("id"), "unrelated edit");
      refusedOn(await ltSave(db, A, null, null, { ...base, dispatcher_member_id: viewer.id }, stops()), "invalid_choice", "dispatcher_member_id");
    } finally {
      loadMust(await svc.from("organization_members").update({ module_access: before }).eq("id", viewer.id).select("id").single(), "viewer restored");
    }
  });
}

// Decision 12 (2026-11-17, migration 0027): an arrival sooner after the
// previous stop's departure than its straight-line miles allow at 75 mph (a
// leg of at least 50 miles, both places with coordinates) is step_too_fast
// unless confirmed; the confirmed step is marked in its event and in
// load_event_list. The first stop, a short leg and places without
// coordinates are never asked.
async function tooFastCase(ctx) {
  const { svc, A, check } = ctx;
  const fx = await ltFixtures(ctx);
  const db = ctx.u.ownerA.db;
  const walkToDeparture = async (stops) => {
    const id = await ltNew(ctx, stops ? { stops } : {});
    for (let i = 0; i < 4; i++) ltOk(await ltAdvance(ctx, id, null, db, A, false), `step ${i + 1} (never asked)`);
    return id;
  };
  await check("decision 12: arriving at the delivery seconds after leaving the pickup (Peoria to Omaha) is step_too_fast with minutes;miles;place in DETAIL", async () => {
    const id = await walkToDeparture();
    const r = await ltAdvance(ctx, id, null, db, A, false);
    ltRefused(r, "step_too_fast");
    if (!/^0;\d{3};QA Elevator \d+$/.test(r.error.details ?? "")) throw new Error(`detail ${r.error.details}`);
    if ((await ltRow(ctx, id)).status !== "en_route_to_receiver") throw new Error("the refused step moved the load");
  });
  await check("decision 12: confirmed, it is stored and its event says time_confirmed (also in load_event_list); other events do not", async () => {
    const id = await walkToDeparture();
    ltOk(await ltAdvance(ctx, id, null, db, A, true), "confirmed");
    const events = await ltEvents(ctx, id);
    const arrival = events.find((e) => e.to_status === "at_receiver");
    if (!arrival || arrival.time_confirmed !== true) throw new Error(JSON.stringify(arrival));
    if (events.some((e) => e.to_status !== "at_receiver" && e.time_confirmed !== null)) throw new Error("another event is marked");
    const view = ltOk(await db.from("load_event_list").select("to_status, time_confirmed").eq("organization_id", A).eq("load_id", id));
    if (!view.some((e) => e.to_status === "at_receiver" && e.time_confirmed === true)) throw new Error(JSON.stringify(view));
  });
  await check("decision 12: a leg under 50 miles and places without coordinates are never asked", async () => {
    const near = loadMust(await svc.from("places").insert({ organization_id: A, name: "QA Near Dock", address_line1: "2 Grain Rd", city: "Pekin", state: "IL", timezone: "America/Chicago", lat: 40.57, lng: -89.64 }).select("id").single(), "near").id;
    const id = await walkToDeparture([ltStop("pickup", fx.pickups[0], 1), ltStop("delivery", near, 9)]);
    ltOk(await ltAdvance(ctx, id, null, db, A, false), "a short leg");
    const blank = loadMust(await svc.from("places").insert({ organization_id: A, name: "QA Blank Dock", address_line1: "3 Grain Rd", city: "Omaha", state: "NE", timezone: "America/Chicago" }).select("id").single(), "blank").id;
    const id2 = await walkToDeparture([ltStop("pickup", fx.pickups[0], 1), ltStop("delivery", blank, 9)]);
    ltOk(await ltAdvance(ctx, id2, null, db, A, false), "no coordinates");
  });
  await check("decision 12: an arrival entered hours after the departure (enough for the leg) is not asked", async () => {
    const id = await ltNew(ctx);
    const t = Date.now() - 10 * 60 * MIN;
    for (let i = 0; i < 4; i++) ltOk(await ltAdvance(ctx, id, new Date(t + i * MIN).toISOString(), db, A, false), `step ${i + 1}`);
    ltOk(await ltAdvance(ctx, id, null, db, A, false), "ten hours later");
  });
}

// Task 7 fix round 1: charges keep the posted order (load_charges.sequence);
// a direct insert without a sequence takes the next free one; a truck's last
// drop leaves out the load being edited (load_form_options p_exclude_load_id).
async function loadFormFixRoundCase(ctx) {
  const { A, check } = ctx;
  const fx = await ltFixtures(ctx);
  const db = ctx.u.ownerA.db;
  const charge = (kind, amount_cents, id = null) => ({ id, kind, amount_cents, description: null });

  await check("save_load: three charges saved in one request come back in the posted order (sequence 1..3)", async () => {
    const posted = [charge("detention", 5000), charge("linehaul", 250000), charge("fuel_surcharge", 30000)];
    const id = await ltNew(ctx, { crew: false, charges: posted });
    const c = await ltCharges(ctx, id);
    if (JSON.stringify(c.map((x) => [x.kind, x.sequence])) !== JSON.stringify([["detention", 1], ["linehaul", 2], ["fuel_surcharge", 3]])) throw new Error(JSON.stringify(c.map((x) => [x.kind, x.sequence])));
    // An edit that posts them in another order, adds one and drops one renumbers them in that order.
    const l = await ltRow(ctx, id);
    const stops = (await ltStops(ctx, id)).map((x) => ({ id: x.id, stop_type: x.stop_type, place_id: x.place_id, appointment_start: x.appointment_start, appointment_end: null, reference: null, notes: null }));
    ltOk(await ltSave(db, A, id, l.updated_at, { customer_id: fx.customer, load_type: "spot" }, stops, [charge("fuel_surcharge", 30000, c[2].id), charge("lumper", 7000), charge("detention", 5000, c[0].id)]), "reorder");
    const after = await ltCharges(ctx, id);
    if (JSON.stringify(after.map((x) => [x.kind, x.sequence])) !== JSON.stringify([["fuel_surcharge", 1], ["lumper", 2], ["detention", 3]])) throw new Error(JSON.stringify(after.map((x) => [x.kind, x.sequence])));
  });

  await check("a direct charge insert without a sequence takes the next free one; a taken sequence is refused at commit", async () => {
    const id = await ltNew(ctx, { crew: false, charges: [charge("linehaul", 100000)] });
    const added = ltOk(await db.from("load_charges").insert({ organization_id: A, load_id: id, kind: "misc", amount_cents: 100 }).select("sequence").single(), "direct insert");
    if (added.sequence !== 2) throw new Error(`sequence ${added.sequence}`);
    const dup = await db.from("load_charges").insert({ organization_id: A, load_id: id, kind: "misc", amount_cents: 100, sequence: 1 });
    if (!dup.error || dup.error.code !== "23505") throw new Error(`duplicate sequence: ${JSON.stringify(dup.error)}`);
  });

  await check("load_form_options: a truck whose only load is the one being edited has no last_drop for that edit", async () => {
    const truck = loadMust(await ctx.svc.from("trucks").insert({ organization_id: A, unit_number: `QA-LFX${++ltSeq}` }).select("id").single(), "truck").id;
    const id = await ltNew(ctx, { crew: false, extra: { truck_id: truck } });
    const plain = ltOk(await ctx.u.viewerA.db.rpc("load_form_options", { p_org: A })).trucks.find((t) => t.id === truck);
    const edit = ltOk(await ctx.u.viewerA.db.rpc("load_form_options", { p_org: A, p_exclude_load_id: id })).trucks.find((t) => t.id === truck);
    if (plain.last_drop === null) throw new Error("without the exclusion the load's own delivery is the last drop");
    if (edit.last_drop !== null) throw new Error(`last_drop ${JSON.stringify(edit.last_drop)} for the edit of its only load`);
  });
}

// ── Phase 3 Task 1: telematics ──────────────────────────────────────────────
// Connections: read with admin:view, written by room admins (provider, config
// and is_enabled only); the sync columns are invisible to every client. The
// token lives in Vault behind two functions only the service key may call.
// Positions and hours: written only by the service-only upsert functions,
// read with dispatch or loads view (spec 10а.6). live_truck_list: an
// owner-rights view gated on dispatch view in the truck's own room.

const tmMust = ({ data, error }, what) => {
  if (error) throw new Error(`${what}: ${error.code} ${error.message}`);
  return data;
};
let tmSeq = 0;
/** The columns granted to clients (select * is refused: the sync columns are not granted). */
const TM_CONN_COLUMNS = "id, organization_id, provider, config, is_enabled, last_sync_at, last_error, last_error_code, capabilities, created_at, updated_at";
const tmFixture = {
  truck: async (svc, org, extra = {}) =>
    tmMust(await svc.from("trucks").insert({ organization_id: org, unit_number: `QA-TMT${++tmSeq}`, ...extra }).select("id, unit_number").single(), "truck"),
  driver: async (svc, org) => {
    const n = ++tmSeq;
    const row = tmMust(
      await svc.from("drivers").insert({ organization_id: org, driver_number: `QA-TMD${n}`, first_name: "Tess", last_name: `Morrow ${n}`, status: "active" }).select("id").single(),
      "driver",
    );
    return { id: row.id, name: `Tess Morrow ${n}` };
  },
  assign: async (svc, org, driverId, truckId) =>
    tmMust(await svc.from("equipment_assignments").insert({ organization_id: org, driver_id: driverId, asset_type: "truck", truck_id: truckId }).select("id").single(), "assignment"),
  customer: async (svc, org) => tmMust(await svc.from("customers").insert({ organization_id: org, name: `QA Telematics Freight ${++tmSeq}` }).select("id").single(), "customer").id,
};
/** Room `org` has a simulator connection with the given switch (service key). */
async function tmConnection(svc, org, isEnabled) {
  tmMust(
    await svc.from("telematics_connections").upsert({ organization_id: org, provider: "simulator", is_enabled: isEnabled }, { onConflict: "organization_id" }).select("id").single(),
    "connection",
  );
}
const tmFix = (truckId, at, extra = {}) => ({ truck_id: truckId, lat: 41.8781, lng: -87.6298, located_at: at, external_vehicle_id: "v1", ...extra });
const tmHos = (driverId, at, extra = {}) => ({
  driver_id: driverId, duty_status: "driving", drive_remaining_min: 300, shift_remaining_min: 480, cycle_remaining_min: 2400, captured_at: at, ...extra,
});
const upPositions = (db, org, rows) => db.rpc("upsert_truck_positions", { p_org: org, p_rows: rows });
const upHos = (db, org, rows) => db.rpc("upsert_driver_hos", { p_org: org, p_rows: rows });
const tmSame = (a, b) => Date.parse(a) === Date.parse(b);
/** The refusal `code` whose message is exactly `message`. */
function tmRefused(expect, res, code, message) {
  expect.denied(res, [code]);
  if (res.error.message !== message) throw new Error(`expected "${message}", got "${res.error.message}"`);
}

async function telematicsConnectionsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, count, none } = ctx.expect;
  const T = "telematics_connections";
  tmMust(await svc.from(T).insert([{ organization_id: A, provider: "simulator" }, { organization_id: B, provider: "simulator" }]).select("id"), "seed connections");
  const read = async () => tmMust(await svc.from(T).select("*").eq("organization_id", A).single(), "read connection");
  const readAs = (db) => db.from(T).select(TM_CONN_COLUMNS).eq("organization_id", A);
  const update = (db, patch) => db.from(T).update(patch, { count: "exact" }).eq("organization_id", A);

  await check("owner A and admin A read A's row", async () => {
    rows(await readAs(u.ownerA.db), 1);
    rows(await readAs(u.adminA.db), 1);
  });
  await check("viewer A (view on every case module, not admin), member A and owner B read 0 rows of A", async () => {
    rows(await readAs(u.viewerA.db), 0);
    rows(await readAs(u.memberA.db), 0);
    rows(await readAs(u.ownerB.db), 0);
    rows(await u.ownerB.db.from(T).select("id").eq("id", (await read()).id), 0);
  });
  await check("platform admin reads A's row", async () => rows(await readAs(u.platform.db), 1));
  await check("owner A enables the connection (1 row)", async () => count(await update(u.ownerA.db, { is_enabled: true }), 1));
  await check("member A cannot update it (0 rows)", async () => {
    count(await update(u.memberA.db, { is_enabled: false }), 0);
    if ((await read()).is_enabled !== true) throw new Error("changed");
  });
  await check("member A with admin: view reads the row and cannot update it", async () => {
    try {
      await setMemberAAccess(ctx, { admin: "view" });
      rows(await readAs(u.memberA.db), 1);
      count(await update(u.memberA.db, { is_enabled: false }), 0);
      if ((await read()).is_enabled !== true) throw new Error("changed");
    } finally {
      await setMemberAAccess(ctx, {});
    }
  });
  await check("admin A changes provider, config and is_enabled (1 row)", async () => {
    count(await update(u.adminA.db, { provider: "samsara", config: { baseUrl: "https://api.eu.samsara.com" }, is_enabled: false }), 1);
    const r = await read();
    if (r.provider !== "samsara" || r.config.baseUrl !== "https://api.eu.samsara.com" || r.is_enabled !== false) throw new Error(JSON.stringify(r));
  });
  await check("owner B cannot update A's row (0 rows) nor insert one for A (42501)", async () => {
    count(await update(u.ownerB.db, { is_enabled: true }), 0);
    denied(await u.ownerB.db.from(T).insert({ organization_id: A, provider: "simulator" }));
  });
  await check("the sync columns are not readable by the owner: feed_cursor, sync_started_at, retry_after, select * → 42501", async () => {
    for (const col of ["feed_cursor", "sync_started_at", "retry_after", "*"]) denied(await u.ownerA.db.from(T).select(col).eq("organization_id", A));
  });
  await check("owner A cannot write any column but provider, config, is_enabled (42501); the row is unchanged", async () => {
    const before = await read();
    const now = new Date().toISOString();
    for (const patch of [
      { last_sync_at: now }, { last_error: "x" }, { last_error_code: "auth" }, { capabilities: { vehicles: 1, gps: "available", hos: "available" } },
      { feed_cursor: "c" }, { sync_started_at: now }, { retry_after: now }, { id: crypto.randomUUID() }, { created_at: now }, { updated_at: now }, { organization_id: B },
    ]) denied(await update(u.ownerA.db, patch));
    if (JSON.stringify(await read()) !== JSON.stringify(before)) throw new Error("row changed");
  });
  await check("a second row for A is refused (23505)", async () => denied(await u.ownerA.db.from(T).insert({ organization_id: A, provider: "simulator" }), ["23505"]));
  await check("nobody deletes the row: owner A and the platform admin get 42501, the row stays", async () => {
    denied(await u.ownerA.db.from(T).delete().eq("organization_id", A));
    denied(await u.platform.db.from(T).delete().eq("organization_id", A));
    await read();
  });
  await check("nobody moves the row to room B, not even the service key (42501)", async () => {
    denied(await update(u.ownerA.db, { organization_id: B }));
    denied(await svc.from(T).update({ organization_id: B }).eq("organization_id", A));
  });
  await check("config accepts only baseUrl, empty or one of the three Samsara hosts", async () => {
    for (const config of [
      {}, { baseUrl: "" }, { baseUrl: "https://api.samsara.com" }, { baseUrl: "https://api.eu.samsara.com/" }, { baseUrl: "https://api.ca.samsara.com" },
      { baseUrl: "https://API.Samsara.com" },
    ]) count(await update(u.ownerA.db, { config }), 1);
    for (const config of [
      { baseUrl: "https://api.samsara.com", token: "x" }, { token: "x" }, { baseUrl: "http://api.samsara.com" }, { baseUrl: "HTTPS://api.samsara.com" },
      { baseUrl: "https://api.samsara.com.evil.test" }, { baseUrl: "https://evil.test/api.samsara.com" }, { baseUrl: "https://api.samsara.com:8443" },
      { baseUrl: "https://user@api.samsara.com" }, { baseUrl: "https://api.samsara.com/v1" }, { baseUrl: "https://api.samsara.com\n" },
      { baseUrl: "https://api.us.samsara.com" }, { baseUrl: 5 }, { baseUrl: null }, ["https://api.samsara.com"], "https://api.samsara.com",
    ]) denied(await update(u.ownerA.db, { config }), ["23514"]);
  });
  await check("provider outside samsara|simulator is refused (23514)", async () => denied(await update(u.ownerA.db, { provider: "geotab" }), ["23514"]));
  await check("the result columns written by the sync are checked: code list, message ≤ 300 with its code, capabilities of the report's shape", async () => {
    const svcUpdate = (patch) => svc.from(T).update(patch).eq("organization_id", A);
    ok(await svcUpdate({ last_error_code: "auth", last_error: "Samsara rejected the token" }));
    ok(await svcUpdate({ capabilities: { vehicles: 3, gps: "available", hos: "not_licensed" } }));
    for (const patch of [
      { last_error_code: null, last_error: "x" }, { last_error_code: "auth", last_error: "x".repeat(301) }, { last_error_code: "auth", last_error: "" },
      { last_error_code: "auth", last_error: "two\nlines" }, { last_error_code: "teapot" }, { feed_cursor: "c".repeat(2049) },
      { capabilities: { vehicles: 3, gps: "available", hos: "available", body: "provider text" } }, { capabilities: { vehicles: -1, gps: "available", hos: "available" } },
      { capabilities: { vehicles: 1.5, gps: "available", hos: "available" } }, { capabilities: { vehicles: "3", gps: "available", hos: "available" } },
      { capabilities: { vehicles: 3, gps: "yes", hos: "available" } }, { capabilities: { vehicles: 3, gps: "available" } }, { capabilities: [] },
    ]) denied(await svcUpdate(patch), ["23514"]);
    ok(await svcUpdate({ last_error_code: null, last_error: null, capabilities: null }));
  });
  await check("anon reads nothing and cannot insert", async () => {
    none(await anon.from(T).select("id"));
    denied(await anon.from(T).insert({ organization_id: A, provider: "simulator" }));
  });
}

async function telematicsSecretsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, equals } = ctx.expect;
  const TOKEN = "tok-A-qa";
  const get = (db, org, name = "samsara_token") => db.rpc("get_room_secret", { p_org: org, p_name: name });
  const set = (db, org, secret, name = "samsara_token") => db.rpc("set_room_secret", { p_org: org, p_name: name, p_secret: secret });
  const leaks = (value) => JSON.stringify(value ?? null).includes(TOKEN);
  try {
    await check("the service key stores and reads A's token", async () => {
      ok(await set(svc, A, TOKEN));
      equals(await get(svc, A), TOKEN);
    });
    await check("no signed-in user can read it: owner A, admin A, viewer A, member A, owner B, platform admin → 42501", async () => {
      for (const who of ["ownerA", "adminA", "viewerA", "memberA", "ownerB", "platform"]) {
        const res = await get(u[who].db, A);
        denied(res);
        if (leaks(res)) throw new Error(`${who} got the token`);
      }
    });
    await check("no signed-in user and not anon may call either function (42501); the token is unchanged", async () => {
      denied(await set(u.memberA.db, A, "x"));
      denied(await set(u.ownerA.db, A, "x"));
      denied(await set(u.platform.db, A, "x"));
      denied(await set(anon, A, "x"));
      denied(await get(anon, A));
      equals(await get(svc, A), TOKEN);
    });
    await check("the vault schema is not exposed to the API (tables and functions)", async () => {
      for (const db of [u.ownerA.db, u.platform.db, anon]) {
        for (const table of ["decrypted_secrets", "secrets"]) denied(await db.schema("vault").from(table).select("*"), ["PGRST106", "42501"]);
        denied(await db.schema("vault").rpc("create_secret", { new_secret: "x" }), ["PGRST106", "42501"]);
      }
    });
    await check("no client-readable row contains the token (owner A and the platform admin)", async () => {
      for (const db of [u.ownerA.db, u.platform.db]) {
        for (const res of [
          await db.from("telematics_connections").select(TM_CONN_COLUMNS).eq("organization_id", A),
          await db.from("audit_log").select("*").eq("organization_id", A).order("created_at", { ascending: false }).limit(200),
          await db.from("organizations").select("*").eq("id", A),
          await db.from("truck_positions").select("*").eq("organization_id", A),
          await db.from("driver_hos").select("*").eq("organization_id", A),
          await db.from("live_truck_list").select("*").eq("organization_id", A),
        ]) {
          ok(res);
          if (leaks(res.data)) throw new Error("token found in a readable row");
        }
      }
    });
    await check("a malformed name is refused with invalid_secret_name (P0001) on set and get", async () => {
      for (const name of ["../x", "Samsara_token", "samsara-token", "", "a".repeat(41), "samsara_token\n", "samsara token", "x;select", "room:x"]) {
        tmRefused(ctx.expect, await set(svc, A, TOKEN, name), "P0001", "invalid_secret_name");
        tmRefused(ctx.expect, await get(svc, A, name), "P0001", "invalid_secret_name");
      }
      denied(await set(svc, A, TOKEN, null), ["P0001"]);
    });
    await check("an unknown room is refused on set (invalid_secret_room) and reads as null", async () => {
      const ghost = "00000000-0000-4000-8000-000000000000";
      tmRefused(ctx.expect, await set(svc, ghost, TOKEN), "P0001", "invalid_secret_room");
      equals(await get(svc, ghost), null);
    });
    await check("no refusal carries the token in its message, details or hint", async () => {
      for (const res of [
        await set(svc, A, TOKEN, "../x"), await set(svc, "00000000-0000-4000-8000-000000000000", TOKEN), await set(u.memberA.db, A, TOKEN),
        await set(anon, A, TOKEN), await set(svc, A, `${TOKEN}${"x".repeat(5000)}`),
      ]) {
        if (!res.error) throw new Error(`expected a refusal, got ${JSON.stringify(res.data)}`);
        if (leaks(res.error)) throw new Error(`error carries the token: ${res.error.message}`);
      }
      equals(await get(svc, A), TOKEN);
    });
    await check("names are per room: B's read of the same name is null", async () => equals(await get(svc, B), null));
    await check("a second set replaces the token", async () => {
      ok(await set(svc, A, `${TOKEN}-2`));
      equals(await get(svc, A), `${TOKEN}-2`);
      ok(await set(svc, A, TOKEN));
      equals(await get(svc, A), TOKEN);
    });
    await check("a blank or null token clears it: get returns null", async () => {
      for (const blank of ["", "   ", null]) {
        ok(await set(svc, A, TOKEN));
        ok(await set(svc, A, blank));
        equals(await get(svc, A), null);
      }
    });
    await check("deleting a room deletes its secrets", async () => {
      const room = tmMust(await svc.from("organizations").insert({ name: `qa-rls telematics ${++tmSeq}` }).select("id").single(), "room C").id;
      try {
        ok(await set(svc, room, "tok-C-qa"));
        equals(await get(svc, room, "samsara_token"), "tok-C-qa");
      } finally {
        tmMust(await svc.from("organizations").delete().eq("id", room).select("id"), "delete room C");
      }
      equals(await get(svc, room), null);
    });
  } finally {
    await set(svc, A, null);
  }
}

async function truckPositionsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none, equals } = ctx.expect;
  const P = "truck_positions";
  const truck = await tmFixture.truck(svc, A);
  const truckB = await tmFixture.truck(svc, B);
  const driver = await tmFixture.driver(svc, A);
  await tmConnection(svc, A, true);
  await tmConnection(svc, B, true);
  const stored = async (id) => tmMust(await svc.from(P).select("*").eq("truck_id", id).maybeSingle(), "read position");
  const customer = await tmFixture.customer(svc, A);
  const load = tmMust(
    await svc.from("loads").insert({ organization_id: A, customer_id: customer, driver_id: driver.id, truck_id: truck.id, status: "assigned" }).select("*").single(),
    "load",
  );

  try {
    await check("the service key writes a fix of A's truck: returns 1", async () => {
      equals(await upPositions(svc, A, [tmFix(truck.id, "2026-01-14T15:00:00Z")]), 1);
      const r = await stored(truck.id);
      if (r.organization_id !== A || r.lat !== 41.8781 || r.lng !== -87.6298 || !tmSame(r.located_at, "2026-01-14T15:00:00Z") || r.external_vehicle_id !== "v1") throw new Error(JSON.stringify(r));
    });
    await check("an older fix returns 0 and the stored row keeps 15:00 (Review Focus 3)", async () => {
      equals(await upPositions(svc, A, [tmFix(truck.id, "2026-01-14T14:00:00Z", { lat: 40 })]), 0);
      const r = await stored(truck.id);
      if (!tmSame(r.located_at, "2026-01-14T15:00:00Z") || r.lat !== 41.8781) throw new Error(JSON.stringify(r));
    });
    await check("a newer fix replaces every value", async () => {
      equals(await upPositions(svc, A, [tmFix(truck.id, "2026-01-14T16:00:00Z", { speed_mph: 54.5, heading_deg: 270, odometer_mi: 120345.6, location_label: "2 mi NW of Joliet, IL", external_vehicle_id: "v2" })]), 1);
      const r = await stored(truck.id);
      if (!tmSame(r.located_at, "2026-01-14T16:00:00Z") || r.speed_mph !== 54.5 || r.heading_deg !== 270 || r.odometer_mi !== 120345.6 || r.location_label !== "2 mi NW of Joliet, IL" || r.external_vehicle_id !== "v2")
        throw new Error(JSON.stringify(r));
    });
    await check("two fixes of one truck in one call: the latest wins, 1 row written", async () => {
      equals(await upPositions(svc, A, [tmFix(truck.id, "2026-01-14T16:45:00Z", { lat: 42 }), tmFix(truck.id, "2026-01-14T16:30:00Z", { lat: 43 })]), 1);
      const r = await stored(truck.id);
      if (!tmSame(r.located_at, "2026-01-14T16:45:00Z") || r.lat !== 42 || r.speed_mph !== null) throw new Error(JSON.stringify(r));
    });
    await check("with A's connection disabled, then absent, nothing is written (0) (Review Focus 4)", async () => {
      try {
        await tmConnection(svc, A, false);
        equals(await upPositions(svc, A, [tmFix(truck.id, "2026-01-14T17:00:00Z")]), 0);
        tmMust(await svc.from("telematics_connections").delete().eq("organization_id", A).select("id"), "drop connection");
        equals(await upPositions(svc, A, [tmFix(truck.id, "2026-01-14T17:00:00Z")]), 0);
      } finally {
        await tmConnection(svc, A, true);
      }
      if (!tmSame((await stored(truck.id)).located_at, "2026-01-14T16:45:00Z")) throw new Error("written while disabled");
    });
    await check("a call naming B's truck is refused (23503) and writes nothing, not even A's row", async () => {
      denied(await upPositions(svc, A, [tmFix(truck.id, "2026-01-14T18:00:00Z"), tmFix(truckB.id, "2026-01-14T18:00:00Z")]), ["23503"]);
      if (!tmSame((await stored(truck.id)).located_at, "2026-01-14T16:45:00Z")) throw new Error("A's row written");
      if ((await stored(truckB.id)) !== null) throw new Error("B's row written");
    });
    await check("B's truck that already has a position cannot be overwritten through A's call (23503)", async () => {
      equals(await upPositions(svc, B, [tmFix(truckB.id, "2026-01-14T15:00:00Z")]), 1);
      denied(await upPositions(svc, A, [tmFix(truckB.id, "2026-01-14T19:00:00Z", { lat: 10 })]), ["23503"]);
      const r = await stored(truckB.id);
      if (r.organization_id !== B || r.lat !== 41.8781 || !tmSame(r.located_at, "2026-01-14T15:00:00Z")) throw new Error(JSON.stringify(r));
    });
    await check("malformed input is refused whole (22023) and writes nothing", async () => {
      const good = tmFix(truck.id, "2026-01-14T20:00:00Z");
      const without = (key) => Object.fromEntries(Object.entries(good).filter(([k]) => k !== key));
      const future = new Date(Date.now() + 86_400_000).toISOString();
      for (const bad of [
        { truck_id: truck.id }, "rows", [42], [null], [without("lat")], [without("lng")], [without("truck_id")], [without("located_at")], [without("external_vehicle_id")],
        [{ ...good, lat: 91 }], [{ ...good, lng: -181 }], [{ ...good, lat: "41.8" }], [{ ...good, heading_deg: 360 }], [{ ...good, heading_deg: 12.5 }],
        [{ ...good, speed_mph: -1 }], [{ ...good, speed_mph: 151 }], [{ ...good, odometer_mi: -1 }], [{ ...good, odometer_mi: 1e10 }], [{ ...good, truck_id: "nope" }],
        [{ ...good, located_at: "yesterday" }], [{ ...good, located_at: "2026-02-30T00:00:00Z" }], [{ ...good, located_at: 1731596400 }], [{ ...good, located_at: future }],
        [{ ...good, external_vehicle_id: "" }], [{ ...good, external_vehicle_id: "v".repeat(65) }], [{ ...good, location_label: "x".repeat(201) }],
        [{ ...good, organization_id: B }], [{ ...good, received_at: good.located_at }], [good, { ...good, lat: 100 }],
      ]) {
        const res = await upPositions(svc, A, bad);
        denied(res, ["22023"]);
        if (!/^invalid_rows/.test(res.error.message)) throw new Error(res.error.message);
      }
      denied(await upPositions(svc, null, [good]), ["22023"]);
      if (!tmSame((await stored(truck.id)).located_at, "2026-01-14T16:45:00Z")) throw new Error("a malformed call wrote");
    });
    await check("an empty array writes nothing and returns 0", async () => equals(await upPositions(svc, A, []), 0));
    await check("the truck's load is untouched by position writes (spec 10а.3)", async () => {
      equals(await upPositions(svc, A, [tmFix(truck.id, "2026-01-14T21:00:00Z")]), 1);
      const after = tmMust(await svc.from("loads").select("*").eq("id", load.id).single(), "re-read load");
      if (JSON.stringify(after) !== JSON.stringify(load)) throw new Error("load changed");
      rows(await svc.from("load_status_events").select("id").eq("load_id", load.id), 0);
    });
    await check("owner A and viewer A read the position", async () => {
      rows(await u.ownerA.db.from(P).select("*").eq("organization_id", A).eq("truck_id", truck.id), 1);
      rows(await u.viewerA.db.from(P).select("*").eq("organization_id", A).eq("truck_id", truck.id), 1);
    });
    await check("member A without dispatch or loads reads 0", async () => rows(await u.memberA.db.from(P).select("id").eq("organization_id", A), 0));
    await check("member A with loads: view only, or dispatch: view only, reads it (spec 10а.6)", async () => {
      try {
        for (const access of [{ loads: "view" }, { dispatch: "view" }]) {
          await setMemberAAccess(ctx, access);
          rows(await u.memberA.db.from(P).select("id").eq("organization_id", A).eq("truck_id", truck.id), 1);
        }
        await setMemberAAccess(ctx, { trucks: "edit", drivers: "edit", admin: "view" });
        rows(await u.memberA.db.from(P).select("id").eq("organization_id", A), 0);
      } finally {
        await setMemberAAccess(ctx, {});
      }
    });
    await check("owner B reads 0 of A's positions, with or without the room filter", async () => {
      rows(await u.ownerB.db.from(P).select("id").eq("organization_id", A), 0);
      rows(await u.ownerB.db.from(P).select("id").eq("truck_id", truck.id), 0);
    });
    await check("anon reads nothing", async () => none(await anon.from(P).select("id")));
    await check("no client writes positions: owner A and the platform admin insert, update, delete → 42501; the row is unchanged", async () => {
      const before = await stored(truck.id);
      for (const db of [u.ownerA.db, u.platform.db]) {
        denied(await db.from(P).insert({ organization_id: A, ...tmFix(truck.id, "2026-01-14T23:00:00Z") }));
        denied(await db.from(P).update({ lat: 1 }).eq("truck_id", truck.id));
        denied(await db.from(P).delete().eq("truck_id", truck.id));
      }
      if (JSON.stringify(await stored(truck.id)) !== JSON.stringify(before)) throw new Error("row changed");
    });
    await check("clients cannot call the upsert function (42501)", async () => {
      for (const db of [u.ownerA.db, u.platform.db, anon]) denied(await upPositions(db, A, [tmFix(truck.id, "2026-01-14T23:00:00Z")]));
    });
    await check("the service key cannot move a position to room B (42501)", async () => denied(await svc.from(P).update({ organization_id: B }).eq("truck_id", truck.id)));
  } finally {
    await tmConnection(svc, A, true);
  }
}

// ── 0033: the fuel level and engine state on a truck's position row (upsert_truck_vitals) ──
const upVitals = (db, org, rows) => db.rpc("upsert_truck_vitals", { p_org: org, p_rows: rows });
const tmFuel = (truckId, percent, at) => ({ truck_id: truckId, fuel_percent: percent, fuel_at: at });
const tmEngine = (truckId, state, at) => ({ truck_id: truckId, engine_state: state, engine_at: at });

async function truckVitalsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none, equals } = ctx.expect;
  const P = "truck_positions";
  const truck = await tmFixture.truck(svc, A);
  const parked = await tmFixture.truck(svc, A);
  const truckB = await tmFixture.truck(svc, B);
  await tmConnection(svc, A, true);
  await tmConnection(svc, B, true);
  const stored = async (id) => tmMust(await svc.from(P).select("*").eq("truck_id", id).maybeSingle(), "read position");
  equals(await upPositions(svc, A, [tmFix(truck.id, "2026-01-14T15:00:00Z")]), 1);
  equals(await upPositions(svc, B, [tmFix(truckB.id, "2026-01-14T15:00:00Z")]), 1);

  try {
    await check("the service key writes both parts onto A's position: returns 1", async () => {
      equals(await upVitals(svc, A, [{ ...tmFuel(truck.id, 62, "2026-01-14T15:10:00Z"), engine_state: "idle", engine_at: "2026-01-14T15:05:00Z" }]), 1);
      const r = await stored(truck.id);
      if (r.fuel_percent !== 62 || !tmSame(r.fuel_at, "2026-01-14T15:10:00Z") || r.engine_state !== "idle" || !tmSame(r.engine_at, "2026-01-14T15:05:00Z")) throw new Error(JSON.stringify(r));
    });
    await check("the same reading again, and older ones, return 0 and keep the row", async () => {
      equals(await upVitals(svc, A, [tmFuel(truck.id, 62, "2026-01-14T15:10:00Z")]), 0);
      equals(await upVitals(svc, A, [tmFuel(truck.id, 70, "2026-01-14T15:00:00Z"), tmEngine(truck.id, "off", "2026-01-14T15:00:00Z")]), 0);
      const r = await stored(truck.id);
      if (r.fuel_percent !== 62 || r.engine_state !== "idle") throw new Error(JSON.stringify(r));
    });
    await check("a newer engine state alone is written and the fuel stays; of two rows of one truck the latest counts", async () => {
      equals(await upVitals(svc, A, [tmEngine(truck.id, "on", "2026-01-14T15:30:00Z"), tmEngine(truck.id, "off", "2026-01-14T15:20:00Z")]), 1);
      const r = await stored(truck.id);
      if (r.engine_state !== "on" || !tmSame(r.engine_at, "2026-01-14T15:30:00Z") || r.fuel_percent !== 62) throw new Error(JSON.stringify(r));
    });
    await check("a newer fuel level alone is written and the engine state stays", async () => {
      equals(await upVitals(svc, A, [tmFuel(truck.id, 63, "2026-01-14T15:40:00Z")]), 1);
      const r = await stored(truck.id);
      if (r.fuel_percent !== 63 || !tmSame(r.fuel_at, "2026-01-14T15:40:00Z") || r.engine_state !== "on" || !tmSame(r.engine_at, "2026-01-14T15:30:00Z")) throw new Error(JSON.stringify(r));
    });
    await check("a newer fix of the same vehicle keeps the fuel level and the engine state", async () => {
      equals(await upPositions(svc, A, [tmFix(truck.id, "2026-01-14T16:00:00Z")]), 1);
      const r = await stored(truck.id);
      if (r.fuel_percent !== 63 || r.engine_state !== "on" || !tmSame(r.located_at, "2026-01-14T16:00:00Z")) throw new Error(JSON.stringify(r));
    });
    await check("a fix of another vehicle clears both parts; that vehicle's older readings are then written", async () => {
      equals(await upPositions(svc, A, [tmFix(truck.id, "2026-01-14T16:30:00Z", { external_vehicle_id: "v2" })]), 1);
      let r = await stored(truck.id);
      if (r.external_vehicle_id !== "v2" || r.fuel_percent !== null || r.fuel_at !== null || r.engine_state !== null || r.engine_at !== null) throw new Error(JSON.stringify(r));
      equals(await upVitals(svc, A, [{ ...tmFuel(truck.id, 62, "2026-01-14T16:40:00Z"), engine_state: "off", engine_at: "2026-01-14T09:00:00Z" }]), 1);
      r = await stored(truck.id);
      if (r.fuel_percent !== 62 || r.engine_state !== "off" || !tmSame(r.engine_at, "2026-01-14T09:00:00Z")) throw new Error(JSON.stringify(r));
    });
    await check("a truck of the room without a position gets no row (0)", async () => {
      equals(await upVitals(svc, A, [tmFuel(parked.id, 40, "2026-01-14T16:00:00Z")]), 0);
      if ((await stored(parked.id)) !== null) throw new Error("a position row was made");
    });
    await check("with A's connection disabled nothing is written (0)", async () => {
      try {
        await tmConnection(svc, A, false);
        equals(await upVitals(svc, A, [tmFuel(truck.id, 10, "2026-01-14T17:00:00Z")]), 0);
      } finally {
        await tmConnection(svc, A, true);
      }
      if ((await stored(truck.id)).fuel_percent !== 62) throw new Error("written while disabled");
    });
    await check("a call naming B's truck is refused (23503) and writes nothing, not even A's row", async () => {
      denied(await upVitals(svc, A, [tmFuel(truck.id, 5, "2026-01-14T18:00:00Z"), tmFuel(truckB.id, 5, "2026-01-14T18:00:00Z")]), ["23503"]);
      if ((await stored(truck.id)).fuel_percent !== 62) throw new Error("A's row written");
      if ((await stored(truckB.id)).fuel_percent !== null) throw new Error("B's row written");
    });
    await check("malformed input is refused whole (22023) and writes nothing", async () => {
      const at = "2026-01-14T19:00:00Z";
      const future = new Date(Date.now() + 86_400_000).toISOString();
      for (const bad of [
        tmFuel(truck.id, 50, at), "rows", [42], [null], [{ truck_id: truck.id }], [{ ...tmFuel(truck.id, 50, at), lat: 1 }],
        [tmFuel(truck.id, 101, at)], [tmFuel(truck.id, -1, at)], [tmFuel(truck.id, 50.5, at)], [tmFuel(truck.id, "50", at)],
        [{ truck_id: truck.id, fuel_percent: 50 }], [{ truck_id: truck.id, fuel_at: at }], [tmFuel(truck.id, 50, "yesterday")], [tmFuel(truck.id, 50, future)],
        [tmEngine(truck.id, "running", at)], [tmEngine(truck.id, "On", at)], [{ truck_id: truck.id, engine_state: "on" }], [{ truck_id: truck.id, engine_at: at }],
        [tmFuel("nope", 50, at)], [{ ...tmFuel(truck.id, 50, at), organization_id: B }], [tmFuel(truck.id, 50, at), tmFuel(truck.id, 200, at)],
      ]) {
        const res = await upVitals(svc, A, bad);
        denied(res, ["22023"]);
        if (!/^invalid_rows/.test(res.error.message)) throw new Error(res.error.message);
      }
      denied(await upVitals(svc, null, [tmFuel(truck.id, 50, at)]), ["22023"]);
      if ((await stored(truck.id)).fuel_percent !== 62) throw new Error("a malformed call wrote");
    });
    await check("viewer A reads the new columns of A's truck; owner B and anon read none", async () => {
      rows(await u.viewerA.db.from(P).select("fuel_percent, fuel_at, engine_state, engine_at").eq("organization_id", A).eq("truck_id", truck.id), 1);
      rows(await u.ownerB.db.from(P).select("fuel_percent").eq("truck_id", truck.id), 0);
      none(await anon.from(P).select("fuel_percent"));
    });
    await check("no client writes the new columns: owner A and the platform admin update → 42501; the row is unchanged", async () => {
      const before = await stored(truck.id);
      for (const db of [u.ownerA.db, u.platform.db]) {
        denied(await db.from(P).update({ fuel_percent: 1 }).eq("truck_id", truck.id));
        denied(await db.from(P).update({ engine_state: "off", engine_at: "2026-01-14T20:00:00Z" }).eq("truck_id", truck.id));
      }
      if (JSON.stringify(await stored(truck.id)) !== JSON.stringify(before)) throw new Error("row changed");
    });
    await check("clients cannot call upsert_truck_vitals (42501)", async () => {
      for (const db of [u.ownerA.db, u.platform.db, anon]) denied(await upVitals(db, A, [tmFuel(truck.id, 5, "2026-01-14T21:00:00Z")]));
    });
  } finally {
    await tmConnection(svc, A, true);
  }
}
// ── end 0033 ──

// ── 0036: the latest GPS point of each trailer (upsert_trailer_positions) ──
const upTrailerPositions = (db, org, rows) => db.rpc("upsert_trailer_positions", { p_org: org, p_rows: rows });
const tmTrailerFix = (trailerId, at, extra = {}) => ({ trailer_id: trailerId, lat: 41.8781, lng: -87.6298, located_at: at, external_trailer_id: "t1", ...extra });

async function trailerPositionsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none, equals } = ctx.expect;
  const P = "trailer_positions";
  const trailer = tmMust(await svc.from("trailers").insert({ organization_id: A, unit_number: `QA-TMP${++tmSeq}` }).select("id").single(), "trailer");
  const trailerB = tmMust(await svc.from("trailers").insert({ organization_id: B, unit_number: `QA-TMP${++tmSeq}` }).select("id").single(), "trailer");
  await tmConnection(svc, A, true);
  await tmConnection(svc, B, true);
  const stored = async (id) => tmMust(await svc.from(P).select("*").eq("trailer_id", id).maybeSingle(), "read trailer position");

  try {
    await check("the service key writes a fix of A's trailer: returns 1", async () => {
      equals(await upTrailerPositions(svc, A, [tmTrailerFix(trailer.id, "2026-01-14T15:00:00Z", { speed_mph: 4.5, location_label: "Joliet, IL" })]), 1);
      const r = await stored(trailer.id);
      if (r.organization_id !== A || r.lat !== 41.8781 || r.speed_mph !== 4.5 || !tmSame(r.located_at, "2026-01-14T15:00:00Z") || r.external_trailer_id !== "t1") throw new Error(JSON.stringify(r));
    });
    await check("an older fix returns 0 and keeps the row; an equal fix returns 1", async () => {
      equals(await upTrailerPositions(svc, A, [tmTrailerFix(trailer.id, "2026-01-14T14:00:00Z", { lat: 40 })]), 0);
      const r = await stored(trailer.id);
      if (!tmSame(r.located_at, "2026-01-14T15:00:00Z") || r.lat !== 41.8781) throw new Error(JSON.stringify(r));
      equals(await upTrailerPositions(svc, A, [tmTrailerFix(trailer.id, "2026-01-14T15:00:00Z", { lat: 41.9 })]), 1);
      if ((await stored(trailer.id)).lat !== 41.9) throw new Error("equal fix not stored");
    });
    await check("two fixes of one trailer in one call: the latest wins, 1 row written", async () => {
      equals(await upTrailerPositions(svc, A, [tmTrailerFix(trailer.id, "2026-01-14T16:45:00Z", { lat: 42 }), tmTrailerFix(trailer.id, "2026-01-14T16:30:00Z", { lat: 43 })]), 1);
      const r = await stored(trailer.id);
      if (!tmSame(r.located_at, "2026-01-14T16:45:00Z") || r.lat !== 42) throw new Error(JSON.stringify(r));
    });
    await check("a fix of another Samsara trailer replaces the point even when older (re-link)", async () => {
      equals(await upTrailerPositions(svc, A, [tmTrailerFix(trailer.id, "2026-01-14T10:00:00Z", { lat: 39, external_trailer_id: "t2" })]), 1);
      const r = await stored(trailer.id);
      if (r.external_trailer_id !== "t2" || r.lat !== 39 || !tmSame(r.located_at, "2026-01-14T10:00:00Z")) throw new Error(JSON.stringify(r));
      equals(await upTrailerPositions(svc, A, [tmTrailerFix(trailer.id, "2026-01-14T09:00:00Z", { lat: 38, external_trailer_id: "t2" })]), 0);
    });
    await check("with A's connection disabled, then absent, nothing is written (0)", async () => {
      try {
        await tmConnection(svc, A, false);
        equals(await upTrailerPositions(svc, A, [tmTrailerFix(trailer.id, "2026-01-14T17:00:00Z", { external_trailer_id: "t2" })]), 0);
        tmMust(await svc.from("telematics_connections").delete().eq("organization_id", A).select("id"), "drop connection");
        equals(await upTrailerPositions(svc, A, [tmTrailerFix(trailer.id, "2026-01-14T17:00:00Z", { external_trailer_id: "t2" })]), 0);
      } finally {
        await tmConnection(svc, A, true);
      }
      if (!tmSame((await stored(trailer.id)).located_at, "2026-01-14T10:00:00Z")) throw new Error("written while disabled");
    });
    await check("a call naming B's trailer is refused (23503) and writes nothing, not even A's row", async () => {
      denied(await upTrailerPositions(svc, A, [tmTrailerFix(trailer.id, "2026-01-14T18:00:00Z", { external_trailer_id: "t2" }), tmTrailerFix(trailerB.id, "2026-01-14T18:00:00Z")]), ["23503"]);
      if (!tmSame((await stored(trailer.id)).located_at, "2026-01-14T10:00:00Z")) throw new Error("A's row written");
      if ((await stored(trailerB.id)) !== null) throw new Error("B's row written");
    });
    await check("malformed input is refused whole (22023) and writes nothing", async () => {
      const good = tmTrailerFix(trailer.id, "2026-01-14T20:00:00Z", { external_trailer_id: "t2" });
      const without = (key) => Object.fromEntries(Object.entries(good).filter(([k]) => k !== key));
      const future = new Date(Date.now() + 600_000).toISOString();
      for (const bad of [
        { trailer_id: trailer.id }, "rows", [42], [null], [without("lat")], [without("lng")], [without("trailer_id")], [without("located_at")], [without("external_trailer_id")],
        [{ ...good, lat: 91 }], [{ ...good, lng: -181 }], [{ ...good, heading_deg: 360 }], [{ ...good, speed_mph: -1 }], [{ ...good, speed_mph: 151 }],
        [{ ...good, trailer_id: "nope" }], [{ ...good, located_at: "yesterday" }], [{ ...good, located_at: future }],
        [{ ...good, external_trailer_id: "" }], [{ ...good, external_trailer_id: "t".repeat(65) }], [{ ...good, location_label: "x".repeat(201) }],
        [{ ...good, odometer_mi: 1 }], [{ ...good, organization_id: B }], [good, { ...good, lat: 100 }],
      ]) {
        const res = await upTrailerPositions(svc, A, bad);
        denied(res, ["22023"]);
        if (!/^invalid_rows/.test(res.error.message)) throw new Error(res.error.message);
      }
      denied(await upTrailerPositions(svc, null, [good]), ["22023"]);
      if (!tmSame((await stored(trailer.id)).located_at, "2026-01-14T10:00:00Z")) throw new Error("a malformed call wrote");
    });
    await check("owner A and viewer A (dispatch and loads) read the point; member A without them reads 0", async () => {
      rows(await u.ownerA.db.from(P).select("*").eq("organization_id", A).eq("trailer_id", trailer.id), 1);
      rows(await u.viewerA.db.from(P).select("*").eq("organization_id", A).eq("trailer_id", trailer.id), 1);
      rows(await u.memberA.db.from(P).select("id").eq("organization_id", A), 0);
    });
    await check("member A with loads: view only, or dispatch: view only, reads it; with trailers: edit only, reads 0", async () => {
      try {
        for (const access of [{ loads: "view" }, { dispatch: "view" }]) {
          await setMemberAAccess(ctx, access);
          rows(await u.memberA.db.from(P).select("id").eq("organization_id", A).eq("trailer_id", trailer.id), 1);
        }
        await setMemberAAccess(ctx, { trailers: "edit" });
        rows(await u.memberA.db.from(P).select("id").eq("organization_id", A), 0);
      } finally {
        await setMemberAAccess(ctx, {});
      }
    });
    await check("owner B reads 0 of A's trailer points, with or without the room filter; anon reads nothing", async () => {
      rows(await u.ownerB.db.from(P).select("id").eq("organization_id", A), 0);
      rows(await u.ownerB.db.from(P).select("id").eq("trailer_id", trailer.id), 0);
      none(await anon.from(P).select("id"));
    });
    await check("no client writes trailer points: owner A and the platform admin insert, update, delete → 42501; the row is unchanged", async () => {
      const before = await stored(trailer.id);
      for (const db of [u.ownerA.db, u.platform.db]) {
        denied(await db.from(P).insert({ organization_id: A, ...tmTrailerFix(trailer.id, "2026-01-14T23:00:00Z") }));
        denied(await db.from(P).update({ lat: 1 }).eq("trailer_id", trailer.id));
        denied(await db.from(P).delete().eq("trailer_id", trailer.id));
      }
      if (JSON.stringify(await stored(trailer.id)) !== JSON.stringify(before)) throw new Error("row changed");
    });
    await check("clients cannot call the upsert function (42501)", async () => {
      for (const db of [u.ownerA.db, u.platform.db, anon]) denied(await upTrailerPositions(db, A, [tmTrailerFix(trailer.id, "2026-01-14T23:00:00Z")]));
    });
    await check("the service key cannot move a point to room B (42501)", async () => denied(await svc.from(P).update({ organization_id: B }).eq("trailer_id", trailer.id)));
  } finally {
    await tmConnection(svc, A, true);
  }
}
// ── end 0036 ──

// ── 0037: the last road camera still of each truck (upsert_truck_camera_stills) ──
const upStills = (db, org, rows) => db.rpc("upsert_truck_camera_stills", { p_org: org, p_rows: rows });
const tmStill = (truckId, at, extra = {}) => ({
  truck_id: truckId, external_vehicle_id: "v1", kind: "trip_end", taken_at: at,
  url: "https://stills.example.invalid/a.jpg", url_expires_at: new Date(Date.now() + 3 * 3_600_000).toISOString(), ...extra,
});
const STILL_PUBLIC_COLUMNS = "id, organization_id, truck_id, external_vehicle_id, kind, taken_at, url_expires_at, received_at, created_at, updated_at";

async function truckCameraStillsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none, equals } = ctx.expect;
  const P = "truck_camera_stills";
  const truck = await tmFixture.truck(svc, A);
  const truckB = await tmFixture.truck(svc, B);
  await tmConnection(svc, A, true);
  await tmConnection(svc, B, true);
  const stored = async (id) => tmMust(await svc.from(P).select("*").eq("truck_id", id).maybeSingle(), "read still");
  const inMinutes = (m) => new Date(Date.now() + m * 60_000).toISOString();
  const taken = inMinutes(-30);

  try {
    await check("the service key writes a still of A's truck: returns 1", async () => {
      equals(await upStills(svc, A, [tmStill(truck.id, taken)]), 1);
      const r = await stored(truck.id);
      if (r.organization_id !== A || r.kind !== "trip_end" || r.url !== "https://stills.example.invalid/a.jpg" || !tmSame(r.taken_at, taken)) throw new Error(JSON.stringify(r));
    });
    await check("an older still returns 0 and keeps the row; the same instant with a later expiry returns 1 (link refreshed)", async () => {
      equals(await upStills(svc, A, [tmStill(truck.id, inMinutes(-40), { kind: "trip_start", url: "https://stills.example.invalid/old.jpg" })]), 0);
      equals(await upStills(svc, A, [tmStill(truck.id, taken, { url: "https://stills.example.invalid/same.jpg", url_expires_at: inMinutes(60) })]), 0);
      if ((await stored(truck.id)).url !== "https://stills.example.invalid/a.jpg") throw new Error("an older or equal still was written");
      equals(await upStills(svc, A, [tmStill(truck.id, taken, { url: "https://stills.example.invalid/fresh.jpg", url_expires_at: inMinutes(600) })]), 1);
      if ((await stored(truck.id)).url !== "https://stills.example.invalid/fresh.jpg") throw new Error("refreshed link not stored");
    });
    await check("two stills of one truck in one call: the later taken_at wins, 1 row written; the simulator marker is accepted", async () => {
      equals(await upStills(svc, A, [tmStill(truck.id, inMinutes(-20), { kind: "trip_start", url: "sim:camera-still", url_expires_at: inMinutes(700) }), tmStill(truck.id, inMinutes(-25))]), 1);
      const r = await stored(truck.id);
      if (r.kind !== "trip_start" || r.url !== "sim:camera-still") throw new Error(JSON.stringify(r));
    });
    await check("a still of another Samsara vehicle replaces the row even when older (re-link); the same vehicle's older still is skipped; the first vehicle returns", async () => {
      equals(await upStills(svc, A, [tmStill(truck.id, inMinutes(-90), { external_vehicle_id: "v2", url: "https://stills.example.invalid/relink.jpg" })]), 1);
      const r = await stored(truck.id);
      if (r.external_vehicle_id !== "v2" || r.url !== "https://stills.example.invalid/relink.jpg") throw new Error(JSON.stringify(r));
      equals(await upStills(svc, A, [tmStill(truck.id, inMinutes(-100), { external_vehicle_id: "v2", url: "https://stills.example.invalid/relink-older.jpg" })]), 0);
      equals(await upStills(svc, A, [tmStill(truck.id, inMinutes(-20), { kind: "trip_start", url: "sim:camera-still", url_expires_at: inMinutes(700) })]), 1);
      if ((await stored(truck.id)).external_vehicle_id !== "v1") throw new Error("first vehicle did not return");
    });
    await check("with A's connection disabled nothing is written (0)", async () => {
      try {
        await tmConnection(svc, A, false);
        equals(await upStills(svc, A, [tmStill(truck.id, inMinutes(-1), { url: "https://stills.example.invalid/off.jpg" })]), 0);
      } finally {
        await tmConnection(svc, A, true);
      }
      if ((await stored(truck.id)).url !== "sim:camera-still") throw new Error("written while disabled");
    });
    await check("a call naming B's truck is refused (23503) and writes nothing, not even A's row", async () => {
      denied(await upStills(svc, A, [tmStill(truck.id, inMinutes(-2), { url: "https://stills.example.invalid/x.jpg" }), tmStill(truckB.id, inMinutes(-2))]), ["23503"]);
      if ((await stored(truck.id)).url !== "sim:camera-still") throw new Error("A's row written");
      if ((await stored(truckB.id)) !== null) throw new Error("B's row written");
    });
    await check("malformed input is refused whole (22023): kind driver, an http link, expiry before taken_at, unknown keys, bad shapes", async () => {
      const good = tmStill(truck.id, inMinutes(-3));
      const without = (key) => Object.fromEntries(Object.entries(good).filter(([k]) => k !== key));
      for (const bad of [
        { truck_id: truck.id }, "rows", [42], [null], [without("kind")], [without("url")], [without("url_expires_at")], [without("taken_at")], [without("external_vehicle_id")], [without("truck_id")],
        [{ ...good, kind: "driver" }], [{ ...good, url: "http://stills.example.invalid/a.jpg" }], [{ ...good, url: "" }], [{ ...good, url: "sim:camera-still2" }], [{ ...good, url_expires_at: inMinutes(32 * 24 * 60) }], [{ ...good, url: "https://" + "a".repeat(4100) }],
        [{ ...good, url_expires_at: inMinutes(-10) }], [{ ...good, url_expires_at: good.taken_at }], [{ ...good, taken_at: inMinutes(30) }],
        [{ ...good, external_vehicle_id: "" }], [{ ...good, external_vehicle_id: "v".repeat(65) }], [{ ...good, truck_id: "nope" }],
        [{ ...good, organization_id: B }], [good, { ...good, kind: "front" }],
      ]) {
        const res = await upStills(svc, A, bad);
        denied(res, ["22023"]);
        if (!/^invalid_rows/.test(res.error.message)) throw new Error(res.error.message);
      }
      denied(await upStills(svc, null, [good]), ["22023"]);
      if ((await stored(truck.id)).url !== "sim:camera-still") throw new Error("a malformed call wrote");
    });
    await check("owner A and viewer A (dispatch and loads) read the still's other columns; member A without them reads 0", async () => {
      rows(await u.ownerA.db.from(P).select(STILL_PUBLIC_COLUMNS).eq("organization_id", A).eq("truck_id", truck.id), 1);
      rows(await u.viewerA.db.from(P).select(STILL_PUBLIC_COLUMNS).eq("organization_id", A).eq("truck_id", truck.id), 1);
      rows(await u.memberA.db.from(P).select("id").eq("organization_id", A), 0);
    });
    await check("member A with loads: view only, or dispatch: view only, reads it; with trailers: edit only, reads 0", async () => {
      try {
        for (const access of [{ loads: "view" }, { dispatch: "view" }]) {
          await setMemberAAccess(ctx, access);
          rows(await u.memberA.db.from(P).select("id").eq("organization_id", A).eq("truck_id", truck.id), 1);
        }
        await setMemberAAccess(ctx, { trailers: "edit" });
        rows(await u.memberA.db.from(P).select("id").eq("organization_id", A), 0);
      } finally {
        await setMemberAAccess(ctx, {});
      }
    });
    await check("owner B reads 0 of A's stills, with or without the room filter; anon reads nothing", async () => {
      rows(await u.ownerB.db.from(P).select("id").eq("organization_id", A), 0);
      rows(await u.ownerB.db.from(P).select("id").eq("truck_id", truck.id), 0);
      none(await anon.from(P).select("id"));
    });
    await check("no client role reads url: select url, select *, a url filter → 42501 for owner A, viewer A, owner B, the platform admin and anon", async () => {
      for (const db of [u.ownerA.db, u.viewerA.db, u.ownerB.db, u.platform.db, anon]) {
        denied(await db.from(P).select("url"));
        denied(await db.from(P).select("*"));
        denied(await db.from(P).select("id").not("url", "is", null));
        denied(await db.from(P).select("id, url").eq("truck_id", truck.id));
      }
    });
    await check("no client writes stills: owner A and the platform admin insert, update, delete → 42501; the row is unchanged", async () => {
      const before = await stored(truck.id);
      for (const db of [u.ownerA.db, u.platform.db]) {
        denied(await db.from(P).insert({ organization_id: A, ...tmStill(truck.id, inMinutes(-1)) }));
        denied(await db.from(P).update({ kind: "trip_end" }).eq("truck_id", truck.id));
        denied(await db.from(P).update({ url: "https://stills.example.invalid/evil.jpg" }).eq("truck_id", truck.id));
        denied(await db.from(P).delete().eq("truck_id", truck.id));
      }
      if (JSON.stringify(await stored(truck.id)) !== JSON.stringify(before)) throw new Error("row changed");
    });
    await check("clients cannot call the upsert function (42501)", async () => {
      for (const db of [u.ownerA.db, u.platform.db, anon]) denied(await upStills(db, A, [tmStill(truck.id, inMinutes(-1))]));
    });
    await check("the service key cannot move a still to room B (42501)", async () => denied(await svc.from(P).update({ organization_id: B }).eq("truck_id", truck.id)));
  } finally {
    await tmConnection(svc, A, true);
  }
}
// ── end 0037 ──

async function driverHosCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none, equals } = ctx.expect;
  const H = "driver_hos";
  const driver = await tmFixture.driver(svc, A);
  const driverB = await tmFixture.driver(svc, B);
  await tmConnection(svc, A, true);
  await tmConnection(svc, B, true);
  const stored = async (id) => tmMust(await svc.from(H).select("*").eq("driver_id", id).maybeSingle(), "read hours");

  try {
    await check("the service key writes a snapshot: returns 1", async () => {
      equals(await upHos(svc, A, [tmHos(driver.id, "2026-01-14T15:00:00Z")]), 1);
      const r = await stored(driver.id);
      if (r.organization_id !== A || r.duty_status !== "driving" || r.drive_remaining_min !== 300 || r.cycle_remaining_min !== 2400 || !tmSame(r.captured_at, "2026-01-14T15:00:00Z")) throw new Error(JSON.stringify(r));
    });
    await check("an older snapshot returns 0 and the stored row keeps 15:00", async () => {
      equals(await upHos(svc, A, [tmHos(driver.id, "2026-01-14T14:00:00Z", { duty_status: "off_duty" })]), 0);
      const r = await stored(driver.id);
      if (r.duty_status !== "driving" || !tmSame(r.captured_at, "2026-01-14T15:00:00Z")) throw new Error(JSON.stringify(r));
    });
    await check("a newer snapshot replaces it; absent clocks become null", async () => {
      equals(await upHos(svc, A, [{ driver_id: driver.id, duty_status: "sleeper_berth", captured_at: "2026-01-14T16:00:00Z" }]), 1);
      const r = await stored(driver.id);
      if (r.duty_status !== "sleeper_berth" || r.drive_remaining_min !== null || r.shift_remaining_min !== null || r.cycle_remaining_min !== null) throw new Error(JSON.stringify(r));
    });
    await check("with A's connection disabled nothing is written (0)", async () => {
      try {
        await tmConnection(svc, A, false);
        equals(await upHos(svc, A, [tmHos(driver.id, "2026-01-14T17:00:00Z")]), 0);
      } finally {
        await tmConnection(svc, A, true);
      }
      if (!tmSame((await stored(driver.id)).captured_at, "2026-01-14T16:00:00Z")) throw new Error("written while disabled");
    });
    await check("a call naming B's driver is refused (23503) and writes nothing; B's own row cannot be overwritten from A", async () => {
      denied(await upHos(svc, A, [tmHos(driver.id, "2026-01-14T18:00:00Z"), tmHos(driverB.id, "2026-01-14T18:00:00Z")]), ["23503"]);
      if (!tmSame((await stored(driver.id)).captured_at, "2026-01-14T16:00:00Z")) throw new Error("A's row written");
      equals(await upHos(svc, B, [tmHos(driverB.id, "2026-01-14T15:00:00Z")]), 1);
      denied(await upHos(svc, A, [tmHos(driverB.id, "2026-01-14T19:00:00Z", { duty_status: "off_duty" })]), ["23503"]);
      const r = await stored(driverB.id);
      if (r.organization_id !== B || r.duty_status !== "driving") throw new Error(JSON.stringify(r));
    });
    await check("malformed input is refused whole (22023) and writes nothing", async () => {
      const good = tmHos(driver.id, "2026-01-14T20:00:00Z");
      const without = (key) => Object.fromEntries(Object.entries(good).filter(([k]) => k !== key));
      for (const bad of [
        good, [7], [without("driver_id")], [without("duty_status")], [without("captured_at")], [{ ...good, duty_status: "racing" }], [{ ...good, duty_status: null }],
        [{ ...good, drive_remaining_min: -1 }], [{ ...good, shift_remaining_min: 12.5 }], [{ ...good, cycle_remaining_min: "60" }], [{ ...good, cycle_remaining_min: 20161 }],
        [{ ...good, driver_id: "x" }], [{ ...good, captured_at: "now" }], [{ ...good, captured_at: new Date(Date.now() + 86_400_000).toISOString() }],
        [{ ...good, driver_name: "Tess" }], [good, { ...good, duty_status: "racing" }],
      ]) {
        const res = await upHos(svc, A, bad);
        denied(res, ["22023"]);
        if (!/^invalid_rows/.test(res.error.message)) throw new Error(res.error.message);
      }
      if (!tmSame((await stored(driver.id)).captured_at, "2026-01-14T16:00:00Z")) throw new Error("a malformed call wrote");
    });
    await check("owner A reads the snapshot; member A reads 0; with loads: view only reads it (spec 10а.6)", async () => {
      rows(await u.ownerA.db.from(H).select("*").eq("organization_id", A).eq("driver_id", driver.id), 1);
      rows(await u.memberA.db.from(H).select("id").eq("organization_id", A), 0);
      try {
        await setMemberAAccess(ctx, { loads: "view" });
        rows(await u.memberA.db.from(H).select("id").eq("organization_id", A).eq("driver_id", driver.id), 1);
      } finally {
        await setMemberAAccess(ctx, {});
      }
    });
    await check("owner B reads 0 of A's snapshots, with or without the room filter; anon nothing", async () => {
      rows(await u.ownerB.db.from(H).select("id").eq("organization_id", A), 0);
      rows(await u.ownerB.db.from(H).select("id").eq("driver_id", driver.id), 0);
      none(await anon.from(H).select("id"));
    });
    await check("no client writes hours: insert, update, delete → 42501; clients cannot call the function", async () => {
      const before = await stored(driver.id);
      for (const db of [u.ownerA.db, u.platform.db]) {
        denied(await db.from(H).insert({ organization_id: A, ...tmHos(driver.id, "2026-01-14T23:00:00Z") }));
        denied(await db.from(H).update({ duty_status: "off_duty" }).eq("driver_id", driver.id));
        denied(await db.from(H).delete().eq("driver_id", driver.id));
      }
      for (const db of [u.ownerA.db, u.platform.db, anon]) denied(await upHos(db, A, [tmHos(driver.id, "2026-01-14T23:00:00Z")]));
      if (JSON.stringify(await stored(driver.id)) !== JSON.stringify(before)) throw new Error("row changed");
    });
    await check("the service key cannot move a snapshot to room B (42501)", async () => denied(await svc.from(H).update({ organization_id: B }).eq("driver_id", driver.id)));
  } finally {
    await tmConnection(svc, A, true);
  }
}

// live_truck_list: owner rights, gated on dispatch view in the truck's room.
async function liveTruckListCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, none, equals } = ctx.expect;
  const V = "live_truck_list";
  const COLUMNS = [
    "truck_id", "organization_id", "unit_number", "truck_status", "driver_id", "driver_name", "active_load_id", "is_free",
    "lat", "lng", "heading_deg", "speed_mph", "located_at", "location_label",
    "duty_status", "drive_remaining_min", "shift_remaining_min", "cycle_remaining_min", "hos_captured_at", "plate_number",
    "co_driver_id", "co_driver_name", // Dispatchers (0042)
  ];
  await tmConnection(svc, A, true);
  await tmConnection(svc, B, true);
  const [t1, t2, t3] = [await tmFixture.truck(svc, A), await tmFixture.truck(svc, A), await tmFixture.truck(svc, A)];
  const t4 = await tmFixture.truck(svc, A, { archived_at: new Date().toISOString() });
  const t5 = await tmFixture.truck(svc, A, { status: "needs_repair" });
  const [d1, d2, d5] = [await tmFixture.driver(svc, A), await tmFixture.driver(svc, A), await tmFixture.driver(svc, A)];
  await tmFixture.assign(svc, A, d1.id, t1.id);
  await tmFixture.assign(svc, A, d2.id, t2.id);
  await tmFixture.assign(svc, A, d5.id, t5.id);
  const customer = await tmFixture.customer(svc, A);
  const load = tmMust(await svc.from("loads").insert({ organization_id: A, customer_id: customer, driver_id: d1.id, truck_id: t1.id, status: "assigned" }).select("id").single(), "load").id;
  tmMust(
    await svc.from("loads").insert({ organization_id: A, customer_id: customer, driver_id: d2.id, truck_id: t2.id, status: "delivered", delivered_at: new Date().toISOString() }).select("id").single(),
    "delivered load",
  );
  equals(await upPositions(svc, A, [tmFix(t1.id, "2026-01-14T15:00:00Z", { heading_deg: 90, speed_mph: 61.5, location_label: "Joliet, IL" })]), 1);
  equals(await upHos(svc, A, [tmHos(d1.id, "2026-01-14T15:05:00Z")]), 1);
  const tB = await tmFixture.truck(svc, B);
  const dB = await tmFixture.driver(svc, B);
  await tmFixture.assign(svc, B, dB.id, tB.id);
  equals(await upPositions(svc, B, [tmFix(tB.id, "2026-01-14T15:00:00Z")]), 1);

  const ids = [t1, t2, t3, t4, t5].map((t) => t.id);
  const readA = (db) => db.from(V).select("*").eq("organization_id", A).in("truck_id", ids);
  const modulesA = tmMust(await svc.from("organizations").select("enabled_modules").eq("id", A).single(), "modules").enabled_modules;

  try {
    await check("owner A sees each live truck of A once, with exactly the listed columns", async () => {
      const r = await readA(u.ownerA.db);
      rows(r, 4);
      for (const row of r.data) {
        if (JSON.stringify(Object.keys(row).sort()) !== JSON.stringify([...COLUMNS].sort())) throw new Error(`columns: ${Object.keys(row).join(", ")}`);
        if (row.organization_id !== A) throw new Error(JSON.stringify(row));
      }
      if (r.data.some((x) => x.truck_id === t4.id)) throw new Error("archived truck listed");
    });
    await check("a truck with a fix, hours, a driver and an assigned load: position set, not free", async () => {
      const row = tmMust(await u.ownerA.db.from(V).select("*").eq("organization_id", A).eq("truck_id", t1.id).single(), "t1");
      const want = {
        unit_number: t1.unit_number, truck_status: "active", driver_id: d1.id, driver_name: d1.name, active_load_id: load, is_free: false,
        lat: 41.8781, lng: -87.6298, heading_deg: 90, speed_mph: 61.5, location_label: "Joliet, IL",
        duty_status: "driving", drive_remaining_min: 300, shift_remaining_min: 480, cycle_remaining_min: 2400,
      };
      for (const [k, v] of Object.entries(want)) if (row[k] !== v) throw new Error(`${k}: got ${JSON.stringify(row[k])}, want ${JSON.stringify(v)}`);
      if (!tmSame(row.located_at, "2026-01-14T15:00:00Z") || !tmSame(row.hos_captured_at, "2026-01-14T15:05:00Z")) throw new Error(JSON.stringify(row));
    });
    await check("free = active truck with a driver and no active load (spec 10а.5)", async () => {
      const r = tmMust(await readA(u.ownerA.db), "read");
      const by = Object.fromEntries(r.map((x) => [x.truck_id, x]));
      const t2r = by[t2.id], t3r = by[t3.id], t5r = by[t5.id];
      if (!(t2r.is_free === true && t2r.active_load_id === null && t2r.driver_id === d2.id && t2r.lat === null && t2r.duty_status === null)) throw new Error(`t2 ${JSON.stringify(t2r)}`);
      if (!(t3r.is_free === false && t3r.driver_id === null && t3r.driver_name === null)) throw new Error(`t3 ${JSON.stringify(t3r)}`);
      if (!(t5r.is_free === false && t5r.truck_status === "needs_repair" && t5r.driver_id === d5.id)) throw new Error(`t5 ${JSON.stringify(t5r)}`);
    });
    await check("viewer A and the platform admin read the 4 trucks", async () => {
      rows(await readA(u.viewerA.db), 4);
      rows(await readA(u.platform.db), 4);
    });
    await check("member A without modules, with loads: view only, or with every module but dispatch reads 0", async () => {
      for (const access of [{}, { loads: "view" }, { loads: "edit", drivers: "edit", trucks: "edit", trailers: "edit", customers: "edit", places: "edit", accounting: "edit", admin: "view" }]) {
        await setMemberAAccess(ctx, access);
        rows(await readA(u.memberA.db), 0);
      }
    });
    await check("member A with dispatch: view reads the 4 trucks with the driver's name", async () => {
      await setMemberAAccess(ctx, { dispatch: "view" });
      const r = await readA(u.memberA.db);
      rows(r, 4);
      if (r.data.find((x) => x.truck_id === t1.id).driver_name !== d1.name) throw new Error("no driver name");
      rows(await u.memberA.db.from("drivers").select("id").eq("organization_id", A), 0);
    });
    await check("a deactivated dispatch member reads 0", async () => {
      tmMust(await svc.from("organization_members").update({ is_active: false }).eq("organization_id", A).eq("user_id", u.memberA.id).select("id").single(), "deactivate");
      try {
        rows(await readA(u.memberA.db), 0);
      } finally {
        tmMust(await svc.from("organization_members").update({ is_active: true }).eq("organization_id", A).eq("user_id", u.memberA.id).select("id").single(), "reactivate");
      }
    });
    await setMemberAAccess(ctx, {});
    await check("owner B reads 0 of A's trucks, with or without the room filter", async () => {
      rows(await readA(u.ownerB.db), 0);
      rows(await u.ownerB.db.from(V).select("truck_id").in("truck_id", ids), 0);
    });
    await check("with dispatch disabled in room A even its owner reads 0", async () => {
      tmMust(await svc.from("organizations").update({ enabled_modules: modulesA.filter((m) => m !== "dispatch") }).eq("id", A).select("id").single(), "disable dispatch");
      try {
        rows(await readA(u.ownerA.db), 0);
      } finally {
        tmMust(await svc.from("organizations").update({ enabled_modules: modulesA }).eq("id", A).select("id").single(), "restore modules");
      }
    });
    await check("the service key reads 0 rows from the view (it has no user; service code reads base tables)", async () => rows(await readA(svc), 0));
    await check("anon reads nothing", async () => none(await anon.from(V).select("truck_id")));
    await check("the view is read-only", async () => {
      denied(await u.ownerA.db.from(V).update({ unit_number: "X1" }).eq("truck_id", t1.id), ["42501", "55000"]);
      denied(await u.ownerA.db.from(V).delete().eq("truck_id", t1.id), ["42501", "55000"]);
      denied(await u.ownerA.db.from(V).insert({ truck_id: t1.id, organization_id: A }), ["42501", "55000"]);
    });
    await check("two rooms: member A with dispatch in A and B sees both without the room filter, only A's with it", async () => {
      try {
        await setMemberAAccess(ctx, { dispatch: "view" });
        tmMust(await svc.from("organization_members").insert({ organization_id: B, user_id: u.memberA.id, module_access: { dispatch: "view" } }).select("id").single(), "membership in B");
        const bound = await u.memberA.db.from(V).select("truck_id, organization_id").eq("organization_id", A).in("truck_id", [t1.id, tB.id]);
        ok(bound);
        if (bound.data.length !== 1 || bound.data[0].truck_id !== t1.id) throw new Error(JSON.stringify(bound.data));
        rows(await u.memberA.db.from(V).select("truck_id").in("truck_id", [t1.id, tB.id]), 2);
        await setMemberAAccess(ctx, {});
        rows(await u.memberA.db.from(V).select("truck_id").eq("organization_id", A).in("truck_id", ids), 0);
        rows(await u.memberA.db.from(V).select("truck_id").in("truck_id", [t1.id, tB.id]), 1);
      } finally {
        await svc.from("organization_members").delete().eq("organization_id", B).eq("user_id", u.memberA.id);
        await setMemberAAccess(ctx, {});
      }
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}
// ── end Phase 3 Task 1 ──

// ── Phase 3 Task 5 ──
// The sync's own functions, service role only:
//   claim_telematics_sync(p_org, p_manual) → the claim's uuid, or null. One atomic
//     update: racing sweeps give the room to one; a claim older than 2 minutes is
//     abandoned. Cooldowns count from the last attempt (fix round 1): 55 s
//     automatic, 20 s manual. retry_after refuses automatic claims always, manual
//     claims only after rate_limited.
//   finish_telematics_sync(p_org, p_claim, …) → true when the claim was still
//     ours; a stale finish changes nothing. Stores the cursor whenever given
//     (the core passes it only once its rows are written); auth / no_token wait
//     15 minutes; a malformed capability report is ignored, never an error.
//   telematics_enabled_rooms(), has_room_secret(p_org, p_name), reset_telematics_sync(p_org).
// An archived room is not enabled anywhere. And the review fix of Task 1:
// a whole-valued decimal (359.0, 60.0) is accepted by the upsert functions.

const claimRpc = (db, org, manual) => db.rpc("claim_telematics_sync", manual === undefined ? { p_org: org } : { p_org: org, p_manual: manual });
const finishRpc = (db, org, claim, o = {}) =>
  db.rpc("finish_telematics_sync", {
    p_org: org,
    p_claim: claim,
    p_ok: o.ok ?? true,
    p_code: o.code ?? null,
    p_error: o.error ?? null,
    p_cursor: o.cursor ?? null,
    p_retry_after_sec: o.retryAfterSec ?? null,
    p_capabilities: o.capabilities ?? null,
  });
const SYNC_COLUMNS =
  "is_enabled, last_sync_at, last_attempt_at, last_error, last_error_code, capabilities, feed_cursor, sync_started_at, sync_claim, retry_after";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** POST a raw JSON text to an rpc with the service key: JSON.stringify would write 359.0 as 359. */
async function rawServiceRpc(fn, bodyText) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: bodyText,
  });
  const body = await res.json().catch(() => null);
  return res.ok ? { data: body, error: null } : { data: null, error: { code: body?.code ?? String(res.status), message: body?.message ?? "" } };
}

async function telematicsSyncCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, equals } = ctx.expect;
  const T = "telematics_connections";
  const state = async (org) => tmMust(await svc.from(T).select(SYNC_COLUMNS).eq("organization_id", org).single(), "read sync state");
  const setState = async (org, patch) => tmMust(await svc.from(T).update(patch).eq("organization_id", org).select("organization_id").single(), "set sync state");
  const ago = (sec) => new Date(Date.now() - sec * 1000).toISOString();
  const shift = (iso, sec) => (iso === null ? null : new Date(Date.parse(iso) - sec * 1000).toISOString());
  /** Moves every stored time of A's row `sec` seconds into the past: as if `sec` seconds had gone by. */
  const age = async (org, sec) => {
    const s = await state(org);
    await setState(org, {
      last_sync_at: shift(s.last_sync_at, sec),
      last_attempt_at: shift(s.last_attempt_at, sec),
      retry_after: shift(s.retry_after, sec),
      sync_started_at: shift(s.sync_started_at, sec),
    });
  };
  const fresh = {
    sync_started_at: null, sync_claim: null, retry_after: null, last_sync_at: null, last_attempt_at: null,
    last_error: null, last_error_code: null, feed_cursor: null,
  };
  /** A claim id, or a thrown error naming what came back. */
  const claimed = (res) => {
    if (res.error) throw new Error(`claim: ${res.error.code} ${res.error.message}`);
    if (typeof res.data !== "string" || !UUID.test(res.data)) throw new Error(`expected a claim id, got ${JSON.stringify(res.data)}`);
    return res.data;
  };
  const notClaimed = (res) => equals(res, null);
  const roomsOf = async () => {
    const res = await svc.rpc("telematics_enabled_rooms");
    if (res.error) throw new Error(`rooms: ${res.error.code} ${res.error.message}`);
    return res.data.map((r) => (typeof r === "string" ? r : Object.values(r)[0]));
  };

  await tmConnection(svc, A, true);
  await setState(A, fresh);
  let C = null;
  try {
    await check("racing claims give the room to exactly one, as a claim id", async () => {
      const results = await Promise.all([claimRpc(svc, A), claimRpc(svc, A), claimRpc(svc, A, true)]);
      for (const r of results) if (r.error) throw new Error(`${r.error.code} ${r.error.message}`);
      const won = results.filter((r) => r.data !== null);
      if (won.length !== 1) throw new Error(`${won.length} claims won`);
      const id = claimed(won[0]);
      const s = await state(A);
      if (s.sync_claim !== id || s.sync_started_at === null) throw new Error(JSON.stringify(s));
    });
    await check("a held claim refuses another, automatic or manual", async () => {
      notClaimed(await claimRpc(svc, A));
      notClaimed(await claimRpc(svc, A, true));
    });
    await check("a finish naming no claim, or another one, changes nothing and returns false", async () => {
      const before = await state(A);
      equals(await finishRpc(svc, A, null), false);
      equals(await finishRpc(svc, A, "00000000-0000-4000-8000-000000000000"), false);
      if (JSON.stringify(await state(A)) !== JSON.stringify(before)) throw new Error("row changed");
      equals(await finishRpc(svc, A, before.sync_claim, { ok: false, code: "internal", error: "x" }), true);
    });
    await check("a run whose lease expired cannot touch the next run's claim, cursor or times (review Important 1)", async () => {
      // Three connections: the shared service client (run A), two more (run B, run C).
      const { createClient } = await import("@supabase/supabase-js");
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      const opts = { auth: { persistSession: false, autoRefreshToken: false } };
      const runB = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, key, opts);
      const runC = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, key, opts);
      await setState(A, { ...fresh, feed_cursor: "cur-0" });
      const a = claimed(await claimRpc(svc, A));
      // The lease expires by the function's own clock rule: the stored start is set back 3 minutes (service role).
      await setState(A, { sync_started_at: ago(180) });
      const b = claimed(await claimRpc(runB, A));
      if (a === b) throw new Error("same claim id twice");
      notClaimed(await claimRpc(runC, A, true)); // B holds a live lease
      const held = await state(A);
      equals(await finishRpc(svc, A, a, { cursor: "cur-A-old", capabilities: { vehicles: 9, gps: "available", hos: "available" } }), false);
      equals(await finishRpc(svc, A, a, { ok: false, code: "auth", error: "late failure" }), false);
      if (JSON.stringify(await state(A)) !== JSON.stringify(held)) throw new Error(`stale finish changed the row: ${JSON.stringify(await state(A))}`);
      notClaimed(await claimRpc(runC, A, true)); // still B's
      equals(await finishRpc(runB, A, b, { cursor: "cur-B-new" }), true);
      const s = await state(A);
      if (s.sync_claim !== null || s.sync_started_at !== null || s.feed_cursor !== "cur-B-new" || s.last_sync_at === null || s.last_attempt_at === null) throw new Error(JSON.stringify(s));
      equals(await finishRpc(runB, A, b), false); // a second finish of the same claim is stale too
    });
    await check("finish after a 429 releases the claim, records the error and blocks claims for the delay", async () => {
      await setState(A, { ...fresh, feed_cursor: "kept-cursor" });
      const c = claimed(await claimRpc(svc, A));
      equals(await finishRpc(svc, A, c, { ok: false, code: "rate_limited", error: "Samsara asked us to slow down. The next sync waits and tries again.", retryAfterSec: 60 }), true);
      const s = await state(A);
      if (s.sync_claim !== null || s.sync_started_at !== null || s.last_error_code !== "rate_limited" || s.feed_cursor !== "kept-cursor" || s.last_sync_at !== null || s.last_attempt_at === null)
        throw new Error(JSON.stringify(s));
      const wait = Date.parse(s.retry_after) - Date.now();
      if (wait < 50_000 || wait > 70_000) throw new Error(`retry_after in ${wait} ms`);
    });
    await check("a failed finish stores a cursor it is given (rows already written), and keeps the stored one without (ruling 5)", async () => {
      await setState(A, { ...fresh, feed_cursor: "c-0" });
      let c = claimed(await claimRpc(svc, A));
      equals(await finishRpc(svc, A, c, { ok: false, code: "unavailable", error: "Samsara is not answering. The next sync will try again.", cursor: "c-1" }), true);
      if ((await state(A)).feed_cursor !== "c-1") throw new Error("cursor not stored on failure");
      await setState(A, { last_attempt_at: null });
      c = claimed(await claimRpc(svc, A));
      equals(await finishRpc(svc, A, c, { ok: false, code: "unavailable", error: "x" }), true);
      if ((await state(A)).feed_cursor !== "c-1") throw new Error("cursor lost");
    });
    await check("a successful finish stores the times, the cursor and capabilities and clears the error", async () => {
      await setState(A, fresh);
      const c = claimed(await claimRpc(svc, A));
      equals(await finishRpc(svc, A, c, { cursor: "cur-2", capabilities: { vehicles: 3, gps: "available", hos: "not_licensed" } }), true);
      const s = await state(A);
      if (s.sync_claim !== null || s.last_sync_at === null || s.last_attempt_at !== s.last_sync_at || s.last_error !== null || s.last_error_code !== null || s.feed_cursor !== "cur-2" || s.retry_after !== null)
        throw new Error(JSON.stringify(s));
      if (JSON.stringify(s.capabilities) !== JSON.stringify({ gps: "available", hos: "not_licensed", vehicles: 3 })) throw new Error(JSON.stringify(s.capabilities));
    });
    await check("a malformed capability report is ignored: the claim is released and the stored report stays (fold-in)", async () => {
      for (const bad of [{ vehicles: "lots", gps: "available", hos: "available" }, { vehicles: 1 }, [1, 2], "x", { vehicles: 1, gps: "on", hos: "available" }]) {
        await setState(A, { last_attempt_at: null, last_sync_at: null });
        const c = claimed(await claimRpc(svc, A));
        equals(await finishRpc(svc, A, c, { capabilities: bad }), true);
        const s = await state(A);
        if (s.sync_claim !== null || JSON.stringify(s.capabilities) !== JSON.stringify({ gps: "available", hos: "not_licensed", vehicles: 3 })) throw new Error(JSON.stringify([bad, s]));
      }
    });
    await check("auth and no_token make automatic sync wait 15 minutes (ruling 4)", async () => {
      for (const code of ["auth", "no_token"]) {
        await setState(A, fresh);
        const c = claimed(await claimRpc(svc, A));
        equals(await finishRpc(svc, A, c, { ok: false, code, error: "x" }), true);
        const wait = Date.parse((await state(A)).retry_after) - Date.now();
        if (wait < 14 * 60_000 || wait > 16 * 60_000) throw new Error(`${code}: retry_after in ${wait} ms`);
      }
    });
    // Ruling 4, the truth table: after an attempt with this outcome and this many seconds, is a claim granted?
    const TABLE = {
      ok: { auto30: false, auto60: true, auto960: true, manual10: false, manual25: true },
      auth: { auto30: false, auto60: false, auto960: true, manual10: false, manual25: true },
      no_token: { auto30: false, auto60: false, auto960: true, manual10: false, manual25: true },
      rate_limited: { auto30: false, auto60: true, auto960: true, manual10: false, manual25: false },
      unavailable: { auto30: false, auto60: true, auto960: true, manual10: false, manual25: true },
    };
    for (const [outcome, cells] of Object.entries(TABLE)) {
      await check(`claims after an attempt that ended ${outcome}: ${JSON.stringify(cells)} (ruling 4)`, async () => {
        const got = {};
        for (const cell of Object.keys(cells)) {
          const manual = cell.startsWith("manual");
          const sec = Number(cell.replace(/\D/g, ""));
          await setState(A, fresh);
          const c = claimed(await claimRpc(svc, A));
          const f = outcome === "ok" ? {} : { ok: false, code: outcome, error: "x", retryAfterSec: outcome === "rate_limited" ? 60 : null };
          equals(await finishRpc(svc, A, c, f), true);
          await age(A, sec);
          got[cell] = (await claimRpc(svc, A, manual)).data !== null;
        }
        if (JSON.stringify(got) !== JSON.stringify(cells)) throw new Error(`got ${JSON.stringify(got)}`);
      });
    }
    await check("a claim abandoned by a crashed run expires after 2 minutes, not before", async () => {
      await setState(A, fresh);
      claimed(await claimRpc(svc, A));
      await setState(A, { sync_started_at: ago(60) });
      notClaimed(await claimRpc(svc, A));
      await setState(A, { sync_started_at: ago(121) });
      claimed(await claimRpc(svc, A));
    });
    await check("finish cleans what the checks refuse: an unknown code is internal, control characters and length are cut", async () => {
      await setState(A, fresh);
      let c = claimed(await claimRpc(svc, A));
      equals(await finishRpc(svc, A, c, { ok: false, code: "teapot", error: `line one\nline two ${"x".repeat(400)}` }), true);
      const s = await state(A);
      if (s.last_error_code !== "internal" || /[\n\r]/.test(s.last_error) || s.last_error.length !== 300 || s.sync_claim !== null) throw new Error(JSON.stringify(s));
      await setState(A, { last_attempt_at: null });
      c = claimed(await claimRpc(svc, A, true));
      equals(await finishRpc(svc, A, c, { ok: false, code: "rate_limited", error: "x", retryAfterSec: -5 }), true);
      if (Date.parse((await state(A)).retry_after) > Date.now() + 5_000) throw new Error("negative delay stored ahead");
      // Restored in Task 6 (review 2, Minor 1): an empty error text is stored as null, not refused by the length check.
      await setState(A, fresh);
      c = claimed(await claimRpc(svc, A, true));
      equals(await finishRpc(svc, A, c, { ok: false, code: "auth", error: "" }), true);
      const empty = await state(A);
      if (empty.last_error !== null || empty.last_error_code !== "auth" || empty.sync_claim !== null) throw new Error(`empty text: ${JSON.stringify(empty)}`);
    });
    await check("reset_telematics_sync clears the sync state and makes a running claim stale (for Task 6)", async () => {
      await setState(A, { ...fresh, feed_cursor: "old-org-cursor" });
      const c = claimed(await claimRpc(svc, A));
      await setState(A, { retry_after: new Date(Date.now() + 600_000).toISOString(), last_error: "Paste a Samsara API token to connect.", last_error_code: "no_token" });
      equals(await svc.rpc("reset_telematics_sync", { p_org: A }), null);
      const s = await state(A);
      for (const k of ["feed_cursor", "retry_after", "last_error", "last_error_code", "sync_claim", "sync_started_at", "last_attempt_at", "capabilities"]) {
        if (s[k] !== null) throw new Error(`${k} kept: ${JSON.stringify(s)}`);
      }
      equals(await finishRpc(svc, A, c, { cursor: "old-org-cursor" }), false);
      if ((await state(A)).feed_cursor !== null) throw new Error("stale run stored its cursor");
      claimed(await claimRpc(svc, A, true));
      await setState(A, fresh);
    });
    await check("a disabled connection is neither claimed nor listed; enabled again, it is", async () => {
      await setState(A, fresh);
      await tmConnection(svc, A, false);
      notClaimed(await claimRpc(svc, A));
      notClaimed(await claimRpc(svc, A, true));
      if ((await roomsOf()).includes(A)) throw new Error("disabled room listed");
      await tmConnection(svc, A, true);
      if (!(await roomsOf()).includes(A)) throw new Error("enabled room not listed");
    });
    await check("the room list is ordered and holds only enabled connections", async () => {
      const ids = await roomsOf();
      if (JSON.stringify(ids) !== JSON.stringify([...ids].sort())) throw new Error(`not ordered: ${ids}`);
      const enabled = tmMust(await svc.from(T).select("organization_id").eq("is_enabled", true), "enabled rows").map((r) => r.organization_id);
      for (const id of ids) if (!enabled.includes(id)) throw new Error(`${id} listed but not enabled`);
    });
    await check("an archived room is not enabled anywhere: not listed, not claimed, not written to (review fix)", async () => {
      C = tmMust(await svc.from("organizations").insert({ name: `qa-rls sync C ${Date.now()}` }).select("id").single(), "room C").id;
      await tmConnection(svc, C, true);
      const truck = await tmFixture.truck(svc, C);
      const driver = await tmFixture.driver(svc, C);
      if (!(await roomsOf()).includes(C)) throw new Error("C not listed while live");
      equals(await upPositions(svc, C, [tmFix(truck.id, "2026-01-14T15:00:00Z")]), 1);
      tmMust(await svc.from("organizations").update({ archived_at: new Date().toISOString() }).eq("id", C).select("id").single(), "archive C");
      if ((await roomsOf()).includes(C)) throw new Error("archived room listed");
      notClaimed(await claimRpc(svc, C));
      notClaimed(await claimRpc(svc, C, true));
      equals(await upPositions(svc, C, [tmFix(truck.id, "2026-01-14T16:00:00Z")]), 0);
      equals(await upHos(svc, C, [tmHos(driver.id, "2026-01-14T16:00:00Z")]), 0);
      const p = tmMust(await svc.from("truck_positions").select("located_at").eq("organization_id", C).eq("truck_id", truck.id).single(), "C position");
      if (!tmSame(p.located_at, "2026-01-14T15:00:00Z")) throw new Error("archived room written");
      rows(await svc.from("driver_hos").select("id").eq("organization_id", C), 0);
    });
    await check("whole-valued decimals (heading 359.0, minutes 60.0) are accepted and stored as whole numbers (review fix)", async () => {
      const truck = await tmFixture.truck(svc, A);
      const driver = await tmFixture.driver(svc, A);
      const pos = await rawServiceRpc(
        "upsert_truck_positions",
        `{"p_org":"${A}","p_rows":[{"truck_id":"${truck.id}","lat":41.8781,"lng":-87.6298,"heading_deg":359.0,"speed_mph":55.0,"located_at":"2026-01-14T15:00:00Z","external_vehicle_id":"v1"}]}`,
      );
      equals(pos, 1);
      const hos = await rawServiceRpc(
        "upsert_driver_hos",
        `{"p_org":"${A}","p_rows":[{"driver_id":"${driver.id}","duty_status":"driving","drive_remaining_min":60.0,"shift_remaining_min":120.00,"cycle_remaining_min":3000.0,"captured_at":"2026-01-14T15:00:00Z"}]}`,
      );
      equals(hos, 1);
      const p = tmMust(await svc.from("truck_positions").select("heading_deg").eq("organization_id", A).eq("truck_id", truck.id).single(), "read heading");
      const h = tmMust(await svc.from("driver_hos").select("drive_remaining_min, shift_remaining_min").eq("organization_id", A).eq("driver_id", driver.id).single(), "read minutes");
      if (p.heading_deg !== 359 || h.drive_remaining_min !== 60 || h.shift_remaining_min !== 120) throw new Error(JSON.stringify([p, h]));
      denied(
        await rawServiceRpc(
          "upsert_truck_positions",
          `{"p_org":"${A}","p_rows":[{"truck_id":"${truck.id}","lat":41.8781,"lng":-87.6298,"heading_deg":359.5,"located_at":"2026-01-14T16:00:00Z","external_vehicle_id":"v1"}]}`,
        ),
        ["22023"],
      );
    });
    await check("has_room_secret answers yes or no for the service role, per room", async () => {
      try {
        equals(await svc.rpc("set_room_secret", { p_org: A, p_name: "samsara_token", p_secret: "qa-fake-token-has-0001" }), null);
        equals(await svc.rpc("has_room_secret", { p_org: A, p_name: "samsara_token" }), true);
        equals(await svc.rpc("has_room_secret", { p_org: B, p_name: "samsara_token" }), false);
        equals(await svc.rpc("has_room_secret", { p_org: A, p_name: "other_name" }), false);
        equals(await svc.rpc("has_room_secret", { p_org: null, p_name: "samsara_token" }), false);
        denied(await svc.rpc("has_room_secret", { p_org: A, p_name: "../x" }), ["P0001"]);
      } finally {
        await svc.rpc("set_room_secret", { p_org: A, p_name: "samsara_token", p_secret: null });
      }
      equals(await svc.rpc("has_room_secret", { p_org: A, p_name: "samsara_token" }), false);
    });
    await check("no client may call the sync functions or has_room_secret: owner A, admin A, viewer A, member A, owner B, platform admin, anon (42501)", async () => {
      for (const db of [u.ownerA.db, u.adminA.db, u.viewerA.db, u.memberA.db, u.ownerB.db, u.platform.db, anon]) {
        denied(await claimRpc(db, A));
        denied(await finishRpc(db, A, "00000000-0000-4000-8000-000000000000", { ok: false, code: "internal", error: "x" }));
        denied(await db.rpc("telematics_enabled_rooms"));
        denied(await db.rpc("has_room_secret", { p_org: A, p_name: "samsara_token" }));
        denied(await db.rpc("reset_telematics_sync", { p_org: A }));
      }
    });
    await check("clients read last_attempt_at with the other status columns, never the claim; they write neither", async () => {
      rows(await u.ownerA.db.from(T).select("last_attempt_at").eq("organization_id", A), 1);
      denied(await u.ownerA.db.from(T).select("sync_claim").eq("organization_id", A));
      denied(await u.ownerA.db.from(T).update({ last_attempt_at: null }).eq("organization_id", A));
      denied(await u.ownerA.db.from(T).update({ sync_claim: null }).eq("organization_id", A));
    });
  } finally {
    await setState(A, fresh);
    if (C) tmMust(await svc.from("organizations").delete().eq("id", C).select("id"), "delete room C");
  }
}
// ── end Phase 3 Task 5 ──

// ── 0017: "Add new vehicles automatically" ──────────────────────────────────
// auto_import is a connection option: read with admin:view, written by room
// admins only (the update policy of 0009). The last check's columns are read
// only. The three functions of the sweep's check are the service role's alone
// (security definer, search_path '' — catalogCase checks every definer
// function). live_truck_list carries the truck's plate.
async function telematicsAutoImportCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, count, equals } = ctx.expect;
  const T = "telematics_connections";
  tmMust(await svc.from(T).upsert([{ organization_id: A, provider: "samsara", is_enabled: false }, { organization_id: B, provider: "samsara", is_enabled: false }], { onConflict: "organization_id" }).select("id"), "connections");
  const read = async (org) => tmMust(await svc.from(T).select("auto_import, auto_import_checked_at, auto_import_added, auto_import_error_code").eq("organization_id", org).single(), "read");
  const flip = (db, org, on) => db.from(T).update({ auto_import: on }, { count: "exact" }).eq("organization_id", org);
  const COLS = "auto_import, auto_import_checked_at, auto_import_added, auto_import_error_code";
  try {
    await check("a new connection has the automatic import off", async () => {
      if ((await read(A)).auto_import !== false) throw new Error("on by default");
    });
    await check("admin A reads and flips A's setting (1 row); owner A reads it", async () => {
      rows(await u.adminA.db.from(T).select(COLS).eq("organization_id", A), 1);
      rows(await u.ownerA.db.from(T).select(COLS).eq("organization_id", A), 1);
      count(await flip(u.adminA.db, A, true), 1);
      if ((await read(A)).auto_import !== true) throw new Error("not saved");
    });
    await check("owner B (another room) neither reads nor flips A's setting", async () => {
      rows(await u.ownerB.db.from(T).select(COLS).eq("organization_id", A), 0);
      count(await flip(u.ownerB.db, A, false), 0);
      if ((await read(A)).auto_import !== true) throw new Error("changed by another room");
    });
    await check("a member with admin: view reads the setting and cannot flip it; viewer A and member A without admin read nothing", async () => {
      rows(await u.viewerA.db.from(T).select(COLS).eq("organization_id", A), 0);
      count(await flip(u.memberA.db, A, false), 0);
      try {
        await setMemberAAccess(ctx, { admin: "view" });
        rows(await u.memberA.db.from(T).select(COLS).eq("organization_id", A), 1);
        count(await flip(u.memberA.db, A, false), 0);
      } finally {
        await setMemberAAccess(ctx, {});
      }
      if ((await read(A)).auto_import !== true) throw new Error("changed by a viewer");
    });
    await check("no client writes the last check's columns, the room's own owner included (42501)", async () => {
      const now = new Date().toISOString();
      for (const patch of [{ auto_import_checked_at: now }, { auto_import_checked_at: null }, { auto_import_added: 5 }, { auto_import_error_code: "auth" }]) {
        denied(await u.ownerA.db.from(T).update(patch).eq("organization_id", A));
      }
      denied(await u.ownerA.db.from(T).insert({ organization_id: A, provider: "simulator", auto_import_checked_at: now }));
    });
    await check("no client may call the automatic import's functions: owner A, admin A, viewer A, member A, owner B, platform admin, anon (42501)", async () => {
      const claim = new Date().toISOString();
      for (const db of [u.ownerA.db, u.adminA.db, u.viewerA.db, u.memberA.db, u.ownerB.db, u.platform.db, anon]) {
        denied(await db.rpc("claim_telematics_auto_import", { p_org: A }));
        denied(await db.rpc("telematics_import_truck", { p_org: A, p_claim: claim, p_row: { unit_number: "QA-AUTO1", external_vehicle_id: "qa-auto-1" } }));
        denied(await db.rpc("finish_telematics_auto_import", { p_org: A, p_claim: claim, p_code: null, p_truck_ids: [], p_skipped: 0, p_plates: [] }));
      }
      rows(await svc.from("trucks").select("id").eq("organization_id", A).eq("unit_number", "QA-AUTO1"), 0);
    });
    await check("the service role: the claim only for an enabled Samsara room with the switch on, once per window, per room", async () => {
      equals(await svc.rpc("claim_telematics_auto_import", { p_org: A }), null); // switched off connection
      tmMust(await svc.from(T).update({ is_enabled: true }).eq("organization_id", A).select("id"), "enable A");
      const first = await svc.rpc("claim_telematics_auto_import", { p_org: A });
      if (first.error || typeof first.data !== "string") throw new Error(`no claim: ${JSON.stringify(first)}`);
      equals(await svc.rpc("claim_telematics_auto_import", { p_org: A }), null);
      // Room B has the switch off: never claimed, whatever A did.
      equals(await svc.rpc("claim_telematics_auto_import", { p_org: B }), null);
      const made = tmMust(await svc.rpc("telematics_import_truck", { p_org: A, p_claim: first.data, p_row: { unit_number: "QA-AUTO2", external_vehicle_id: "qa-auto-2", plate_number: "QA 2" } }), "import");
      if (made.status !== "created") throw new Error(JSON.stringify(made));
      // A claim of another room never writes into this one.
      const stale = tmMust(await svc.rpc("telematics_import_truck", { p_org: B, p_claim: first.data, p_row: { unit_number: "QA-AUTO3" } }), "stale");
      if (stale.status !== "stale") throw new Error(JSON.stringify(stale));
      equals(await svc.rpc("finish_telematics_auto_import", { p_org: A, p_claim: first.data, p_code: null, p_truck_ids: [made.id], p_skipped: 0, p_plates: [] }), 0);
      const r = await read(A);
      if (r.auto_import_added !== 1 || r.auto_import_error_code !== null) throw new Error(JSON.stringify(r));
      const audit = tmMust(await svc.from("audit_log").select("action, actor_id, payload").eq("organization_id", A).eq("entity_id", made.id), "audit");
      if (audit.length !== 1 || audit[0].action !== "create" || audit[0].actor_id !== null || audit[0].payload.source !== "auto_import") throw new Error(JSON.stringify(audit));
    });
    await check("live_truck_list carries the truck's plate", async () => {
      const truck = await tmFixture.truck(svc, A, { plate_number: "QA PLATE" });
      const r = tmMust(await u.ownerA.db.from("live_truck_list").select("truck_id, unit_number, plate_number").eq("organization_id", A).eq("truck_id", truck.id).single(), "view row");
      if (r.plate_number !== "QA PLATE") throw new Error(JSON.stringify(r));
    });
  } finally {
    await svc.from("trucks").delete().eq("organization_id", A).in("unit_number", ["QA-AUTO1", "QA-AUTO2", "QA-AUTO3"]);
    await svc.from(T).delete().in("organization_id", [A, B]);
  }
}
// ── end 0017 ──

// ── Fix wave W3 ─────────────────────────────────────────────────────────────
// live_truck_list.active_load_id follows one rule (the same as
// src/lib/dispatch/truck-load.ts and the 0009 self-test, same fixture): a
// load in transit before a planned one; then the earliest first pickup; then
// the smaller load id; never updated_at. A truck with only delivered or
// cancelled loads has none (and is free with a driver).
// reset_telematics_sync (the settings screen's reset on a provider, base URL
// or token change) also deletes that room's truck_positions and driver_hos —
// another room's rows stay — and keeps its rights (service role only).

async function liveTruckLoadRuleCase(ctx) {
  const { svc, A, u, check } = ctx;
  const { rows } = ctx.expect;
  const V = "live_truck_list";
  const customer = await tmFixture.customer(svc, A);
  const place = tmMust(
    await svc.from("places").insert({ organization_id: A, name: `QA rule place ${++tmSeq}`, address_line1: "1 Main St", city: "Joliet", state: "IL", timezone: "America/Chicago" }).select("id").single(),
    "place",
  ).id;
  const [tA, tB, tC, tD] = [await tmFixture.truck(svc, A), await tmFixture.truck(svc, A), await tmFixture.truck(svc, A), await tmFixture.truck(svc, A)];
  const driver = await tmFixture.driver(svc, A);
  await tmFixture.assign(svc, A, driver.id, tD.id);
  /** A load of the truck with a pickup at `pickup` and a delivery a day later; created now, so newer than every load before it. */
  const newLoad = async (truck, status, pickup, extra = {}) => {
    const id = tmMust(
      await svc.from("loads").insert({ organization_id: A, customer_id: customer, driver_id: driver.id, truck_id: truck.id, status, ...extra }).select("id").single(),
      "load",
    ).id;
    if (pickup) {
      const next = new Date(Date.parse(pickup) + 86_400_000).toISOString();
      tmMust(
        await svc.from("load_stops").insert([
          { organization_id: A, load_id: id, sequence: 1, stop_type: "pickup", place_id: place, appointment_start: pickup },
          { organization_id: A, load_id: id, sequence: 2, stop_type: "delivery", place_id: place, appointment_start: next },
        ]).select("id"),
        "stops",
      );
    }
    return id;
  };
  // Created in this order on purpose: under the old rule (latest updated_at) the wrong load would win each time.
  const a1 = await newLoad(tA, "en_route_to_receiver", "2026-11-14T08:00:00Z");
  const a2 = await newLoad(tA, "assigned", "2026-11-13T08:00:00Z");
  const b2 = await newLoad(tB, "assigned", "2026-11-17T08:00:00Z");
  await newLoad(tB, "assigned", "2026-11-18T08:00:00Z");
  const c1 = await newLoad(tC, "assigned", "2026-11-17T08:00:00Z");
  const c2 = await newLoad(tC, "assigned", "2026-11-17T08:00:00Z");
  await newLoad(tD, "delivered", "2026-11-10T08:00:00Z", { delivered_at: new Date().toISOString() });
  await newLoad(tD, "cancelled", "2026-11-11T08:00:00Z", { cancelled_at: new Date().toISOString() });
  const read = async () =>
    Object.fromEntries(
      tmMust(await u.ownerA.db.from(V).select("truck_id, active_load_id, is_free").eq("organization_id", A).in("truck_id", [tA.id, tB.id, tC.id, tD.id]), "read view").map((r) => [r.truck_id, r]),
    );

  await check("a truck with a load in transit and a planned one (newer, earlier pickup) names the load in transit", async () => {
    const by = await read();
    if (by[tA.id].active_load_id !== a1 || by[tA.id].is_free !== false) throw new Error(JSON.stringify(by[tA.id]));
  });
  await check("editing the load in transit or the planned one does not move the truck (updated_at is not a key)", async () => {
    tmMust(await svc.from("loads").update({ notes: "QA planned edit" }).eq("id", a2).select("id").single(), "edit planned");
    if ((await read())[tA.id].active_load_id !== a1) throw new Error("the planned load's edit moved the truck");
  });
  await check("two planned loads and none in transit: the earliest first pickup", async () => {
    if ((await read())[tB.id].active_load_id !== b2) throw new Error(JSON.stringify((await read())[tB.id]));
  });
  await check("two planned loads with the same first pickup: the smaller load id", async () => {
    const want = c1 < c2 ? c1 : c2;
    if ((await read())[tC.id].active_load_id !== want) throw new Error(JSON.stringify((await read())[tC.id]));
  });
  await check("a truck with only delivered and cancelled loads has none, and with a driver it is free", async () => {
    const r = (await read())[tD.id];
    if (r.active_load_id !== null || r.is_free !== true) throw new Error(JSON.stringify(r));
  });
  await check("once the load in transit is delivered, the planned load is the truck's load", async () => {
    tmMust(await svc.from("loads").update({ status: "delivered", delivered_at: new Date().toISOString() }).eq("id", a1).select("id").single(), "deliver a1");
    if ((await read())[tA.id].active_load_id !== a2) throw new Error(JSON.stringify((await read())[tA.id]));
  });
  await check("one row per truck, however many loads it has", async () => {
    rows(await u.ownerA.db.from(V).select("truck_id").eq("organization_id", A).in("truck_id", [tA.id, tB.id, tC.id, tD.id]), 4);
  });
}

async function telematicsResetDropsLiveDataCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, equals } = ctx.expect;
  await tmConnection(svc, A, true);
  await tmConnection(svc, B, true);
  const [tA, tB] = [await tmFixture.truck(svc, A), await tmFixture.truck(svc, B)];
  const [dA, dB] = [await tmFixture.driver(svc, A), await tmFixture.driver(svc, B)];
  await tmFixture.assign(svc, A, dA.id, tA.id);
  const fresh = new Date(Date.now() - 60_000).toISOString();
  equals(await upPositions(svc, A, [tmFix(tA.id, fresh)]), 1);
  equals(await upHos(svc, A, [tmHos(dA.id, fresh)]), 1);
  equals(await upPositions(svc, B, [tmFix(tB.id, fresh)]), 1);
  equals(await upHos(svc, B, [tmHos(dB.id, fresh)]), 1);
  // 0036/0037: the room's trailer point and camera still go with the reset too; room B's stay.
  const [trA, trB] = [tmMust(await svc.from("trailers").insert({ organization_id: A, unit_number: `QA-TMP${++tmSeq}` }).select("id").single(), "trailer"),
    tmMust(await svc.from("trailers").insert({ organization_id: B, unit_number: `QA-TMP${++tmSeq}` }).select("id").single(), "trailer")];
  equals(await upTrailerPositions(svc, A, [tmTrailerFix(trA.id, fresh)]), 1);
  equals(await upTrailerPositions(svc, B, [tmTrailerFix(trB.id, fresh)]), 1);
  equals(await upStills(svc, A, [tmStill(tA.id, fresh)]), 1);
  equals(await upStills(svc, B, [tmStill(tB.id, fresh)]), 1);
  const countOf = async (table, org) => tmMust(await svc.from(table).select("id").eq("organization_id", org), `count ${table}`).length;
  const bBefore = { positions: await countOf("truck_positions", B), hours: await countOf("driver_hos", B), trailers: await countOf("trailer_positions", B), stills: await countOf("truck_camera_stills", B) };

  await check("no client may call reset_telematics_sync, the room's own admins included (its rights are kept)", async () => {
    for (const db of [u.ownerA.db, u.adminA.db, u.viewerA.db, u.memberA.db, u.ownerB.db, u.platform.db, anon]) denied(await db.rpc("reset_telematics_sync", { p_org: A }));
    if ((await countOf("truck_positions", A)) < 1 || (await countOf("driver_hos", A)) < 1 || (await countOf("trailer_positions", A)) < 1 || (await countOf("truck_camera_stills", A)) < 1) throw new Error("a refused call deleted rows");
  });
  await check("reset_telematics_sync deletes the room's positions and hours", async () => {
    equals(await svc.rpc("reset_telematics_sync", { p_org: A }), null);
    rows(await svc.from("truck_positions").select("id").eq("organization_id", A), 0);
    rows(await svc.from("driver_hos").select("id").eq("organization_id", A), 0);
  });
  await check("reset_telematics_sync also deletes the room's trailer points and camera stills", async () => {
    rows(await svc.from("trailer_positions").select("id").eq("organization_id", A), 0);
    rows(await svc.from("truck_camera_stills").select("id").eq("organization_id", A), 0);
  });
  await check("another room's positions, hours, trailer points and stills are untouched", async () => {
    if ((await countOf("truck_positions", B)) !== bBefore.positions || (await countOf("driver_hos", B)) !== bBefore.hours
        || (await countOf("trailer_positions", B)) !== bBefore.trailers || (await countOf("truck_camera_stills", B)) !== bBefore.stills
        || bBefore.trailers !== 1 || bBefore.stills !== 1) throw new Error("room B lost rows");
  });
  await check("after the reset the live view reads no position and no hours for the room's trucks (No live data until the next sync)", async () => {
    const r = tmMust(await u.ownerA.db.from("live_truck_list").select("truck_id, lat, lng, located_at, drive_remaining_min, hos_captured_at").eq("organization_id", A).eq("truck_id", tA.id).single(), "view row");
    if (r.lat !== null || r.lng !== null || r.located_at !== null || r.drive_remaining_min !== null || r.hos_captured_at !== null) throw new Error(JSON.stringify(r));
    rows(await u.ownerA.db.from("truck_positions").select("id").eq("organization_id", A), 0);
    rows(await u.ownerA.db.from("driver_hos").select("id").eq("organization_id", A), 0);
  });
  await check("the next provider's fixes are written, even older than the dropped ones", async () => {
    const older = new Date(Date.now() - 3_600_000).toISOString();
    equals(await upPositions(svc, A, [tmFix(tA.id, older, { external_vehicle_id: "new-provider-v1" })]), 1);
    equals(await upHos(svc, A, [tmHos(dA.id, older)]), 1);
  });
  await check("a reset of a room without rows, or of no room, changes nothing elsewhere", async () => {
    equals(await svc.rpc("reset_telematics_sync", { p_org: "00000000-0000-4000-8000-000000000000" }), null);
    equals(await svc.rpc("reset_telematics_sync", { p_org: null }), null);
    if ((await countOf("truck_positions", B)) !== bBefore.positions || (await countOf("truck_positions", A)) !== 1) throw new Error("rows changed");
  });
}
// ── end Fix wave W3 ──

// ── Exploratory fix wave, stream A1 (loads: step times) ──────────────────
// A1-1: a step's time is judged against the trip's own chain — every stop
// stamp and the time the load entered its current status of the trip (the
// forward event, not a step back); booked and assigned are no floor. A time
// in the reference's minute is stored as the reference, a time up to five
// minutes ahead as the clock; time_before_previous names the reference in its
// DETAIL. Reached by any loads editor calling advance_load directly.
async function loadStepTimeChainCase(ctx) {
  const { check } = ctx;
  const floorMinute = (t) => Math.floor(t / MIN) * MIN;
  await check("A1-1: Start trip now, then an arrival hours before it → time_before_previous naming the start", async () => {
    const id = await ltNew(ctx);
    ltOk(await ltAdvance(ctx, id), "start now");
    const start = (await ltEvents(ctx, id)).find((x) => x.to_status === "en_route_to_shipper");
    const res = await ltAdvance(ctx, id, ltIso(-6 * 60 * MIN));
    ltRefused(res, "time_before_previous");
    if (Date.parse(res.error.details) !== Date.parse(start.occurred_at)) throw new Error(`detail ${res.error.details}, start ${start.occurred_at}`);
    if ((await ltRow(ctx, id)).status !== "en_route_to_shipper") throw new Error("moved");
  });
  await check("A1-1: Loaded two minutes ahead is stored as the clock; the next step now is not before it", async () => {
    const id = await ltNew(ctx);
    await ltWalk(ctx, id, 2);
    const before = Date.now();
    ltOk(await ltAdvance(ctx, id, ltIso(2 * MIN)), "loaded ahead");
    const e = (await ltEvents(ctx, id)).find((x) => x.to_status === "loaded");
    if (Date.parse(e.occurred_at) > Date.parse(e.recorded_at) || Date.parse(e.occurred_at) < before - 2000) throw new Error(`occurred ${e.occurred_at}, recorded ${e.recorded_at}`);
    ltOk(await ltAdvance(ctx, id), "depart now");
  });
  await check("A1-1: a time in the reference's minute is stored as the reference", async () => {
    const id = await ltNew(ctx);
    const startAt = floorMinute(Date.now() - 3 * 60 * MIN) + 25_123;
    ltOk(await ltAdvance(ctx, id, new Date(startAt).toISOString()), "start");
    ltOk(await ltAdvance(ctx, id, new Date(floorMinute(startAt)).toISOString()), "arrive in the same minute");
    const s = (await ltStops(ctx, id))[0];
    if (Date.parse(s.arrived_at) !== startAt) throw new Error(`arrived ${s.arrived_at}, start ${new Date(startAt).toISOString()}`);
  });
  await check("A1-1: after a step back the reference is the entry of the status it returned to, not the step back", async () => {
    const id = await ltNew(ctx);
    const T = floorMinute(Date.now());
    ltOk(await ltAdvance(ctx, id, new Date(T - 120 * MIN).toISOString()), "start");
    ltOk(await ltAdvance(ctx, id, new Date(T - 60 * MIN).toISOString()), "arrive");
    ltOk(await ltStepBack(ctx, id), "step back");
    ltRefused(await ltAdvance(ctx, id, new Date(T - 121 * MIN).toISOString()), "time_before_previous");
    ltOk(await ltAdvance(ctx, id, new Date(T - 90 * MIN).toISOString()), "arrive between the start and the undone arrival");
  });
  await check("A1-1: booked and assigned are no floor — a trip entered after the fact", async () => {
    const id = await ltNew(ctx);
    ltOk(await ltAdvance(ctx, id, ltIso(-5 * 60 * MIN)), "start five hours before the assignment");
    ltRefused(await ltAdvance(ctx, id, ltIso(-6 * 60 * MIN)), "time_before_previous");
    ltOk(await ltAdvance(ctx, id, ltIso(-4 * 60 * MIN)), "arrive after the start");
  });
}
// ── end Exploratory fix wave, stream A1 ──
// ── Fix wave D (stream D, dispatch safety) ──────────────────────────────────
// D-1/D-2: load_list carries the crew's dated papers and the other live loads
// of its driver, truck and trailer; load_form_options marks expired papers
// and the other loads (never the load being edited). A loads-only member
// reads them for their room's load; a member of another room and a member
// without the loads right do not. D-3: the list's search matches every stop's
// place name and city (and the trailer) in one filter on load_list: one row
// per load, the exact count equal to the rows. D-4: a VIN is unique per room
// among live trucks (trailers), restoring onto a taken VIN is refused.

let fxdSeq = 0;
const FXD_TOKEN = `ZQD${Date.now() % 1_000_000}`;

/**
 * Room A's own crew for these cases (fresh, so earlier cases' loads do not
 * count): a driver, a truck and a trailer with good papers (company rules,
 * 2026-11-16: an expired paper may not be put on a load); fxdExpire then lets
 * the driver's CDL, the truck's inspection and the trailer's registration run
 * out, as they would after the crew was assigned.
 */
async function fxdCrew(ctx) {
  const one = async (T, row) => loadMust(await ctx.svc.from(T).insert({ organization_id: ctx.A, ...row }).select("id").single(), T).id;
  const n = ++fxdSeq;
  return {
    driver: await one("drivers", { driver_number: `QA-DW${n}`, first_name: "Vic", last_name: `Warden ${n}`, status: "active", cdl_expires_on: "2099-01-01", medical_card_expires_on: "2099-01-01" }),
    truck: await one("trucks", { unit_number: `QA-DWT${n}`, annual_inspection_expires_on: "2099-02-01", registration_expires_on: "2099-01-01" }),
    trailer: await one("trailers", { unit_number: `QA-DWR${n}`, registration_expires_on: "2099-03-01" }),
  };
}
/** The papers of fxdCrew run out (service key): CDL 2020-01-01, inspection 2020-02-01, the trailer's registration 2020-03-01. */
async function fxdExpire(ctx, crew) {
  loadMust(await ctx.svc.from("drivers").update({ cdl_expires_on: "2020-01-01" }).eq("id", crew.driver).select("id").single(), "expire CDL");
  loadMust(await ctx.svc.from("trucks").update({ annual_inspection_expires_on: "2020-02-01" }).eq("id", crew.truck).select("id").single(), "expire inspection");
  loadMust(await ctx.svc.from("trailers").update({ registration_expires_on: "2020-03-01" }).eq("id", crew.trailer).select("id").single(), "expire registration");
}

async function crewWarningsCase(ctx) {
  const { A, B, u, check } = ctx;
  await ltFixtures(ctx);
  const crew = await fxdCrew(ctx);
  const extra = { driver_id: crew.driver, truck_id: crew.truck, trailer_id: crew.trailer };
  // Planned first (lower number, stays assigned), then one under way, then the load on screen.
  const planned = await ltNew(ctx, { extra });
  const rolling = await ltNew(ctx, { extra });
  ltOk(await ltAdvance(ctx, rolling), "advance");
  const shown = await ltNew(ctx, { extra });
  await fxdExpire(ctx, crew);
  const num = async (id) => (await ltRow(ctx, id)).load_number;
  const want = [
    { id: rolling, load_number: await num(rolling), status: "en_route_to_shipper" },
    { id: planned, load_number: await num(planned), status: "assigned" },
  ];
  // jsonb objects come back with their keys in jsonb's order: compare {id, load_number, status} in that order.
  const norm = (v) => (Array.isArray(v) ? v.map((x) => (x && typeof x === "object" && "load_number" in x ? { id: x.id, load_number: x.load_number, status: x.status } : x)) : v);
  const same = (got, exp, what) => {
    if (JSON.stringify(norm(got)) !== JSON.stringify(norm(exp))) throw new Error(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(exp)}`);
  };
  const access = await ltViewerAccess(ctx);
  try {
    await setMemberAAccess(ctx, { loads: "view" });
    await check("D-1/D-2: a loads-only member reads the crew's papers and other live loads on load_list (under way first), without the drivers or trucks right", async () => {
      ctx.expect.rows(await u.memberA.db.from("drivers").select("id").eq("organization_id", A), 0);
      const row = loadMust(await u.memberA.db.from("load_list").select("*").eq("organization_id", A).eq("id", shown).single(), "load_list");
      same(
        [row.driver_cdl_expires_on, row.driver_medical_card_expires_on, row.truck_inspection_expires_on, row.truck_registration_expires_on, row.trailer_inspection_expires_on, row.trailer_registration_expires_on],
        ["2020-01-01", "2099-01-01", "2020-02-01", "2099-01-01", null, "2020-03-01"],
        "papers",
      );
      same(row.driver_other_loads, want, "driver_other_loads");
      same(row.truck_other_loads, want, "truck_other_loads");
      same(row.trailer_other_loads, want, "trailer_other_loads");
    });
    await check("D-1/D-2: load_form_options marks expired papers and the other loads; the load being edited is left out", async () => {
      const all = ltOk(await u.memberA.db.rpc("load_form_options", { p_org: A }));
      const d = all.drivers.find((x) => x.id === crew.driver);
      const t = all.trucks.find((x) => x.id === crew.truck);
      const r = all.trailers.find((x) => x.id === crew.trailer);
      same(d.expired, ["cdl"], "driver expired");
      same(t.expired, ["inspection"], "truck expired");
      same(r.expired, ["registration"], "trailer expired");
      const three = [want[0], want[1], { id: shown, load_number: await num(shown), status: "assigned" }].sort((a, b) =>
        a.status === b.status ? a.load_number.localeCompare(b.load_number) : a.status === "assigned" ? 1 : -1,
      );
      same(d.busy, three, "driver busy");
      same(t.busy, three, "truck busy");
      same(r.busy, three, "trailer busy");
      const edit = ltOk(await u.memberA.db.rpc("load_form_options", { p_org: A, p_exclude_load_id: shown }));
      same(edit.drivers.find((x) => x.id === crew.driver).busy, want, "driver busy without the edited load");
      for (const x of [...edit.drivers, ...edit.trucks, ...edit.trailers]) if (!Array.isArray(x.expired) || !Array.isArray(x.busy)) throw new Error(`${x.id} lacks expired or busy`);
    });
    await check("D-1: a delivered or cancelled other load is not busy", async () => {
      ltOk(await ltCancel(ctx, planned), "cancel");
      const row = loadMust(await u.memberA.db.from("load_list").select("driver_other_loads").eq("organization_id", A).eq("id", shown).single(), "load_list");
      same(row.driver_other_loads, [want[0]], "after cancel");
    });
    await check("D-2: a member of another room reads none of it (no row, forbidden options)", async () => {
      ctx.expect.rows(await u.ownerB.db.from("load_list").select("driver_other_loads").eq("organization_id", A).eq("id", shown), 0);
      ctx.expect.rows(await u.ownerB.db.from("load_list").select("driver_other_loads").eq("id", shown), 0);
      ltRefused(await u.ownerB.db.rpc("load_form_options", { p_org: A }), "forbidden");
      const mine = ltOk(await u.ownerB.db.rpc("load_form_options", { p_org: B }));
      if (mine.drivers.some((x) => x.id === crew.driver)) throw new Error("A's driver in B's options");
    });
    await setMemberAAccess(ctx, { drivers: "edit", trucks: "edit", trailers: "edit" });
    await check("D-2: a member without the loads right reads none of it", async () => {
      ctx.expect.rows(await u.memberA.db.from("load_list").select("driver_other_loads").eq("organization_id", A).eq("id", shown), 0);
      ltRefused(await u.memberA.db.rpc("load_form_options", { p_org: A }), "forbidden");
    });
  } finally {
    await setMemberAAccess(ctx, {});
    await ltSetViewerAccess(ctx, access);
  }
}

/** The or() of the loads list's search (src/lib/loads/list.ts LOAD_LIST.search), as planList emits it. */
const fxdSearch = (q) =>
  ["load_number", "customer_ref", "customer_name", "driver_name", "truck_unit", "trailer_unit", "stop_search"].map((c) => `${c}.ilike.%${q}%`).join(",");

async function loadStopSearchCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const fx = await ltFixtures(ctx);
  const place = async (org, name, city) =>
    loadMust(await svc.from("places").insert({ organization_id: org, name, address_line1: "1 Dock Rd", city, state: "IL", timezone: "America/Chicago" }).select("id").single(), "place").id;
  const midway = await place(A, `QA Midway ${FXD_TOKEN}`, `Chicago${FXD_TOKEN}`);
  const north = await place(A, `QA ${FXD_TOKEN} North`, "Joliet");
  const south = await place(A, `QA ${FXD_TOKEN} South`, "Joliet");
  await place(B, `QA ${FXD_TOKEN} B`, `Chicago${FXD_TOKEN}`);
  // Middle stop only: the first pickup is Peoria, the last delivery Omaha.
  const middle = await ltNew(ctx, { crew: false, stops: [ltStop("pickup", fx.pickups[0], 1), ltStop("pickup", midway, 3), ltStop("delivery", fx.deliveries[0], 9)] });
  const twice = await ltNew(ctx, { crew: false, stops: [ltStop("pickup", north, 1), ltStop("delivery", south, 9)] });
  const crew = await fxdCrew(ctx);
  const trailed = await ltNew(ctx, { extra: { driver_id: crew.driver, truck_id: crew.truck, trailer_id: crew.trailer } });
  const trailerUnit = loadMust(await svc.from("trailers").select("unit_number").eq("id", crew.trailer).single(), "trailer").unit_number;
  // The query runList sends for page 1 of the "all" tab (src/lib/masterdata/run-list.ts).
  const search = (db, q) => db.from("load_list").select("*", { count: "exact" }).eq("organization_id", A).is("archived_at", null).or(fxdSearch(q)).order("first_pickup_at", { ascending: false }).order("id").range(0, 49);
  const ids = (res) => {
    if (res.error) throw new Error(`${res.error.code} ${res.error.message}`);
    if (res.count !== res.data.length) throw new Error(`count ${res.count} but ${res.data.length} rows`);
    if (new Set(res.data.map((r) => r.id)).size !== res.data.length) throw new Error("a load listed twice");
    return res.data.map((r) => r.id);
  };
  const access = await ltViewerAccess(ctx);
  try {
    await setMemberAAccess(ctx, { loads: "view" });
    await check("D-3: a load whose only matching stop is a middle stop is found by its city and by its place name", async () => {
      const byCity = ids(await search(u.memberA.db, `Chicago${FXD_TOKEN}`));
      if (JSON.stringify(byCity) !== JSON.stringify([middle])) throw new Error(JSON.stringify(byCity));
      const row = (await search(u.memberA.db, `Midway ${FXD_TOKEN}`)).data?.[0];
      if (row?.id !== middle || row.first_pickup_city === `Chicago${FXD_TOKEN}` || row.last_delivery_city === `Chicago${FXD_TOKEN}`) throw new Error(JSON.stringify(row));
    });
    await check("D-3: a search matching two stops of one load returns one row; the count equals the rows", async () => {
      const got = ids(await search(u.memberA.db, FXD_TOKEN));
      if (got.length !== 2 || !got.includes(middle) || !got.includes(twice)) throw new Error(JSON.stringify(got));
      const head = await u.memberA.db.from("load_list").select("id", { count: "exact", head: true }).eq("organization_id", A).is("archived_at", null).or(fxdSearch(FXD_TOKEN));
      if (head.error || head.count !== 2) throw new Error(JSON.stringify(head));
    });
    await check("D-3: the trailer's unit number finds its load", async () => {
      const got = ids(await search(u.memberA.db, trailerUnit));
      if (JSON.stringify(got) !== JSON.stringify([trailed])) throw new Error(JSON.stringify(got));
    });
    await check("D-3: the search stays in the room (B's place of the same city is not A's load; owner B finds nothing of A)", async () => {
      ctx.expect.rows(await u.ownerB.db.from("load_list").select("id").eq("organization_id", A).or(fxdSearch(FXD_TOKEN)), 0);
      ctx.expect.rows(await u.ownerB.db.from("load_list").select("id").eq("organization_id", B).or(fxdSearch(FXD_TOKEN)), 0);
    });
  } finally {
    await setMemberAAccess(ctx, {});
    await ltSetViewerAccess(ctx, access);
  }
}

async function unitVinCase(ctx) {
  const { A, B, u, check } = ctx;
  const { denied, ok, count } = ctx.expect;
  for (const [T, prefix, vin] of [
    ["trucks", "QA-VT", "7XADMC30000001041"],
    ["trailers", "QA-VR", "7XATRL90000027724"],
  ]) {
    const insert = (db, org, row) => db.from(T).insert({ organization_id: org, unit_number: `${prefix}${++fxdSeq}`, ...row }).select("id").single();
    const first = await insert(u.ownerA.db, A, { vin });
    await check(`D-4 ${T}: a second live unit with the same VIN in the room is refused on ${T}_vin_active_key`, async () => {
      ok(first);
      const res = await insert(u.ownerA.db, A, { vin });
      denied(res, ["23505"]);
      if (!res.error.message.includes(`${T}_vin_active_key`)) throw new Error(res.error.message);
    });
    await check(`D-4 ${T}: the same VIN in another room, and units without a VIN, are fine`, async () => {
      ok(await insert(u.ownerB.db, B, { vin }));
      ok(await insert(u.ownerA.db, A, { vin: null }));
      ok(await insert(u.ownerA.db, A, {}));
    });
    await check(`D-4 ${T}: archive the unit, give its VIN to a new one, restoring the old one is refused`, async () => {
      count(await u.ownerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 1);
      ok(await insert(u.ownerA.db, A, { vin }));
      const res = await u.ownerA.db.from(T).update({ archived_at: null }).eq("id", first.data.id);
      denied(res, ["23505"]);
      if (!res.error.message.includes(`${T}_vin_active_key`)) throw new Error(res.error.message);
    });
  }
}
// ── end Fix wave D ──

// ── Phase 4 Task 1: load documents and the driver upload link ──────────────
// Migration 0008 section 10. Clients write documents and links only through
// document_review, document_archive and upload_link_issue, each checking room
// and right itself (archive, issue: loads edit; review: accounting edit);
// document_add is the service key's, with the acting user as an argument whose
// room and right it checks (ruling 1); the path without a session
// (upload_link_resolve, upload_link_add_document) is the service key's alone. No client reads
// load_upload_links.token_hash. A link stops working when revoked (a new link
// revokes the previous one), expired, at 30 files, or when its load is
// cancelled or billed.

const DOC_BUCKET = "load-documents";
const docPdf = () => new Blob(["%PDF-1.7\n% qa-rls document\n"], { type: "application/pdf" });
const docHash = (token) => createHash("sha256").update(token, "utf8").digest("hex");
const docToken = () => randomBytes(32).toString("base64url");

/** A refusal raised by a section 10 function: P0001 with the code as the message (forbidden: 42501). */
function docRefused(res, code) {
  if (!res.error) throw new Error(`expected ${code}, got success ${JSON.stringify(res.data)}`);
  const want = code === "forbidden" ? "42501" : "P0001";
  if (res.error.code !== want || res.error.message !== code) throw new Error(`expected ${code}, got ${res.error.code} ${res.error.message}`);
}
function docOk(res, what) {
  if (res.error) throw new Error(`${what}: ${res.error.code} ${res.error.message}`);
  return res.data;
}

/** Puts a small PDF at <org>/<load>/<uuid>.pdf with the service key; returns its path and size. */
async function docObject(ctx, made, org, load) {
  const path = `${org}/${load}/${randomUUID()}.pdf`;
  const blob = docPdf();
  const r = await ctx.svc.storage.from(DOC_BUCKET).upload(path, blob, { contentType: "application/pdf" });
  if (r.error) throw new Error(`svc upload ${path}: ${r.error.message}`);
  made.push(path);
  return { path, size: blob.size };
}

/** document_add as the service key on behalf of `actor` (a user id); `db` is the client making the call. */
const docAddAs = (db, actor, org, load, obj, extra = {}) =>
  db.rpc("document_add", {
    p_org: org, p_actor: actor, p_load_id: load, p_kind: "pod", p_file_path: obj.path, p_original_name: "pod.pdf", p_size_bytes: obj.size, p_mime: "application/pdf", ...extra,
  });
const docAdd = (ctx, user, org, load, obj, extra = {}) => docAddAs(ctx.svc, user.id, org, load, obj, extra);
const docRow = async (ctx, id) => loadMust(await ctx.svc.from("load_documents").select("*").eq("id", id).single(), "read document");
const docReview = async (ctx, db, id, decision, note = null, org = ctx.A) =>
  db.rpc("document_review", { p_org: org, p_document_id: id, p_expected_updated_at: (await docRow(ctx, id)).updated_at, p_decision: decision, p_note: note });
const docArchive = async (ctx, db, id, org = ctx.A) =>
  db.rpc("document_archive", { p_org: org, p_document_id: id, p_expected_updated_at: (await docRow(ctx, id)).updated_at });
const linkIssue = (db, org, load, hash) => db.rpc("upload_link_issue", { p_org: org, p_load_id: load, p_token_hash: hash });
const linkResolve = (db, hash) => db.rpc("upload_link_resolve", { p_token_hash: hash });
const linkStart = (db, hash) => db.rpc("upload_link_start", { p_token_hash: hash });
const objRelease = (db, org, load, path) => db.rpc("document_object_release", { p_org: org, p_load: load, p_path: path });
const objSweep = (db, org, load, limit = 20) => db.rpc("document_objects_sweep", { p_org: org, p_load: load, p_limit: limit });
/** Moves an object's created_at back by `hours` (the sweep takes objects older than two hours). */
const docAge = (path, hours) =>
  catalogSql(`update storage.objects set created_at = now() - interval '${Number(hours)} hours' where bucket_id = '${DOC_BUCKET}' and name = '${path}'`);
const docReleased = (path) =>
  catalogSql(`select coalesce(metadata ? 'tms_released', false) from storage.objects where bucket_id = '${DOC_BUCKET}' and name = '${path}'`);
const linkAdd = (db, hash, obj, extra = {}) =>
  db.rpc("upload_link_add_document", { p_token_hash: hash, p_kind: "bol", p_file_path: obj.path, p_original_name: "IMG_0001.pdf", p_size_bytes: obj.size, p_mime: "application/pdf", ...extra });
const LINK_COLUMNS = "id, organization_id, load_id, expires_at, revoked_at, uploads_count, created_by, archived_at, created_at, updated_at";

/** Issues a link for `load` as owner A; returns { token, hash, id }. */
async function docIssue(ctx, load) {
  const token = docToken();
  const hash = docHash(token);
  const rows = docOk(await linkIssue(ctx.u.ownerA.db, ctx.A, load, hash), "upload_link_issue");
  return { token, hash, id: rows[0].link_id, expires_at: rows[0].expires_at };
}

/** A new load of room A walked to delivered and billed as `to` (owner A holds accounting edit). */
async function docBilledLoad(ctx, to) {
  // A charge, so the invoice that bills it has a total (no_charges otherwise).
  const id = await ltNew(ctx, { charges: [{ id: null, kind: "linehaul", amount_cents: 100000, description: null }] });
  await ltWalk(ctx, id, 6);
  ltOk(await ltReady(ctx, id, ctx.u.ownerA.db), "ready_to_bill");
  if (to === "billed") ltOk(await ltInvoice(ctx, id, ctx.u.ownerA.db), "billed");
  return id;
}

async function documentFunctionsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none } = ctx.expect;
  await loadFixtures(ctx);
  const load = loadFx[A].load;
  const loadB = loadFx[B].load;
  const made = [];
  try {
    // load_list's room gate needs a session: pod_state is read as owner A.
    const podOf = async (id) => loadMust(await u.ownerA.db.from("load_list").select("pod_state").eq("organization_id", A).eq("id", id).single(), "pod_state").pod_state;
    const first = await docObject(ctx, made, A, load);
    let docId;
    await check("pod_state is none before any POD", async () => {
      if ((await podOf(load)) !== "none") throw new Error(await podOf(load));
    });
    await check("no client may call document_add, not even owner A or the platform admin (ruling 1)", async () => {
      for (const db of [u.ownerA.db, u.platform.db, u.viewerA.db, anon]) denied(await docAddAs(db, u.ownerA.id, A, load, first));
      if ((await svc.from("load_documents").select("id").eq("file_path", first.path)).data.length !== 0) throw new Error("a client filed a document");
    });
    await check("owner A adds an office document: pending, source office, uploader owner A, size and type as given", async () => {
      docId = docOk(await docAdd(ctx, u.ownerA, A, load, first), "document_add");
      const d = await docRow(ctx, docId);
      if (d.source !== "office" || d.uploaded_by !== u.ownerA.id || d.review_status !== "pending" || d.size_bytes !== first.size
          || d.mime !== "application/pdf" || d.original_name !== "pod.pdf" || d.upload_link_id !== null || d.organization_id !== A) {
        throw new Error(JSON.stringify(d));
      }
      if ((await podOf(load)) !== "pending") throw new Error("pod_state is not pending");
    });
    await check("as a loads viewer (view only) the add is forbidden", async () => docRefused(await docAdd(ctx, u.viewerA, A, load, await docObject(ctx, made, A, load)), "forbidden"));
    await check("as a member without loads, owner B (as room A or as room B), or no user, the add is not_found", async () => {
      const obj = await docObject(ctx, made, A, load);
      docRefused(await docAdd(ctx, u.memberA, A, load, obj), "not_found");
      docRefused(await docAdd(ctx, u.ownerB, A, load, obj), "not_found");
      docRefused(await docAdd(ctx, u.ownerB, B, load, obj), "not_found");
      docRefused(await docAddAs(svc, null, A, load, obj), "not_found");
      docRefused(await docAddAs(svc, randomUUID(), A, load, obj), "not_found");
    });
    await check("as the platform admin (not a member of A) the add is taken", async () => {
      const id = docOk(await docAdd(ctx, u.platform, A, load, await docObject(ctx, made, A, load)), "platform add");
      if ((await docRow(ctx, id)).uploaded_by !== u.platform.id) throw new Error("uploader is not the platform admin");
      docOk(await docArchive(ctx, u.ownerA.db, id), "archive the platform admin's file");
    });
    await check("owner B cannot file a document of room B under room A's path, nor A's object under B", async () => {
      docRefused(await docAdd(ctx, u.ownerB, B, loadB, await docObject(ctx, made, A, load)), "invalid_input");
      docRefused(await docAdd(ctx, u.ownerA, A, load, await docObject(ctx, made, B, loadB)), "invalid_input");
    });
    await check("the object must exist, match the size, the type and the load; one row per path; known kinds only", async () => {
      docRefused(await docAdd(ctx, u.ownerA, A, load, { path: `${A}/${load}/${randomUUID()}.pdf`, size: 10 }), "document_file_missing");
      const obj = await docObject(ctx, made, A, load);
      docRefused(await docAdd(ctx, u.ownerA, A, load, { ...obj, size: obj.size + 1 }), "invalid_input");
      docRefused(await docAdd(ctx, u.ownerA, A, load, obj, { p_mime: "image/png" }), "invalid_input");
      docRefused(await docAdd(ctx, u.ownerA, A, load, obj, { p_kind: "invoice" }), "invalid_choice");
      docRefused(await docAdd(ctx, u.ownerA, A, load, obj, { p_original_name: "   " }), "invalid_input");
      docRefused(await docAdd(ctx, u.ownerA, A, loadFx[A].stopLoads[0], obj), "invalid_input");
      docRefused(await docAdd(ctx, u.ownerA, A, load, { ...first, size: first.size }), "conflict");
    });
    await check("the type storage recorded must be the type given (ruling 1): PNG bytes recorded as JPEG at a .png path are refused", async () => {
      const path = `${A}/${load}/${randomUUID()}.png`;
      const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
      const r = await svc.storage.from(DOC_BUCKET).upload(path, bytes, { contentType: "image/jpeg" });
      if (r.error) throw new Error(r.error.message);
      made.push(path);
      const recorded = catalogSql(`select metadata ->> 'mimetype' from storage.objects where bucket_id = '${DOC_BUCKET}' and name = '${path}'`);
      if (recorded !== "image/jpeg") throw new Error(`storage recorded ${recorded}`);
      docRefused(await docAdd(ctx, u.ownerA, A, load, { path, size: bytes.length }, { p_mime: "image/png" }), "invalid_input");
    });
    await check("load_document_list names the uploader for the room's loads viewers only", async () => {
      const r = loadMust(await u.viewerA.db.from("load_document_list").select("id, uploaded_by_name, reviewed_by_name, source, load_archived_at").eq("organization_id", A).eq("id", docId).single(), "list row");
      const name = loadMust(await svc.from("profiles").select("full_name").eq("id", u.ownerA.id).single(), "profile").full_name;
      if (r.uploaded_by_name !== name || r.reviewed_by_name !== null || r.source !== "office" || r.load_archived_at !== null) throw new Error(JSON.stringify(r));
      rows(await u.ownerB.db.from("load_document_list").select("id").eq("id", docId), 0);
      rows(await u.memberA.db.from("load_document_list").select("id").eq("id", docId), 0);
      none(await anon.from("load_document_list").select("id"));
      denied(await u.ownerA.db.from("load_document_list").update({ review_status: "accepted" }).eq("id", docId), ["42501", "55000"]);
    });
    await check("owner B and a member without loads read none of A's documents; the viewer reads them", async () => {
      rows(await u.ownerB.db.from("load_documents").select("id").eq("id", docId), 0);
      rows(await u.memberA.db.from("load_documents").select("id").eq("id", docId), 0);
      rows(await u.viewerA.db.from("load_documents").select("id").eq("organization_id", A).eq("id", docId), 1);
      none(await anon.from("load_documents").select("id"));
    });
    await check("clients cannot write documents directly, not even the owner (42501)", async () => {
      denied(await u.ownerA.db.from("load_documents").update({ review_status: "accepted", reviewed_at: new Date().toISOString() }).eq("id", docId));
      denied(await u.ownerA.db.from("load_documents").update({ archived_at: new Date().toISOString() }).eq("id", docId));
      denied(await u.ownerA.db.from("load_documents").delete().eq("id", docId));
    });

    await setMemberAAccess(ctx, { loads: "edit" });
    await check("a loads editor without accounting cannot review: forbidden; neither can the viewer", async () => {
      docRefused(await docReview(ctx, u.memberA.db, docId, "accepted"), "forbidden");
      docRefused(await docReview(ctx, u.viewerA.db, docId, "accepted"), "forbidden");
    });
    await check("decision 14: a dispatcher (loads edit, no accounting) reads the room's pending queue as the page reads it; owner B reads none of it; it cannot review (above) or write the row", async () => {
      const q = loadMust(await u.memberA.db.from("load_document_list").select("id, review_status").eq("organization_id", A).eq("review_status", "pending").is("archived_at", null).is("load_archived_at", null), "queue");
      if (!q.some((r) => r.id === docId)) throw new Error("the dispatcher does not see the pending document");
      rows(await u.ownerB.db.from("load_document_list").select("id").eq("organization_id", A), 0);
      denied(await u.memberA.db.from("load_documents").update({ review_status: "accepted" }).eq("id", docId));
    });
    await check("owner B cannot review A's document (not_found as room A or B)", async () => {
      docRefused(await docReview(ctx, u.ownerB.db, docId, "accepted"), "not_found");
      docRefused(await docReview(ctx, u.ownerB.db, docId, "accepted", null, B), "not_found");
    });
    await setMemberAAccess(ctx, { loads: "view", accounting: "edit" });
    await check("accounting edit with loads view reviews: a rejection needs a reason of at most 500 characters", async () => {
      docRefused(await docReview(ctx, u.memberA.db, docId, "rejected", "  "), "reason_required");
      docRefused(await docReview(ctx, u.memberA.db, docId, "rejected", "x".repeat(501)), "review_note_too_long");
      docRefused(await docReview(ctx, u.memberA.db, docId, "maybe"), "invalid_input");
      const prev = docOk(await docReview(ctx, u.memberA.db, docId, "rejected", " Unsigned "), "reject");
      const d = await docRow(ctx, docId);
      if (prev !== "pending" || d.review_status !== "rejected" || d.review_note !== "Unsigned" || d.reviewed_by !== u.memberA.id || !d.reviewed_at) throw new Error(JSON.stringify(d));
      if ((await podOf(load)) !== "none") throw new Error("a rejected POD still counts");
    });
    await check("a stale review is refused; a correction to accepted clears the reason", async () => {
      const r = await u.memberA.db.rpc("document_review", { p_org: A, p_document_id: docId, p_expected_updated_at: "2001-01-01T00:00:00Z", p_decision: "accepted", p_note: null });
      docRefused(r, "stale_record");
      docOk(await docReview(ctx, u.memberA.db, docId, "accepted", "ignored"), "accept");
      const d = await docRow(ctx, docId);
      if (d.review_status !== "accepted" || d.review_note !== null) throw new Error(JSON.stringify(d));
      if ((await podOf(load)) !== "accepted") throw new Error("pod_state is not accepted");
    });
    await setMemberAAccess(ctx, {});

    await check("archive: the viewer is refused (forbidden), owner B not_found, the owner archives; then it is gone for review and archive", async () => {
      docRefused(await docArchive(ctx, u.viewerA.db, docId), "forbidden");
      docRefused(await docArchive(ctx, u.ownerB.db, docId), "not_found");
      docOk(await docArchive(ctx, u.ownerA.db, docId), "archive");
      const d = await docRow(ctx, docId);
      if (!d.archived_at) throw new Error("not archived");
      docRefused(await docArchive(ctx, u.ownerA.db, docId), "not_found");
      docRefused(await docReview(ctx, u.ownerA.db, docId, "accepted"), "not_found");
      if ((await podOf(load)) !== "none") throw new Error("an archived POD still counts");
    });
    await check("only the service key may release or sweep objects (review ruling 2)", async () => {
      const obj = await docObject(ctx, made, A, load);
      for (const db of [anon, u.ownerA.db, u.viewerA.db, u.platform.db, u.ownerB.db]) {
        denied(await objRelease(db, A, load, obj.path));
        denied(await objSweep(db, A, load));
      }
      if (docReleased(obj.path) !== "f") throw new Error("a client marked an object");
    });
    await check("a release keeps an object a document names, live or archived (ruling 2)", async () => {
      if (docOk(await objRelease(svc, A, load, first.path), "release a filed object") !== false) throw new Error("a filed object was released");
      if (docReleased(first.path) !== "f") throw new Error("a filed object was marked");
    });
    await check("a released object can no longer be filed, by the office or a driver link (ruling 2)", async () => {
      const obj = await docObject(ctx, made, A, load);
      if (docOk(await objRelease(svc, A, load, obj.path), "release") !== true) throw new Error("an unfiled object was not released");
      if (docReleased(obj.path) !== "t") throw new Error("the object is not marked");
      docRefused(await docAdd(ctx, u.ownerA, A, load, obj), "document_file_missing");
      if (docOk(await objRelease(svc, A, load, `${A}/${load}/${randomUUID()}.pdf`), "release a missing object") !== false) throw new Error("a missing object was released");
      if (docOk(await objRelease(svc, A, load, obj.path.replace(load, loadFx[A].stopLoads[0])), "release outside the load") !== false) throw new Error("a path outside the load was released");
      if (docOk(await objRelease(svc, B, load, obj.path), "release as another room") !== false) throw new Error("another room released the object");
    });
    await check("the sweep hands back only the load's unfiled objects older than two hours, at most the batch (ruling 1)", async () => {
      const old1 = await docObject(ctx, made, A, load);
      const old2 = await docObject(ctx, made, A, load);
      const fresh = await docObject(ctx, made, A, load);
      const filedOld = await docObject(ctx, made, A, load);
      docOk(await docAdd(ctx, u.ownerA, A, load, filedOld), "file the old one");
      const otherLoad = await docObject(ctx, made, A, loadFx[A].stopLoads[0]);
      for (const o of [old1, old2, filedOld, otherLoad]) docAge(o.path, 3);
      docAge(fresh.path, 1);
      const one = docOk(await objSweep(svc, A, load, 1), "sweep 1");
      if (one.length !== 1) throw new Error(`batch of 1 gave ${JSON.stringify(one)}`);
      const rest = docOk(await objSweep(svc, A, load), "sweep");
      const got = new Set([...one, ...rest]);
      for (const o of [old1, old2]) if (!got.has(o.path) || docReleased(o.path) !== "t") throw new Error(`old unfiled ${o.path} not swept`);
      for (const o of [fresh, filedOld]) if (got.has(o.path) || docReleased(o.path) !== "f") throw new Error(`${o.path} was swept`);
      if (got.has(otherLoad.path) || docReleased(otherLoad.path) !== "f") throw new Error("another load's object was swept");
      rows(await objSweep(svc, B, load), 0);
      docRefused(await docAdd(ctx, u.ownerA, A, load, old1), "document_file_missing");
    });
    await check("a billed load's documents: an accepted one cannot be removed, and no review changes (ruling 2: billing_started)", async () => {
      const ready = await docBilledLoad(ctx, "ready_to_bill");
      const id = docOk(await docAdd(ctx, u.ownerA, A, ready, await docObject(ctx, made, A, ready)), "add to a ready load");
      const pending = docOk(await docAdd(ctx, u.ownerA, A, ready, await docObject(ctx, made, A, ready)), "second add");
      docOk(await docReview(ctx, u.ownerA.db, id, "accepted"), "accept");
      ltOk(await ltInvoice(ctx, ready, u.ownerA.db), "billed");
      docRefused(await docArchive(ctx, u.ownerA.db, id), "billing_started");
      docRefused(await docReview(ctx, u.ownerA.db, id, "rejected", "after billing"), "billing_started");
      docRefused(await docReview(ctx, u.ownerA.db, pending, "accepted"), "billing_started");
      if ((await docRow(ctx, id)).review_status !== "accepted" || (await docRow(ctx, pending)).review_status !== "pending") throw new Error("a review changed");
    });
  } finally {
    await setMemberAAccess(ctx, {});
    if (made.length) await svc.storage.from(DOC_BUCKET).remove(made);
  }
}

async function uploadLinksCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none } = ctx.expect;
  await loadFixtures(ctx);
  const made = [];
  const T = "load_upload_links";
  try {
    const load = await ltNew(ctx);
    let link;
    await check("owner A issues a link: 14 days, no files, created by owner A; the token is not stored", async () => {
      const before = Date.now();
      link = await docIssue(ctx, load);
      const row = loadMust(await svc.from(T).select("*").eq("id", link.id).single(), "read link");
      const days = (Date.parse(row.expires_at) - before) / 86_400_000;
      if (row.token_hash !== link.hash || row.uploads_count !== 0 || row.created_by !== u.ownerA.id || row.revoked_at !== null || days < 13.99 || days > 14.01) throw new Error(JSON.stringify(row));
      if (JSON.stringify(row).includes(link.token)) throw new Error("the token is stored");
    });
    await check("a loads viewer cannot issue (forbidden); a member without loads, owner B and anon cannot either", async () => {
      docRefused(await linkIssue(u.viewerA.db, A, load, docHash(docToken())), "forbidden");
      docRefused(await linkIssue(u.memberA.db, A, load, docHash(docToken())), "not_found");
      docRefused(await linkIssue(u.ownerB.db, A, load, docHash(docToken())), "not_found");
      docRefused(await linkIssue(u.ownerB.db, B, load, docHash(docToken())), "not_found");
      denied(await linkIssue(anon, A, load, docHash(docToken())));
      docRefused(await linkIssue(u.ownerA.db, A, load, "not-a-hash"), "invalid_input");
    });
    await check("token_hash is unreadable by clients: named, through *, or filtered on", async () => {
      denied(await u.ownerA.db.from(T).select("token_hash").eq("id", link.id));
      denied(await u.ownerA.db.from(T).select("*").eq("id", link.id));
      denied(await u.platform.db.from(T).select("id, token_hash").eq("id", link.id));
      denied(await u.ownerA.db.from(T).select("id").eq("token_hash", link.hash));
    });
    await check("the other columns read for loads viewers of the room only", async () => {
      rows(await u.ownerA.db.from(T).select(LINK_COLUMNS).eq("organization_id", A).eq("id", link.id), 1);
      rows(await u.viewerA.db.from(T).select(LINK_COLUMNS).eq("organization_id", A).eq("id", link.id), 1);
      rows(await u.memberA.db.from(T).select("id").eq("id", link.id), 0);
      rows(await u.ownerB.db.from(T).select("id").eq("id", link.id), 0);
      none(await anon.from(T).select("id"));
    });
    await check("clients cannot write links directly (42501)", async () => {
      denied(await u.ownerA.db.from(T).insert({ organization_id: A, load_id: load, token_hash: docHash(docToken()), expires_at: new Date(Date.now() + 86_400_000).toISOString() }));
      denied(await u.ownerA.db.from(T).update({ revoked_at: null, uploads_count: 0 }).eq("id", link.id));
      denied(await u.ownerA.db.from(T).delete().eq("id", link.id));
      denied(await svc.from(T).update({ organization_id: B }).eq("id", link.id));
    });
    await check("nobody but the service key may call upload_link_resolve, upload_link_start or upload_link_add_document", async () => {
      const obj = await docObject(ctx, made, A, load);
      for (const db of [anon, u.ownerA.db, u.viewerA.db, u.platform.db, u.ownerB.db]) {
        denied(await linkResolve(db, link.hash));
        denied(await linkStart(db, link.hash));
        denied(await linkAdd(db, link.hash, obj));
      }
      const k = loadMust(await svc.from(T).select("starts_count").eq("id", link.id).single(), "starts");
      if (k.starts_count !== 0) throw new Error(`a client counted a start: ${k.starts_count}`);
      denied(await u.ownerA.db.from(T).select("starts_count").eq("id", link.id));
      if ((await svc.from("load_documents").select("id").eq("file_path", obj.path)).data.length !== 0) throw new Error("a client filed a document");
    });
    await check("the service key resolves the live link with the carrier, load number and cities, and nothing else", async () => {
      const r = docOk(await linkResolve(svc, link.hash), "resolve");
      const loadRow = await ltRow(ctx, load);
      const room = loadMust(await svc.from("organizations").select("name").eq("id", A).single(), "room").name;
      const d = r[0];
      if (r.length !== 1 || d.link_id !== link.id || d.load_id !== load || d.organization_id !== A || d.uploads_left !== 30 || d.carrier_name !== room
          || d.load_number !== loadRow.load_number || d.pickup_city !== "Peoria" || d.pickup_state !== "IL" || d.delivery_city !== "Omaha" || d.delivery_state !== "NE") {
        throw new Error(JSON.stringify(r));
      }
      const keys = Object.keys(d).sort().join(",");
      if (keys !== "carrier_name,delivery_city,delivery_state,expires_at,link_id,load_id,load_number,organization_id,pickup_city,pickup_state,uploads_count,uploads_left") throw new Error(keys);
      rows(await linkResolve(svc, docHash(docToken())), 0);
    });
    await check("an object without a recorded size or type is not a file (ruling 4: document_file_missing)", async () => {
      for (const drop of ["size", "mimetype"]) {
        const obj = await docObject(ctx, made, A, load);
        catalogSql(`update storage.objects set metadata = metadata - '${drop}' where bucket_id = '${DOC_BUCKET}' and name = '${obj.path}'`);
        docRefused(await linkAdd(svc, link.hash, obj), "document_file_missing");
      }
    });
    await check("a driver upload files a pending driver_link document without an uploader and counts it", async () => {
      const obj = await docObject(ctx, made, A, load);
      const id = docOk(await linkAdd(svc, link.hash, obj), "add");
      const d = await docRow(ctx, id);
      if (d.source !== "driver_link" || d.uploaded_by !== null || d.upload_link_id !== link.id || d.review_status !== "pending" || d.kind !== "bol" || d.load_id !== load) throw new Error(JSON.stringify(d));
      const k = loadMust(await svc.from(T).select("uploads_count").eq("id", link.id).single(), "count");
      if (k.uploads_count !== 1) throw new Error(`count ${k.uploads_count}`);
    });
    await check("the driver cannot file a rate confirmation, another load's object, or a missing object", async () => {
      docRefused(await linkAdd(svc, link.hash, await docObject(ctx, made, A, load), { p_kind: "rate_confirmation" }), "invalid_choice");
      docRefused(await linkAdd(svc, link.hash, await docObject(ctx, made, A, loadFx[A].load)), "invalid_input");
      docRefused(await linkAdd(svc, link.hash, await docObject(ctx, made, B, loadFx[B].load)), "invalid_input");
      docRefused(await linkAdd(svc, link.hash, { path: `${A}/${load}/${randomUUID()}.pdf`, size: 10 }), "document_file_missing");
    });
    await check("the 30th file is taken, the 31st refused (link_full), and a full link no longer resolves", async () => {
      loadMust(await svc.from(T).update({ uploads_count: 29 }).eq("id", link.id).select("id").single(), "set 29");
      docOk(await linkAdd(svc, link.hash, await docObject(ctx, made, A, load)), "30th");
      docRefused(await linkAdd(svc, link.hash, await docObject(ctx, made, A, load)), "link_full");
      rows(await linkResolve(svc, link.hash), 0);
      loadMust(await svc.from(T).update({ uploads_count: 1 }).eq("id", link.id).select("id").single(), "reset count");
    });
    await check("each start is counted on the link; the 60th is taken, the 61st refused (link_full, review ruling 1)", async () => {
      const startsOf = async () => loadMust(await svc.from(T).select("starts_count").eq("id", link.id).single(), "starts").starts_count;
      const before = await startsOf();
      docOk(await linkStart(svc, link.hash), "start");
      if ((await startsOf()) !== before + 1) throw new Error("the start was not counted");
      loadMust(await svc.from(T).update({ starts_count: 59 }).eq("id", link.id).select("id").single(), "set 59");
      docOk(await linkStart(svc, link.hash), "60th start");
      docRefused(await linkStart(svc, link.hash), "link_full");
      if ((await startsOf()) !== 60) throw new Error("a refused start was counted");
      loadMust(await svc.from(T).update({ starts_count: 0, uploads_count: 30 }).eq("id", link.id).select("id").single(), "full link");
      docRefused(await linkStart(svc, link.hash), "link_full");
      loadMust(await svc.from(T).update({ uploads_count: 1 }).eq("id", link.id).select("id").single(), "reset");
      docRefused(await linkStart(svc, docHash(docToken())), "link_inactive");
      docRefused(await linkStart(svc, "not-a-hash"), "link_inactive");
    });
    await check("an expired link is refused (link_inactive) and does not resolve", async () => {
      loadMust(await svc.from(T).update({ created_at: new Date(Date.now() - 20 * 86_400_000).toISOString(), expires_at: new Date(Date.now() - 1000).toISOString() }).eq("id", link.id).select("id").single(), "expire");
      rows(await linkResolve(svc, link.hash), 0);
      docRefused(await linkAdd(svc, link.hash, await docObject(ctx, made, A, load)), "link_inactive");
      docRefused(await linkStart(svc, link.hash), "link_inactive");
      loadMust(await svc.from(T).update({ expires_at: new Date(Date.now() + 86_400_000).toISOString() }).eq("id", link.id).select("id").single(), "unexpire");
      rows(await linkResolve(svc, link.hash), 1);
    });
    let second;
    await check("a new link revokes the previous one: the old token is refused, the new one works", async () => {
      second = await docIssue(ctx, load);
      const old = loadMust(await svc.from(T).select("revoked_at").eq("id", link.id).single(), "old");
      if (!old.revoked_at) throw new Error("the previous link is not revoked");
      rows(await linkResolve(svc, link.hash), 0);
      docRefused(await linkAdd(svc, link.hash, await docObject(ctx, made, A, load)), "link_inactive");
      rows(await linkResolve(svc, second.hash), 1);
      const live = loadMust(await svc.from(T).select("id").eq("load_id", load).is("revoked_at", null), "live");
      if (live.length !== 1 || live[0].id !== second.id) throw new Error(JSON.stringify(live));
    });
    await check("an unknown or malformed hash is refused like a dead link (link_inactive)", async () => {
      const obj = await docObject(ctx, made, A, load);
      docRefused(await linkAdd(svc, docHash(docToken()), obj), "link_inactive");
      docRefused(await linkAdd(svc, "nonsense", obj), "link_inactive");
    });
    await check("a cancelled load's link is refused, and no new link is issued for it (load_cancelled)", async () => {
      ltOk(await ltCancel(ctx, load), "cancel");
      rows(await linkResolve(svc, second.hash), 0);
      docRefused(await linkAdd(svc, second.hash, await docObject(ctx, made, A, load)), "link_inactive");
      docRefused(await linkIssue(u.ownerA.db, A, load, docHash(docToken())), "load_cancelled");
    });
    await check("billing past ready_to_bill closes the link; a billed load gets no new link (billing_started)", async () => {
      const ready = await docBilledLoad(ctx, "ready_to_bill");
      const k = await docIssue(ctx, ready);
      rows(await linkResolve(svc, k.hash), 1);
      ltOk(await ltInvoice(ctx, ready, u.ownerA.db), "billed");
      rows(await linkResolve(svc, k.hash), 0);
      docRefused(await linkAdd(svc, k.hash, await docObject(ctx, made, A, ready)), "link_inactive");
      docRefused(await linkIssue(u.ownerA.db, A, ready, docHash(docToken())), "billing_started");
    });
  } finally {
    if (made.length) await svc.storage.from(DOC_BUCKET).remove(made);
  }
}
// ── end Phase 4 Task 1 ──

// ── Phase 4 Task 5: revoking a driver upload link; the driver link limiter ──
// upload_link_revoke (migration 0008 section 10): loads edit in the room; the
// link must be the room's and unrevoked (not_found otherwise); afterwards the
// token no longer resolves and files nothing. upload_link_attempt_reserve and
// upload_link_attempts (migration 0008b): the service key's alone, atomic like
// the sign-in limiter.

const linkRevoke = (db, org, id) => db.rpc("upload_link_revoke", { p_org: org, p_link_id: id });

async function uploadLinkRevokeCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows } = ctx.expect;
  await loadFixtures(ctx);
  const made = [];
  const T = "load_upload_links";
  try {
    const load = await ltNew(ctx);
    const link = await docIssue(ctx, load);
    await check("a viewer cannot revoke (forbidden); a member without loads, owner B (as A or B) and anon cannot either", async () => {
      docRefused(await linkRevoke(u.viewerA.db, A, link.id), "forbidden");
      docRefused(await linkRevoke(u.memberA.db, A, link.id), "not_found");
      docRefused(await linkRevoke(u.ownerB.db, A, link.id), "not_found");
      docRefused(await linkRevoke(u.ownerB.db, B, link.id), "not_found");
      denied(await linkRevoke(anon, A, link.id));
      const row = loadMust(await svc.from(T).select("revoked_at").eq("id", link.id).single(), "read link");
      if (row.revoked_at !== null) throw new Error("a refused revoke revoked the link");
      rows(await linkResolve(svc, link.hash), 1);
    });
    await check("owner A revokes: the load's id comes back, the token no longer resolves or files; a second revoke finds nothing", async () => {
      const back = docOk(await linkRevoke(u.ownerA.db, A, link.id), "revoke");
      if (back !== load) throw new Error(`returned ${back}`);
      const row = loadMust(await svc.from(T).select("revoked_at").eq("id", link.id).single(), "read link");
      if (!row.revoked_at) throw new Error("not revoked");
      rows(await linkResolve(svc, link.hash), 0);
      docRefused(await linkAdd(svc, link.hash, await docObject(ctx, made, A, load)), "link_inactive");
      docRefused(await linkRevoke(u.ownerA.db, A, link.id), "not_found");
      docRefused(await linkRevoke(u.ownerA.db, A, randomUUID()), "not_found");
    });
    await check("after a revoke a new link can be issued and works", async () => {
      const next = await docIssue(ctx, load);
      rows(await linkResolve(svc, next.hash), 1);
    });
    await check("a member with loads edit (and nothing else) revokes", async () => {
      await setMemberAAccess(ctx, { loads: "edit" });
      const k = await docIssue(ctx, load);
      docOk(await linkRevoke(u.memberA.db, A, k.id), "member revoke");
      rows(await linkResolve(svc, k.hash), 0);
    });
  } finally {
    await setMemberAAccess(ctx, {});
    if (made.length) await svc.storage.from(DOC_BUCKET).remove(made);
  }
}

async function uploadLinkAttemptsCase(ctx) {
  const { svc, anon, u, check } = ctx;
  const { denied, ok } = ctx.expect;
  const T = "upload_link_attempts";
  const run = `qa-rls-up-${Date.now()}`;
  const key = (n) => createHash("sha256").update(`${run}:${n}`).digest("hex");
  const since = () => new Date(Date.now() - 15 * 60_000).toISOString();
  const reserve = (db, k, ip, linkLimit = 120, ipLimit = 300) =>
    db.rpc("upload_link_attempt_reserve", { p_link_key: k, p_ip: ip, p_since: since(), p_link_limit: linkLimit, p_ip_limit: ipLimit }).single();
  const cleanup = async (ip) => {
    const { error } = await svc.from(T).delete().eq("ip", ip);
    if (error) throw new Error(`clean ${T}: ${error.message}`);
  };

  const ip0 = `${run}-basic`;
  try {
    await check("the service key records a request and is answered with no refusal", async () => {
      const r = await reserve(svc, key(1), ip0);
      ok(r);
      if (r.data.refused !== null) throw new Error(JSON.stringify(r.data));
      const rows = await svc.from(T).select("id").eq("ip", ip0);
      if (rows.data.length !== 1) throw new Error(`rows ${rows.data.length}`);
    });
    for (const [who, db] of [["member", u.memberA.db], ["owner", u.ownerA.db], ["platform admin", u.platform.db], ["anon", anon]]) {
      await check(`${who} cannot read, write or call the driver link limiter`, async () => {
        denied(await db.from(T).select("id"));
        denied(await db.from(T).insert({ link_key: key(1), ip: ip0 }));
        denied(await db.from(T).update({ ip: "x" }).eq("ip", ip0));
        denied(await db.from(T).delete().eq("ip", ip0));
        denied(await reserve(db, key(1), ip0));
      });
    }
    await check("the recorded request is still there after the refused calls", async () => {
      const r = await svc.from(T).select("id").eq("ip", ip0);
      if (r.error || r.data.length !== 1) throw new Error(JSON.stringify(r));
    });
  } finally {
    await cleanup(ip0);
  }

  const ipLink = `${run}-link`;
  try {
    await check("30 simultaneous requests on one link with a limit of 12: exactly 12 pass", async () => {
      const results = await Promise.all(Array.from({ length: 30 }, () => reserve(svc, key(2), ipLink, 12, 300)));
      for (const r of results) ok(r);
      const passed = results.filter((r) => r.data.refused === null).length;
      const refused = results.filter((r) => r.data.refused === "link").length;
      console.log(`      link burst: ${passed} passed, ${refused} refused (link)`);
      if (passed !== 12 || refused !== 18) throw new Error(`passed ${passed}, refused ${refused}`);
    });
  } finally {
    await cleanup(ipLink);
  }

  const ipBurst = `${run}-ip`;
  try {
    await check("40 simultaneous requests from one IP on distinct links with a limit of 25: exactly 25 pass", async () => {
      const results = await Promise.all(Array.from({ length: 40 }, (_, i) => reserve(svc, key(100 + i), ipBurst, 120, 25)));
      for (const r of results) ok(r);
      const passed = results.filter((r) => r.data.refused === null).length;
      const refused = results.filter((r) => r.data.refused === "ip").length;
      console.log(`      IP burst: ${passed} passed, ${refused} refused (ip)`);
      if (passed !== 25 || refused !== 15) throw new Error(`passed ${passed}, refused ${refused}`);
    });
  } finally {
    await cleanup(ipBurst);
  }

  await check("a malformed link key or IP is refused by the table's checks", async () => {
    const r = await reserve(svc, "not-a-key", `${run}-bad`);
    if (!r.error) throw new Error("a malformed key was recorded");
  });

  await check("no limiter rows left behind", async () => {
    const r = await svc.from(T).select("id").like("ip", `${run}%`);
    if (r.error || r.data.length !== 0) throw new Error(JSON.stringify(r.data ?? r.error));
  });
}
// ── end Phase 4 Task 5 ──


// ── Phase 5 Task 1: invoices and accounting settings ────────────────────────
// Migration 0010. Invoices and their lines are written only by invoice_create,
// invoice_mark_paid and invoice_void (accounting edit, checked inside; the
// load's updated_at is the version); read with accounting view, and by a
// loads viewer only as number, state and dates (load_invoice_summary). The
// settings are a room admin's. Rooms here are in America/Chicago (the default).

/** Today in the room's zone, "YYYY-MM-DD" (en-CA formats as ISO). */
const accToday = (tz = "America/Chicago", plusDays = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + plusDays * 86_400_000));

/**
 * A delivered load of room `org` saved and walked by `db` (its room's owner),
 * with `charges`; moved to ready_to_bill through the POD override unless
 * `ready` is false, and then given the three papers an invoice needs
 * (qaPapers; company rules) unless `papers` is false. Returns its id.
 */
async function accDelivered(ctx, { org = ctx.A, db = ctx.u.ownerA.db, ready = true, papers = true, charges = [{ id: null, kind: "linehaul", amount_cents: 250000, description: "Flat rate" }, { id: null, kind: "fuel_surcharge", amount_cents: 30050, description: null }] } = {}) {
  const fx = await ltFixtures(ctx, org);
  const load = { customer_id: fx.customer, load_type: "spot", driver_id: fx.drivers[0], truck_id: fx.trucks[0] };
  const id = ltOk(await ltSave(db, org, null, null, load, [ltStop("pickup", fx.pickups[0], 1), ltStop("delivery", fx.deliveries[0], 9)], charges), "save_load");
  for (let i = 0; i < 6; i++) ltOk(await ltAdvance(ctx, id, null, db, org), `advance ${i + 1}`);
  if (ready) {
    const { updated_at } = await ltRow(ctx, id);
    ltOk(await db.rpc("set_load_billing_status", { p_org: org, p_load_id: id, p_expected_updated_at: updated_at, p_to: "ready_to_bill", p_note: "No POD in the qa run", p_pod_override: true }), "ready_to_bill");
    if (papers) await qaPapers(ctx, org, id);
  }
  return id;
}
const accCreate = async (ctx, db, org, loadId, extra = {}) => {
  const { updated_at } = await ltRow(ctx, loadId);
  return db.rpc("invoice_create", { p_org: org, p_load_id: loadId, p_expected_updated_at: updated_at, ...extra });
};
const accInvoice = async (ctx, id) => loadMust(await ctx.svc.from("invoices").select("*").eq("id", id).single(), "read invoice");
const accPay = async (ctx, db, org, invoiceId, over = {}) => {
  const inv = await accInvoice(ctx, invoiceId);
  const { updated_at } = await ltRow(ctx, inv.load_id);
  return db.rpc("invoice_mark_paid", {
    p_org: org, p_invoice_id: invoiceId, p_expected_updated_at: updated_at, p_paid_on: accToday(), p_amount_cents: inv.total_cents, p_method: "ach", p_reference: "TRACE 0042", ...over,
  });
};
const accVoid = async (ctx, db, org, invoiceId, reason = "Wrong rate") => {
  const inv = await accInvoice(ctx, invoiceId);
  const { updated_at } = await ltRow(ctx, inv.load_id);
  return db.rpc("invoice_void", { p_org: org, p_invoice_id: invoiceId, p_expected_updated_at: updated_at, p_reason: reason });
};

async function accountingSettingsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, count, none } = ctx.expect;
  const T = "accounting_settings";
  const row = (org, extra = {}) => ({ organization_id: org, remit_to: "QA Factor LLC\nPO Box 1, Dallas, TX 75201", invoice_footer: "Thank you", default_payment_terms_days: 21, ...extra });
  try {
    await check("room B's owner cannot write A's settings; the viewer (accounting view) and a member without rights cannot write their own room's", async () => {
      denied(await u.ownerB.db.from(T).insert(row(A)));
      denied(await u.viewerA.db.from(T).insert(row(A)));
      denied(await u.memberA.db.from(T).insert(row(A)));
    });
    let id;
    await check("a room admin (admin edit) creates the room's row; a second row of the room is refused (23505)", async () => {
      id = loadMust(await u.adminA.db.from(T).insert(row(A)).select("id").single(), "admin insert").id;
      denied(await u.ownerA.db.from(T).insert(row(A)), ["23505"]);
      ok(await u.ownerB.db.from(T).insert(row(B, { default_payment_terms_days: 45 })));
    });
    await check("reads: the accounting viewer and the admin read A's row; room B's owner, a member without rights and anon read none", async () => {
      rows(await u.viewerA.db.from(T).select("id").eq("organization_id", A), 1);
      rows(await u.adminA.db.from(T).select("id").eq("organization_id", A), 1);
      rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0);
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
      none(await anon.from(T).select("id"));
    });
    await check("a loads-only member reads no settings", async () => {
      await setMemberAAccess(ctx, { loads: "edit" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
    });
    await check("updates: the viewer and room B's owner change nothing; the admin changes the row; the room, id and stamps are not client columns; nobody deletes", async () => {
      count(await u.viewerA.db.from(T).update({ remit_to: "Forged" }, { count: "exact" }).eq("id", id), 0);
      count(await u.ownerB.db.from(T).update({ remit_to: "Forged" }, { count: "exact" }).eq("id", id), 0);
      count(await u.adminA.db.from(T).update({ invoice_footer: "Net 21" }, { count: "exact" }).eq("id", id), 1);
      denied(await u.adminA.db.from(T).update({ organization_id: B }).eq("id", id));
      denied(await u.adminA.db.from(T).update({ updated_at: new Date().toISOString() }).eq("id", id));
      denied(await u.adminA.db.from(T).delete().eq("id", id));
      denied(await svc.from(T).update({ organization_id: B }).eq("id", id));
    });
    await check("the terms are 0..180 days and the texts are bounded (23514)", async () => {
      denied(await u.adminA.db.from(T).update({ default_payment_terms_days: 181 }).eq("id", id), ["23514"]);
      denied(await u.adminA.db.from(T).update({ remit_to: "x".repeat(501) }).eq("id", id), ["23514"]);
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}

// Fleet lists (migration 0032): the room's own trailer types and ownership
// names. Room admins write them; members who see trucks or trailers read them;
// a unit picks only a live option of its room and of the right kind.
async function fleetOptionsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, count, none } = ctx.expect;
  const T = "fleet_options";
  const made = { trucks: [], trailers: [] };
  try {
    await check("room B's owner, the viewer and a member without rights cannot add A's names", async () => {
      denied(await u.ownerB.db.from(T).insert({ organization_id: A, kind: "ownership", label: "QA forged" }));
      denied(await u.viewerA.db.from(T).insert({ organization_id: A, kind: "ownership", label: "QA forged" }));
      denied(await u.memberA.db.from(T).insert({ organization_id: A, kind: "ownership", label: "QA forged" }));
    });
    let own;
    let type;
    let otherRoom;
    await check("a room admin adds a name of each kind; a second live name differing only in case is refused (23505)", async () => {
      own = loadMust(await u.adminA.db.from(T).insert({ organization_id: A, kind: "ownership", label: "QA lease to own" }).select("id").single(), "own").id;
      type = loadMust(await u.adminA.db.from(T).insert({ organization_id: A, kind: "trailer_type", label: "QA conestoga" }).select("id").single(), "type").id;
      denied(await u.adminA.db.from(T).insert({ organization_id: A, kind: "ownership", label: "qa LEASE to own" }), ["23505"]);
      otherRoom = loadMust(await u.ownerB.db.from(T).insert({ organization_id: B, kind: "ownership", label: "QA lease to own" }).select("id").single(), "B's own").id;
    });
    await check("reads: trucks or trailers viewers and the admin read A's names; room B's owner, a member without rights, a loads-only member and anon read none", async () => {
      rows(await u.adminA.db.from(T).select("id").eq("organization_id", A), 2);
      rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0);
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
      none(await anon.from(T).select("id"));
      await setMemberAAccess(ctx, { trucks: "view" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 2);
      await setMemberAAccess(ctx, { trailers: "view" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 2);
      await setMemberAAccess(ctx, { loads: "edit" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
    });
    await check("updates: a trucks editor and room B's owner change nothing; the admin renames and archives; kind, room and stamps are not client columns; nobody deletes", async () => {
      await setMemberAAccess(ctx, { trucks: "edit", trailers: "edit" });
      count(await u.memberA.db.from(T).update({ label: "QA forged" }, { count: "exact" }).eq("id", own), 0);
      count(await u.ownerB.db.from(T).update({ label: "QA forged" }, { count: "exact" }).eq("id", own), 0);
      count(await u.adminA.db.from(T).update({ label: "QA rent to own" }, { count: "exact" }).eq("id", own), 1);
      denied(await u.adminA.db.from(T).update({ kind: "trailer_type" }).eq("id", own));
      denied(await u.adminA.db.from(T).update({ organization_id: B }).eq("id", own));
      denied(await u.adminA.db.from(T).update({ updated_at: new Date().toISOString() }).eq("id", own));
      denied(await u.adminA.db.from(T).delete().eq("id", own));
      denied(await u.adminA.db.from(T).update({ label: " QA padded " }).eq("id", own), ["23514"]);
    });
    await check("a trucks editor picks a live name of the room; another room's, a wrong-kind and an archived name are refused", async () => {
      const truck = loadMust(
        await u.memberA.db.from("trucks").insert({ organization_id: A, unit_number: "QA0032", ownership: "custom", ownership_option_id: own }).select("id").single(),
        "truck with own name",
      ).id;
      made.trucks.push(truck);
      // The guard (before the room's foreign key) does not find another room's option: refused as not of the kind.
      denied(await u.memberA.db.from("trucks").insert({ organization_id: A, unit_number: "QA0032B", ownership: "custom", ownership_option_id: otherRoom }), ["P0001", "23503"]);
      denied(await u.memberA.db.from("trucks").insert({ organization_id: A, unit_number: "QA0032C", ownership: "custom", ownership_option_id: type }), ["P0001"]);
      denied(await u.memberA.db.from("trucks").insert({ organization_id: A, unit_number: "QA0032D", ownership: "custom" }), ["23514"]);
      const trailer = loadMust(
        await u.memberA.db.from("trailers").insert({ organization_id: A, unit_number: "QA0032T", equipment_type: "custom", equipment_type_option_id: type }).select("id").single(),
        "trailer with own type",
      ).id;
      made.trailers.push(trailer);
      ok(await u.adminA.db.from(T).update({ archived_at: new Date().toISOString() }).eq("id", type));
      // Kept after the archive; an unrelated edit still saves, a new pick is refused.
      count(await u.memberA.db.from("trailers").update({ notes: "qa kept" }, { count: "exact" }).eq("id", trailer), 1);
      denied(await u.memberA.db.from("trailers").insert({ organization_id: A, unit_number: "QA0032U", equipment_type: "custom", equipment_type_option_id: type }), ["P0001"]);
    });
    await check("a permanent registration has no date; the ELD MAC and the toll device are one per live truck of the room", async () => {
      const id = made.trucks[0];
      ok(await u.memberA.db.from("trucks").update({ registration_no_expiry: true, registration_expires_on: null, eld_mac_address: "00:1A:2B:3C:4D:5E", toll_device_number: "QA-0140000001" }).eq("id", id));
      denied(await u.memberA.db.from("trucks").update({ registration_expires_on: "2030-01-01" }).eq("id", id), ["23514"]);
      denied(await u.memberA.db.from("trucks").insert({ organization_id: A, unit_number: "QA0032E", eld_mac_address: "00:1A:2B:3C:4D:5E" }), ["23505"]);
      denied(await u.memberA.db.from("trucks").insert({ organization_id: A, unit_number: "QA0032F", toll_device_number: "QA-0140000001" }), ["23505"]);
      denied(await u.memberA.db.from("trucks").insert({ organization_id: A, unit_number: "QA0032G", eld_mac_address: "001a2b3c4d5f" }), ["23514"]);
    });
  } finally {
    await setMemberAAccess(ctx, {});
    if (made.trucks.length) await svc.from("trucks").delete().in("id", made.trucks);
    if (made.trailers.length) await svc.from("trailers").delete().in("id", made.trailers);
    await svc.from(T).delete().in("organization_id", [A, B]);
  }
}

// Fleet board (0040): fleet_board, fleet_unattached_trailers and fleet_assignment_history are
// security_invoker views, so each table's RLS applies to the caller. Room isolation, anon none,
// a loads-only member none, and the driver columns follow drivers view.
async function fleetBoardCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { rows, none, denied } = ctx.expect;
  const made = { trucks: [], trailers: [], drivers: [], assignments: [] };
  const must = (r, what) => loadMust(r, what);
  try {
    const truck = must(await svc.from("trucks").insert({ organization_id: A, unit_number: "QA0040", ownership: "owner_operator", safety_notes: "QA safety note" }).select("id").single(), "truck").id;
    made.trucks.push(truck);
    const attached = must(await svc.from("trailers").insert({ organization_id: A, unit_number: "QA0040T" }).select("id").single(), "trailer").id;
    const loose = must(await svc.from("trailers").insert({ organization_id: A, unit_number: "QA0040L" }).select("id").single(), "loose trailer").id;
    made.trailers.push(attached, loose);
    const driver = must(await svc.from("drivers").insert({ organization_id: A, driver_number: "QA0040", first_name: "Quinn", last_name: "Fleet" }).select("id").single(), "driver").id;
    made.drivers.push(driver);
    // 0055: a trailer is on a truck only through an open hook; one whose hook has ended is "not on a truck" again,
    // and a trailer not on a truck carries no driver.
    const held = must(await svc.from("trailers").insert({ organization_id: A, unit_number: "QA0040H" }).select("id").single(), "unhooked trailer").id;
    made.trailers.push(held);
    const truck2 = must(await svc.from("trucks").insert({ organization_id: A, unit_number: "QA0040U" }).select("id").single(), "truck 2").id;
    made.trucks.push(truck2);
    must(await unhookRpc(u.ownerA.db, A, must(await hookRpc(u.ownerA.db, A, truck2, held), "hook")), "unhook");
    must(await hookRpc(u.ownerA.db, A, truck, attached), "hook the attached trailer");
    made.assignments.push(
      must(await svc.from("equipment_assignments").insert({ organization_id: A, driver_id: driver, asset_type: "truck", truck_id: truck }).select("id").single(), "truck assignment").id,
    );
    const otherTruck = must(await svc.from("trucks").insert({ organization_id: B, unit_number: "QA0040B" }).select("id").single(), "truck B").id;
    made.trucks.push(otherTruck);
    made.trailers.push(must(await svc.from("trailers").insert({ organization_id: B, unit_number: "QA0040BT" }).select("id").single(), "trailer B").id);

    const views = ["fleet_board", "fleet_unattached_trailers", "fleet_assignment_history"];
    await check("an owner reads the board row with driver, trailer and safety note, the trailers not on a truck, and the history of room A only", async () => {
      const b = must(await u.ownerA.db.from("fleet_board").select("*").eq("organization_id", A).eq("id", truck).single(), "board row");
      if (b.driver_name !== "Quinn Fleet" || b.trailer_unit !== "QA0040T" || b.safety_notes !== "QA safety note" || !b.has_driver || !b.is_owner_operator) throw new Error(JSON.stringify(b));
      rows(await u.ownerA.db.from("fleet_board").select("id").eq("organization_id", A).eq("id", otherTruck), 0);
      const t = must(await u.ownerA.db.from("fleet_unattached_trailers").select("unit_number, driver_name").eq("organization_id", A).like("unit_number", "QA0040%").order("unit_number"), "unattached");
      if (JSON.stringify(t) !== JSON.stringify([{ unit_number: "QA0040H", driver_name: null }, { unit_number: "QA0040L", driver_name: null }])) throw new Error(JSON.stringify(t));
      // 0056: the history has the truck's driver period and one row per hook: the trailer is the unit,
      // the truck it was on is hooked_truck_unit, a hook has no driver, and an ended hook keeps its end.
      const h = must(await u.ownerA.db.from("fleet_assignment_history").select("unit_number, asset_type, truck_id, driver_name, hooked_truck_unit, ended_at").eq("organization_id", A).like("unit_number", "QA0040%").order("unit_number"), "history");
      const seen = h.map((r) => [r.unit_number, r.asset_type, r.truck_id === null, r.driver_name, r.hooked_truck_unit, r.ended_at === null]);
      const want = [
        ["QA0040", "truck", false, "Quinn Fleet", null, true],
        ["QA0040H", "trailer", true, null, "QA0040U", false],
        ["QA0040T", "trailer", true, null, "QA0040", true],
      ];
      if (JSON.stringify(seen) !== JSON.stringify(want)) throw new Error(JSON.stringify(h));
    });
    await check("room B's owner reads nothing of room A through any of the views", async () => {
      for (const v of views) rows(await u.ownerB.db.from(v).select("id").eq("organization_id", A), 0);
    });
    await check("anon reads nothing", async () => {
      for (const v of views) none(await anon.from(v).select("id"));
    });
    await check("a member with no rights, and a loads-only member, read none of the views", async () => {
      for (const access of [{}, { loads: "edit" }]) {
        await setMemberAAccess(ctx, access);
        for (const v of views) rows(await u.memberA.db.from(v).select("id").eq("organization_id", A), 0);
      }
    });
    await check("trucks view alone: the truck row without the driver's or trailer's columns; drivers view adds the driver's name", async () => {
      await setMemberAAccess(ctx, { trucks: "view" });
      const b = must(await u.memberA.db.from("fleet_board").select("driver_id, driver_name, trailer_unit").eq("organization_id", A).eq("id", truck).single(), "board row");
      if (b.driver_name !== null || b.driver_id !== null || b.trailer_unit !== null) throw new Error(JSON.stringify(b));
      // 0056: a trucks reader gets the hook periods of the room's trucks without the trailer's unit (trailers view).
      const kh = must(await u.memberA.db.from("fleet_assignment_history").select("unit_number, hooked_truck_unit").eq("organization_id", A).eq("asset_type", "trailer").like("hooked_truck_unit", "QA0040%").order("hooked_truck_unit"), "trucks reader history");
      if (JSON.stringify(kh) !== JSON.stringify([{ unit_number: null, hooked_truck_unit: "QA0040" }, { unit_number: null, hooked_truck_unit: "QA0040U" }])) throw new Error(JSON.stringify(kh));
      await setMemberAAccess(ctx, { trucks: "view", drivers: "view" });
      const d = must(await u.memberA.db.from("fleet_board").select("driver_name").eq("organization_id", A).eq("id", truck).single(), "board row");
      if (d.driver_name !== "Quinn Fleet") throw new Error(JSON.stringify(d));
    });
    await check("trailers view alone reads the trailers not on a truck but no board row; the views are read-only", async () => {
      await setMemberAAccess(ctx, { trailers: "view" });
      rows(await u.memberA.db.from("fleet_board").select("id").eq("organization_id", A), 0);
      // 0055: hooks are readable by trailers viewers, so the hooked trailer reads as on a truck: only H and L are not.
      rows(await u.memberA.db.from("fleet_unattached_trailers").select("id").eq("organization_id", A).like("unit_number", "QA0040%"), 2);
      // 0056: a trailers reader gets the hook periods with the trailer's unit; the truck's unit follows trucks view.
      const th = must(await u.memberA.db.from("fleet_assignment_history").select("unit_number, hooked_truck_id, hooked_truck_unit").eq("organization_id", A).like("unit_number", "QA0040%").order("unit_number"), "trailers reader history");
      if (JSON.stringify(th.map((r) => [r.unit_number, r.hooked_truck_id !== null, r.hooked_truck_unit])) !== JSON.stringify([["QA0040H", true, null], ["QA0040T", true, null]])) throw new Error(JSON.stringify(th));
      denied(await u.ownerA.db.from("fleet_board").update({ notes: "x" }).eq("id", truck), ["42501", "55000"]);
      denied(await u.ownerA.db.from("fleet_assignment_history").insert({ organization_id: A }), ["42501", "55000"]);
    });
  } finally {
    await setMemberAAccess(ctx, {});
    if (made.assignments.length) await svc.from("equipment_assignments").delete().in("id", made.assignments);
    if (made.trucks.length) await svc.from("truck_trailer_hooks").delete().in("truck_id", made.trucks);
    if (made.drivers.length) await svc.from("drivers").delete().in("id", made.drivers);
    if (made.trucks.length) await svc.from("trucks").delete().in("id", made.trucks);
    const trailers = made.trailers.filter(Boolean);
    if (trailers.length) await svc.from("trailers").delete().in("id", trailers);
  }
}

// Board layout (0045): fleet_board_layout is read by trucks viewers and written by trucks
// editors of its room; move_fleet_board_unit runs as the caller; fleet_board derives
// board_hidden from the hand choice or the status; user_table_prefs.settings is the user's own.
async function boardLayoutCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, count, none } = ctx.expect;
  const T = "fleet_board_layout";
  const made = [];
  const must = (r, what) => loadMust(r, what);
  try {
    const a1 = must(await svc.from("trucks").insert({ organization_id: A, unit_number: "QA0045A" }).select("id").single(), "truck").id;
    const a2 = must(await svc.from("trucks").insert({ organization_id: A, unit_number: "QA0045B", status: "inactive" }).select("id").single(), "inactive truck").id;
    const b1 = must(await svc.from("trucks").insert({ organization_id: B, unit_number: "QA0045C" }).select("id").single(), "truck B").id;
    made.push(a1, a2, b1);

    await check("an inactive truck is hidden by its status; a hand choice wins and is marked", async () => {
      const r = must(await u.ownerA.db.from("fleet_board").select("board_hidden, board_hidden_by_hand, board_position").eq("organization_id", A).eq("id", a2).single(), "row");
      if (r.board_hidden !== true || r.board_hidden_by_hand !== false || r.board_position !== null) throw new Error(JSON.stringify(r));
      must(await u.ownerA.db.from(T).insert({ organization_id: A, truck_id: a2, hidden: false }).select("id").single(), "show by hand");
      const h = must(await u.ownerA.db.from("fleet_board").select("board_hidden, board_hidden_by_hand").eq("organization_id", A).eq("id", a2).single(), "row");
      if (h.board_hidden !== false || h.board_hidden_by_hand !== true) throw new Error(JSON.stringify(h));
    });
    await check("a trucks viewer reads but cannot write; room B's owner, a loads-only member and anon read none and write none", async () => {
      await setMemberAAccess(ctx, { trucks: "view" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A).eq("truck_id", a2), 1);
      count(await u.memberA.db.from(T).update({ hidden: true }, { count: "exact" }).eq("truck_id", a2), 0);
      denied(await u.memberA.db.from(T).insert({ organization_id: A, truck_id: a1, hidden: true }));
      denied(await u.memberA.db.rpc("move_fleet_board_unit", { p_truck: a1, p_to: "top" }), ["42501"]);
      await setMemberAAccess(ctx, { loads: "edit" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
      rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0);
      denied(await u.ownerB.db.from(T).insert({ organization_id: A, truck_id: a1, hidden: true }));
      denied(await u.ownerB.db.rpc("move_fleet_board_unit", { p_truck: a1, p_to: "top" }), ["P0002"]);
      none(await anon.from(T).select("id"));
    });
    await check("a trucks editor moves a truck to the top; room, truck and stamps are not client columns; nobody deletes", async () => {
      await setMemberAAccess(ctx, { trucks: "edit" });
      must(await u.memberA.db.rpc("move_fleet_board_unit", { p_truck: a2, p_to: "top" }), "move");
      const first = must(await u.memberA.db.from("fleet_board").select("id").eq("organization_id", A).order("board_position", { ascending: true, nullsFirst: false }).limit(1).single(), "first");
      if (first.id !== a2) throw new Error(JSON.stringify(first));
      rows(await svc.from(T).select("id").eq("organization_id", B), 0);
      denied(await u.memberA.db.from(T).update({ organization_id: B }).eq("truck_id", a2));
      denied(await u.memberA.db.from(T).update({ truck_id: a1 }).eq("truck_id", a2));
      denied(await u.memberA.db.from(T).delete().eq("truck_id", a2));
      denied(await u.memberA.db.rpc("move_fleet_board_unit", { p_truck: a2, p_to: "sideways" }), ["22023"]);
    });
    await check("a truck of room B cannot be named in room A's layout (23503)", async () => {
      denied(await u.ownerA.db.from(T).insert({ organization_id: A, truck_id: b1, hidden: true }), ["23503", "42501"]);
    });
    await check("user_table_prefs.settings: the user writes their own settings", async () => {
      const where = { user_id: u.ownerA.id, organization_id: A, table_key: "qa-0045" };
      must(await u.ownerA.db.from("user_table_prefs").insert({ ...where, columns: [], settings: { pageSize: 100 } }).select("id").single(), "prefs");
      count(await u.ownerA.db.from("user_table_prefs").update({ settings: { pageSize: 150 } }, { count: "exact" }).match(where), 1);
      denied(await u.ownerA.db.from("user_table_prefs").insert({ ...where, table_key: "qa-0045b", columns: [], settings: [] }), ["23514"]);
    });
  } finally {
    await setMemberAAccess(ctx, {});
    await svc.from("user_table_prefs").delete().like("table_key", "qa-0045%");
    if (made.length) await svc.from(T).delete().in("truck_id", made);
    await svc.from(T).delete().eq("organization_id", A);
    if (made.length) await svc.from("trucks").delete().in("id", made);
  }
}

// Fleet tags (0053): truck_tags and truck_tag_links are read by trucks viewers and written by
// trucks editors of their room, never deleted; fleet_board carries the live tags; place_fleet_board_unit
// takes the room's board lock, so two people dropping trucks at once land in turn.
async function truckTagsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, count, none } = ctx.expect;
  const made = [];
  const must = (r, what) => loadMust(r, what);
  const board = async (db) =>
    must(await db.from("fleet_board").select("id, board_position, board_hidden").eq("organization_id", A).eq("board_hidden", false).order("board_position", { ascending: true, nullsFirst: false }).order("unit_number").order("id"), "board");
  try {
    for (const n of ["A", "B", "C", "D", "E"]) made.push(must(await svc.from("trucks").insert({ organization_id: A, unit_number: `QA0053${n}` }).select("id").single(), "truck").id);
    const hiddenTruck = must(await svc.from("trucks").insert({ organization_id: A, unit_number: "QA0053H", status: "inactive" }).select("id").single(), "inactive truck").id;
    const b1 = must(await svc.from("trucks").insert({ organization_id: B, unit_number: "QA0053B" }).select("id").single(), "truck B").id;
    made.push(hiddenTruck, b1);
    const [t1, t2, t3, t4] = made;
    let tagA;

    await check("truck_tags: an owner creates a tag; a live name is unique whatever its case; an archived one frees it", async () => {
      tagA = must(await u.ownerA.db.from("truck_tags").insert({ organization_id: A, name: "QA team", color: "blue" }).select("id").single(), "tag").id;
      denied(await u.ownerA.db.from("truck_tags").insert({ organization_id: A, name: "qa TEAM", color: "red" }), ["23505"]);
      const old = must(await u.ownerA.db.from("truck_tags").insert({ organization_id: A, name: "QA old", color: "gray" }).select("id").single(), "old tag").id;
      count(await u.ownerA.db.from("truck_tags").update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", old), 1);
      must(await u.ownerA.db.from("truck_tags").insert({ organization_id: A, name: "QA OLD", color: "violet" }).select("id").single(), "name again");
    });
    await check("truck_tags: a colour off the palette, a 25-character name or a padded name is refused (23514)", async () => {
      denied(await u.ownerA.db.from("truck_tags").insert({ organization_id: A, name: "QA bad", color: "#ff0000" }), ["23514"]);
      denied(await u.ownerA.db.from("truck_tags").insert({ organization_id: A, name: "Q".repeat(25), color: "blue" }), ["23514"]);
      denied(await u.ownerA.db.from("truck_tags").insert({ organization_id: A, name: " QA pad", color: "blue" }), ["23514"]);
    });
    await check("truck_tags: a trucks viewer reads and cannot write; room B's owner, a loads-only member and anon read none and write none; nobody deletes", async () => {
      await setMemberAAccess(ctx, { trucks: "view" });
      rows(await u.memberA.db.from("truck_tags").select("id").eq("organization_id", A).eq("id", tagA), 1);
      denied(await u.memberA.db.from("truck_tags").insert({ organization_id: A, name: "QA viewer", color: "blue" }));
      count(await u.memberA.db.from("truck_tags").update({ name: "QA renamed" }, { count: "exact" }).eq("id", tagA), 0);
      denied(await u.memberA.db.from("truck_tag_links").insert({ organization_id: A, truck_id: t1, tag_id: tagA }));
      await setMemberAAccess(ctx, { loads: "edit" });
      rows(await u.memberA.db.from("truck_tags").select("id").eq("organization_id", A), 0);
      rows(await u.ownerB.db.from("truck_tags").select("id").eq("organization_id", A), 0);
      rows(await u.ownerB.db.from("truck_tag_links").select("id").eq("organization_id", A), 0);
      denied(await u.ownerB.db.from("truck_tags").insert({ organization_id: A, name: "QA intruder", color: "blue" }));
      none(await anon.from("truck_tags").select("id"));
      denied(await u.ownerA.db.from("truck_tags").delete().eq("id", tagA));
      denied(await u.ownerA.db.from("truck_tags").update({ organization_id: B }).eq("id", tagA));
    });
    await check("truck_tag_links: an owner tags a truck; the board shows the live tag only; another room's tag or truck cannot be linked (23503)", async () => {
      const link = must(await u.ownerA.db.from("truck_tag_links").insert({ organization_id: A, truck_id: t1, tag_id: tagA }).select("id").single(), "link").id;
      const r = must(await u.ownerA.db.from("fleet_board").select("tag_ids, tags").eq("organization_id", A).eq("id", t1).single(), "row");
      if (JSON.stringify(r.tag_ids) !== JSON.stringify([tagA]) || r.tags[0]?.name !== "QA team" || r.tags[0]?.color !== "blue") throw new Error(JSON.stringify(r));
      const tagB = must(await u.ownerB.db.from("truck_tags").insert({ organization_id: B, name: "QA B", color: "teal" }).select("id").single(), "tag B").id;
      denied(await u.ownerB.db.from("truck_tag_links").insert({ organization_id: B, truck_id: t1, tag_id: tagB }), ["23503", "42501"]);
      denied(await u.ownerA.db.from("truck_tag_links").insert({ organization_id: A, truck_id: t1, tag_id: tagB }), ["23503", "42501"]);
      denied(await u.ownerA.db.from("truck_tag_links").insert({ organization_id: A, truck_id: b1, tag_id: tagA }), ["23503", "42501"]);
      denied(await u.ownerA.db.from("truck_tag_links").delete().eq("id", link));
      count(await u.ownerA.db.from("truck_tag_links").update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", link), 1);
      const gone = must(await u.ownerA.db.from("fleet_board").select("tag_ids, tags").eq("organization_id", A).eq("id", t1).single(), "row");
      if (gone.tag_ids.length !== 0 || gone.tags.length !== 0) throw new Error(JSON.stringify(gone));
      count(await u.ownerA.db.from("truck_tag_links").update({ archived_at: null }, { count: "exact" }).eq("id", link), 1);
      count(await u.ownerA.db.from("truck_tags").update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", tagA), 1);
      const archived = must(await u.ownerA.db.from("fleet_board").select("tag_ids").eq("organization_id", A).eq("id", t1).single(), "row");
      if (archived.tag_ids.length !== 0) throw new Error(JSON.stringify(archived));
    });
    await check("place_fleet_board_unit: a trucks editor drops a truck after another; a hidden truck or target is 22023; room B's truck is P0002; a viewer is refused", async () => {
      await setMemberAAccess(ctx, { trucks: "edit" });
      must(await u.memberA.db.rpc("place_fleet_board_unit", { p_truck: t3, p_target: t1, p_after: true }), "place");
      const ids = (await board(u.memberA.db)).map((r) => r.id);
      if (ids[ids.indexOf(t1) + 1] !== t3) throw new Error(`t3 is not after t1: ${ids.indexOf(t1)} ${ids.indexOf(t3)}`);
      denied(await u.memberA.db.rpc("place_fleet_board_unit", { p_truck: t2, p_target: hiddenTruck, p_after: false }), ["22023"]);
      denied(await u.memberA.db.rpc("place_fleet_board_unit", { p_truck: hiddenTruck, p_target: t2, p_after: false }), ["22023"]);
      denied(await u.memberA.db.rpc("place_fleet_board_unit", { p_truck: t2, p_target: b1, p_after: false }), ["P0002"]);
      denied(await u.ownerB.db.rpc("place_fleet_board_unit", { p_truck: t2, p_target: t1, p_after: false }), ["P0002"]);
      await setMemberAAccess(ctx, { trucks: "view" });
      denied(await u.memberA.db.rpc("place_fleet_board_unit", { p_truck: t2, p_target: t1, p_after: false }), ["42501"]);
    });
    await check("place_fleet_board_unit: two editors dropping at once, 10 rounds — both drops land; the order stays a permutation of the visible trucks", async () => {
      await setMemberAAccess(ctx, { trucks: "edit" });
      for (let round = 0; round < 10; round++) {
        const [x, after1, y, after2] = round % 2 ? [t1, t2, t3, t4] : [t4, t3, t2, t1];
        const [r1, r2] = await Promise.all([
          u.ownerA.db.rpc("place_fleet_board_unit", { p_truck: x, p_target: after1, p_after: true }),
          u.memberA.db.rpc("place_fleet_board_unit", { p_truck: y, p_target: after2, p_after: true }),
        ]);
        must(r1, "drop 1");
        must(r2, "drop 2");
        const order = await board(u.ownerA.db);
        const pos = order.map((r) => r.board_position);
        if (pos.some((p) => p === null) || new Set(pos).size !== pos.length) throw new Error(`round ${round}: positions ${JSON.stringify(pos)}`);
        const ids = order.map((r) => r.id);
        if (ids[ids.indexOf(after1) + 1] !== x || ids[ids.indexOf(after2) + 1] !== y) throw new Error(`round ${round}: a drop was lost`);
      }
    });
  } finally {
    await setMemberAAccess(ctx, {});
    if (made.length) await svc.from("truck_tag_links").delete().in("truck_id", made);
    await svc.from("truck_tags").delete().in("organization_id", [A, B]).like("name", "QA%");
    await svc.from("fleet_board_layout").delete().eq("organization_id", A);
    if (made.length) await svc.from("trucks").delete().in("id", made);
  }
}

// Fleet lists order (0045): fleet_list_entries is read like fleet_options (trucks or trailers
// viewers, admins) and written by room admins only; only a preset is hidden.
async function fleetListEntriesCase(ctx) {
  const { svc, anon, A, u, check } = ctx;
  const { denied, rows, count, none } = ctx.expect;
  const T = "fleet_list_entries";
  try {
    await check("a room admin writes the order and hides a preset; a room's own name cannot be hidden (23514)", async () => {
      loadMust(await u.adminA.db.from(T).insert({ organization_id: A, kind: "trailer_type", entry: "dry_van", position: 10, hidden: true }).select("id").single(), "preset");
      loadMust(await u.adminA.db.from(T).insert({ organization_id: A, kind: "trailer_type", entry: "option:00000000-0000-4000-8000-000000000045", position: 20 }).select("id").single(), "own");
      denied(await u.adminA.db.from(T).insert({ organization_id: A, kind: "ownership", entry: "option:00000000-0000-4000-8000-000000000046", position: 10, hidden: true }), ["23514"]);
      denied(await u.adminA.db.from(T).insert({ organization_id: A, kind: "trailer_type", entry: "dry_van", position: 30 }), ["23505"]);
    });
    await check("trucks or trailers viewers read; a trucks editor, room B's owner and the viewer cannot write; anon reads none", async () => {
      await setMemberAAccess(ctx, { trailers: "view" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 2);
      await setMemberAAccess(ctx, { loads: "edit" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
      await setMemberAAccess(ctx, { trucks: "edit", trailers: "edit" });
      count(await u.memberA.db.from(T).update({ position: 99 }, { count: "exact" }).eq("organization_id", A), 0);
      denied(await u.memberA.db.from(T).insert({ organization_id: A, kind: "ownership", entry: "company", position: 10 }));
      denied(await u.ownerB.db.from(T).insert({ organization_id: A, kind: "ownership", entry: "company", position: 10 }));
      rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0);
      none(await anon.from(T).select("id"));
    });
    await check("the admin reorders; kind, entry and room are not client columns; nobody deletes", async () => {
      count(await u.adminA.db.from(T).update({ position: 5 }, { count: "exact" }).eq("organization_id", A).eq("entry", "dry_van"), 1);
      denied(await u.adminA.db.from(T).update({ entry: "reefer" }).eq("organization_id", A).eq("entry", "dry_van"));
      denied(await u.adminA.db.from(T).update({ kind: "ownership" }).eq("organization_id", A).eq("entry", "dry_van"));
      denied(await u.adminA.db.from(T).delete().eq("organization_id", A));
    });
  } finally {
    await setMemberAAccess(ctx, {});
    await svc.from(T).delete().eq("organization_id", A);
  }
}

// Truck seats (0042): a truck holds a primary and a co seat; one open row per seat; a co seat
// needs an open primary seat; a trailer row is always primary; fleet_board keeps one row per
// team truck and names both drivers.
async function truckSeatsCase(ctx) {
  const { svc, A, u, check } = ctx;
  const { denied } = ctx.expect;
  const made = { trucks: [], trailers: [], drivers: [] };
  const must = (r, what) => loadMust(r, what);
  const seatRpc = (driver, truck, seat, takeOver = false) =>
    u.ownerA.db.rpc("assign_equipment", { p_organization_id: A, p_driver_id: driver, p_asset_type: "truck", p_asset_id: truck, p_take_over: takeOver, p_seat: seat });
  try {
    const truck = must(await svc.from("trucks").insert({ organization_id: A, unit_number: "QA0042" }).select("id").single(), "truck").id;
    const solo = must(await svc.from("trucks").insert({ organization_id: A, unit_number: "QA0042S" }).select("id").single(), "solo truck").id;
    made.trucks.push(truck, solo);
    const trailer = must(await svc.from("trailers").insert({ organization_id: A, unit_number: "QA0042T" }).select("id").single(), "trailer").id;
    made.trailers.push(trailer);
    const lead = must(await svc.from("drivers").insert({ organization_id: A, driver_number: "QA0042A", first_name: "Avery", last_name: "Lead" }).select("id").single(), "lead").id;
    const co = must(await svc.from("drivers").insert({ organization_id: A, driver_number: "QA0042B", first_name: "Blair", last_name: "Second" }).select("id").single(), "co").id;
    const third = must(await svc.from("drivers").insert({ organization_id: A, driver_number: "QA0042C", first_name: "Casey", last_name: "Third" }).select("id").single(), "third").id;
    made.drivers.push(lead, co, third);

    await check("a co seat on a truck with no open primary seat is refused with seat_primary_required", async () => {
      const r = await seatRpc(co, solo, "co");
      if (!r.error || r.error.message !== "seat_primary_required") throw new Error(JSON.stringify(r));
    });
    await check("primary and co seats on one truck both open; fleet_board shows one row with both names", async () => {
      must(await seatRpc(lead, truck, "primary"), "primary seat");
      must(await seatRpc(co, truck, "co"), "co seat");
      const open = must(await svc.from("equipment_assignments").select("driver_id, seat").eq("truck_id", truck).is("ended_at", null).order("seat"), "open rows");
      if (JSON.stringify(open) !== JSON.stringify([{ driver_id: co, seat: "co" }, { driver_id: lead, seat: "primary" }])) throw new Error(JSON.stringify(open));
      const b = must(await u.ownerA.db.from("fleet_board").select("driver_name, co_driver_name").eq("organization_id", A).eq("id", truck), "board");
      if (JSON.stringify(b) !== JSON.stringify([{ driver_name: "Avery Lead", co_driver_name: "Blair Second" }])) throw new Error(JSON.stringify(b));
      const h = must(await u.ownerA.db.from("fleet_assignment_history").select("seat").eq("organization_id", A).eq("truck_id", truck).order("seat"), "history");
      if (h.map((x) => x.seat).join() !== "co,primary") throw new Error(JSON.stringify(h));
    });
    await check("a second open primary row on the same truck is refused; the primary seat taken without take-over is asset_taken", async () => {
      denied(await svc.from("equipment_assignments").insert({ organization_id: A, driver_id: third, asset_type: "truck", truck_id: truck, seat: "primary" }), ["23505", "23P01"]);
      const r = await seatRpc(third, truck, "primary");
      if (!r.error || r.error.message !== "asset_taken") throw new Error(JSON.stringify(r));
    });
    await check("a trailer row in the co seat is refused (23514); the function refuses every trailer (22023 trailer_hooks_to_truck, 0054)", async () => {
      denied(await svc.from("equipment_assignments").insert({ organization_id: A, driver_id: third, asset_type: "trailer", trailer_id: trailer, seat: "co" }), ["23514"]);
      const r = await u.ownerA.db.rpc("assign_equipment", { p_organization_id: A, p_driver_id: third, p_asset_type: "trailer", p_asset_id: trailer, p_seat: "co" });
      if (!r.error || r.error.code !== "22023" || r.error.message !== "trailer_hooks_to_truck") throw new Error(JSON.stringify(r));
    });
    await check("the seat of an open row cannot be changed by a client", async () => {
      const row = must(await svc.from("equipment_assignments").select("id").eq("truck_id", truck).eq("seat", "co").is("ended_at", null).single(), "co row");
      denied(await u.ownerA.db.from("equipment_assignments").update({ seat: "primary" }).eq("id", row.id), ["42501"]);
    });
  } finally {
    if (made.drivers.length) await svc.from("equipment_assignments").delete().in("driver_id", made.drivers);
    if (made.drivers.length) await svc.from("drivers").delete().in("id", made.drivers);
    if (made.trucks.length) await svc.from("trucks").delete().in("id", made.trucks);
    if (made.trailers.length) await svc.from("trailers").delete().in("id", made.trailers);
  }
}

// Zones (0041): places.zone_kind and trailers.home_place_id. The zone kind follows the places
// rights; a zone needs coordinates; a home yard is a live yard of the trailer's room, checked
// only when set or changed (the trigger reads places under the writer's RLS, so a writer without
// places view cannot set one); fleet_unattached_trailers shows the yard's name only to a reader
// who can see places.
async function zonesCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, none, count } = ctx.expect;
  const made = { places: [], trailers: [] };
  const must = (r, what) => loadMust(r, what);
  const placeBase = { address_line1: "1200 W Fulton St", city: "Chicago", state: "IL", timezone: "America/Chicago" };
  const geo = { lat: 41.8781, lng: -87.6298 };
  const refusedYard = (res) => {
    denied(res, ["23514"]);
    if (!String(res.error.message).includes("home_yard_invalid")) throw new Error(`expected home_yard_invalid, got ${res.error.message}`);
  };
  try {
    const yard = must(await svc.from("places").insert({ ...placeBase, ...geo, organization_id: A, name: "QA0041 yard", zone_kind: "yard" }).select("id").single(), "yard").id;
    const shop = must(await svc.from("places").insert({ ...placeBase, ...geo, organization_id: A, name: "QA0041 shop", zone_kind: "shop" }).select("id").single(), "shop").id;
    const archived = must(await svc.from("places").insert({ ...placeBase, ...geo, organization_id: A, name: "QA0041 old yard", zone_kind: "yard", archived_at: new Date().toISOString() }).select("id").single(), "archived yard").id;
    const otherYard = must(await svc.from("places").insert({ ...placeBase, ...geo, organization_id: B, name: "QA0041 yard B", zone_kind: "yard" }).select("id").single(), "yard B").id;
    made.places.push(yard, shop, archived, otherYard);
    const trailer = must(await svc.from("trailers").insert({ organization_id: A, unit_number: "QA0041T" }).select("id").single(), "trailer").id;
    made.trailers.push(trailer);
    const setHome = (db, id) => db.from("trailers").update({ home_place_id: id }).eq("id", trailer);

    await check("owner A inserts a place with zone_kind yard and coordinates, and changes its zone_kind", async () => {
      const r = await u.ownerA.db.from("places").insert({ ...placeBase, ...geo, organization_id: A, name: "QA0041 owner yard", zone_kind: "yard" }).select("id, zone_kind").single();
      ok(r);
      made.places.push(r.data.id);
      if (r.data.zone_kind !== "yard") throw new Error(JSON.stringify(r.data));
      count(await u.ownerA.db.from("places").update({ zone_kind: "restricted" }, { count: "exact" }).eq("id", r.data.id), 1);
      const back = must(await svc.from("places").select("zone_kind").eq("id", r.data.id).single(), "read back");
      if (back.zone_kind !== "restricted") throw new Error(back.zone_kind);
    });
    await check("viewer A (places view) cannot change zone_kind; the row is unchanged", async () => {
      const r = await u.viewerA.db.from("places").update({ zone_kind: "restricted" }, { count: "exact" }).eq("id", yard);
      if (r.error) denied(r); else count(r, 0);
      const back = must(await svc.from("places").select("zone_kind").eq("id", yard).single(), "read back");
      if (back.zone_kind !== "yard") throw new Error(back.zone_kind);
    });
    await check("a zone without coordinates is refused (23514)", async () =>
      denied(await u.ownerA.db.from("places").insert({ ...placeBase, organization_id: A, name: "QA0041 no coords", zone_kind: "yard" }), ["23514"]));
    await check("an unknown zone kind is refused (23514)", async () =>
      denied(await u.ownerA.db.from("places").insert({ ...placeBase, ...geo, organization_id: A, name: "QA0041 odd kind", zone_kind: "garage" }), ["23514"]));

    await check("owner A sets a live yard of room A as the trailer's home yard", async () =>
      count(await u.ownerA.db.from("trailers").update({ home_place_id: yard }, { count: "exact" }).eq("id", trailer), 1));
    await check("another room's place as home yard is refused (23514)", async () => refusedYard(await setHome(u.ownerA.db, otherYard)));
    await check("a platform admin cannot set another room's yard on a room A trailer either (23514, not the foreign key)", async () =>
      refusedYard(await setHome(u.platform.db, otherYard)));
    await check("a shop as home yard is refused (23514)", async () => refusedYard(await setHome(u.ownerA.db, shop)));
    await check("an archived yard as home yard is refused (23514)", async () => refusedYard(await setHome(u.ownerA.db, archived)));
    await check("a home yard can be cleared with null", async () => {
      count(await u.ownerA.db.from("trailers").update({ home_place_id: null }, { count: "exact" }).eq("id", trailer), 1);
      count(await u.ownerA.db.from("trailers").update({ home_place_id: yard }, { count: "exact" }).eq("id", trailer), 1);
    });
    await check("owner A inserts a trailer with a live yard as home yard; a shop is refused", async () => {
      const okIns = await u.ownerA.db.from("trailers").insert({ organization_id: A, unit_number: "QA0041I", home_place_id: yard }).select("id").single();
      if (okIns.data) made.trailers.push(okIns.data.id);
      ok(okIns);
      const bad = await u.ownerA.db.from("trailers").insert({ organization_id: A, unit_number: "QA0041J", home_place_id: shop }).select("id");
      if (bad.data?.length) made.trailers.push(...bad.data.map((r) => r.id));
      refusedYard(bad);
    });
    await check("a yard turned into a shop stays on the trailer and a notes update still succeeds", async () => {
      must(await svc.from("places").update({ zone_kind: "shop" }).eq("id", yard).select("id").single(), "turn into shop");
      count(await u.ownerA.db.from("trailers").update({ notes: "QA0041 note" }, { count: "exact" }).eq("id", trailer), 1);
      const t = must(await svc.from("trailers").select("home_place_id").eq("id", trailer).single(), "read trailer");
      if (t.home_place_id !== yard) throw new Error(JSON.stringify(t));
      // The form writes home_place_id again with the unchanged value; that must not fire the check.
      count(await u.ownerA.db.from("trailers").update({ home_place_id: yard, notes: "QA0041 resave" }, { count: "exact" }).eq("id", trailer), 1);
      must(await svc.from("places").update({ zone_kind: "yard" }).eq("id", yard).select("id").single(), "turn back into yard");
    });
    await check("an archived former yard stays on the trailer and the form's write of the same value still succeeds", async () => {
      must(await svc.from("places").update({ archived_at: new Date().toISOString() }).eq("id", yard).select("id").single(), "archive yard");
      count(await u.ownerA.db.from("trailers").update({ home_place_id: yard, notes: "QA0041 resave 2" }, { count: "exact" }).eq("id", trailer), 1);
      must(await svc.from("places").update({ archived_at: null }).eq("id", yard).select("id").single(), "restore yard");
    });
    await check("a member with trailers edit but no places view cannot set a yard (23514)", async () => {
      await setMemberAAccess(ctx, { trailers: "edit" });
      const memberYard = must(await svc.from("places").insert({ ...placeBase, ...geo, organization_id: A, name: "QA0041 member yard", zone_kind: "yard" }).select("id").single(), "member yard").id;
      made.places.push(memberYard);
      const other = must(await svc.from("trailers").insert({ organization_id: A, unit_number: "QA0041M" }).select("id").single(), "second trailer").id;
      made.trailers.push(other);
      refusedYard(await u.memberA.db.from("trailers").update({ home_place_id: memberYard }).eq("id", other));
    });

    await check("fleet_unattached_trailers gives owner A the home_place_id and home_yard_name", async () => {
      const r = must(await u.ownerA.db.from("fleet_unattached_trailers").select("home_place_id, home_yard_name").eq("organization_id", A).eq("id", trailer).single(), "view row");
      if (r.home_place_id !== yard || r.home_yard_name !== "QA0041 yard") throw new Error(JSON.stringify(r));
    });
    await check("room B's owner and anon read nothing of room A in fleet_unattached_trailers", async () => {
      rows(await u.ownerB.db.from("fleet_unattached_trailers").select("id").eq("organization_id", A), 0);
      none(await anon.from("fleet_unattached_trailers").select("id"));
    });
    await check("a member with trailers view only sees home_place_id but a null home_yard_name", async () => {
      await setMemberAAccess(ctx, { trailers: "view" });
      const r = must(await u.memberA.db.from("fleet_unattached_trailers").select("home_place_id, home_yard_name").eq("organization_id", A).eq("id", trailer).single(), "view row");
      if (r.home_place_id !== yard || r.home_yard_name !== null) throw new Error(JSON.stringify(r));
    });
  } finally {
    const trailers = made.trailers.filter(Boolean);
    if (trailers.length) await svc.from("trailers").delete().in("id", trailers);
    if (made.places.length) await svc.from("places").delete().in("id", made.places);
    await setMemberAAccess(ctx, {});
  }
}

async function invoiceFunctionsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none } = ctx.expect;
  const owner = u.ownerA.db;
  const today = accToday();

  let invoiceId;
  let loadId;
  await check("invoice_create: the invoice of a delivered load in ready_to_bill; the load is billed and its event names the invoice", async () => {
    loadId = await accDelivered(ctx);
    const l = await ltRow(ctx, loadId);
    invoiceId = ltOk(await accCreate(ctx, owner, A, loadId), "invoice_create");
    const inv = await accInvoice(ctx, invoiceId);
    const customer = loadMust(await svc.from("customers").select("name, payment_terms_days").eq("id", l.customer_id).single(), "customer");
    if (inv.invoice_number !== `INV-${l.load_number}` || inv.sequence !== 1 || inv.status !== "issued" || inv.total_cents !== 280050 || inv.issued_on !== today
        || inv.payment_terms_days !== customer.payment_terms_days || inv.customer_name !== customer.name || inv.load_number !== l.load_number
        || inv.pickup_city !== "Peoria" || inv.delivery_city !== "Omaha" || inv.created_by !== u.ownerA.id) throw new Error(JSON.stringify(inv));
    const lines = loadMust(await svc.from("invoice_lines").select("sequence, kind, description, amount_cents").eq("invoice_id", invoiceId).order("sequence"), "lines");
    if (JSON.stringify(lines) !== JSON.stringify([{ sequence: 1, kind: "linehaul", description: "Flat rate", amount_cents: 250000 }, { sequence: 2, kind: "fuel_surcharge", description: null, amount_cents: 30050 }])) throw new Error(JSON.stringify(lines));
    const after = await ltRow(ctx, loadId);
    if (after.billing_status !== "billed") throw new Error(after.billing_status);
    const e = (await ltEvents(ctx, loadId)).at(-1);
    if (e.field !== "billing_status" || e.from_status !== "ready_to_bill" || e.to_status !== "billed" || e.note !== `Invoice INV-${l.load_number}` || e.actor_id !== u.ownerA.id) throw new Error(JSON.stringify(e));
  });

  await check("invoice_create copies the room's name, carrier details, Remit to and footer; editing the settings later leaves the invoice (and invoice_list) as issued", async () => {
    const S = "accounting_settings";
    const before = loadMust(await svc.from(S).select("id, carrier_details, remit_to, invoice_footer").eq("organization_id", A).maybeSingle(), "settings of A");
    const issuedWith = { carrier_details: "QA Carrier LLC\nMC 000000", remit_to: "QA Factor LLC\nPO Box 1", invoice_footer: "QA notice of assignment" };
    if (before) loadMust(await svc.from(S).update(issuedWith).eq("id", before.id).select("id").single(), "set settings");
    else loadMust(await svc.from(S).insert({ organization_id: A, ...issuedWith }).select("id").single(), "insert settings");
    try {
      const id = await accDelivered(ctx);
      const inv = ltOk(await accCreate(ctx, owner, A, id), "create with settings");
      const room = loadMust(await svc.from("organizations").select("name").eq("id", A).single(), "room A");
      const want = JSON.stringify({ carrier_name: room.name, ...issuedWith });
      const got = (r) => JSON.stringify({ carrier_name: r.carrier_name, carrier_details: r.carrier_details, remit_to: r.remit_to, invoice_footer: r.invoice_footer });
      if (got(await accInvoice(ctx, inv)) !== want) throw new Error(got(await accInvoice(ctx, inv)));
      loadMust(await svc.from(S).update({ carrier_details: null, remit_to: "Changed later", invoice_footer: "Changed later" }).eq("organization_id", A).select("id").single(), "change settings");
      if (got(await accInvoice(ctx, inv)) !== want) throw new Error(`changed with the settings: ${got(await accInvoice(ctx, inv))}`);
      const [listed] = loadMust(await owner.from("invoice_list").select("carrier_name, carrier_details, remit_to, invoice_footer").eq("organization_id", A).eq("id", inv), "invoice_list");
      if (got(listed) !== want) throw new Error(`invoice_list ${got(listed)}`);
      // The client cannot pass or change them: no parameter, no column right.
      denied(await owner.from("invoices").update({ remit_to: "Forged" }).eq("id", inv));
      const forged = await owner.rpc("invoice_create", { p_org: A, p_load_id: id, p_expected_updated_at: (await ltRow(ctx, id)).updated_at, p_remit_to: "Forged" });
      if (!forged.error) throw new Error("invoice_create took a printed line from the caller");
    } finally {
      if (before) loadMust(await svc.from(S).update({ carrier_details: before.carrier_details, remit_to: before.remit_to, invoice_footer: before.invoice_footer }).eq("id", before.id).select("id").single(), "restore settings");
      else loadMust(await svc.from(S).delete().eq("organization_id", A).select("id").single(), "remove settings");
    }
  });

  await check("billed and paid are the invoice's: set_load_billing_status from billed → invoice_required; the money is locked (charges_locked)", async () => {
    ltRefused(await ltBilling(ctx, loadId, "ready_to_bill", "Reset", owner), "invoice_required");
    ltRefused(await ltBilling(ctx, loadId, "paid", null, owner), "invoice_required");
    const [c] = await ltCharges(ctx, loadId);
    ltRefused(await owner.from("load_charges").update({ amount_cents: 1 }).eq("id", c.id), "charges_locked");
  });

  await check("room B's owner, a member without rights and anon: not_found on every function in room A; nothing changes", async () => {
    ltRefused(await accCreate(ctx, u.ownerB.db, A, loadId), "not_found");
    ltRefused(await accPay(ctx, u.ownerB.db, A, invoiceId), "not_found");
    ltRefused(await accVoid(ctx, u.ownerB.db, A, invoiceId), "not_found");
    ltRefused(await accPay(ctx, u.memberA.db, A, invoiceId), "not_found");
    ltRefused(await accPay(ctx, u.ownerB.db, B, invoiceId), "not_found");
    denied(await accPay(ctx, anon, A, invoiceId));
    if ((await accInvoice(ctx, invoiceId)).status !== "issued") throw new Error("the invoice changed");
  });

  await check("accounting view (the viewer) reads invoices but every function is forbidden; nobody writes invoices or lines directly", async () => {
    rows(await u.viewerA.db.from("invoices").select("id").eq("organization_id", A).eq("id", invoiceId), 1);
    ltRefused(await accPay(ctx, u.viewerA.db, A, invoiceId), "forbidden");
    ltRefused(await accVoid(ctx, u.viewerA.db, A, invoiceId), "forbidden");
    const ready = await accDelivered(ctx);
    ltRefused(await accCreate(ctx, u.viewerA.db, A, ready), "forbidden");
    const inv = await accInvoice(ctx, invoiceId);
    for (const db of [owner, u.viewerA.db, u.ownerB.db, u.platform.db]) {
      denied(await db.from("invoices").insert({ ...inv, id: undefined, sequence: 9, invoice_number: `${inv.invoice_number}-9`, status: "void", voided_at: new Date().toISOString(), void_reason: "x" }));
      denied(await db.from("invoices").update({ total_cents: 1 }).eq("id", invoiceId));
      denied(await db.from("invoices").delete().eq("id", invoiceId));
      denied(await db.from("invoice_lines").insert({ organization_id: A, invoice_id: invoiceId, sequence: 9, kind: "misc", amount_cents: 1 }));
      denied(await db.from("invoice_lines").update({ amount_cents: 1 }).eq("invoice_id", invoiceId));
      denied(await db.from("invoice_lines").delete().eq("invoice_id", invoiceId));
    }
    none(await anon.from("invoices").select("id"));
    none(await anon.from("invoice_lines").select("id"));
    if ((await accInvoice(ctx, invoiceId)).total_cents !== 280050) throw new Error("the total changed");
  });

  await check("invoice_create refusals: stale_record, not_delivered, not_ready_to_bill, issue_date_invalid (tomorrow, before delivery), no_charges, invoice_exists", async () => {
    const open = await ltNew(ctx, { charges: [{ id: null, kind: "linehaul", amount_cents: 1000, description: null }] });
    ltRefused(await accCreate(ctx, owner, A, open), "not_delivered");
    const notReady = await accDelivered(ctx, { ready: false });
    ltRefused(await accCreate(ctx, owner, A, notReady), "not_ready_to_bill");
    const ready = await accDelivered(ctx);
    ltRefused(await owner.rpc("invoice_create", { p_org: A, p_load_id: ready, p_expected_updated_at: "2001-01-01T00:00:00Z" }), "stale_record");
    ltRefused(await accCreate(ctx, owner, A, ready, { p_issued_on: accToday("America/Chicago", 1) }), "issue_date_invalid");
    ltRefused(await accCreate(ctx, owner, A, ready, { p_issued_on: accToday("America/Chicago", -1) }), "issue_date_invalid");
    const empty = await accDelivered(ctx, { charges: [] });
    ltRefused(await accCreate(ctx, owner, A, empty), "no_charges");
    const zero = await accDelivered(ctx, { charges: [{ id: null, kind: "misc", amount_cents: 0, description: null }] });
    ltRefused(await accCreate(ctx, owner, A, zero), "no_charges");
    // A live invoice and ready_to_bill at once only the service key can build.
    loadMust(await svc.from("loads").update({ billing_status: "ready_to_bill" }).eq("id", loadId).select("id").single(), "force ready");
    try {
      ltRefused(await accCreate(ctx, owner, A, loadId), "invoice_exists");
    } finally {
      loadMust(await svc.from("loads").update({ billing_status: "billed" }).eq("id", loadId).select("id").single(), "back to billed");
    }
    for (const id of [open, notReady, ready, empty, zero]) if ((await ltRow(ctx, id)).billing_status === "billed") throw new Error("a refused load was billed");
  });

  await check("invoice_mark_paid refusals: stale_record, paid_date_invalid (tomorrow, before the invoice date), amount_mismatch, invalid_choice, invalid_input", async () => {
    const inv = await accInvoice(ctx, invoiceId);
    ltRefused(await owner.rpc("invoice_mark_paid", { p_org: A, p_invoice_id: invoiceId, p_expected_updated_at: "2001-01-01T00:00:00Z", p_paid_on: today, p_amount_cents: inv.total_cents, p_method: "ach" }), "stale_record");
    ltRefused(await accPay(ctx, owner, A, invoiceId, { p_paid_on: accToday("America/Chicago", 1) }), "paid_date_invalid");
    ltRefused(await accPay(ctx, owner, A, invoiceId, { p_paid_on: accToday("America/Chicago", -1) }), "paid_date_invalid");
    ltRefused(await accPay(ctx, owner, A, invoiceId, { p_paid_on: null }), "paid_date_invalid");
    ltRefused(await accPay(ctx, owner, A, invoiceId, { p_amount_cents: inv.total_cents - 1 }), "amount_mismatch");
    const bad = await accPay(ctx, owner, A, invoiceId, { p_method: "cash" });
    ltRefused(bad, "invalid_choice");
    if (bad.error.details !== "payment_method") throw new Error(`detail ${bad.error.details}`);
    ltRefused(await accPay(ctx, owner, A, invoiceId, { p_reference: "x".repeat(101) }), "invalid_input");
  });

  await check("invoice_mark_paid: the whole total; the invoice is paid and the load paid; then paid is terminal (invoice_not_issued, invoice_required)", async () => {
    ltOk(await accPay(ctx, owner, A, invoiceId), "pay");
    const inv = await accInvoice(ctx, invoiceId);
    if (inv.status !== "paid" || inv.paid_cents !== inv.total_cents || inv.paid_on !== today || inv.payment_method !== "ach" || inv.payment_reference !== "TRACE 0042" || inv.paid_by !== u.ownerA.id) throw new Error(JSON.stringify(inv));
    const l = await ltRow(ctx, loadId);
    if (l.billing_status !== "paid") throw new Error(l.billing_status);
    if ((await ltEvents(ctx, loadId)).at(-1).note !== `Invoice ${inv.invoice_number} paid`) throw new Error("event note");
    ltRefused(await accPay(ctx, owner, A, invoiceId), "invoice_not_issued");
    ltRefused(await accVoid(ctx, owner, A, invoiceId), "invoice_not_issued");
    ltRefused(await ltBilling(ctx, loadId, "billed", null, owner), "invoice_required");
  });

  await check("invoice_void: reason_required, reason_too_long; then void, the load back in ready_to_bill; the reissue is INV-<number>-2", async () => {
    const id = await accDelivered(ctx);
    const first = ltOk(await accCreate(ctx, owner, A, id), "create");
    ltRefused(await accVoid(ctx, owner, A, first, "   "), "reason_required");
    ltRefused(await accVoid(ctx, owner, A, first, "x".repeat(501)), "reason_too_long");
    ltOk(await accVoid(ctx, owner, A, first, "Wrong rate"), "void");
    const v = await accInvoice(ctx, first);
    if (v.status !== "void" || v.void_reason !== "Wrong rate" || v.voided_by !== u.ownerA.id) throw new Error(JSON.stringify(v));
    const l = await ltRow(ctx, id);
    if (l.billing_status !== "ready_to_bill") throw new Error(l.billing_status);
    if ((await ltEvents(ctx, id)).at(-1).note !== `Invoice ${v.invoice_number} voided: Wrong rate`) throw new Error("event note");
    ltRefused(await accVoid(ctx, owner, A, first), "invoice_not_issued");
    const second = ltOk(await accCreate(ctx, owner, A, id), "reissue");
    const r = await accInvoice(ctx, second);
    if (r.invoice_number !== `INV-${l.load_number}-2` || r.sequence !== 2 || r.status !== "issued") throw new Error(JSON.stringify(r));
    // Charges unlocked after the void and locked again after the reissue.
    const [c] = await ltCharges(ctx, id);
    ltRefused(await owner.from("load_charges").update({ amount_cents: 1 }).eq("id", c.id), "charges_locked");
  });

  await check("two invoice_create with the same expected value → one invoice, one stale_record", async () => {
    const id = await accDelivered(ctx);
    const { updated_at } = await ltRow(ctx, id);
    const call = () => owner.rpc("invoice_create", { p_org: A, p_load_id: id, p_expected_updated_at: updated_at });
    const rs = await Promise.all([call(), call()]);
    const codes = rs.map(ltCode).sort();
    if (JSON.stringify(codes) !== JSON.stringify([null, "stale_record"].sort())) throw new Error(`got ${JSON.stringify(rs.map((x) => x.error ?? x.data))}`);
    rows(await svc.from("invoices").select("id").eq("load_id", id), 1);
  });

  await check("company rules: invoice_create needs a live rate confirmation, BOL and POD (accepted or pending), the first missing named; no override", async () => {
    const id = await accDelivered(ctx, { papers: false });
    ltRefused(await accCreate(ctx, owner, A, id), "rate_confirmation_missing");
    await qaPapers(ctx, A, id, ["rate_confirmation"], "pending");
    ltRefused(await accCreate(ctx, owner, A, id), "bol_missing");
    // A rejected BOL does not count; a pending one does.
    await qaPapers(ctx, A, id, ["bol"], "rejected");
    ltRefused(await accCreate(ctx, owner, A, id), "bol_missing");
    await qaPapers(ctx, A, id, ["bol"], "pending");
    // An archived POD does not count.
    await qaPapers(ctx, A, id, ["pod"], "accepted", { archived_at: new Date().toISOString() });
    ltRefused(await accCreate(ctx, owner, A, id), "pod_missing");
    const ready = loadMust(await owner.from("accounting_ready_list").select("documents_missing").eq("organization_id", A).eq("id", id).single(), "ready list");
    if (JSON.stringify(ready.documents_missing) !== JSON.stringify(["pod"])) throw new Error(`documents_missing ${JSON.stringify(ready.documents_missing)}`);
    // The view's helper gates itself: an accounting viewer of A gets the kinds; another room's owner and a member without accounting get null.
    if (JSON.stringify(ltOk(await owner.rpc("invoice_papers_missing", { p_org: A, p_load: id }))) !== JSON.stringify(["pod"])) throw new Error("owner A's direct call");
    if (ltOk(await u.ownerB.db.rpc("invoice_papers_missing", { p_org: A, p_load: id })) !== null) throw new Error("room B's owner learned A's papers");
    if (ltOk(await u.memberA.db.rpc("invoice_papers_missing", { p_org: A, p_load: id })) !== null) throw new Error("a member without accounting learned the papers");
    if (!(await owner.rpc("invoice_papers_missing_row", { p_org: A, p_load: id })).error) throw new Error("a client called invoice_papers_missing_row");
    rows(await svc.from("invoices").select("id").eq("load_id", id), 0);
    if ((await ltRow(ctx, id)).billing_status !== "ready_to_bill") throw new Error("a refused load moved");
    await qaPapers(ctx, A, id, ["pod"]);
    ltOk(await accCreate(ctx, owner, A, id), "create with the three papers");
    if ((await ltRow(ctx, id)).billing_status !== "billed") throw new Error("not billed");
  });

  await check("the POD requirement: ready_to_bill with an accepted POD needs no override; a pending one is pod_required", async () => {
    const id = await accDelivered(ctx, { ready: false });
    const doc = (status) => ({
      organization_id: A, load_id: id, kind: "pod", file_path: `${A}/${id}/${randomUUID()}.pdf`, original_name: "POD.pdf", size_bytes: 10, mime: "application/pdf",
      review_status: status, reviewed_at: status === "pending" ? null : new Date().toISOString(),
    });
    loadMust(await svc.from("load_documents").insert(doc("pending")).select("id").single(), "pending POD");
    ltRefused(await ltBilling(ctx, id, "ready_to_bill", "Has a note", owner), "pod_required");
    loadMust(await svc.from("load_documents").insert(doc("accepted")).select("id").single(), "accepted POD");
    ltOk(await ltBilling(ctx, id, "ready_to_bill", null, owner), "ready_to_bill with an accepted POD");
  });

  await check("room B's owner invoices in room B; owner A cannot touch it (not_found)", async () => {
    const id = await accDelivered(ctx, { org: B, db: u.ownerB.db });
    const inv = ltOk(await accCreate(ctx, u.ownerB.db, B, id), "create in B");
    ltRefused(await accVoid(ctx, owner, A, inv), "not_found");
    ltRefused(await accVoid(ctx, owner, B, inv), "not_found");
    rows(await owner.from("invoices").select("id").eq("organization_id", B), 0);
    if ((await accInvoice(ctx, inv)).status !== "issued") throw new Error("B's invoice changed");
  });
}

async function invoiceViewsCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { rows, atLeast } = ctx.expect;
  const billed = await accDelivered(ctx);
  const invoiceId = ltOk(await accCreate(ctx, u.ownerA.db, A, billed), "create");
  const ready = await accDelivered(ctx);
  try {
    await check("room B's owner reads none of A's invoice_list, accounting_ready_list, load_invoice_summary or invoice_lines", async () => {
      for (const v of ["invoice_list", "accounting_ready_list", "load_invoice_summary", "invoices", "invoice_lines"]) rows(await u.ownerB.db.from(v).select("id").eq("organization_id", A), 0);
    });
    await check("a loads-only member reads the card's load_invoice_summary and nothing of accounting (invoices, lines, invoice_list, accounting_ready_list)", async () => {
      await setMemberAAccess(ctx, { loads: "view" });
      const s = loadMust(await u.memberA.db.from("load_invoice_summary").select("*").eq("organization_id", A).eq("load_id", billed), "summary");
      if (s.length !== 1 || s[0].id !== invoiceId || s[0].status !== "issued" || !/^INV-/.test(s[0].invoice_number) || !s[0].due_on) throw new Error(JSON.stringify(s));
      const keys = Object.keys(s[0]).sort().join(",");
      if (keys !== "created_at,due_on,id,invoice_number,issued_on,load_id,organization_id,paid_on,sequence,status") throw new Error(`the summary exposes ${keys}`);
      rows(await u.memberA.db.from("invoices").select("id").eq("organization_id", A), 0);
      rows(await u.memberA.db.from("invoice_lines").select("id").eq("organization_id", A), 0);
      rows(await u.memberA.db.from("invoice_list").select("id").eq("organization_id", A), 0);
      rows(await u.memberA.db.from("accounting_ready_list").select("id").eq("organization_id", A), 0);
      ltRefused(await accVoid(ctx, u.memberA.db, A, invoiceId), "not_found");
    });
    await check("an accounting-only member reads invoice_list (with the load's version) and accounting_ready_list, but no loads and no load_invoice_summary", async () => {
      await setMemberAAccess(ctx, { accounting: "view" });
      const list = loadMust(await u.memberA.db.from("invoice_list").select("id, load_updated_at, load_billing_status, total_cents").eq("organization_id", A).eq("id", invoiceId), "invoice_list");
      const l = await ltRow(ctx, billed);
      if (list.length !== 1 || Date.parse(list[0].load_updated_at) !== Date.parse(l.updated_at) || list[0].load_billing_status !== "billed" || list[0].total_cents !== 280050) throw new Error(JSON.stringify(list));
      const r = loadMust(await u.memberA.db.from("accounting_ready_list").select("*").eq("organization_id", A).eq("id", ready), "accounting_ready_list");
      if (r.length !== 1 || r[0].total_cents !== 280050 || r[0].pod_state !== "accepted" || (r[0].documents_missing ?? []).length !== 0 || r[0].first_pickup_city !== "Peoria" || r[0].last_delivery_city !== "Omaha" || r[0].voided_count !== 0) throw new Error(JSON.stringify(r));
      rows(await u.memberA.db.from("accounting_ready_list").select("id").eq("organization_id", A).eq("id", billed), 0);
      atLeast(await u.memberA.db.from("invoice_lines").select("id").eq("organization_id", A).eq("invoice_id", invoiceId), 2);
      rows(await u.memberA.db.from("loads").select("id").eq("organization_id", A), 0);
      rows(await u.memberA.db.from("load_invoice_summary").select("id").eq("organization_id", A), 0);
    });
    await check("accounting edit without loads: the member issues, pays and voids (rights are accounting's alone)", async () => {
      await setMemberAAccess(ctx, { accounting: "edit" });
      const id = ltOk(await accCreate(ctx, u.memberA.db, A, ready), "create without loads");
      ltOk(await accVoid(ctx, u.memberA.db, A, id, "Duplicate"), "void without loads");
      const again = ltOk(await accCreate(ctx, u.memberA.db, A, ready), "reissue without loads");
      ltOk(await accPay(ctx, u.memberA.db, A, again), "pay without loads");
    });
    await check("the service key reads the views as nobody: the gates hold for it too", async () => {
      rows(await svc.from("invoice_list").select("id").eq("organization_id", A), 0);
      rows(await svc.from("load_invoice_summary").select("id").eq("organization_id", B), 0);
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}
// ── end Phase 5 Task 1 ──

// ── QuickBooks file (migration 0022) ────────────────────────────────────────
// invoice_mark_qbo_exported marks invoices of a downloaded QuickBooks file:
// accounting edit in the room (a view-only download marks nothing), never
// another room's invoice or a void one; the mark is not a client column. The
// item names are a room admin's, bounded by the column's check.
async function qboExportCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { denied, count, rows } = ctx.expect;
  const owner = u.ownerA.db;
  const mark = (db, org, ids) => db.rpc("invoice_mark_qbo_exported", { p_org: org, p_ids: ids });
  const loadA = await accDelivered(ctx);
  const invA = ltOk(await accCreate(ctx, owner, A, loadA), "invoice in A");
  const loadB = await accDelivered(ctx, { org: B, db: u.ownerB.db });
  const invB = ltOk(await accCreate(ctx, u.ownerB.db, B, loadB), "invoice in B");
  try {
    await check("qbo: a view-only member (accounting view) cannot mark; a member without accounting gets not_found; anon is refused", async () => {
      ltRefused(await mark(u.viewerA.db, A, [invA]), "forbidden");
      await setMemberAAccess(ctx, { accounting: "view" });
      ltRefused(await mark(u.memberA.db, A, [invA]), "forbidden");
      await setMemberAAccess(ctx, { loads: "edit" });
      ltRefused(await mark(u.memberA.db, A, [invA]), "not_found");
      if (!(await mark(ctx.anon, A, [invA])).error) throw new Error("anon marked");
      if ((await accInvoice(ctx, invA)).qbo_exported_at !== null) throw new Error("a refused call marked the invoice");
    });
    await check("qbo: no ids or more than 100 is invalid_input", async () => {
      ltRefused(await mark(owner, A, []), "invalid_input");
      ltRefused(await mark(owner, A, Array.from({ length: 101 }, () => randomUUID())), "invalid_input");
    });
    await check("qbo: accounting edit marks its room's invoice; updated_at is the mark's instant; another room's id is skipped, not marked", async () => {
      await setMemberAAccess(ctx, { accounting: "edit" });
      const got = ltOk(await mark(u.memberA.db, A, [invA, invB]), "mark");
      if (got.length !== 1 || got[0].invoice_id !== invA) throw new Error(JSON.stringify(got));
      const a = await accInvoice(ctx, invA);
      if (!a.qbo_exported_at || Date.parse(a.qbo_exported_at) !== Date.parse(a.updated_at)) throw new Error(JSON.stringify({ at: a.qbo_exported_at, updated: a.updated_at }));
      if ((await accInvoice(ctx, invB)).qbo_exported_at !== null) throw new Error("room A marked B's invoice");
      // Room B's owner, naming room B, cannot reach A's invoice either.
      if (ltOk(await mark(u.ownerB.db, B, [invA])).length !== 0) throw new Error("room B's owner marked A's invoice");
      // Naming room A without its rights is refused.
      ltRefused(await mark(u.ownerB.db, A, [invA]), "not_found");
      const listed = loadMust(await u.viewerA.db.from("invoice_list").select("qbo_exported_at").eq("organization_id", A).eq("id", invA), "invoice_list");
      if (listed.length !== 1 || Date.parse(listed[0].qbo_exported_at) !== Date.parse(a.qbo_exported_at)) throw new Error(`invoice_list ${JSON.stringify(listed)}`);
      rows(await u.ownerB.db.from("invoice_list").select("id").eq("organization_id", A).not("qbo_exported_at", "is", null), 0);
    });
    await check("qbo: the mark is not a client column (owner, admin); the room of an invoice cannot change (prevent_org_change)", async () => {
      denied(await owner.from("invoices").update({ qbo_exported_at: null }).eq("id", invA));
      denied(await u.adminA.db.from("invoices").update({ qbo_exported_at: null }).eq("id", invA));
      denied(await svc.from("invoices").update({ organization_id: B }).eq("id", invA));
    });
    await check("qbo: a void invoice is never marked; a void after the export leaves voided_at after the mark", async () => {
      const before = (await accInvoice(ctx, invA)).qbo_exported_at;
      ltOk(await accVoid(ctx, owner, A, invA, "Wrong rate"), "void");
      const v = await accInvoice(ctx, invA);
      if (!(Date.parse(v.voided_at) > Date.parse(before)) || !(Date.parse(v.updated_at) > Date.parse(before))) throw new Error(JSON.stringify(v));
      if (ltOk(await mark(owner, A, [invA])).length !== 0) throw new Error("a void invoice was marked");
    });
    await check("qbo item names: a room admin writes them; the viewer cannot; unknown kinds, blank or over 100 characters are refused (23514)", async () => {
      const T = "accounting_settings";
      const existing = loadMust(await svc.from(T).select("id").eq("organization_id", A).maybeSingle(), "settings of A");
      const id = existing?.id ?? loadMust(await u.adminA.db.from(T).insert({ organization_id: A }).select("id").single(), "admin insert").id;
      count(await u.viewerA.db.from(T).update({ qbo_item_names: { linehaul: "Forged" } }, { count: "exact" }).eq("id", id), 0);
      count(await u.ownerB.db.from(T).update({ qbo_item_names: { linehaul: "Forged" } }, { count: "exact" }).eq("id", id), 0);
      count(await u.adminA.db.from(T).update({ qbo_item_names: { linehaul: "Freight income", misc: "Accessorial" } }, { count: "exact" }).eq("id", id), 1);
      denied(await u.adminA.db.from(T).update({ qbo_item_names: { tolls: "Tolls" } }).eq("id", id), ["23514"]);
      denied(await u.adminA.db.from(T).update({ qbo_item_names: { linehaul: "   " } }).eq("id", id), ["23514"]);
      denied(await u.adminA.db.from(T).update({ qbo_item_names: { linehaul: "x".repeat(101) } }).eq("id", id), ["23514"]);
      denied(await u.adminA.db.from(T).update({ qbo_item_names: { linehaul: 5 } }).eq("id", id), ["23514"]);
      denied(await u.adminA.db.from(T).update({ qbo_item_names: ["linehaul"] }).eq("id", id), ["23514"]);
      loadMust(await svc.from(T).update({ qbo_item_names: {} }).eq("id", id).select("id").single(), "reset the names");
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}
// ── end QuickBooks file ──

// ── Phase 6 Task 1: the report functions (migration 0011) ──
// They read room A's delivered loads of a period as integers. The loads here
// are delivered through the functions, then dated in January 2031 with the
// service key (no other case delivers loads then), so the sums are exact:
// L1 at 2031-01-15 05:59:59Z (Jan 14 23:59:59 in Chicago, 00:59:59 Jan 15 in
// New York), L2 at 06:00:00Z (Jan 15 00:00 in Chicago). Rooms are in
// America/Chicago (the default).

const repCall = (db, fn, org, from, to, extra = {}) => db.rpc(fn, { p_org: org, p_from: from, p_to: to, ...extra });
const repSummary = async (db, org, from, to) => {
  const r = await repCall(db, "report_summary", org, from, to);
  if (r.error) throw new Error(`report_summary: ${r.error.code} ${r.error.message}`);
  return r.data[0];
};
function repSame(got, want, what) {
  const g = Object.fromEntries(Object.keys(want).map((k) => [k, got?.[k]]));
  if (JSON.stringify(g) !== JSON.stringify(want)) throw new Error(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(g)}`);
}

async function reportsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied } = ctx.expect;
  const owner = u.ownerA.db;
  const set = async (T, id, patch, what) => loadMust(await svc.from(T).update(patch).eq("id", id).select("id").single(), what);
  const lastDelivery = async (id) => (await ltStops(ctx, id)).filter((s) => s.stop_type === "delivery").at(-1);

  // L1: on time (arrival = window end), 500.5 loaded and 40.0 empty miles; L2: a minute late, 250.0 loaded, no empty miles.
  const l1 = await accDelivered(ctx, { ready: false });
  const l2 = await accDelivered(ctx, { ready: false });
  await set("loads", l1, { delivered_at: "2031-01-15T05:59:59Z", loaded_mi: 500.5, empty_mi: 40 }, "date L1");
  await set("loads", l2, { delivered_at: "2031-01-15T06:00:00Z", loaded_mi: 250, empty_mi: null }, "date L2");
  await set("load_stops", (await lastDelivery(l1)).id, { appointment_end: "2031-01-14T22:00:00Z", arrived_at: "2031-01-14T22:00:00Z", departed_at: "2031-01-14T23:00:00Z" }, "L1 stop");
  await set("load_stops", (await lastDelivery(l2)).id, { appointment_end: "2031-01-14T22:00:00Z", arrived_at: "2031-01-14T22:01:00Z", departed_at: "2031-01-14T23:00:00Z" }, "L2 stop");
  // Not loads of the period: an archived delivered one; room B's delivered one the same day.
  const archived = await accDelivered(ctx, { ready: false });
  await set("loads", archived, { delivered_at: "2031-01-15T12:00:00Z", archived_at: new Date().toISOString() }, "archive");
  const inB = await accDelivered(ctx, { org: B, db: u.ownerB.db, ready: false });
  await set("loads", inB, { delivered_at: "2031-01-15T12:00:00Z", loaded_mi: 900 }, "date B's load");
  // Cancelled on Jan 15: one with a $150.00 charge (counted on its own line), one with a zero charge (not counted).
  const tonu = await ltNew(ctx, { charges: [{ id: null, kind: "misc", amount_cents: 15000, description: "Truck order not used" }] });
  ltOk(await ltCancel(ctx, tonu), "cancel TONU");
  await set("loads", tonu, { cancelled_at: "2031-01-15T15:00:00Z" }, "date TONU");
  const free = await ltNew(ctx, { charges: [{ id: null, kind: "misc", amount_cents: 0, description: null }] });
  ltOk(await ltCancel(ctx, free), "cancel free");
  await set("loads", free, { cancelled_at: "2031-01-15T15:00:00Z" }, "date free");

  const fx = await ltFixtures(ctx);
  const oneDay = { loads: 1, revenue_cents: 280050, linehaul_cents: 250000, loaded_tenths: 2500, miles_loads: 1, miles_revenue_cents: 280050,
    empty_tenths: 0, empty_base_loaded_tenths: 2500, empty_known: 0, on_time: 0, on_time_known: 1, cancelled_loads: 1, cancelled_cents: 15000 };
  const twoDays = { loads: 2, revenue_cents: 560100, linehaul_cents: 500000, loaded_tenths: 7505, miles_loads: 2, miles_revenue_cents: 560100,
    empty_tenths: 400, empty_base_loaded_tenths: 7505, empty_known: 1, on_time: 1, on_time_known: 2, cancelled_loads: 1, cancelled_cents: 15000 };
  // 0028 (owner decision 2026-11-17): the empty share is over every delivered load, a missing value as 0:
  // empty 400 over 7,505 + 400 loaded and empty tenths (5.1%), with 1 of 2 loads having empty miles.
  try {
    await check("report_summary: the day's delivered loads in the room's zone, exact cents and tenths; archived and room B's loads left out; cancelled with charges apart", async () => {
      repSame(await repSummary(owner, A, "2031-01-15", "2031-01-15"), oneDay, "Jan 15");
      repSame(await repSummary(owner, A, "2031-01-14", "2031-01-14"), { loads: 1, revenue_cents: 280050, loaded_tenths: 5005, empty_tenths: 400, on_time: 1, on_time_known: 1, cancelled_loads: 0 }, "Jan 14");
      repSame(await repSummary(owner, A, "2031-01-14", "2031-01-15"), twoDays, "Jan 14–15");
      repSame(await repSummary(owner, A, "2031-01-16", "2031-01-31"), { loads: 0, revenue_cents: 0, loaded_tenths: 0, on_time_known: 0, cancelled_loads: 0, cancelled_cents: 0 }, "after");
      repSame(await repSummary(u.ownerB.db, B, "2031-01-15", "2031-01-15"), { loads: 1, revenue_cents: 280050, loaded_tenths: 9000 }, "room B's own");
    });

    await check("a reversed range is read the right way round; 400 days pass, 401 are period_too_long; a missing date is period_invalid", async () => {
      repSame(await repSummary(owner, A, "2031-01-15", "2031-01-14"), twoDays, "reversed");
      ltOk(await repCall(owner, "report_summary", A, "2030-01-01", "2031-02-04"), "400 days");
      ltRefused(await repCall(owner, "report_summary", A, "2030-01-01", "2031-02-05"), "period_too_long");
      ltRefused(await repCall(owner, "report_trend", A, "2031-02-05", "2030-01-01", { p_bucket: "week" }), "period_too_long");
      ltRefused(await repCall(owner, "report_summary", A, null, "2031-01-15"), "period_invalid");
      ltRefused(await repCall(owner, "report_breakdown", A, "2031-01-14", "2031-01-15", { p_by: "route" }), "invalid_choice");
      ltRefused(await repCall(owner, "report_trend", A, "2031-01-14", "2031-01-15", { p_bucket: "quarter" }), "invalid_choice");
    });

    await check("the day boundary follows the room's zone: in New York L1 (00:59:59 Jan 15) is a load of Jan 15", async () => {
      await set("organizations", A, { timezone: "America/New_York" }, "zone to New York");
      try {
        repSame(await repSummary(owner, A, "2031-01-15", "2031-01-15"), { loads: 2, revenue_cents: 560100 }, "Jan 15 in New York");
        repSame(await repSummary(owner, A, "2031-01-14", "2031-01-14"), { loads: 0 }, "Jan 14 in New York");
      } finally {
        await set("organizations", A, { timezone: "America/Chicago" }, "zone back");
      }
    });

    await check("report_breakdown: one row per customer, driver and truck; loads without a dispatcher under a null key", async () => {
      const by = async (p_by) => ltOk(await repCall(owner, "report_breakdown", A, "2031-01-14", "2031-01-15", { p_by }), `by ${p_by}`);
      const row = { loads: 2, revenue_cents: 560100, loaded_tenths: 7505, miles_revenue_cents: 560100, on_time: 1, on_time_known: 2 };
      const customer = await by("customer");
      if (customer.length !== 1 || customer[0].key !== fx.customer || customer[0].name !== "QA Harbor Feed") throw new Error(JSON.stringify(customer));
      repSame(customer[0], row, "customer row");
      const driver = await by("driver");
      if (driver.length !== 1 || driver[0].key !== fx.drivers[0] || !/^Lee Brand /.test(driver[0].name)) throw new Error(JSON.stringify(driver));
      repSame(driver[0], row, "driver row");
      const truck = await by("truck");
      if (truck.length !== 1 || truck[0].key !== fx.trucks[0] || !/^QA-LBT/.test(truck[0].name)) throw new Error(JSON.stringify(truck));
      const dispatcher = await by("dispatcher");
      if (dispatcher.length !== 1 || dispatcher[0].key !== null || dispatcher[0].name !== null) throw new Error(JSON.stringify(dispatcher));
      repSame(dispatcher[0], row, "dispatcher row");
    });

    await check("report_breakdown by dispatcher: a dispatcher deactivated since keeps the row, marked inactive; active again, unmarked", async () => {
      const member = loadMust(await svc.from("organization_members").select("id, is_active").eq("organization_id", A).eq("user_id", u.viewerA.id).single(), "viewer's membership");
      try {
        for (const id of [l1, l2]) await set("loads", id, { dispatcher_member_id: member.id }, "dispatcher");
        await set("organization_members", member.id, { is_active: false }, "deactivate");
        const gone = ltOk(await repCall(owner, "report_breakdown", A, "2031-01-14", "2031-01-15", { p_by: "dispatcher" }), "by dispatcher");
        if (gone.length !== 1 || gone[0].key !== member.id || gone[0].inactive !== true || gone[0].loads !== 2) throw new Error(JSON.stringify(gone));
        // The loads list's lookup of a former dispatcher from a link (src/lib/loads/queries.ts loadFilters) finds those loads.
        const listed = loadMust(await owner.from("load_list").select("id").eq("organization_id", A).eq("dispatcher_member_id", member.id), "load_list by former dispatcher");
        if (![l1, l2].every((id) => listed.some((r) => r.id === id))) throw new Error(JSON.stringify(listed));
        await set("organization_members", member.id, { is_active: true }, "reactivate");
        const back = ltOk(await repCall(owner, "report_breakdown", A, "2031-01-14", "2031-01-15", { p_by: "dispatcher" }), "by dispatcher");
        if (back.length !== 1 || back[0].inactive !== false) throw new Error(JSON.stringify(back));
        const customer = ltOk(await repCall(owner, "report_breakdown", A, "2031-01-14", "2031-01-15", { p_by: "customer" }), "by customer");
        if (customer.some((r) => r.inactive !== false)) throw new Error(JSON.stringify(customer));
      } finally {
        await set("organization_members", member.id, { is_active: member.is_active }, "membership back");
        for (const id of [l1, l2]) await set("loads", id, { dispatcher_member_id: null }, "no dispatcher");
      }
    });

    await check("report_trend: by day the two days; by week one bucket on its Monday (2031-01-13)", async () => {
      const day = ltOk(await repCall(owner, "report_trend", A, "2031-01-14", "2031-01-15", { p_bucket: "day" }), "by day");
      if (JSON.stringify(day) !== JSON.stringify([{ bucket_start: "2031-01-14", loads: 1, revenue_cents: 280050 }, { bucket_start: "2031-01-15", loads: 1, revenue_cents: 280050 }])) throw new Error(JSON.stringify(day));
      const week = ltOk(await repCall(owner, "report_trend", A, "2031-01-01", "2031-01-31", { p_bucket: "week" }), "by week");
      if (JSON.stringify(week) !== JSON.stringify([{ bucket_start: "2031-01-13", loads: 2, revenue_cents: 560100 }])) throw new Error(JSON.stringify(week));
    });

    await check("rights: room B's owner, a member without rights and a loads editor are forbidden in room A; anon is refused; reports view alone is enough", async () => {
      for (const fn of ["report_summary", "report_breakdown", "report_trend"]) {
        const extra = fn === "report_breakdown" ? { p_by: "customer" } : fn === "report_trend" ? { p_bucket: "day" } : {};
        ltRefused(await repCall(u.ownerB.db, fn, A, "2031-01-14", "2031-01-15", extra), "forbidden");
        ltRefused(await repCall(u.memberA.db, fn, A, "2031-01-14", "2031-01-15", extra), "forbidden");
        denied(await repCall(anon, fn, A, "2031-01-14", "2031-01-15", extra));
      }
      // An unknown choice says nothing to a caller without the right.
      ltRefused(await repCall(u.memberA.db, "report_breakdown", A, "2031-01-14", "2031-01-15", { p_by: "route" }), "forbidden");
      await setMemberAAccess(ctx, { loads: "edit", accounting: "edit" });
      ltRefused(await repCall(u.memberA.db, "report_summary", A, "2031-01-14", "2031-01-15"), "forbidden");
      await setMemberAAccess(ctx, { reports: "view" });
      repSame(await repSummary(u.memberA.db, A, "2031-01-14", "2031-01-15"), twoDays, "reports view only");
      repSame(await repSummary(u.platform.db, A, "2031-01-14", "2031-01-15"), { loads: 2, revenue_cents: 560100 }, "platform admin");
    });

    await check("a room with Reports switched off answers nobody but the platform, the owner included", async () => {
      const { enabled_modules } = loadMust(await svc.from("organizations").select("enabled_modules").eq("id", A).single(), "modules");
      await set("organizations", A, { enabled_modules: enabled_modules.filter((m) => m !== "reports") }, "reports off");
      try {
        ltRefused(await repCall(owner, "report_summary", A, "2031-01-14", "2031-01-15"), "forbidden");
        ltRefused(await repCall(u.memberA.db, "report_summary", A, "2031-01-14", "2031-01-15"), "forbidden");
      } finally {
        await set("organizations", A, { enabled_modules }, "reports back on");
      }
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}
// ── end Phase 6 Task 1 ──

// ── Safety (Phase 7) ────────────────────────────────────────────────────────
// compliance_items and accidents are plain room tables of the safety module
// (generic matrix above); these cases prove what the matrix cannot: the item's
// rules, the two owner-rights views' gate, and the crew's papers on loads
// (crew_compliance through load_list and load_form_options).

/** A Safety paper of the room's fixture driver: `other` (named), so the owner may add several. */
function complianceItemRow(orgId) {
  return { organization_id: orgId, owner_type: "driver", driver_id: loadFx[orgId].driver, kind: "other", title: "QA paper", expires_on: "2030-01-01" };
}

function accidentRow(orgId) {
  return { organization_id: orgId, occurred_at: "2026-01-02T10:00:00Z", description: "QA accident", driver_id: loadFx[orgId].driver };
}

async function safetyRulesCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { denied, ok, count } = ctx.expect;
  await loadFixtures(ctx);
  const fx = loadFx[A];
  const item = (extra) => ({ organization_id: A, owner_type: "driver", driver_id: fx.driver, expires_on: "2030-06-01", ...extra });
  await check("an item cannot name another room's driver (composite key)", async () =>
    denied(await u.ownerA.db.from("compliance_items").insert(item({ driver_id: loadFx[B].driver, kind: "mvr" })), ["23503"]));
  await check("one live item per owner and kind: a second MVR is refused, after archiving the first it is not", async () => {
    const first = loadMust(await u.ownerA.db.from("compliance_items").insert(item({ kind: "mvr" })).select("id").single(), "first MVR");
    denied(await u.ownerA.db.from("compliance_items").insert(item({ kind: "mvr" })), ["23505"]);
    count(await u.ownerA.db.from("compliance_items").update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.id), 1);
    ok(await u.ownerA.db.from("compliance_items").insert(item({ kind: "mvr" })));
  });
  await check("a unit's paper on a driver, a driver's on a truck and an unnamed other are refused", async () => {
    denied(await u.ownerA.db.from("compliance_items").insert(item({ kind: "insurance" })), ["23514"]);
    denied(await u.ownerA.db.from("compliance_items").insert({ organization_id: A, owner_type: "truck", truck_id: fx.truck, kind: "mvr", expires_on: "2030-01-01" }), ["23514"]);
    denied(await u.ownerA.db.from("compliance_items").insert({ organization_id: A, owner_type: "truck", truck_id: fx.truck, kind: "other", expires_on: "2030-01-01" }), ["23514"]);
  });
  await check("an item's owner is fixed: the owner cannot move it to another driver or type", async () => {
    const row = loadMust(await svc.from("compliance_items").insert(item({ kind: "drug_test" })).select("id").single(), "drug test");
    denied(await u.ownerA.db.from("compliance_items").update({ driver_id: fx.driver }).eq("id", row.id));
    denied(await u.ownerA.db.from("compliance_items").update({ owner_type: "truck" }).eq("id", row.id));
  });
  try {
    await setMemberAAccess(ctx, { safety: "view", drivers: "edit" });
    await check("a safety viewer (with drivers edit) cannot add or change a paper or an accident", async () => {
      denied(await u.memberA.db.from("compliance_items").insert(item({ kind: "annual_review" })));
      denied(await u.memberA.db.from("accidents").insert({ organization_id: A, occurred_at: "2026-01-02T10:00:00Z", description: "x" }));
    });
    await setMemberAAccess(ctx, { safety: "edit" });
    await check("a safety editor without the drivers right adds a paper and closes an accident", async () => {
      ok(await u.memberA.db.from("compliance_items").insert(item({ kind: "annual_review" })));
      const acc = loadMust(await u.memberA.db.from("accidents").insert({ organization_id: A, occurred_at: "2026-01-02T10:00:00Z", description: "QA close" }).select("id").single(), "accident");
      denied(await u.memberA.db.from("accidents").update({ status: "closed" }).eq("id", acc.id), ["23514"]);
      // Migration 0025 (ACC-4): a close needs a closing note that is not blank.
      denied(await u.memberA.db.from("accidents").update({ status: "closed", closed_at: new Date().toISOString() }).eq("id", acc.id), ["23514"]);
      denied(await u.memberA.db.from("accidents").update({ status: "closed", closed_at: new Date().toISOString(), closing_note: "  " }).eq("id", acc.id), ["23514"]);
      count(await u.memberA.db.from("accidents").update({ status: "closed", closed_at: new Date().toISOString(), closing_note: "qa" }, { count: "exact" }).eq("id", acc.id), 1);
      // A closed accident's note cannot be blanked either.
      denied(await u.memberA.db.from("accidents").update({ closing_note: null }).eq("id", acc.id), ["23514"]);
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}

// ── 0034: the accident's status (decision 118) and the time of its last change ──
async function accidentStatusCase(ctx) {
  const { svc, A, u, check } = ctx;
  const { rows, none, denied } = ctx.expect;
  const stored = async (id) => loadMust(await svc.from("accidents").select("status, status_changed_at, notes").eq("id", id).single(), "read accident");
  const id = loadMust(
    await svc.from("accidents").insert({ organization_id: A, occurred_at: "2026-02-03T15:00:00Z", description: "QA status", status_changed_at: "2026-02-04T15:00:00Z" }).select("id").single(),
    "accident",
  ).id;
  try {
    await setMemberAAccess(ctx, { safety: "edit" });
    await check("a safety editor moves an open case through every open status; each move sets status_changed_at anew", async () => {
      let before = (await stored(id)).status_changed_at;
      for (const status of ["waiting_police_report", "waiting_insurance", "in_repair", "open"]) {
        rows(await u.memberA.db.from("accidents").update({ status }).eq("organization_id", A).eq("id", id).select("id"), 1);
        const r = await stored(id);
        if (r.status !== status || Date.parse(r.status_changed_at) <= Date.parse(before)) throw new Error(`${status}: ${JSON.stringify(r)}`);
        before = r.status_changed_at;
      }
    });
    await check("an edit of another field keeps status_changed_at", async () => {
      const before = (await stored(id)).status_changed_at;
      rows(await u.memberA.db.from("accidents").update({ notes: "Adjuster called" }).eq("organization_id", A).eq("id", id).select("id"), 1);
      // The same status written again (a form posting the current one) keeps it too.
      rows(await u.memberA.db.from("accidents").update({ status: "open" }).eq("organization_id", A).eq("id", id).select("id"), 1);
      const r = await stored(id);
      if (r.notes !== "Adjuster called" || r.status !== "open" || r.status_changed_at !== before) throw new Error(JSON.stringify(r));
    });
    await check("no client writes status_changed_at (42501), and an unknown status is refused (23514)", async () => {
      const before = await stored(id);
      denied(await u.memberA.db.from("accidents").update({ status_changed_at: "2026-01-01T00:00:00Z" }).eq("organization_id", A).eq("id", id));
      denied(await u.memberA.db.from("accidents").insert({ organization_id: A, occurred_at: "2026-02-03T15:00:00Z", description: "QA stamp", status_changed_at: "2026-01-01T00:00:00Z" }));
      denied(await u.memberA.db.from("accidents").update({ status: "pending" }).eq("organization_id", A).eq("id", id), ["23514"]);
      if (JSON.stringify(await stored(id)) !== JSON.stringify(before)) throw new Error("row changed");
    });
    await setMemberAAccess(ctx, { safety: "view" });
    await check("a safety viewer cannot move the status (no row updated)", async () => {
      const before = await stored(id);
      none(await u.memberA.db.from("accidents").update({ status: "in_repair" }).eq("organization_id", A).eq("id", id).select("id"));
      if (JSON.stringify(await stored(id)) !== JSON.stringify(before)) throw new Error("row changed");
    });
    await check("owner B reads none of A's accidents, with or without the room filter", async () => {
      rows(await u.ownerB.db.from("accidents").select("id").eq("organization_id", A), 0);
      rows(await u.ownerB.db.from("accident_list").select("id, status_changed_at").eq("id", id), 0);
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}
// ── end 0034 ──

async function safetyViewsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { rows, none, denied } = ctx.expect;
  const one = async (T, row) => loadMust(await svc.from(T).insert(row).select("id").single(), T).id;
  const tag = Math.random().toString(16).slice(2, 8).toUpperCase();
  const driver = await one("drivers", { organization_id: A, driver_number: `QA-SV${tag}`, first_name: "Quinn", last_name: `Safety ${tag}`, cdl_expires_on: "2026-01-01", status: "active" });
  const gone = await one("drivers", { organization_id: A, driver_number: `QA-SG${tag}`, first_name: "Gone", last_name: `Driver ${tag}`, cdl_expires_on: "2026-01-01", status: "terminated", terminated_on: "2026-01-01" });
  const truck = await one("trucks", { organization_id: A, unit_number: `QA-SV${tag}`, registration_expires_on: "2027-01-01" });
  const parked = await one("trucks", { organization_id: A, unit_number: `QA-SP${tag}`, registration_expires_on: "2027-01-01", archived_at: new Date().toISOString() });
  const itemId = await one("compliance_items", { organization_id: A, owner_type: "truck", truck_id: truck, kind: "insurance", expires_on: "2026-12-01", note: "QA policy" });
  await one("compliance_items", { organization_id: A, owner_type: "driver", driver_id: gone, kind: "mvr", expires_on: "2026-12-01" });
  const accident = await one("accidents", { organization_id: A, occurred_at: "2026-02-03T15:00:00Z", description: "QA view", driver_id: driver, truck_id: truck });
  const mine = (db) => db.from("compliance_expirations").select("id, source, item_id, owner_type, owner_id, owner_name, kind, expires_on").eq("organization_id", A).in("owner_id", [driver, gone, truck, parked]);
  try {
    await setMemberAAccess(ctx, { safety: "view" });
    await check("a safety viewer without fleet rights reads the papers of live drivers and units, with their names", async () => {
      rows(await u.memberA.db.from("drivers").select("id").eq("organization_id", A), 0);
      const r = loadMust(await mine(u.memberA.db), "expirations");
      const got = r.map((x) => `${x.owner_name}:${x.kind}:${x.source}`).sort();
      const want = [`QA-SV${tag}:insurance:item`, `QA-SV${tag}:registration:record`, `Quinn Safety ${tag}:cdl:record`].sort();
      if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
      if (r.find((x) => x.source === "item").item_id !== itemId) throw new Error("item id");
    });
    await check("a safety viewer reads the accident with the driver's and truck's names", async () => {
      const r = loadMust(await u.memberA.db.from("accident_list").select("driver_name, truck_unit").eq("organization_id", A).eq("id", accident).single(), "accident_list");
      if (r.driver_name !== `Quinn Safety ${tag}` || r.truck_unit !== `QA-SV${tag}`) throw new Error(JSON.stringify(r));
    });
    await setMemberAAccess(ctx, { safety: "edit" });
    await check("a safety editor without fleet rights gets the pickers (safety_crew_options): live drivers and units, id and label only; nothing of the tables", async () => {
      const opts = loadMust(await u.memberA.db.rpc("safety_crew_options", { p_org: A }), "safety_crew_options");
      const keys = [...new Set(opts.flatMap((o) => Object.keys(o)))].sort().join(",");
      if (keys !== "id,label,owner_type,sort_key") throw new Error(`the options expose ${keys}`);
      const by = (id) => opts.find((o) => o.id === id);
      if (by(driver)?.owner_type !== "driver" || by(driver).label !== `Quinn Safety ${tag} · QA-SV${tag}` || by(driver).sort_key !== `Safety ${tag} Quinn`) throw new Error(JSON.stringify(by(driver)));
      if (by(truck)?.owner_type !== "truck" || by(truck).label !== `QA-SV${tag}`) throw new Error(JSON.stringify(by(truck)));
      if (by(gone) || by(parked)) throw new Error("a terminated driver or an archived truck is offered");
      if (opts.some((o) => o.id === loadFx[B]?.driver || o.id === loadFx[B]?.truck)) throw new Error("room B's crew is offered");
      for (const T of ["drivers", "trucks", "trailers"]) rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
      denied(await u.memberA.db.rpc("safety_crew_options", { p_org: B }), ["42501"]);
    });
    await setMemberAAccess(ctx, { drivers: "edit", trucks: "edit", loads: "edit" });
    await check("a member without the safety right reads neither view", async () => {
      rows(await mine(u.memberA.db), 0);
      rows(await u.memberA.db.from("accident_list").select("id").eq("organization_id", A), 0);
    });
    await check("a member without the safety right (fleet rights or not) gets no Safety picker options", async () => {
      denied(await u.memberA.db.rpc("safety_crew_options", { p_org: A }), ["42501"]);
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
  await check("another room's owner and anon read nothing of room A", async () => {
    denied(await u.ownerB.db.rpc("safety_crew_options", { p_org: A }), ["42501"]);
    denied(await anon.rpc("safety_crew_options", { p_org: A }));
    rows(await mine(u.ownerB.db), 0);
    rows(await u.ownerB.db.from("accident_list").select("id").eq("id", accident), 0);
    rows(await u.ownerB.db.from("compliance_expirations").select("id").eq("organization_id", A), 0);
    none(await anon.from("compliance_expirations").select("id"));
    none(await anon.from("accident_list").select("id"));
  });
  await check("the views cannot be written", async () => {
    ctx.expect.denied(await u.ownerA.db.from("accident_list").update({ description: "x" }).eq("id", accident), ["42501", "55000"]);
  });
  await check("the platform admin reads room A's views", async () => {
    ctx.expect.atLeast(await mine(u.platform.db), 1);
  });
  void B;
}

async function safetyCrewPapersCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  await loadFixtures(ctx);
  const fx = loadFx[A];
  const one = async (row) => loadMust(await svc.from("compliance_items").insert(row).select("id").single(), "item").id;
  const expired = await one({ organization_id: A, owner_type: "driver", driver_id: fx.driver, kind: "clearinghouse_query", expires_on: "2020-01-01" });
  const later = await one({ organization_id: A, owner_type: "trailer", trailer_id: fx.trailer, kind: "permit", expires_on: "2099-01-01" });
  loadMust(await svc.from("loads").update({ driver_id: fx.driver, trailer_id: fx.trailer }).eq("id", fx.load).select("id").single(), "crew the load");
  const kinds = (list) => (Array.isArray(list) ? list.map((x) => `${x.kind}:${x.expires_on ?? ""}`) : list);
  try {
    await setMemberAAccess(ctx, { loads: "view" });
    await check("a loads viewer without safety reads the crew's Safety papers on the load card (load_list)", async () => {
      const row = loadMust(await u.memberA.db.from("load_list").select("driver_compliance, truck_compliance, trailer_compliance").eq("organization_id", A).eq("id", fx.load).single(), "load_list");
      if (!kinds(row.driver_compliance).includes("clearinghouse_query:2020-01-01")) throw new Error(JSON.stringify(row.driver_compliance));
      if (!kinds(row.trailer_compliance).includes("permit:2099-01-01")) throw new Error(JSON.stringify(row.trailer_compliance));
      if (JSON.stringify(row.truck_compliance) !== "[]") throw new Error(JSON.stringify(row.truck_compliance));
    });
    await check("load_form_options marks the expired Safety papers only", async () => {
      const all = loadMust(await u.memberA.db.rpc("load_form_options", { p_org: A }), "options");
      const d = all.drivers.find((x) => x.id === fx.driver);
      const r = all.trailers.find((x) => x.id === fx.trailer);
      if (!d.compliance_expired.some((x) => x.kind === "clearinghouse_query")) throw new Error(JSON.stringify(d.compliance_expired));
      if (r.compliance_expired.length !== 0) throw new Error(JSON.stringify(r.compliance_expired));
    });
    await setMemberAAccess(ctx, {});
    await check("crew_compliance answers [] to a member with neither loads nor safety, and to another room's owner", async () => {
      ctx.expect.equals({ data: JSON.stringify(loadMust(await u.memberA.db.rpc("crew_compliance", { p_org: A, p_owner_type: "driver", p_owner_id: fx.driver }), "rpc")), error: null }, "[]");
      ctx.expect.equals({ data: JSON.stringify(loadMust(await u.ownerB.db.rpc("crew_compliance", { p_org: A, p_owner_type: "driver", p_owner_id: fx.driver }), "rpc")), error: null }, "[]");
    });
    await setMemberAAccess(ctx, { safety: "view" });
    await check("crew_compliance answers a safety viewer; an archived item leaves it", async () => {
      const got = loadMust(await u.memberA.db.rpc("crew_compliance", { p_org: A, p_owner_type: "driver", p_owner_id: fx.driver }), "rpc");
      if (!kinds(got).includes("clearinghouse_query:2020-01-01")) throw new Error(JSON.stringify(got));
      loadMust(await svc.from("compliance_items").update({ archived_at: new Date().toISOString() }).eq("id", expired).select("id").single(), "archive");
      const after = loadMust(await u.memberA.db.rpc("crew_compliance", { p_org: A, p_owner_type: "driver", p_owner_id: fx.driver }), "rpc");
      if (kinds(after).includes("clearinghouse_query:2020-01-01")) throw new Error(JSON.stringify(after));
    });
  } finally {
    await setMemberAAccess(ctx, {});
    await svc.from("loads").update({ driver_id: null, trailer_id: null }).eq("id", fx.load);
    await svc.from("compliance_items").delete().in("id", [expired, later]);
  }
  void B;
}
// ── end Safety ──
// ── Maintenance (Phase 8): repair orders (migration 0013) ──
// The generic matrix covers repair_orders' rights (read with maintenance view,
// write with maintenance edit, no move to another room). These cases cover
// the rest: the counters are the database's alone; the state moves only
// through the three functions, which agree with src/lib/maintenance/
// status-machine.ts (scripts/qa-maintenance-parity.ts compares them step by
// step); the history is written by the trigger with the actor; the views are
// gated per room; the loads screens see a unit's open repair.

/** A repair order of room A's loadFixtures truck, written by `db` (owner A): reported today unless given. */
function repairRow(orgId) {
  return { organization_id: orgId, unit_type: "truck", truck_id: loadFx[orgId].truck, problem: "QA brake chamber leak", reported_on: accToday() };
}
const roRow = async (ctx, id) => loadMust(await ctx.svc.from("repair_orders").select("*").eq("id", id).single(), "read repair order");
const roNew = async (ctx, db, org, row) =>
  ltOk(await db.from("repair_orders").insert({ organization_id: org, unit_type: "truck", problem: "QA repair", reported_on: accToday(), ...row }).select("id").single(), "insert repair order").id;
const roCall = async (ctx, db, fn, org, id, extra = {}) => {
  const { updated_at } = await roRow(ctx, id);
  return db.rpc(fn, { p_org: org, p_id: id, p_expected_updated_at: updated_at, ...extra });
};

async function repairCountersCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, none } = ctx.expect;
  const T = "repair_order_number_counters";
  ok(await svc.from(T).upsert({ organization_id: A, period: "2901", last_value: 7 }));
  await check("owner A, viewer A and the platform admin cannot read repair order counters (42501)", async () => {
    denied(await u.ownerA.db.from(T).select("period").eq("organization_id", A));
    denied(await u.viewerA.db.from(T).select("period").eq("organization_id", A));
    denied(await u.platform.db.from(T).select("period").eq("organization_id", A));
  });
  await check("owner A cannot write counters or call next_repair_order_number (42501); the service key can", async () => {
    denied(await u.ownerA.db.from(T).insert({ organization_id: A, period: "2902", last_value: 1 }));
    denied(await u.ownerA.db.from(T).update({ last_value: 0 }).eq("organization_id", A).eq("period", "2901"));
    denied(await u.ownerA.db.rpc("next_repair_order_number", { p_org: A, p_at: "2029-01-15T12:00:00Z" }));
    const n = await svc.rpc("next_repair_order_number", { p_org: A, p_at: "2029-01-15T12:00:00Z" });
    if (n.error || n.data !== "RO-2901-0008") throw new Error(`service number ${JSON.stringify(n)}`);
  });
  await check("service key cannot move a counter to room B; anon reads nothing", async () => {
    denied(await svc.from(T).update({ organization_id: B }).eq("organization_id", A).eq("period", "2901"));
    none(await anon.from(T).select("period"));
  });
}

async function repairFunctionsCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { denied, count } = ctx.expect;
  await loadFixtures(ctx);
  const today = accToday();
  const truck = loadFx[A].truck;
  let id;
  try {
    await check("a new repair order gets RO-YYMM-NNNN from the database, whatever is posted, and is reported", async () => {
      id = await roNew(ctx, u.ownerA.db, A, { truck_id: truck, reported_on: "2026-01-02" });
      const r = await roRow(ctx, id);
      if (!/^RO-\d{4}-\d{4,}$/.test(r.ro_number) || r.status !== "reported" || r.created_by !== u.ownerA.id) throw new Error(JSON.stringify(r));
      denied(await u.ownerA.db.from("repair_orders").insert({ organization_id: A, unit_type: "truck", truck_id: truck, problem: "x", reported_on: today, ro_number: "RO-0000-0001" }));
      denied(await u.ownerA.db.from("repair_orders").insert({ organization_id: A, unit_type: "truck", truck_id: truck, problem: "x", reported_on: today, status: "completed" }));
    });
    await check("a client never writes the state, completion day, number or unit (42501)", async () => {
      denied(await u.ownerA.db.from("repair_orders").update({ status: "scheduled" }).eq("id", id));
      denied(await u.ownerA.db.from("repair_orders").update({ completed_on: today }).eq("id", id));
      denied(await u.ownerA.db.from("repair_orders").update({ truck_id: loadFx[B].truck }).eq("id", id));
      denied(await u.ownerA.db.from("repair_orders").update({ ro_number: "RO-0000-0002" }).eq("id", id));
    });
    await check("another room's truck, a reported day after today, a planned day before the report and an archived unit are refused", async () => {
      denied(await u.ownerA.db.from("repair_orders").insert({ organization_id: A, unit_type: "truck", truck_id: loadFx[B].truck, problem: "x", reported_on: today }), ["23503"]);
      ltRefused(await u.ownerA.db.from("repair_orders").insert({ organization_id: A, unit_type: "truck", truck_id: truck, problem: "x", reported_on: accToday("America/Chicago", 2) }), "reported_date_invalid");
      // Fix wave 1115, item 4: a planned day before the report, new or edited.
      ltRefused(await u.ownerA.db.from("repair_orders").insert({ organization_id: A, unit_type: "truck", truck_id: truck, problem: "x", reported_on: "2026-01-02", scheduled_on: "2026-01-01" }), "scheduled_date_before_report");
      ltRefused(await u.ownerA.db.from("repair_orders").update({ scheduled_on: "2026-01-01" }).eq("id", id).select("id"), "scheduled_date_before_report");
      const gone = loadMust(await svc.from("trailers").insert({ organization_id: A, unit_number: `QA-RO-ARCH-${Date.now() % 100000}`, archived_at: new Date().toISOString() }).select("id").single(), "archived trailer").id;
      ltRefused(await u.ownerA.db.from("repair_orders").insert({ organization_id: A, unit_type: "trailer", trailer_id: gone, problem: "x", reported_on: today }), "unit_archived");
    });
    await check("rights: room B's owner and a member without maintenance get not_found; the viewer forbidden; a stale version stale_record", async () => {
      ltRefused(await roCall(ctx, u.ownerB.db, "repair_order_advance", A, id), "not_found");
      ltRefused(await roCall(ctx, u.memberA.db, "repair_order_advance", A, id), "not_found");
      ltRefused(await roCall(ctx, u.viewerA.db, "repair_order_advance", A, id), "forbidden");
      ltRefused(await u.ownerA.db.rpc("repair_order_advance", { p_org: A, p_id: id, p_expected_updated_at: "2020-01-01T00:00:00Z" }), "stale_record");
      ltRefused(await roCall(ctx, u.ownerA.db, "repair_order_advance", B, id), "not_found");
    });
    await check("schedule needs a planned day; then scheduled → in service", async () => {
      ltRefused(await roCall(ctx, u.ownerA.db, "repair_order_advance", A, id), "scheduled_date_required");
      count(await u.ownerA.db.from("repair_orders").update({ scheduled_on: today, vendor: "QA Diesel" }, { count: "exact" }).eq("id", id), 1);
      ltOk(await roCall(ctx, u.ownerA.db, "repair_order_advance", A, id), "schedule");
      ltOk(await roCall(ctx, u.ownerA.db, "repair_order_advance", A, id), "start service");
      if ((await roRow(ctx, id)).status !== "in_service") throw new Error("not in service");
    });
    await check("complete: a day is required, not after today, not before the report; both costs (zero counts)", async () => {
      ltRefused(await roCall(ctx, u.ownerA.db, "repair_order_advance", A, id, { p_parts_cents: 0, p_labor_cents: 0 }), "completed_date_required");
      ltRefused(await roCall(ctx, u.ownerA.db, "repair_order_advance", A, id, { p_completed_on: accToday("America/Chicago", 2), p_parts_cents: 0, p_labor_cents: 0 }), "completed_date_in_future");
      ltRefused(await roCall(ctx, u.ownerA.db, "repair_order_advance", A, id, { p_completed_on: "2026-01-01", p_parts_cents: 0, p_labor_cents: 0 }), "completed_date_before_report");
      ltRefused(await roCall(ctx, u.ownerA.db, "repair_order_advance", A, id, { p_completed_on: today, p_parts_cents: 100 }), "cost_required");
      ltOk(await roCall(ctx, u.ownerA.db, "repair_order_advance", A, id, { p_completed_on: today, p_parts_cents: 125050, p_labor_cents: 0 }), "complete");
      const r = await roRow(ctx, id);
      if (r.status !== "completed" || r.completed_on !== today || r.parts_cents !== 125050 || r.labor_cents !== 0) throw new Error(JSON.stringify(r));
      ltRefused(await roCall(ctx, u.ownerA.db, "repair_order_advance", A, id), "no_next_step");
    });
    await check("a completed repair order changes only its costs, vendor, invoice and notes (repair_closed)", async () => {
      count(await u.ownerA.db.from("repair_orders").update({ labor_cents: 30000, vendor_invoice_number: "QA-77" }, { count: "exact" }).eq("id", id), 1);
      ltRefused(await u.ownerA.db.from("repair_orders").update({ problem: "Changed" }).eq("id", id), "repair_closed");
      denied(await u.ownerA.db.from("repair_orders").update({ labor_cents: null }).eq("id", id), ["23514"]);
    });
    await check("step back needs a note and clears the completion day; cancel is refused once completed", async () => {
      ltRefused(await roCall(ctx, u.ownerA.db, "repair_order_step_back", A, id, { p_note: "  " }), "note_required");
      ltRefused(await roCall(ctx, u.ownerA.db, "repair_order_step_back", A, id, { p_note: "x".repeat(501) }), "note_too_long");
      ltRefused(await roCall(ctx, u.ownerA.db, "repair_order_cancel", A, id), "cannot_cancel");
      ltOk(await roCall(ctx, u.ownerA.db, "repair_order_step_back", A, id, { p_note: "Invoice was wrong" }), "step back");
      const r = await roRow(ctx, id);
      if (r.status !== "in_service" || r.completed_on !== null || r.labor_cents !== 30000) throw new Error(JSON.stringify(r));
    });
    await check("cancel from in service with a note; a cancelled repair order is closed and has no step either way", async () => {
      ltOk(await roCall(ctx, u.ownerA.db, "repair_order_cancel", A, id, { p_note: "Unit sold" }), "cancel");
      const r = await roRow(ctx, id);
      if (r.status !== "cancelled" || !r.cancelled_at) throw new Error(JSON.stringify(r));
      ltRefused(await u.ownerA.db.from("repair_orders").update({ notes: "later" }).eq("id", id), "repair_closed");
      ltRefused(await roCall(ctx, u.ownerA.db, "repair_order_step_back", A, id, { p_note: "x" }), "no_previous_step");
      ltRefused(await roCall(ctx, u.ownerA.db, "repair_order_advance", A, id), "no_next_step");
    });
    await check("the history: every change with its note and actor, in order; no client writes it", async () => {
      const ev = loadMust(await svc.from("repair_order_events").select("from_status, to_status, note, actor_id").eq("repair_order_id", id).order("occurred_at").order("created_at"), "events");
      const got = ev.map((e) => `${e.from_status ?? "-"}>${e.to_status}${e.note ? `:${e.note}` : ""}`).join(" ");
      if (got !== "->reported reported>scheduled scheduled>in_service in_service>completed completed>in_service:Invoice was wrong in_service>cancelled:Unit sold") throw new Error(got);
      if (ev.some((e) => e.actor_id !== u.ownerA.id)) throw new Error("an event without its actor");
      denied(await u.ownerA.db.from("repair_order_events").insert({ organization_id: A, repair_order_id: id, to_status: "completed" }));
      denied(await u.ownerA.db.from("repair_order_events").update({ note: "x" }).eq("repair_order_id", id));
    });
  } finally {
    // Nothing to restore: the repair orders are swept with their room.
  }
}

async function repairViewsCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { rows, denied } = ctx.expect;
  const fx = await ltFixtures(ctx);
  const truck = fx.trucks[0];
  const load = await ltNew(ctx);
  const id = await roNew(ctx, u.ownerA.db, A, { truck_id: truck, problem: "QA air leak at the left brake chamber", scheduled_on: accToday() });
  try {
    await check("room B's owner reads none of A's repair_order_list, repair_order_event_list, repair_orders or repair_order_events", async () => {
      for (const v of ["repair_order_list", "repair_order_event_list", "repair_orders", "repair_order_events"]) rows(await u.ownerB.db.from(v).select("id").eq("organization_id", A), 0);
    });
    await check("a maintenance-only member reads the list with the unit's number and the history with names, but no trucks", async () => {
      await setMemberAAccess(ctx, { maintenance: "view" });
      const l = loadMust(await u.memberA.db.from("repair_order_list").select("unit_number, unit_type, total_cents, status").eq("organization_id", A).eq("id", id), "list");
      const t = loadMust(await svc.from("trucks").select("unit_number").eq("id", truck).single(), "truck");
      if (l.length !== 1 || l[0].unit_number !== t.unit_number || l[0].total_cents !== null || l[0].status !== "reported") throw new Error(JSON.stringify(l));
      const h = loadMust(await u.memberA.db.from("repair_order_event_list").select("to_status, actor_name").eq("organization_id", A).eq("repair_order_id", id), "history");
      if (h.length !== 1 || h[0].to_status !== "reported" || !h[0].actor_name) throw new Error(JSON.stringify(h));
      rows(await u.memberA.db.from("trucks").select("id").eq("organization_id", A), 0);
      const opts = await u.memberA.db.rpc("repair_unit_options", { p_org: A });
      if (opts.error || !opts.data.some((o) => o.id === truck && o.unit_type === "truck")) throw new Error(JSON.stringify(opts));
      denied(await u.memberA.db.rpc("repair_unit_options", { p_org: B }));
    });
    await check("the loads screens: no open repair while it is reported and not urgent; in service the card and the picker show it", async () => {
      await setMemberAAccess(ctx, { loads: "view" });
      const card = async () => loadMust(await u.memberA.db.from("load_list").select("truck_open_repair").eq("organization_id", A).eq("id", load).single(), "load_list").truck_open_repair;
      const picker = async () => {
        const o = await u.memberA.db.rpc("load_form_options", { p_org: A });
        if (o.error) throw new Error(o.error.message);
        return o.data.trucks.find((x) => x.id === truck).in_repair;
      };
      if ((await card()) !== null || (await picker()) !== false) throw new Error("an open repair before service");
      ltOk(await roCall(ctx, u.ownerA.db, "repair_order_advance", A, id), "schedule");
      ltOk(await roCall(ctx, u.ownerA.db, "repair_order_advance", A, id), "start service");
      const r = await card();
      if (!r || r.problem !== "QA air leak at the left brake chamber" || r.status !== "in_service" || (await picker()) !== true) throw new Error(JSON.stringify(r));
      // A loads-only member reads the line on his load, not the repair orders themselves.
      rows(await u.memberA.db.from("repair_order_list").select("id").eq("organization_id", A), 0);
      rows(await u.memberA.db.from("repair_orders").select("id").eq("organization_id", A), 0);
    });
    await check("a loads viewer learns a unit's open repair only through his room's loads: none for a unit no load carries (the picker's yes or no stays)", async () => {
      const spare = loadMust(await svc.from("trucks").insert({ organization_id: A, unit_number: `QA-RO-SP${Date.now() % 100000}` }).select("id").single(), "spare truck").id;
      const other = await roNew(ctx, u.ownerA.db, A, { truck_id: spare, problem: "QA spare truck repair", scheduled_on: accToday() });
      ltOk(await roCall(ctx, u.ownerA.db, "repair_order_advance", A, other), "schedule spare");
      ltOk(await roCall(ctx, u.ownerA.db, "repair_order_advance", A, other), "start spare");
      await setMemberAAccess(ctx, { loads: "edit" });
      const direct = (unit) => u.memberA.db.rpc("unit_open_repair", { p_org: A, p_unit_type: "truck", p_unit_id: unit });
      const none = await direct(spare);
      if (none.error || none.data !== null) throw new Error(`spare truck: ${JSON.stringify(none)}`);
      const onLoad = await direct(truck);
      if (onLoad.error || onLoad.data?.problem !== "QA air leak at the left brake chamber") throw new Error(`load's truck: ${JSON.stringify(onLoad)}`);
      const o = ltOk(await u.memberA.db.rpc("load_form_options", { p_org: A }), "options");
      const mark = o.trucks.find((x) => x.id === spare);
      if (mark.in_repair !== true || Object.keys(mark).some((k) => /repair_|problem|ro_number/.test(k))) throw new Error(JSON.stringify(mark));
      denied(await u.memberA.db.rpc("unit_in_repair", { p_org: A, p_unit_type: "truck", p_unit_id: spare }));
      denied(await u.memberA.db.rpc("unit_open_repair_row", { p_org: A, p_unit_type: "truck", p_unit_id: spare }));
      await setMemberAAccess(ctx, { maintenance: "view" });
      const m = await direct(spare);
      if (m.error || m.data?.problem !== "QA spare truck repair") throw new Error(`maintenance viewer: ${JSON.stringify(m)}`);
      ltOk(await roCall(ctx, u.ownerA.db, "repair_order_cancel", A, other), "cancel spare");
    });
    await check("a member with neither loads nor maintenance gets nothing from unit_open_repair", async () => {
      await setMemberAAccess(ctx, { trucks: "view" });
      const r = await u.memberA.db.rpc("unit_open_repair", { p_org: A, p_unit_type: "truck", p_unit_id: truck });
      if (r.error || r.data !== null) throw new Error(JSON.stringify(r));
    });
    await check("the service key reads the views as nobody: the gates hold for it too", async () => {
      rows(await svc.from("repair_order_list").select("id").eq("organization_id", A), 0);
      rows(await svc.from("repair_order_event_list").select("id").eq("organization_id", A), 0);
    });
  } finally {
    await setMemberAAccess(ctx, {});
    // The truck is shared with the load cases' fixtures: close the repair so it shows on no load.
    const r = await roRow(ctx, id);
    if (r.status !== "cancelled" && r.status !== "completed") ltOk(await roCall(ctx, u.ownerA.db, "repair_order_cancel", A, id), "cancel at the end");
  }
}
// ── end Maintenance ──

// ── Planner (Phase 9) ──
// planner_driver_list (dispatch:view) and planner_load_list (dispatch:view
// and loads:view): owner rights, each gated per room. The case checks the
// columns, which drivers and loads appear, the trip span rule (actual stamps
// first, then the appointments; a load without stops has none), the module
// gates one by one, room isolation, another room's owner, the room switched
// off, the service key, anon and that both views are read-only.
let plSeq = 0;
async function plannerViewsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, none } = ctx.expect;
  const DV = "planner_driver_list";
  const LV = "planner_load_list";
  // Company rules (2026-11-16): the CDL and medical card dates, so the board offers no "Assign here" on a driver the server would refuse.
  const DRIVER_COLUMNS = ["driver_id", "organization_id", "driver_number", "driver_name", "driver_status", "truck_id", "truck_unit", "driver_cdl_expires_on", "driver_medical_card_expires_on",
    // Dispatchers (0042): the row details.
    "dispatcher_member_id", "dispatcher_name", "co_seat_driver_name", "trailer_id", "trailer_unit", "equipment_type", "next_available_city", "next_available_state", "next_available_at"];
  const LOAD_COLUMNS = [
    "id", "organization_id", "load_number", "customer_ref", "status", "driver_id", "customer_name",
    "first_pickup_city", "first_pickup_state", "first_pickup_at", "first_pickup_end", "first_pickup_tz",
    "last_delivery_city", "last_delivery_state", "last_delivery_at", "last_delivery_end", "trip_start", "trip_end",
    "co_driver_id", "co_driver_name", // Dispatchers (0042)
    "first_pickup_fcfs", "last_delivery_fcfs", // FCFS windows (0046)
  ];
  const one = async (org, T, row) => tmMust(await svc.from(T).insert({ organization_id: org, ...row }).select("id").single(), T).id;
  const n = ++plSeq;
  const driver = (org, tag, extra = {}) => one(org, "drivers", { driver_number: `QA-PL${n}${tag}`, first_name: "Nell", last_name: `Planner ${n}${tag}`, status: "active", ...extra });

  // Room A: an active driver with a truck, a terminated one, an archived one; a customer and two places.
  const d1 = await driver(A, "A1");
  const dTerm = await driver(A, "A2", { status: "terminated", hired_on: "2025-01-02", terminated_on: "2026-01-05" });
  const dGone = await driver(A, "A3", { archived_at: new Date().toISOString() });
  const t1 = await one(A, "trucks", { unit_number: `QA-PLT${n}` });
  await tmFixture.assign(svc, A, d1, t1);
  const customer = await one(A, "customers", { name: `QA Planner Freight ${n}` });
  const from = await one(A, "places", { name: `QA Planner Mill ${n}`, address_line1: "100 Mill Rd", city: "Joliet", state: "IL", timezone: "America/Chicago" });
  const to = await one(A, "places", { name: `QA Planner DC ${n}`, address_line1: "200 Dock St", city: "Columbus", state: "OH", timezone: "America/New_York" });
  const load = (row) => one(A, "loads", { customer_id: customer, ...row });
  const stops = async (loadId, list) =>
    tmMust(await svc.from("load_stops").insert(list.map((st, i) => ({ organization_id: A, load_id: loadId, sequence: i + 1, place_id: i === 0 ? from : to, ...st }))).select("id"), "stops");

  // Under way: arrived at the pickup 30 min early; the delivery not reached → start = arrival, end = the delivery's window end.
  const lRoad = await load({ status: "en_route_to_receiver", driver_id: d1, truck_id: t1, customer_ref: `QA-PL-ROAD-${n}` });
  await stops(lRoad, [
    { stop_type: "pickup", appointment_start: "2030-03-04T14:00:00Z", appointment_end: "2030-03-04T16:00:00Z", arrived_at: "2030-03-04T13:30:00Z", departed_at: "2030-03-04T15:00:00Z" },
    { stop_type: "delivery", appointment_start: "2030-03-05T13:00:00Z", appointment_end: "2030-03-05T17:00:00Z" },
  ]);
  // Delivered: left the receiver before its window closed → end = departure (delivered_at is later: the click).
  const lDone = await load({ status: "delivered", driver_id: d1, truck_id: t1, delivered_at: "2030-03-07T20:00:00Z" });
  await stops(lDone, [
    { stop_type: "pickup", appointment_start: "2030-03-06T14:00:00Z", arrived_at: "2030-03-06T14:10:00Z", departed_at: "2030-03-06T15:00:00Z" },
    { stop_type: "delivery", appointment_start: "2030-03-07T13:00:00Z", appointment_end: "2030-03-07T18:00:00Z", arrived_at: "2030-03-07T13:20:00Z", departed_at: "2030-03-07T15:40:00Z" },
  ]);
  // Booked, no crew, planned only: the delivery without an end → its start.
  const lBooked = await load({ status: "booked" });
  await stops(lBooked, [
    { stop_type: "pickup", appointment_start: "2030-03-08T14:00:00Z" },
    { stop_type: "delivery", appointment_start: "2030-03-09T13:00:00Z" },
  ]);
  // Assigned without stops: no span. Cancelled and archived: never listed.
  const lBare = await load({ status: "assigned", driver_id: d1, truck_id: t1 });
  const lCancelled = await load({ status: "cancelled", cancelled_at: new Date().toISOString() });
  const lArchived = await load({ status: "booked", archived_at: new Date().toISOString() });
  const loadIds = [lRoad, lDone, lBooked, lBare, lCancelled, lArchived];
  const driverIds = [d1, dTerm, dGone];

  // Room B: its own driver and load.
  const dB = await driver(B, "B1");
  const customerB = await one(B, "customers", { name: `QA Planner Freight B ${n}` });
  const lB = await one(B, "loads", { customer_id: customerB });

  const readLoads = (db) => db.from(LV).select("*").eq("organization_id", A).in("id", loadIds);
  const readDrivers = (db) => db.from(DV).select("*").eq("organization_id", A).in("driver_id", driverIds);
  const modulesA = tmMust(await svc.from("organizations").select("enabled_modules").eq("id", A).single(), "modules").enabled_modules;
  const same = (a, b) => (a === null || b === null ? a === b : Date.parse(a) === Date.parse(b));

  try {
    await check("owner A: the live drivers only (not terminated, not archived), with exactly the listed columns and the truck", async () => {
      const r = await readDrivers(u.ownerA.db);
      rows(r, 1);
      const row = r.data[0];
      if (JSON.stringify(Object.keys(row).sort()) !== JSON.stringify([...DRIVER_COLUMNS].sort())) throw new Error(`columns: ${Object.keys(row).join(", ")}`);
      if (row.driver_id !== d1 || row.organization_id !== A || row.truck_id !== t1 || row.truck_unit !== `QA-PLT${n}` || row.driver_name !== `Nell Planner ${n}A1` || row.driver_status !== "active") {
        throw new Error(JSON.stringify(row));
      }
    });
    await check("owner A: every load but the cancelled and the archived, with exactly the listed columns", async () => {
      const r = await readLoads(u.ownerA.db);
      rows(r, 4);
      const ids = r.data.map((x) => x.id).sort();
      if (JSON.stringify(ids) !== JSON.stringify([lRoad, lDone, lBooked, lBare].sort())) throw new Error(JSON.stringify(ids));
      for (const row of r.data) if (JSON.stringify(Object.keys(row).sort()) !== JSON.stringify([...LOAD_COLUMNS].sort())) throw new Error(`columns: ${Object.keys(row).join(", ")}`);
    });
    await check("the trip span: actual stamps first, then the appointments; none without stops", async () => {
      const by = Object.fromEntries(tmMust(await readLoads(u.ownerA.db), "read").map((x) => [x.id, x]));
      const want = {
        [lRoad]: ["2030-03-04T13:30:00Z", "2030-03-05T17:00:00Z"],
        [lDone]: ["2030-03-06T14:10:00Z", "2030-03-07T15:40:00Z"],
        [lBooked]: ["2030-03-08T14:00:00Z", "2030-03-09T13:00:00Z"],
        [lBare]: [null, null],
      };
      for (const [id, [s, e]] of Object.entries(want)) {
        if (!same(by[id].trip_start, s) || !same(by[id].trip_end, e)) throw new Error(`${id}: ${by[id].trip_start} → ${by[id].trip_end}, want ${s} → ${e}`);
      }
      const road = by[lRoad];
      if (road.first_pickup_city !== "Joliet" || road.first_pickup_state !== "IL" || road.last_delivery_city !== "Columbus" || road.last_delivery_state !== "OH"
          || road.first_pickup_tz !== "America/Chicago" || road.customer_name !== `QA Planner Freight ${n}` || road.driver_id !== d1 || road.status !== "en_route_to_receiver"
          || !same(road.first_pickup_at, "2030-03-04T14:00:00Z") || !same(road.last_delivery_end, "2030-03-05T17:00:00Z")) {
        throw new Error(JSON.stringify(road));
      }
    });
    await check("the week filter the board sends finds the trips that overlap the week and only them", async () => {
      const week = (gte, lt) => u.ownerA.db.from(LV).select("id").eq("organization_id", A).in("id", loadIds).lt("trip_start", lt).gte("trip_end", gte).order("id");
      const ids = async (gte, lt) => tmMust(await week(gte, lt), "week").map((x) => x.id).sort();
      if (JSON.stringify(await ids("2030-03-05T00:00:00Z", "2030-03-06T00:00:00Z")) !== JSON.stringify([lRoad])) throw new Error("the week of the 5th");
      if (JSON.stringify(await ids("2030-03-04T00:00:00Z", "2030-03-11T00:00:00Z")) !== JSON.stringify([lRoad, lDone, lBooked].sort())) throw new Error("the week of the 4th");
      rows(await u.ownerA.db.from(LV).select("id").eq("organization_id", A).in("id", loadIds).is("trip_start", null), 1);
    });
    await check("viewer A (every module at view) and the platform admin read both views", async () => {
      rows(await readDrivers(u.viewerA.db), 1);
      rows(await readLoads(u.viewerA.db), 4);
      rows(await readDrivers(u.platform.db), 1);
      rows(await readLoads(u.platform.db), 4);
    });
    await check("the module gates: drivers need dispatch; loads need dispatch and loads", async () => {
      const cases = [
        [{}, 0, 0],
        [{ loads: "edit", drivers: "edit", trucks: "edit", customers: "edit", places: "edit", accounting: "edit", admin: "view" }, 0, 0],
        [{ dispatch: "view" }, 1, 0],
        [{ loads: "view" }, 0, 0],
        [{ dispatch: "view", loads: "view" }, 1, 4],
      ];
      for (const [access, nDrivers, nLoads] of cases) {
        await setMemberAAccess(ctx, access);
        rows(await readDrivers(u.memberA.db), nDrivers);
        rows(await readLoads(u.memberA.db), nLoads);
      }
      // The gate is the view's own: the base tables stay closed to a dispatch-only member.
      await setMemberAAccess(ctx, { dispatch: "view" });
      rows(await u.memberA.db.from("drivers").select("id").eq("organization_id", A).in("id", driverIds), 0);
      // Security review (0042): the next availability comes from the loads, so a dispatch-only member gets none,
      // and dispatcher_summary (load counts) needs loads too; with loads the board shows the delivery's city.
      const next = async () => loadMust(await u.memberA.db.from(DV).select("next_available_city, next_available_state, next_available_at").eq("organization_id", A).eq("driver_id", d1), "next")[0];
      const hidden = await next();
      if (!hidden || hidden.next_available_city !== null || hidden.next_available_state !== null || hidden.next_available_at !== null) throw new Error(`dispatch only: ${JSON.stringify(hidden)}`);
      denied(await u.memberA.db.rpc("dispatcher_summary", { p_org: A }));
      await setMemberAAccess(ctx, { dispatch: "view", loads: "view" });
      const shown = await next();
      if (!shown || shown.next_available_city !== "Columbus" || shown.next_available_state !== "OH" || !shown.next_available_at) throw new Error(`dispatch and loads: ${JSON.stringify(shown)}`);
      ok(await u.memberA.db.rpc("dispatcher_summary", { p_org: A }));
    });
    await check("a deactivated dispatch and loads member reads 0", async () => {
      await setMemberAAccess(ctx, { dispatch: "view", loads: "view" });
      tmMust(await svc.from("organization_members").update({ is_active: false }).eq("organization_id", A).eq("user_id", u.memberA.id).select("id").single(), "deactivate");
      try {
        rows(await readDrivers(u.memberA.db), 0);
        rows(await readLoads(u.memberA.db), 0);
      } finally {
        tmMust(await svc.from("organization_members").update({ is_active: true }).eq("organization_id", A).eq("user_id", u.memberA.id).select("id").single(), "reactivate");
      }
    });
    await setMemberAAccess(ctx, {});
    await check("owner B reads none of A's rows, with or without the room filter, and its own", async () => {
      rows(await readDrivers(u.ownerB.db), 0);
      rows(await readLoads(u.ownerB.db), 0);
      rows(await u.ownerB.db.from(DV).select("driver_id").in("driver_id", [...driverIds, dB]), 1);
      rows(await u.ownerB.db.from(LV).select("id").in("id", [...loadIds, lB]), 1);
    });
    await check("with dispatch, or loads, switched off in room A even its owner reads 0 there", async () => {
      for (const off of ["dispatch", "loads"]) {
        tmMust(await svc.from("organizations").update({ enabled_modules: modulesA.filter((m) => m !== off) }).eq("id", A).select("id").single(), `disable ${off}`);
        try {
          rows(await readLoads(u.ownerA.db), 0);
          rows(await readDrivers(u.ownerA.db), off === "dispatch" ? 0 : 1);
        } finally {
          tmMust(await svc.from("organizations").update({ enabled_modules: modulesA }).eq("id", A).select("id").single(), "restore modules");
        }
      }
    });
    await check("two rooms: member A with the rights in A and B sees both without the room filter, only A's with it", async () => {
      try {
        await setMemberAAccess(ctx, { dispatch: "view", loads: "view" });
        tmMust(await svc.from("organization_members").insert({ organization_id: B, user_id: u.memberA.id, module_access: { dispatch: "view", loads: "view" } }).select("id").single(), "membership in B");
        const bound = await u.memberA.db.from(LV).select("id, organization_id").eq("organization_id", A).in("id", [lRoad, lB]);
        ok(bound);
        if (bound.data.length !== 1 || bound.data[0].id !== lRoad) throw new Error(JSON.stringify(bound.data));
        rows(await u.memberA.db.from(LV).select("id").in("id", [lRoad, lB]), 2);
        rows(await u.memberA.db.from(DV).select("driver_id").eq("organization_id", A).in("driver_id", [d1, dB]), 1);
        rows(await u.memberA.db.from(DV).select("driver_id").in("driver_id", [d1, dB]), 2);
      } finally {
        await svc.from("organization_members").delete().eq("organization_id", B).eq("user_id", u.memberA.id);
        await setMemberAAccess(ctx, {});
      }
    });
    await check("the service key reads 0 rows from the views (it has no user)", async () => {
      rows(await readDrivers(svc), 0);
      rows(await readLoads(svc), 0);
    });
    await check("anon reads nothing", async () => {
      none(await anon.from(DV).select("driver_id"));
      none(await anon.from(LV).select("id"));
    });
    await check("both views are read-only", async () => {
      denied(await u.ownerA.db.from(DV).update({ driver_name: "X" }).eq("driver_id", d1), ["42501", "55000"]);
      denied(await u.ownerA.db.from(DV).delete().eq("driver_id", d1), ["42501", "55000"]);
      denied(await u.ownerA.db.from(LV).update({ status: "booked" }).eq("id", lRoad), ["42501", "55000"]);
      denied(await u.ownerA.db.from(LV).delete().eq("id", lRoad), ["42501", "55000"]);
      denied(await u.ownerA.db.from(LV).insert({ id: lRoad, organization_id: A }), ["42501", "55000"]);
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}
// ── end Planner ──

// ── Stats charts (Phase 6b): the stats functions (migrations 0011 §4, 0013 §10) ──
// Room A's loads here are delivered through the functions, then dated in
// March 2031 with the service key (no other case uses those days), so the
// sums are exact. Weeks start on Sunday: 2031-03-02 and 2031-03-09. Rooms are
// in America/Chicago (the default); New York moves the day boundaries.
//   S1: entered 2031-03-03 15:00Z, picked up 2031-03-04 14:00Z, delivered
//       2031-03-09 05:30Z (Sat Mar 8 in Chicago), spot, 100.0 loaded and
//       10.0 empty miles, no sales rep;
//   S2: entered 2031-03-09 05:59Z (Mar 8 in Chicago, Mar 9 00:59 in New
//       York), delivered 2031-03-09 06:30Z (Sun Mar 9), contract, 200.0
//       loaded miles, owner A as sales rep.
// Each has $2,500.00 linehaul and $300.50 fuel surcharge. Not counted: an
// archived delivered load the same day; room B's delivered load.

const stCall = (db, fn, args) => db.rpc(fn, args);
const stRange = (org, from, to, extra = {}) => ({ p_org: org, p_from: from, p_to: to, ...extra });
function stSame(got, want, what) {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}
const stPick = (rows, keys) => rows.map((r) => Object.fromEntries(keys.map((k) => [k, r[k]])));

async function statsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied } = ctx.expect;
  const owner = u.ownerA.db;
  const set = async (T, id, patch, what) => loadMust(await svc.from(T).update(patch).eq("id", id).select("id").single(), what);
  const fx = await ltFixtures(ctx);
  const ownerMember = loadMust(await svc.from("organization_members").select("id").eq("organization_id", A).eq("user_id", u.ownerA.id).single(), "owner A's membership").id;

  const s1 = await accDelivered(ctx, { ready: false });
  const s2 = await accDelivered(ctx, { ready: false });
  await set("loads", s1, { created_at: "2031-03-03T15:00:00Z", delivered_at: "2031-03-09T05:30:00Z", loaded_mi: 100, empty_mi: 10 }, "date S1");
  await set("loads", s2, { created_at: "2031-03-09T05:59:00Z", delivered_at: "2031-03-09T06:30:00Z", loaded_mi: 200, empty_mi: null, load_type: "contract", sales_rep_member_id: ownerMember }, "date S2");
  const firstPickup = (await ltStops(ctx, s1)).find((x) => x.stop_type === "pickup");
  await set("load_stops", firstPickup.id, { arrived_at: "2031-03-04T13:00:00Z", departed_at: "2031-03-04T14:00:00Z" }, "S1 pickup");
  const archived = await accDelivered(ctx, { ready: false });
  await set("loads", archived, { created_at: "2031-03-05T15:00:00Z", delivered_at: "2031-03-09T12:00:00Z", archived_at: new Date().toISOString() }, "archive");
  const inB = await accDelivered(ctx, { org: B, db: u.ownerB.db, ready: false });
  await set("loads", inB, { created_at: "2031-03-05T15:00:00Z", delivered_at: "2031-03-10T15:00:00Z", loaded_mi: 900 }, "date B's load");

  // Repair orders, written with the service key as completed: a truck's in the week of Mar 2, a trailer's in the week of Mar 9; an archived one and room B's not counted.
  const ro = async (org, row) =>
    loadMust(await svc.from("repair_orders").insert({ organization_id: org, problem: "QA stats repair", reported_on: "2026-01-02", scheduled_on: "2026-01-02", status: "completed", ...row }).select("id").single(), "repair order").id;
  await ro(A, { unit_type: "truck", truck_id: fx.trucks[1], completed_on: "2031-03-05", parts_cents: 10000, labor_cents: 5000 });
  await ro(A, { unit_type: "trailer", trailer_id: fx.trailers[0], completed_on: "2031-03-10", parts_cents: 0, labor_cents: 20000 });
  await ro(A, { unit_type: "truck", truck_id: fx.trucks[1], completed_on: "2031-03-06", parts_cents: 99900, labor_cents: 0, archived_at: new Date().toISOString() });
  const fxB = await ltFixtures(ctx, B);
  await ro(B, { unit_type: "truck", truck_id: fxB.trucks[0], completed_on: "2031-03-05", parts_cents: 77700, labor_cents: 0 });

  // Units for the ownership by month: T1 trip lease, created 2031-03-01 05:30Z (Feb 28 in Chicago, Mar 1 in New York);
  // T2 trip lease, created 2030-12-01 and archived 2031-02-01 05:30Z (Jan 31 in Chicago, Feb 1 in New York).
  const truckNo = () => `QA-ST${++ltSeq}`;
  loadMust(await svc.from("trucks").insert({ organization_id: A, unit_number: truckNo(), ownership: "trip_lease", created_at: "2031-03-01T05:30:00Z" }).select("id").single(), "T1");
  loadMust(
    await svc.from("trucks").insert({ organization_id: A, unit_number: truckNo(), ownership: "trip_lease", created_at: "2030-12-01T12:00:00Z", archived_at: "2031-02-01T05:30:00Z" }).select("id").single(),
    "T2",
  );
  const tripLease = async () => {
    const rows = ltOk(await stCall(owner, "stats_fleet_ownership", stRange(A, "2030-12-01", "2031-03-31")), "ownership");
    const n = (m) => rows.find((r) => r.month_start === m && r.unit_type === "truck" && r.ownership === "trip_lease")?.units ?? 0;
    return ["2030-12-01", "2031-01-01", "2031-02-01", "2031-03-01"].map(n);
  };

  const day = (d, k, loads, linehaul) => ({ day: d, dispatcher_member_id: k, loads, linehaul_cents: linehaul });
  const movedRow = (d) => ({ day: d, loads: 1, linehaul_cents: 250000, fuel_surcharge_cents: 30050, detention_cents: 0, lumper_cents: 0, storage_cents: 0, misc_cents: 0 });
  const weekly = [
    { week_start: "2031-03-02", load_type: "spot", loads: 1, revenue_cents: 280050, linehaul_cents: 250000, loaded_tenths: 1000, empty_tenths: 100, miles_revenue_cents: 280050 },
    { week_start: "2031-03-09", load_type: "contract", loads: 1, revenue_cents: 280050, linehaul_cents: 250000, loaded_tenths: 2000, empty_tenths: 0, miles_revenue_cents: 280050 },
  ];
  const WEEKLY_KEYS = Object.keys(weekly[0]);
  try {
    await check("stats_entered: the loads created on each day of the room's zone with their linehaul; archived and room B's left out", async () => {
      const got = ltOk(await stCall(owner, "stats_entered", stRange(A, "2031-03-01", "2031-03-14")), "entered");
      stSame(stPick(got, ["day", "dispatcher_member_id", "loads", "linehaul_cents"]), [day("2031-03-03", null, 1, 250000), day("2031-03-08", null, 1, 250000)], "entered");
      stSame(ltOk(await stCall(owner, "stats_entered", stRange(A, "2031-03-14", "2031-03-01")), "reversed").length, 2, "reversed range");
    });

    await check("stats_moved: delivered by delivery day, picked up by the first pickup's departure, every kind of charge; an unknown choice is invalid_choice", async () => {
      const del = ltOk(await stCall(owner, "stats_moved", stRange(A, "2031-03-01", "2031-03-14", { p_by: "delivered" })), "delivered");
      stSame(del, [movedRow("2031-03-08"), movedRow("2031-03-09")], "delivered");
      const pu = ltOk(await stCall(owner, "stats_moved", stRange(A, "2031-03-01", "2031-03-14", { p_by: "picked_up" })), "picked up");
      stSame(pu, [movedRow("2031-03-04")], "picked up");
      ltRefused(await stCall(owner, "stats_moved", stRange(A, "2031-03-01", "2031-03-14", { p_by: "loaded" })), "invalid_choice");
    });

    await check("stats_weekly: by week from Sunday and load type, exact cents and tenths; 53 weeks pass, one day more is period_too_long", async () => {
      stSame(stPick(ltOk(await stCall(owner, "stats_weekly", stRange(A, "2031-03-02", "2031-03-15")), "weekly"), WEEKLY_KEYS), weekly, "weekly");
      ltOk(await stCall(owner, "stats_weekly", stRange(A, "2031-01-01", "2032-01-06")), "371 days");
      ltRefused(await stCall(owner, "stats_weekly", stRange(A, "2031-01-01", "2032-01-07")), "period_too_long");
      ltRefused(await stCall(owner, "stats_sales", stRange(A, "2032-01-07", "2031-01-01")), "period_too_long");
      ltRefused(await stCall(owner, "stats_maintenance", stRange(A, "2031-01-01", "2032-01-07")), "period_too_long");
      ltRefused(await stCall(owner, "stats_weekly", stRange(A, null, "2031-03-15")), "period_invalid");
    });

    await check("stats_sales: by week and sales rep, named; a load without one under a null key", async () => {
      const got = ltOk(await stCall(owner, "stats_sales", stRange(A, "2031-03-02", "2031-03-15")), "sales");
      stSame(stPick(got, ["week_start", "sales_rep_member_id", "inactive", "loads", "revenue_cents"]), [
        { week_start: "2031-03-02", sales_rep_member_id: null, inactive: false, loads: 1, revenue_cents: 280050 },
        { week_start: "2031-03-09", sales_rep_member_id: ownerMember, inactive: false, loads: 1, revenue_cents: 280050 },
      ], "sales");
      if (got[0].sales_rep_name !== null || !(typeof got[1].sales_rep_name === "string" && got[1].sales_rep_name.length > 0)) throw new Error(JSON.stringify(got));
    });

    await check("stats_maintenance: completed cost by week of completion and unit type; archived and room B's left out", async () => {
      const got = ltOk(await stCall(owner, "stats_maintenance", stRange(A, "2031-03-02", "2031-03-15")), "maintenance");
      stSame(got, [
        { week_start: "2031-03-02", unit_type: "truck", orders: 1, cost_cents: 15000 },
        { week_start: "2031-03-09", unit_type: "trailer", orders: 1, cost_cents: 20000 },
      ], "maintenance");
    });

    await check("stats_fleet_ownership: units alive at each month's end in the room's zone, archived ones until their archive", async () => {
      const [dec, jan, feb, mar] = await tripLease();
      stSame([dec - jan, feb - jan, mar - feb], [1, 1, 0], "Chicago month ends");
    });

    await check("the day boundaries follow the room's zone: New York moves S2's entry to Mar 9 and the units across the month ends", async () => {
      await set("organizations", A, { timezone: "America/New_York" }, "zone to New York");
      try {
        const got = ltOk(await stCall(owner, "stats_entered", stRange(A, "2031-03-01", "2031-03-14")), "entered in New York");
        stSame(stPick(got, ["day", "loads"]), [{ day: "2031-03-03", loads: 1 }, { day: "2031-03-09", loads: 1 }], "entered in New York");
        const [dec, jan, feb, mar] = await tripLease();
        stSame([dec - feb, jan - feb, mar - feb], [1, 1, 1], "New York month ends");
      } finally {
        await set("organizations", A, { timezone: "America/Chicago" }, "zone back");
      }
    });

    await check("stats_trucks_by_hour: an active truck counts free, busy from its load's assignment on; an inactive one not at all", async () => {
      const today = accToday();
      const hours = async () => {
        const rows = ltOk(await stCall(owner, "stats_trucks_by_hour", { p_org: A, p_day: today }), "by hour");
        return new Map(rows.map((r) => [Date.parse(r.hour_start), r]));
      };
      const diff = (a, b) => [...b.keys()].filter((k) => a.has(k)).map((k) => [k, b.get(k).busy - a.get(k).busy, b.get(k).free - a.get(k).free]);
      const before = await hours();
      if (before.size === 0) throw new Error("no hour of today has begun");
      const truck = loadMust(await svc.from("trucks").insert({ organization_id: A, unit_number: truckNo() }).select("id").single(), "truck").id;
      const driver = loadMust(await svc.from("drivers").insert({ organization_id: A, driver_number: `QA-SD${++ltSeq}`, first_name: "Sam", last_name: "Hour", status: "active" }).select("id").single(), "driver").id;
      const added = await hours();
      if (!diff(before, added).every(([, busy, free]) => busy === 0 && free === 1)) throw new Error(`a new truck: ${JSON.stringify(diff(before, added))}`);
      const load = await ltNew(ctx, { extra: { driver_id: driver, truck_id: truck } });
      try {
        const assigned = (await ltEvents(ctx, load)).filter((e) => e.field === "status" && e.to_status === "assigned").at(-1);
        if (!assigned) throw new Error("no assigned step");
        const at = Date.parse(assigned.occurred_at);
        const onLoad = await hours();
        for (const [k, busy, free] of diff(added, onLoad)) {
          const want = k + 3_600_000 > at ? [1, -1] : [0, 0];
          if (busy !== want[0] || free !== want[1]) throw new Error(`hour ${new Date(k).toISOString()}: busy ${busy}, free ${free}, want ${want}`);
        }
        await set("trucks", truck, { status: "inactive" }, "truck inactive");
        const inactive = await hours();
        if (!diff(before, inactive).every(([, busy, free]) => busy === 0 && free === 0)) throw new Error(`an inactive truck: ${JSON.stringify(diff(before, inactive))}`);
        ltRefused(await stCall(owner, "stats_trucks_by_hour", { p_org: A, p_day: null }), "period_invalid");
      } finally {
        await set("trucks", truck, { status: "active" }, "truck active");
        ltOk(await ltCancel(ctx, load), "cancel the load");
      }
    });

    await check("rights: room B's owner, a member without rights and a loads editor are forbidden in room A; anon is refused; reports view alone is enough", async () => {
      const calls = [
        ["stats_entered", stRange(A, "2031-03-01", "2031-03-14")],
        ["stats_moved", stRange(A, "2031-03-01", "2031-03-14", { p_by: "delivered" })],
        ["stats_weekly", stRange(A, "2031-03-02", "2031-03-15")],
        ["stats_sales", stRange(A, "2031-03-02", "2031-03-15")],
        ["stats_fleet_ownership", stRange(A, "2031-01-01", "2031-03-31")],
        ["stats_trucks_by_hour", { p_org: A, p_day: "2031-03-09" }],
        ["stats_maintenance", stRange(A, "2031-03-02", "2031-03-15")],
      ];
      for (const [fn, args] of calls) {
        ltRefused(await stCall(u.ownerB.db, fn, args), "forbidden");
        ltRefused(await stCall(u.memberA.db, fn, args), "forbidden");
        denied(await stCall(anon, fn, args));
      }
      // An unknown choice says nothing to a caller without the right.
      ltRefused(await stCall(u.memberA.db, "stats_moved", stRange(A, "2031-03-01", "2031-03-14", { p_by: "loaded" })), "forbidden");
      // Nobody calls the helper.
      denied(await stCall(owner, "stats_period", stRange(A, "2031-03-01", "2031-03-14")));
      await setMemberAAccess(ctx, { loads: "edit", maintenance: "edit", trucks: "edit" });
      ltRefused(await stCall(u.memberA.db, "stats_weekly", stRange(A, "2031-03-02", "2031-03-15")), "forbidden");
      ltRefused(await stCall(u.memberA.db, "stats_maintenance", stRange(A, "2031-03-02", "2031-03-15")), "forbidden");
      await setMemberAAccess(ctx, { reports: "view" });
      stSame(stPick(ltOk(await stCall(u.memberA.db, "stats_weekly", stRange(A, "2031-03-02", "2031-03-15")), "reports view only"), WEEKLY_KEYS), weekly, "reports view only");
      stSame(ltOk(await stCall(u.memberA.db, "stats_maintenance", stRange(A, "2031-03-02", "2031-03-15")), "maintenance with reports view").length, 2, "maintenance with reports view");
      stSame(ltOk(await stCall(u.platform.db, "stats_weekly", stRange(A, "2031-03-02", "2031-03-15")), "platform admin").length, 2, "platform admin");
    });

    await check("room B sees its own week only; a room with Reports switched off answers nobody but the platform", async () => {
      const b = ltOk(await stCall(u.ownerB.db, "stats_weekly", stRange(B, "2031-03-02", "2031-03-15")), "room B");
      stSame(stPick(b, ["week_start", "loads", "loaded_tenths"]), [{ week_start: "2031-03-09", loads: 1, loaded_tenths: 9000 }], "room B");
      const bm = ltOk(await stCall(u.ownerB.db, "stats_maintenance", stRange(B, "2031-03-02", "2031-03-15")), "room B maintenance");
      stSame(stPick(bm, ["week_start", "cost_cents"]), [{ week_start: "2031-03-02", cost_cents: 77700 }], "room B maintenance");
      const { enabled_modules } = loadMust(await svc.from("organizations").select("enabled_modules").eq("id", A).single(), "modules");
      await set("organizations", A, { enabled_modules: enabled_modules.filter((m) => m !== "reports") }, "reports off");
      try {
        ltRefused(await stCall(owner, "stats_weekly", stRange(A, "2031-03-02", "2031-03-15")), "forbidden");
        ltRefused(await stCall(owner, "stats_trucks_by_hour", { p_org: A, p_day: "2031-03-09" }), "forbidden");
      } finally {
        await set("organizations", A, { enabled_modules }, "reports back on");
      }
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}
// ── end Stats charts (Phase 6b) ──

// ── Payroll (Phase 10): pay terms, one-off amounts, settlements (migration 0015) ──
// The rights (read with payroll view, write terms and amounts with payroll
// edit, settlements only through their functions), the build of a week in
// the room's zone across a DST night, each line's amount (the same numbers
// src/lib/payroll/calc.test.ts states; scripts/qa-payroll-parity.ts compares
// the two rules scenario by scenario), a load paid once, escrow up to its
// target, the states and the views a payroll user without the drivers or
// loads right reads. Rooms are in America/Chicago. The cases set member A's
// rights themselves (`module: null` in CASES: room B keeps payroll off, which
// the platform checks of qa-rls.mjs use as their switched-off module).

let pySeq = 0;
/** A fresh driver of room `org` (service key), so other cases' loads never reach these weeks. */
const pyDriver = async (ctx, org = ctx.A) =>
  loadMust(await ctx.svc.from("drivers").insert({ organization_id: org, driver_number: `QA-PY${++pySeq}`, first_name: "Pat", last_name: `Payne ${pySeq}`, status: "active" }).select("id").single(), "payroll driver").id;
const pyTruck = async (ctx) => loadMust(await ctx.svc.from("trucks").insert({ organization_id: ctx.A, unit_number: `QA-PYT${++pySeq}` }).select("id").single(), "payroll truck").id;
/** A delivered load of room A written by the service key: its Delivered step at `at`, its miles and charges, a pickup in Peoria, IL and a delivery in Omaha, NE. */
async function pyLoad(ctx, { driver, truck, at, loaded = null, empty = null, charges = [] }) {
  const fx = await ltFixtures(ctx);
  const id = loadMust(
    await ctx.svc.from("loads").insert({ organization_id: ctx.A, customer_id: fx.customer, driver_id: driver, truck_id: truck, status: "delivered", delivered_at: at, loaded_mi: loaded, empty_mi: empty }).select("id").single(),
    "payroll load",
  ).id;
  loadMust(
    await ctx.svc.from("load_stops").insert([
      { organization_id: ctx.A, load_id: id, sequence: 1, stop_type: "pickup", place_id: fx.pickups[0], appointment_start: "2026-03-01T14:00:00Z" },
      { organization_id: ctx.A, load_id: id, sequence: 2, stop_type: "delivery", place_id: fx.deliveries[0], appointment_start: "2026-03-02T14:00:00Z" },
    ]).select("id"),
    "payroll stops",
  );
  for (const [kind, amount_cents] of charges) loadMust(await ctx.svc.from("load_charges").insert({ organization_id: ctx.A, load_id: id, kind, amount_cents }).select("id"), "payroll charge");
  return id;
}
const pyRow = async (ctx, id) => loadMust(await ctx.svc.from("driver_settlements").select("*").eq("id", id).single(), "read settlement");
const pyLines = async (ctx, id) => loadMust(await ctx.svc.from("driver_settlement_lines").select("*").eq("settlement_id", id).order("sequence"), "read lines");
/** A settlement function called with the settlement's current version. */
const pyCall = async (ctx, db, fn, id, extra = {}, org = ctx.A) => {
  const { updated_at } = await pyRow(ctx, id);
  return db.rpc(fn, { p_org: org, p_id: id, p_expected_updated_at: updated_at, ...extra });
};
const pyBuild = (db, org, week) => db.rpc("settlement_build", { p_org: org, p_week_start: week });
const pyTerms = (org, driver, extra = {}) => ({
  organization_id: org, driver_id: driver, pay_method: "per_mile", loaded_rate_mills: 620, empty_rate_mills: 300, detention_share_pct: 50, escrow_weekly_cents: 5000, escrow_target_cents: 7000, ...extra,
});
const pyShape = (lines) => lines.map((l) => `${l.kind}:${l.amount_cents}`).join(" ");

async function payrollCountersCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, none } = ctx.expect;
  const T = "settlement_number_counters";
  ok(await svc.from(T).upsert({ organization_id: A, period: "2901", last_value: 7 }));
  await check("owner A and the platform admin cannot read settlement counters (42501)", async () => {
    denied(await u.ownerA.db.from(T).select("period").eq("organization_id", A));
    denied(await u.platform.db.from(T).select("period").eq("organization_id", A));
  });
  await check("owner A cannot write counters or call next_settlement_number (42501); the service key can", async () => {
    denied(await u.ownerA.db.from(T).insert({ organization_id: A, period: "2902", last_value: 1 }));
    denied(await u.ownerA.db.rpc("next_settlement_number", { p_org: A, p_at: "2029-01-15T12:00:00Z" }));
    const n = await svc.rpc("next_settlement_number", { p_org: A, p_at: "2029-01-15T12:00:00Z" });
    if (n.error || n.data !== "ST-2901-0008") throw new Error(`service number ${JSON.stringify(n)}`);
  });
  await check("service key cannot move a counter to room B; anon reads nothing", async () => {
    denied(await svc.from(T).update({ organization_id: B }).eq("organization_id", A).eq("period", "2901"));
    none(await anon.from(T).select("period"));
  });
}

async function payrollTermsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, count, none } = ctx.expect;
  const T = "driver_pay_terms";
  const d = await pyDriver(ctx);
  const dB = await pyDriver(ctx, B);
  try {
    await check("payroll view cannot write terms; payroll edit writes them in its room only", async () => {
      await setMemberAAccess(ctx, { payroll: "view" });
      denied(await u.memberA.db.from(T).insert(pyTerms(A, d)));
      await setMemberAAccess(ctx, { payroll: "edit" });
      ltOk(await u.memberA.db.from(T).insert(pyTerms(A, d)).select("id").single(), "insert terms");
      denied(await u.memberA.db.from(T).insert(pyTerms(B, dB)));
      // Another room's driver: the composite foreign key.
      denied(await u.memberA.db.from(T).insert(pyTerms(A, dB)), ["23503"]);
      // One row per driver.
      denied(await u.memberA.db.from(T).insert(pyTerms(A, d)), ["23505"]);
    });
    await check("the method check: per mile needs its rate and no percent; percent its percent and no rate", async () => {
      const d2 = await pyDriver(ctx);
      denied(await u.memberA.db.from(T).insert(pyTerms(A, d2, { loaded_rate_mills: null })), ["23514"]);
      denied(await u.memberA.db.from(T).insert(pyTerms(A, d2, { pay_method: "percent", pay_percent: 25 })), ["23514"]);
      denied(await u.memberA.db.from(T).insert(pyTerms(A, d2, { pay_method: "percent", loaded_rate_mills: null, pay_percent: 0 })), ["23514"]);
      denied(await u.memberA.db.from(T).insert(pyTerms(A, d2, { detention_share_pct: 101 })), ["23514"]);
      // 0028: rates are mills (thousandths of a dollar), at most $10.000 a mile.
      denied(await u.memberA.db.from(T).insert(pyTerms(A, d2, { loaded_rate_mills: 10001 })), ["23514"]);
      denied(await u.memberA.db.from(T).insert(pyTerms(A, d2, { empty_rate_mills: -1 })), ["23514"]);
    });
    await check("0024 (QA MON-7): per mile pays a loaded rate above zero; an escrow target needs a weekly amount up to it", async () => {
      const d3 = await pyDriver(ctx);
      denied(await u.memberA.db.from(T).insert(pyTerms(A, d3, { loaded_rate_mills: 0 })), ["23514"]);
      denied(await u.memberA.db.from(T).insert(pyTerms(A, d3, { escrow_weekly_cents: 0, escrow_target_cents: 7000 })), ["23514"]);
      denied(await u.memberA.db.from(T).insert(pyTerms(A, d3, { escrow_weekly_cents: 7001, escrow_target_cents: 7000 })), ["23514"]);
      // An empty-mile rate of zero, and a weekly amount equal to the target, are fine.
      ltOk(await u.memberA.db.from(T).insert(pyTerms(A, d3, { empty_rate_mills: 0, escrow_weekly_cents: 7000, escrow_target_cents: 7000 })).select("id").single(), "terms at the edges");
      denied(await u.memberA.db.from(T).update({ escrow_weekly_cents: 0 }).eq("driver_id", d3), ["23514"]);
    });
    await check("terms are read with payroll view in their room only; no move to another driver or room", async () => {
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A).eq("driver_id", d), 1);
      count(await u.memberA.db.from(T).update({ loaded_rate_mills: 650 }, { count: "exact" }).eq("driver_id", d), 1);
      denied(await u.memberA.db.from(T).update({ driver_id: dB }).eq("driver_id", d));
      denied(await u.memberA.db.from(T).update({ organization_id: B }).eq("driver_id", d));
      rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0);
      rows(await u.viewerA.db.from(T).select("id").eq("organization_id", A), 0);
      await setMemberAAccess(ctx, { drivers: "edit" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
      none(await anon.from(T).select("id"));
      denied(await u.ownerA.db.from(T).delete().eq("driver_id", d));
      if ((await svc.from(T).select("loaded_rate_mills").eq("driver_id", d).single()).data?.loaded_rate_mills !== 650) throw new Error("terms changed by a refused write");
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}

async function payrollSettlementsCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { denied } = ctx.expect;
  const W1 = "2026-03-03"; // Tuesday; Chicago springs forward on Sunday 2026-03-08: the week is 167 hours.
  const W2 = "2026-03-10";
  const W3 = "2026-03-17";
  const d = await pyDriver(ctx);
  const noTerms = await pyDriver(ctx);
  const t = await pyTruck(ctx);
  ltOk(await svc.from("driver_pay_terms").insert(pyTerms(A, d)).select("id"), "terms");
  const L1 = await pyLoad(ctx, { driver: d, truck: t, at: "2026-03-03T06:00:00Z", loaded: 412.3, empty: 48, charges: [["linehaul", 260000], ["fuel_surcharge", 34500], ["detention", 22500]] });
  const L2 = await pyLoad(ctx, { driver: d, truck: t, at: "2026-03-10T04:59:59Z", loaded: 100.1, empty: 0, charges: [["linehaul", 90000]] });
  const L3 = await pyLoad(ctx, { driver: d, truck: t, at: "2026-03-10T05:00:00Z", loaded: 200, empty: 10, charges: [["linehaul", 100000]] });
  await pyLoad(ctx, { driver: d, truck: t, at: "2026-03-03T05:59:59Z", loaded: 50, charges: [["linehaul", 10000]] });
  await pyLoad(ctx, { driver: noTerms, truck: t, at: "2026-03-05T18:00:00Z", loaded: 50, charges: [["linehaul", 10000]] });
  const advance = loadMust(await svc.from("driver_pay_items").insert({ organization_id: A, driver_id: d, kind: "advance", item_on: "2026-03-05", amount_cents: 20000, note: "Fuel advance" }).select("id").single(), "advance").id;
  loadMust(await svc.from("driver_pay_items").insert({ organization_id: A, driver_id: d, kind: "bonus", item_on: "2026-03-20", amount_cents: 7500 }).select("id").single(), "bonus");
  let s1;
  try {
    await check("build: payroll edit in the room; a viewer, room B's owner and a member without payroll are refused; the week is a Tuesday that has started", async () => {
      await setMemberAAccess(ctx, { payroll: "view" });
      denied(await pyBuild(u.memberA.db, A, W1));
      await setMemberAAccess(ctx, { drivers: "edit" });
      denied(await pyBuild(u.memberA.db, A, W1));
      denied(await pyBuild(u.ownerB.db, A, W1));
      ltRefused(await pyBuild(u.ownerA.db, A, "2026-03-04"), "week_invalid");
      ltRefused(await pyBuild(u.ownerA.db, A, "2099-01-06"), "week_invalid");
    });
    await check("the drivers to pay before the build: a driver without terms says so", async () => {
      const r = ltOk(await u.ownerA.db.rpc("payroll_unsettled", { p_org: A, p_week_start: W1 }), "unsettled");
      const mine = r.find((x) => x.driver_id === d);
      const other = r.find((x) => x.driver_id === noTerms);
      if (!mine || !mine.has_terms || mine.loads_count !== 2 || mine.items_count !== 1) throw new Error(`driver ${JSON.stringify(mine)}`);
      if (!other || other.has_terms || other.loads_count !== 1) throw new Error(`no terms ${JSON.stringify(other)}`);
      denied(await u.ownerB.db.rpc("payroll_unsettled", { p_org: A, p_week_start: W1 }));
    });
    await check("build W1: one draft for the driver with terms; loads by the Delivered step in Chicago (Tuesday 00:00 CST in, Monday 23:59:59 CDT in, Tuesday 00:00 CDT out)", async () => {
      await setMemberAAccess(ctx, { payroll: "edit" });
      const made = ltOk(await pyBuild(u.memberA.db, A, W1), "build");
      const mine = made.filter((m) => m.driver_id === d);
      if (mine.length !== 1 || made.some((m) => m.driver_id === noTerms)) throw new Error(JSON.stringify(made));
      s1 = mine[0].settlement_id;
      const s = await pyRow(ctx, s1);
      if (!/^ST-\d{4}-\d{4,}$/.test(s.settlement_number) || s.status !== "draft" || s.week_end !== "2026-03-09" || s.pay_on !== "2026-03-13" || s.created_by !== u.memberA.id) throw new Error(JSON.stringify(s));
      const lines = await pyLines(ctx, s1);
      const want = "load_pay:25563 empty_miles:1440 detention:11250 load_pay:6206 escrow:-5000 advance:-20000";
      if (pyShape(lines) !== want) throw new Error(pyShape(lines));
      if (lines[0].load_id !== L1 || lines[3].load_id !== L2 || lines[0].route !== "Peoria, IL → Omaha, NE" || lines[0].quantity !== 412.3 || lines[0].rate_mills !== 620) throw new Error(JSON.stringify(lines[0]));
      if (lines[5].pay_item_id !== advance || lines[5].description !== "Fuel advance") throw new Error(JSON.stringify(lines[5]));
      const totals = [s.loads_count, s.loaded_mi, s.empty_mi, s.linehaul_cents, s.fuel_surcharge_cents, s.detention_cents, s.gross_cents, s.adjustments_cents, s.earnings_cents, s.deductions_cents, s.net_cents];
      if (JSON.stringify(totals) !== JSON.stringify([2, 512.4, 48, 350000, 34500, 22500, 44459, -25000, 44459, 25000, 19459])) throw new Error(JSON.stringify(totals));
      // A second build makes nothing: the driver has his live settlement of the week.
      if (ltOk(await pyBuild(u.memberA.db, A, W1), "build again").some((m) => m.driver_id === d)) throw new Error("built twice");
    });
    await check("a client writes no settlement, line or item's settlement (42501)", async () => {
      denied(await u.ownerA.db.from("driver_settlements").update({ status: "paid" }).eq("id", s1));
      denied(await u.ownerA.db.from("driver_settlement_lines").update({ amount_cents: 1 }).eq("settlement_id", s1));
      denied(await u.ownerA.db.from("driver_settlement_lines").insert({ organization_id: A, settlement_id: s1, sequence: 99, kind: "escrow", amount_cents: -1 }));
      denied(await u.ownerA.db.from("driver_pay_items").insert({ organization_id: A, driver_id: d, kind: "bonus", item_on: W1, amount_cents: 1, settlement_id: s1 }));
      denied(await u.ownerA.db.from("driver_pay_items").update({ settlement_id: null }).eq("id", advance));
    });
    await check("an item on a settlement is changed only there (item_in_settlement)", async () => {
      ltRefused(await u.ownerA.db.from("driver_pay_items").update({ amount_cents: 1 }).eq("id", advance).select("id"), "item_in_settlement");
      ltRefused(await u.ownerA.db.from("driver_pay_items").update({ archived_at: new Date().toISOString() }).eq("id", advance).select("id"), "item_in_settlement");
    });
    await check("rights and versions: room B's owner and a member without payroll get not_found; a viewer forbidden; an old version stale_record", async () => {
      ltRefused(await pyCall(ctx, u.ownerB.db, "settlement_recalculate", s1), "not_found");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_recalculate", s1, {}, B), "not_found");
      await setMemberAAccess(ctx, { drivers: "edit" });
      ltRefused(await pyCall(ctx, u.memberA.db, "settlement_recalculate", s1), "not_found");
      await setMemberAAccess(ctx, { payroll: "view" });
      ltRefused(await pyCall(ctx, u.memberA.db, "settlement_recalculate", s1), "forbidden");
      ltRefused(await u.ownerA.db.rpc("settlement_recalculate", { p_org: A, p_id: s1, p_expected_updated_at: "2020-01-01T00:00:00Z" }), "stale_record");
    });
    await check("a one-off line on the draft and off again; the item waits again", async () => {
      const item = ltOk(await pyCall(ctx, u.ownerA.db, "settlement_add_item", s1, { p_kind: "bonus", p_item_on: "2026-03-06", p_amount_cents: 5000, p_note: "Clean inspection" }), "add item");
      if ((await pyRow(ctx, s1)).net_cents !== 24459) throw new Error("net after add");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_add_item", s1, { p_kind: "tip", p_item_on: "2026-03-06", p_amount_cents: 5000 }), "invalid_choice");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_add_item", s1, { p_kind: "bonus", p_item_on: "2026-03-06", p_amount_cents: 0 }), "invalid_input");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_add_item", s1, { p_kind: "bonus", p_item_on: "2026-03-06", p_amount_cents: 5, p_load_id: randomUUID() }), "invalid_input");
      // 0024 (QA MON-3): a day from a year before the week's end (2026-03-09) to 31 days after it.
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_add_item", s1, { p_kind: "bonus", p_item_on: "1900-01-01", p_amount_cents: 5 }), "item_date_out_of_window");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_add_item", s1, { p_kind: "bonus", p_item_on: "2025-03-08", p_amount_cents: 5 }), "item_date_out_of_window");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_add_item", s1, { p_kind: "bonus", p_item_on: "2026-04-10", p_amount_cents: 5 }), "item_date_out_of_window");
      // 0024 (QA MON-2): the draft holds this driver's only escrow, 5,000: a refund of one cent more is refused.
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_add_item", s1, { p_kind: "escrow_refund", p_item_on: "2026-03-06", p_amount_cents: 5001 }), "escrow_refund_over_balance");
      if ((await pyRow(ctx, s1)).net_cents !== 24459) throw new Error("net after the refused lines");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_remove_item", s1, { p_item_id: L1 }), "not_found");
      ltOk(await pyCall(ctx, u.ownerA.db, "settlement_remove_item", s1, { p_item_id: item }), "remove item");
      const back = loadMust(await svc.from("driver_pay_items").select("settlement_id").eq("id", item).single(), "item");
      if (back.settlement_id !== null || (await pyRow(ctx, s1)).net_cents !== 19459) throw new Error("not removed");
      // Archived from the driver's card, it is closed.
      ltOk(await u.ownerA.db.from("driver_pay_items").update({ archived_at: new Date().toISOString() }).eq("id", item).select("id"), "archive item");
      ltRefused(await u.ownerA.db.from("driver_pay_items").update({ note: "x" }).eq("id", item).select("id"), "item_archived");
    });
    await check("recalculate takes the current terms and keeps the items", async () => {
      ltOk(await svc.from("driver_pay_terms").update({ loaded_rate_mills: 700 }).eq("driver_id", d).select("id"), "new rate");
      ltOk(await pyCall(ctx, u.ownerA.db, "settlement_recalculate", s1), "recalculate");
      const lines = await pyLines(ctx, s1);
      if (pyShape(lines) !== "load_pay:28861 empty_miles:1440 detention:11250 load_pay:7007 escrow:-5000 advance:-20000") throw new Error(pyShape(lines));
      if ((await pyRow(ctx, s1)).net_cents !== 23558) throw new Error("net after recalculate");
    });
    await check("approve once the week has ended; then no recalculation or new line (not_draft); sent once", async () => {
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_mark_paid", s1, { p_paid_on: "2026-03-13", p_method: "ach" }), "not_approved");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_mark_sent", s1), "not_approved");
      ltOk(await pyCall(ctx, u.ownerA.db, "settlement_approve", s1), "approve");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_approve", s1), "not_draft");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_recalculate", s1), "not_draft");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_add_item", s1, { p_kind: "bonus", p_item_on: W1, p_amount_cents: 1 }), "not_draft");
      ltOk(await pyCall(ctx, u.ownerA.db, "settlement_mark_sent", s1), "sent");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_mark_sent", s1), "already_sent");
    });
    await check("mark paid: a day after the week's Monday and not after today, a method of the list", async () => {
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_mark_paid", s1, { p_paid_on: "2026-03-09", p_method: "ach" }), "paid_date_invalid");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_mark_paid", s1, { p_paid_on: accToday("America/Chicago", 2), p_method: "ach" }), "paid_date_invalid");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_mark_paid", s1, { p_paid_on: "2026-03-13", p_method: "wire" }), "invalid_choice");
      ltOk(await pyCall(ctx, u.ownerA.db, "settlement_mark_paid", s1, { p_paid_on: "2026-03-13", p_method: "check", p_reference: " 4411 " }), "paid");
      const s = await pyRow(ctx, s1);
      if (s.status !== "paid" || s.paid_on !== "2026-03-13" || s.payment_reference !== "4411" || s.paid_by !== u.ownerA.id || !s.sent_at) throw new Error(JSON.stringify(s));
    });
    await check("escrow: the balance, then the next week's contribution stops at the target", async () => {
      if (ltOk(await u.ownerA.db.rpc("driver_escrow_balance", { p_org: A, p_driver_id: d }), "balance") !== 5000) throw new Error("balance after W1");
      const made = ltOk(await pyBuild(u.ownerA.db, A, W2), "build W2").filter((m) => m.driver_id === d);
      if (made.length !== 1) throw new Error("W2 not built");
      const lines = await pyLines(ctx, made[0].settlement_id);
      // The bonus dated 2026-03-20 waited for the first pay day on or after it (W2's Friday).
      if (pyShape(lines) !== "load_pay:14000 empty_miles:300 escrow:-2000 bonus:7500" || lines[0].load_id !== L3) throw new Error(pyShape(lines));
      if (ltOk(await u.ownerA.db.rpc("driver_escrow_balance", { p_org: A, p_driver_id: d }), "balance") !== 7000) throw new Error("balance after W2");
      // Nothing left to pay in W3: no settlement for him.
      if (ltOk(await pyBuild(u.ownerA.db, A, W3), "build W3").some((m) => m.driver_id === d)) throw new Error("W3 built with nothing to pay");
      denied(await u.ownerB.db.rpc("driver_escrow_balance", { p_org: A, p_driver_id: d }));
    });
    await check("a load is paid once: a second live line with it is refused (23505)", async () => {
      const w2 = loadMust(await svc.from("driver_settlements").select("id").eq("driver_id", d).eq("week_start", W2).single(), "W2").id;
      denied(await svc.from("driver_settlement_lines").insert({ organization_id: A, settlement_id: w2, sequence: 50, kind: "load_pay", load_id: L1, amount_cents: 1 }), ["23505"]);
    });
    await check("void needs a note; a void settlement frees its loads and items, and the week is built again", async () => {
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_void", s1, { p_note: "  " }), "note_required");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_void", s1, { p_note: "x".repeat(501) }), "note_too_long");
      ltOk(await pyCall(ctx, u.ownerA.db, "settlement_void", s1, { p_note: "Wrong rate" }), "void");
      ltRefused(await pyCall(ctx, u.ownerA.db, "settlement_void", s1, { p_note: "again" }), "cannot_void");
      const s = await pyRow(ctx, s1);
      const lines = await pyLines(ctx, s1);
      if (s.status !== "void" || s.void_note !== "Wrong rate" || lines.some((l) => l.is_live)) throw new Error(JSON.stringify(s));
      if (ltOk(await u.ownerA.db.rpc("driver_escrow_balance", { p_org: A, p_driver_id: d }), "balance") !== 2000) throw new Error("balance after void");
      const made = ltOk(await pyBuild(u.ownerA.db, A, W1), "rebuild W1").filter((m) => m.driver_id === d);
      if (made.length !== 1 || made[0].settlement_id === s1) throw new Error("W1 not rebuilt");
      if (pyShape(await pyLines(ctx, made[0].settlement_id)) !== "load_pay:28861 empty_miles:1440 detention:11250 load_pay:7007 escrow:-5000 advance:-20000") throw new Error("rebuilt lines");
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}

async function payrollItemsCase(ctx) {
  const { anon, A, B, u, check } = ctx;
  const { denied, rows, none } = ctx.expect;
  const T = "driver_pay_items";
  const d = await pyDriver(ctx);
  // Dated today (the room's zone): a client's waiting amount is dated within a year back (0024).
  const item = { organization_id: A, driver_id: d, kind: "reimbursement", item_on: accToday("America/Chicago"), amount_cents: 8500, note: "Lumper" };
  try {
    await check("payroll edit adds an amount in its room; payroll view and another room cannot", async () => {
      await setMemberAAccess(ctx, { payroll: "view" });
      denied(await u.memberA.db.from(T).insert(item));
      await setMemberAAccess(ctx, { payroll: "edit" });
      ltOk(await u.memberA.db.from(T).insert(item).select("id").single(), "insert item");
      denied(await u.memberA.db.from(T).insert({ ...item, organization_id: B }));
      denied(await u.ownerB.db.from(T).insert(item));
      denied(await u.memberA.db.from(T).insert({ ...item, amount_cents: 0 }), ["23514"]);
      denied(await u.memberA.db.from(T).insert({ ...item, kind: "tip" }), ["23514"]);
    });
    await check("0024 (QA MON-2, MON-3): a waiting amount is dated from a year back to 31 days past this week; a refund needs escrow to refund", async () => {
      await setMemberAAccess(ctx, { payroll: "edit" });
      const today = accToday("America/Chicago");
      ltRefused(await u.memberA.db.from(T).insert({ ...item, item_on: "1900-01-01" }).select("id"), "item_date_out_of_window");
      ltRefused(await u.memberA.db.from(T).insert({ ...item, item_on: accToday("America/Chicago", 400) }).select("id"), "item_date_out_of_window");
      ltRefused(await u.memberA.db.from(T).insert({ ...item, item_on: accToday("America/Chicago", -370) }).select("id"), "item_date_out_of_window");
      // The driver has no escrow at all: even one cent is refused.
      ltRefused(await u.memberA.db.from(T).insert({ ...item, kind: "escrow_refund", item_on: today, amount_cents: 1 }).select("id"), "escrow_refund_over_balance");
      // An amount kept as it is may still be edited (the day is checked only when it changes).
      const fresh = ltOk(await u.memberA.db.from(T).insert({ ...item, item_on: today, note: "Edge" }).select("id").single(), "dated today").id;
      ltOk(await u.memberA.db.from(T).update({ note: "Edge, edited" }).eq("id", fresh).select("id"), "note edit");
      // The next check counts this driver's amounts: take this one away again (only the service role may delete).
      ltOk(await ctx.svc.from(T).delete().eq("id", fresh).select("id"), "cleanup");
    });
    await check("amounts are read with payroll view in their room only", async () => {
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A).eq("driver_id", d), 1);
      rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0);
      rows(await u.viewerA.db.from(T).select("id").eq("organization_id", A), 0);
      none(await anon.from(T).select("id"));
      denied(await u.ownerA.db.from(T).delete().eq("driver_id", d));
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}

async function payrollViewsCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { rows, denied } = ctx.expect;
  const W = "2026-04-07";
  const d = await pyDriver(ctx);
  const t = await pyTruck(ctx);
  ltOk(await svc.from("driver_pay_terms").insert(pyTerms(A, d, { pay_method: "percent", loaded_rate_mills: null, pay_percent: 27.5, percent_includes_fuel: true, escrow_weekly_cents: 0, escrow_target_cents: null })).select("id"), "terms");
  const L = await pyLoad(ctx, { driver: d, truck: t, at: "2026-04-08T18:00:00Z", loaded: 300, empty: 20, charges: [["linehaul", 260000], ["fuel_surcharge", 34500]] });
  ltOk(await svc.from("driver_pay_items").insert({ organization_id: A, driver_id: d, kind: "reimbursement", item_on: "2026-04-08", amount_cents: 8500, load_id: L }).select("id"), "lumper");
  try {
    await check("a payroll-only member builds and reads the week: driver number and name, the load's number, route and amounts, but no drivers or loads", async () => {
      await setMemberAAccess(ctx, { payroll: "edit" });
      const made = ltOk(await pyBuild(u.memberA.db, A, W), "build").filter((m) => m.driver_id === d);
      if (made.length !== 1) throw new Error("not built");
      const id = made[0].settlement_id;
      await setMemberAAccess(ctx, { payroll: "view" });
      const l = loadMust(await u.memberA.db.from("driver_settlement_list").select("driver_number, driver_name, driver_type, gross_cents, net_cents, linehaul_cents").eq("organization_id", A).eq("id", id), "list");
      // 27.5% of (260,000 + 34,500) = 80,987.5 → 80,988; empty miles are paid at 30 cents: 600.
      if (l.length !== 1 || !l[0].driver_number.startsWith("QA-PY") || !l[0].driver_name.startsWith("Pat Payne") || l[0].gross_cents !== 81588 || l[0].net_cents !== 90088 || l[0].linehaul_cents !== 260000) throw new Error(JSON.stringify(l));
      const lines = loadMust(await u.memberA.db.from("driver_settlement_lines").select("kind, load_number, route, amount_cents, base_cents, pay_percent").eq("organization_id", A).eq("settlement_id", id).order("sequence"), "lines");
      if (pyShape(lines) !== "load_pay:80988 empty_miles:600 reimbursement:8500" || !lines[0].load_number || lines[0].route !== "Peoria, IL → Omaha, NE" || lines[2].load_number !== lines[0].load_number) throw new Error(JSON.stringify(lines));
      const items = loadMust(await u.memberA.db.from("driver_pay_item_list").select("load_number, settlement_number").eq("organization_id", A).eq("driver_id", d), "items");
      if (items.length !== 1 || items[0].load_number !== lines[0].load_number || !items[0].settlement_number) throw new Error(JSON.stringify(items));
      const opts = ltOk(await u.memberA.db.rpc("payroll_load_options", { p_org: A, p_driver_id: d }), "load options");
      if (opts.length !== 1 || opts[0].id !== L || opts[0].route !== "Peoria, IL → Omaha, NE") throw new Error(JSON.stringify(opts));
      rows(await u.memberA.db.from("loads").select("id").eq("organization_id", A), 0);
      rows(await u.memberA.db.from("drivers").select("id").eq("organization_id", A), 0);
      denied(await u.memberA.db.rpc("payroll_load_options", { p_org: B, p_driver_id: d }));
    });
    await check("room B's owner, a member without payroll and the service key read none of A's payroll views", async () => {
      for (const v of ["driver_settlement_list", "driver_pay_item_list", "driver_settlements", "driver_settlement_lines"]) rows(await u.ownerB.db.from(v).select("id").eq("organization_id", A), 0);
      await setMemberAAccess(ctx, { loads: "edit", drivers: "edit" });
      for (const v of ["driver_settlement_list", "driver_pay_item_list", "driver_settlement_lines"]) rows(await u.memberA.db.from(v).select("id").eq("organization_id", A), 0);
      rows(await svc.from("driver_settlement_list").select("id").eq("organization_id", A), 0);
      rows(await svc.from("driver_pay_item_list").select("id").eq("organization_id", A), 0);
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}
// ── end Payroll ──

// ── Truck expenses (Phase 11): unit_expenses and its sums (migration 0016) ──
// The rights (read with accounting view, write with accounting edit, a
// viewer and another room refused), the truck, driver and load of the same
// room only (composite foreign keys), no move to another room, an archived
// expense closed, a day after the room's today refused, an import's line
// once per source, the view and the form's reads for an accounting user
// without the trucks, drivers or loads right, and the report sums behind
// reports view. Rooms are in America/Chicago.

let exSeq = 0;
const exLoad = async (ctx, org) => {
  const fx = await ltFixtures(ctx, org);
  return loadMust(await ctx.svc.from("loads").insert({ organization_id: org, customer_id: fx.customer, customer_ref: `QA-EX${++exSeq}` }).select("id, load_number").single(), "expense load");
};

async function expensesCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none } = ctx.expect;
  const T = "unit_expenses";
  const fx = await ltFixtures(ctx);
  const fxB = await ltFixtures(ctx, B);
  const row = { organization_id: A, kind: "fuel", occurred_on: "2026-03-05", truck_id: fx.trucks[0], driver_id: fx.drivers[0], amount_cents: 41235, gallons: 118.25, state: "IL", vendor: "QA Fuel Stop" };
  let id = null;
  try {
    await check("accounting edit adds an expense in its room; accounting view, no right and another room cannot; the checks hold", async () => {
      await setMemberAAccess(ctx, { accounting: "view" });
      denied(await u.memberA.db.from(T).insert(row));
      await setMemberAAccess(ctx, { loads: "edit", trucks: "edit" });
      denied(await u.memberA.db.from(T).insert(row));
      await setMemberAAccess(ctx, { accounting: "edit" });
      id = ltOk(await u.memberA.db.from(T).insert(row).select("id").single(), "insert expense").id;
      denied(await u.memberA.db.from(T).insert({ ...row, organization_id: B }));
      denied(await u.ownerB.db.from(T).insert(row));
      denied(await u.memberA.db.from(T).insert({ ...row, gallons: null }), ["23514"]);
      denied(await u.memberA.db.from(T).insert({ ...row, kind: "toll" }), ["23514"]);
      denied(await u.memberA.db.from(T).insert({ ...row, amount_cents: 0 }), ["23514"]);
      // The import's columns are not the screen's.
      denied(await u.memberA.db.from(T).insert({ ...row, source: "rts", external_ref: "QA-X" }));
    });
    await check("a truck, driver or load of another room is refused", async () => {
      const loadB = await exLoad(ctx, B);
      denied(await u.memberA.db.from(T).insert({ ...row, truck_id: fxB.trucks[0] }), ["23503"]);
      denied(await u.memberA.db.from(T).insert({ ...row, driver_id: fxB.drivers[0] }), ["23503"]);
      denied(await u.memberA.db.from(T).insert({ ...row, load_id: loadB.id }), ["23503"]);
      denied(await u.memberA.db.from(T).update({ truck_id: fxB.trucks[0] }).eq("id", id), ["23503"]);
    });
    await check("a day after today in the room's zone is refused (date_in_future)", async () => {
      const res = await u.memberA.db.from(T).insert({ ...row, occurred_on: "2099-01-01" });
      denied(res, ["P0001"]);
      if (res.error.message !== "date_in_future") throw new Error(res.error.message);
    });
    await check("0024 (QA MON-3): a day more than 5 years before today in the room's zone is refused (expense_date_too_old)", async () => {
      const res = await u.memberA.db.from(T).insert({ ...row, occurred_on: "1900-01-01" });
      denied(res, ["P0001"]);
      if (res.error.message !== "expense_date_too_old") throw new Error(res.error.message);
    });
    await check("expenses are read with accounting view in their room only; the view names the truck, driver and load without their rights", async () => {
      await setMemberAAccess(ctx, { accounting: "view" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A).eq("id", id), 1);
      const v = loadMust(await u.memberA.db.from("unit_expense_list").select("truck_unit_number, driver_name, amount_cents").eq("organization_id", A).eq("id", id), "list");
      if (v.length !== 1 || !v[0].truck_unit_number.startsWith("QA-LBT") || !v[0].driver_name.startsWith("Lee Brand") || v[0].amount_cents !== 41235) throw new Error(JSON.stringify(v));
      rows(await u.memberA.db.from("trucks").select("id").eq("organization_id", A), 0);
      rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0);
      rows(await u.ownerB.db.from("unit_expense_list").select("id").eq("organization_id", A), 0);
      rows(await svc.from("unit_expense_list").select("id").eq("organization_id", A), 0);
      none(await anon.from(T).select("id"));
      none(await anon.from("unit_expense_list").select("id"));
      await setMemberAAccess(ctx, { loads: "edit", trucks: "edit", drivers: "edit" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
      rows(await u.memberA.db.from("unit_expense_list").select("id").eq("organization_id", A), 0);
      denied(await u.ownerA.db.from(T).delete().eq("id", id));
    });
    await check("the form's options and load lookup: accounting view in the room; another room or no right is forbidden", async () => {
      const loadA = await exLoad(ctx, A);
      await setMemberAAccess(ctx, { accounting: "view" });
      const opts = ltOk(await u.memberA.db.rpc("expense_options", { p_org: A }), "options");
      if (!opts.some((o) => o.kind === "truck" && o.id === fx.trucks[0]) || !opts.some((o) => o.kind === "driver" && o.id === fx.drivers[0]) || opts.some((o) => o.id === fxB.trucks[0])) throw new Error(JSON.stringify(opts.slice(0, 5)));
      const found = ltOk(await u.memberA.db.rpc("expense_load_lookup", { p_org: A, p_load_number: loadA.load_number }), "lookup");
      if (found !== loadA.id) throw new Error(`lookup: ${found}`);
      denied(await u.memberA.db.rpc("expense_options", { p_org: B }));
      denied(await u.ownerB.db.rpc("expense_load_lookup", { p_org: A, p_load_number: loadA.load_number }));
      await setMemberAAccess(ctx, { loads: "edit" });
      denied(await u.memberA.db.rpc("expense_options", { p_org: A }));
    });
    await check("accounting view cannot change an expense; edit can; no move to room B; an archived expense is closed", async () => {
      await setMemberAAccess(ctx, { accounting: "view" });
      rows(await u.memberA.db.from(T).update({ notes: "qa view" }).eq("id", id).select("id"), 0);
      await setMemberAAccess(ctx, { accounting: "edit" });
      rows(await u.memberA.db.from(T).update({ notes: "qa edit" }).eq("id", id).select("id"), 1);
      denied(await u.memberA.db.from(T).update({ organization_id: B }).eq("id", id));
      denied(await u.memberA.db.from(T).update({ source: "rts" }).eq("id", id));
      rows(await u.ownerB.db.from(T).update({ notes: "qa B" }).eq("id", id).select("id"), 0);
      rows(await u.memberA.db.from(T).update({ archived_at: new Date().toISOString() }).eq("id", id).select("id"), 1);
      const res = await u.memberA.db.from(T).update({ notes: "after archive" }).eq("id", id).select("id");
      denied(res, ["P0001"]);
      if (res.error.message !== "expense_archived") throw new Error(res.error.message);
      // The service key cannot move it either (prevent_org_change).
      if (!(await svc.from(T).update({ organization_id: B }).eq("id", id)).error) throw new Error("moved to room B");
    });
    await check("an imported line is taken once per room and source", async () => {
      const imp = { organization_id: A, kind: "toll", occurred_on: "2026-03-05", truck_id: fx.trucks[0], amount_cents: 650, source: "ipass", external_ref: `QA-IPASS-${++exSeq}` };
      ltOk(await svc.from(T).insert(imp).select("id"), "first import");
      denied(await svc.from(T).insert(imp), ["23505"]);
      ltOk(await svc.from(T).insert({ ...imp, source: "rts", kind: "other" }).select("id"), "same reference, other source");
      ltOk(await svc.from(T).insert({ ...imp, organization_id: B, truck_id: fxB.trucks[0] }).select("id"), "same reference, other room");
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}

async function expenseReportsCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { denied } = ctx.expect;
  const fx = await ltFixtures(ctx);
  const fxB = await ltFixtures(ctx, B);
  const truck = fx.trucks[2];
  const ex = async (org, row) => loadMust(await svc.from("unit_expenses").insert({ organization_id: org, ...row }).select("id"), "expense");
  // Past days (a day after today is refused). Week of Sunday 2020-03-08: fuel 400.00 for 100 gallons; week of 2020-03-15: a toll of 15.00. An archived fuel and room B's are not counted.
  await ex(A, { kind: "fuel", occurred_on: "2020-03-09", truck_id: truck, amount_cents: 40000, gallons: 100 });
  await ex(A, { kind: "toll", occurred_on: "2020-03-16", truck_id: truck, amount_cents: 1500 });
  await ex(A, { kind: "fuel", occurred_on: "2020-03-10", truck_id: truck, amount_cents: 99900, gallons: 300, archived_at: new Date().toISOString() });
  await ex(B, { kind: "fuel", occurred_on: "2020-03-09", truck_id: fxB.trucks[0], amount_cents: 77700, gallons: 200 });
  // 0028: the truck's DEF and scale (other expenses), and another truck's fuel the same week, which delivered nothing.
  await ex(A, { kind: "def", occurred_on: "2020-03-11", truck_id: truck, amount_cents: 300 });
  await ex(A, { kind: "scale", occurred_on: "2020-03-12", truck_id: truck, amount_cents: 1200 });
  await ex(A, { kind: "fuel", occurred_on: "2020-03-09", truck_id: fx.trucks[1], amount_cents: 5000, gallons: 10 });
  loadMust(
    await svc.from("repair_orders").insert({ organization_id: A, unit_type: "truck", truck_id: truck, problem: "QA expense report repair", reported_on: "2020-03-02", scheduled_on: "2020-03-02", status: "completed", completed_on: "2020-03-11", parts_cents: 20000, labor_cents: 5000 }).select("id"),
    "repair order",
  );
  try {
    await check("stats_expenses and stats_expenses_monthly: live expenses of the room by week (from Sunday) or month and kind, gallons in thousandths", async () => {
      const owner = u.ownerA.db;
      const weekly = ltOk(await stCall(owner, "stats_expenses", stRange(A, "2020-03-08", "2020-03-21")), "weekly");
      stSame(stPick(weekly, ["week_start", "kind", "entries", "amount_cents", "gallons_milli"]), [
        { week_start: "2020-03-08", kind: "def", entries: 1, amount_cents: 300, gallons_milli: 0 },
        { week_start: "2020-03-08", kind: "fuel", entries: 2, amount_cents: 45000, gallons_milli: 110000 },
        { week_start: "2020-03-08", kind: "scale", entries: 1, amount_cents: 1200, gallons_milli: 0 },
        { week_start: "2020-03-15", kind: "toll", entries: 1, amount_cents: 1500, gallons_milli: 0 },
      ], "weekly");
      const monthly = ltOk(await stCall(owner, "stats_expenses_monthly", stRange(A, "2020-03-01", "2020-03-31")), "monthly");
      stSame(stPick(monthly, ["month_start", "kind", "entries", "amount_cents", "gallons_milli"]), [
        { month_start: "2020-03-01", kind: "def", entries: 1, amount_cents: 300, gallons_milli: 0 },
        { month_start: "2020-03-01", kind: "fuel", entries: 2, amount_cents: 45000, gallons_milli: 110000 },
        { month_start: "2020-03-01", kind: "scale", entries: 1, amount_cents: 1200, gallons_milli: 0 },
        { month_start: "2020-03-01", kind: "toll", entries: 1, amount_cents: 1500, gallons_milli: 0 },
      ], "monthly");
    });
    await check("report_truck_costs (0028): the truck's fuel, tolls, other expenses (DEF, scale, parking, other) and completed repairs of the period", async () => {
      const got = ltOk(await stCall(u.ownerA.db, "report_truck_costs", stRange(A, "2020-03-01", "2020-03-31")), "truck costs").filter((r) => r.truck_id === truck);
      stSame(stPick(got, ["fuel_cents", "toll_cents", "other_cents", "maintenance_cents"]), [{ fuel_cents: 40000, toll_cents: 1500, other_cents: 1500, maintenance_cents: 25000 }], "truck costs");
    });
    await check("stats_delivering_fuel (0028): a week's fuel of the trucks that delivered a load that week only", async () => {
      const owner = u.ownerA.db;
      // No load delivered yet in March 2020: no fuel counts.
      stSame(ltOk(await stCall(owner, "stats_delivering_fuel", stRange(A, "2020-03-08", "2020-03-21")), "before"), [], "no deliveries");
      const load = await accDelivered(ctx, { ready: false });
      loadMust(await svc.from("loads").update({ truck_id: truck, delivered_at: "2020-03-10T18:00:00Z" }).eq("id", load).select("id").single(), "date the load");
      const got = ltOk(await stCall(owner, "stats_delivering_fuel", stRange(A, "2020-03-08", "2020-03-21")), "after");
      // The truck that delivered: its 400.00 of fuel; the other truck's 50.00 and room B's are left out; the week after has no delivery.
      stSame(stPick(got, ["week_start", "fuel_cents"]), [{ week_start: "2020-03-08", fuel_cents: 40000 }], "delivering fuel");
      denied(await stCall(u.ownerB.db, "stats_delivering_fuel", stRange(A, "2020-03-08", "2020-03-21")));
    });
    await check("the sums need reports view in the room: accounting alone, another room or no right is forbidden", async () => {
      await setMemberAAccess(ctx, { accounting: "edit" });
      for (const fn of ["stats_expenses", "stats_expenses_monthly", "report_truck_costs", "stats_delivering_fuel"]) denied(await stCall(u.memberA.db, fn, stRange(A, "2020-03-01", "2020-03-31")));
      await setMemberAAccess(ctx, { reports: "view" });
      ltOk(await stCall(u.memberA.db, "report_truck_costs", stRange(A, "2020-03-01", "2020-03-31")), "reports viewer");
      rows0(ltOk(await stCall(u.memberA.db, "stats_expenses", stRange(A, "2020-03-08", "2020-03-21")), "reports viewer weekly"), 4);
      ltOk(await stCall(u.memberA.db, "stats_delivering_fuel", stRange(A, "2020-03-08", "2020-03-21")), "reports viewer delivering fuel");
      for (const fn of ["stats_expenses", "stats_expenses_monthly", "report_truck_costs", "stats_delivering_fuel"]) denied(await stCall(u.ownerB.db, fn, stRange(A, "2020-03-01", "2020-03-31")));
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}
function rows0(list, n) {
  if (list.length !== n) throw new Error(`expected ${n} rows, got ${list.length}`);
}
// ── end Truck expenses ──

// ── Imports (Phase 12) ──────────────────────────────────────────────────────
// No client writes the journal, the snapshots or the bucket: the server does,
// with the service key, after the action's guard. A client reads a run of its
// room only with the edit right of the run's section; snapshots and objects
// are never readable by a client.

const imTrailerRun = (org, over = {}) => {
  const id = randomUUID();
  return { id, organization_id: org, section: "trailers", status: "previewed", file_name: "qa-trailers.csv", file_path: `${org}/${id}/qa-trailers.csv`, file_kind: "csv", file_size_bytes: 42, created_by_name: "QA", ...over };
};

async function importRunsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none } = ctx.expect;
  const T = "import_runs";
  const runA = imTrailerRun(A);
  const runB = imTrailerRun(B);
  loadMust(await svc.from(T).insert([runA, runB]).select("id"), "runs");
  try {
    await check("a run is read in its room with the edit right of its section only", async () => {
      rows(await u.ownerA.db.from(T).select("id").eq("organization_id", A).eq("id", runA.id), 1);
      await setMemberAAccess(ctx, { trailers: "view" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
      await setMemberAAccess(ctx, { trucks: "edit", drivers: "edit" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
      await setMemberAAccess(ctx, { trailers: "edit" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A).eq("id", runA.id), 1);
      rows(await u.memberA.db.from(T).select("id").eq("id", runB.id), 0);
      rows(await u.ownerB.db.from(T).select("id").eq("id", runA.id), 0);
      none(await anon.from(T).select("id"));
    });
    await check("no client inserts, updates or deletes a run, not even the owner or with the section's edit right", async () => {
      await setMemberAAccess(ctx, { trailers: "edit" });
      for (const db of [u.ownerA.db, u.memberA.db, u.adminA.db]) {
        denied(await db.from(T).insert(imTrailerRun(A)));
        denied(await db.from(T).update({ status: "undone" }).eq("id", runA.id));
        denied(await db.from(T).delete().eq("id", runA.id));
      }
      const still = loadMust(await svc.from(T).select("status").eq("id", runA.id).single(), "run");
      if (still.status !== "previewed") throw new Error(`run changed to ${still.status}`);
    });
    await check("a run cannot move to another room, a path outside its room is refused", async () => {
      if (!(await svc.from(T).update({ organization_id: B }).eq("id", runA.id)).error) throw new Error("moved to room B");
      const bad = imTrailerRun(A);
      denied(await svc.from(T).insert({ ...bad, file_path: `${B}/${bad.id}/x.csv` }), ["23514"]);
      denied(await svc.from(T).insert(imTrailerRun(A, { status: "applied" })), ["23514"]);
    });
  } finally {
    await setMemberAAccess(ctx, {});
  }
}

async function importSnapshotsCase(ctx) {
  const { svc, anon, A, u, check } = ctx;
  const { denied, none } = ctx.expect;
  const T = "import_row_snapshots";
  const run = imTrailerRun(A, { status: "applied", applied_at: new Date().toISOString() });
  loadMust(await svc.from("import_runs").insert(run).select("id"), "run");
  loadMust(await svc.from(T).insert({ organization_id: A, run_id: run.id, row_number: 2, action: "filled", before: { notes: null }, changed_fields: ["notes"] }).select("id"), "snapshot");
  const path = `${A}/${run.id}/qa-trailers.csv`;
  const bucket = (db) => db.storage.from("imports");
  /** A refusal from the storage API: an error with a 4xx status. */
  const refused = (res) => {
    if (!res.error) throw new Error(`expected a refusal, got ${JSON.stringify(res.data)}`);
    const status = Number(res.error.status ?? res.error.statusCode);
    if (!(status >= 400 && status < 500)) throw new Error(`expected a 4xx refusal, got ${status} ${res.error.message}`);
  };
  const up = await bucket(svc).upload(path, new Blob(["Unit,Type\nT-1,Reefer\n"], { type: "text/csv" }), { contentType: "text/csv" });
  if (up.error) throw new Error(`svc upload: ${up.error.message}`);
  try {
    await check("snapshots are never readable or writable by a client, owner and platform admin included", async () => {
      await setMemberAAccess(ctx, { trailers: "edit" });
      for (const db of [u.ownerA.db, u.memberA.db, u.adminA.db, u.platform.db]) {
        denied(await db.from(T).select("id").eq("organization_id", A));
        denied(await db.from(T).insert({ organization_id: A, run_id: run.id, row_number: 3, action: "created" }));
        denied(await db.from(T).update({ undo_state: "restored" }).eq("run_id", run.id));
      }
      none(await anon.from(T).select("id"));
    });
    await check("a snapshot of a created record has no before; it cannot move rooms", async () => {
      denied(await svc.from(T).insert({ organization_id: A, run_id: run.id, row_number: 4, action: "created", before: {} }), ["23514"]);
      if (!(await svc.from(T).update({ organization_id: ctx.B }).eq("run_id", run.id)).error) throw new Error("moved to room B");
    });
    await check("the bucket imports is private: no client lists, reads or writes it, not even the owner", async () => {
      const b = await svc.storage.getBucket("imports");
      if (b.error || b.data.public !== false) throw new Error(`bucket: ${b.error?.message ?? "public"}`);
      for (const db of [u.ownerA.db, u.memberA.db, u.adminA.db, u.platform.db, u.ownerB.db]) {
        const listed = await bucket(db).list(`${A}/${run.id}`);
        if (!listed.error && listed.data.length !== 0) throw new Error("a client listed import files");
        refused(await bucket(db).download(path));
        refused(await bucket(db).upload(`${A}/${run.id}/other.csv`, new Blob(["x"], { type: "text/csv" }), { contentType: "text/csv" }));
      }
      refused(await bucket(anon).download(path));
      const pub = await fetch(bucket(anon).getPublicUrl(path).data.publicUrl);
      if (pub.ok) throw new Error(`public URL answered ${pub.status}`);
    });
  } finally {
    await setMemberAAccess(ctx, {});
    await bucket(svc).remove([path]);
  }
}

// ── Load history (0031) ─────────────────────────────────────────────────────
// History is written only by the service key through import_load_history,
// which checks the named person's loads:edit in the room and the run itself;
// no client calls it. Another room neither imports into this room nor sees
// its history. An imported load is read-only for clients but for its notes,
// stays out of payroll and the planner, and undo archives only its run's
// loads that nothing changed since.

async function loadHistoryCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, ok } = ctx.expect;
  await loadFixtures(ctx);
  const tag = randomUUID().slice(0, 8);
  const mkRun = async (org, userId) => {
    const id = randomUUID();
    loadMust(
      await svc.from("import_runs").insert({ id, organization_id: org, section: "loads", status: "applying", apply_started_at: new Date().toISOString(), file_name: "qa-history.csv", file_path: `${org}/${id}/qa-history.csv`, file_kind: "csv", file_size_bytes: 42, created_by: userId, created_by_name: "QA" }).select("id"),
      "history run",
    );
    return id;
  };
  // Tuesday 2026-10-06 to Wednesday 2026-10-07, noon in Chicago: a payroll week starting on that Tuesday.
  const row = (org, n, legacy) => ({
    row: n, legacy, customer_id: loadFx[org].customer, customer_ref: null, status: "delivered",
    driver_id: loadFx[org].driver, truck_id: loadFx[org].truck, trailer_id: null,
    pickup_at: "2026-10-06T17:00:00Z", delivery_at: "2026-10-07T17:00:00Z",
    pickup_city: "Joliet", pickup_state: "IL", pickup_tz: "America/Chicago",
    delivery_city: "Denver", delivery_state: "CO", delivery_tz: "America/Denver",
    linehaul_cents: 120000, fuel_surcharge_cents: 15000, other_cents: null, loaded_mi: 1003.5, empty_mi: 20,
  });
  const imp = (db, org, actor, run, list) => db.rpc("import_load_history", { p_org: org, p_actor: actor, p_run: run, p_rows: list });
  const runs = [];
  const made = [];
  try {
    const runA = await mkRun(A, u.ownerA.id);
    const runB = await mkRun(B, u.ownerB.id);
    runs.push(runA, runB);
    let loadA;
    let loadA2;

    await check("no client calls the history functions, not even the owner; anon neither", async () => {
      for (const db of [u.ownerA.db, u.adminA.db, u.platform.db, anon]) {
        denied(await imp(db, A, u.ownerA.id, runA, [row(A, 2, `QA-${tag}-X`)]));
        denied(await db.rpc("undo_load_history", { p_org: A, p_actor: u.ownerA.id, p_run: runA }));
      }
    });
    await check("another room's owner cannot import into this room, nor with this room's run", async () => {
      denied(await imp(svc, A, u.ownerB.id, runA, [row(A, 2, `QA-${tag}-X`)]));
      const r = await imp(svc, A, u.ownerA.id, runB, [row(A, 2, `QA-${tag}-X`)]);
      if (!r.error || r.error.message !== "import_run_gone") throw new Error(`expected import_run_gone, got ${r.error?.message ?? "ok"}`);
    });
    await check("a member without loads edit is refused; the run must be the person's own", async () => {
      await setMemberAAccess(ctx, { loads: "view", customers: "edit", drivers: "edit", trucks: "edit" });
      const runM = await mkRun(A, u.memberA.id);
      runs.push(runM);
      denied(await imp(svc, A, u.memberA.id, runM, [row(A, 2, `QA-${tag}-M`)]));
      await setMemberAAccess(ctx, { loads: "edit" });
      const notOwn = await imp(svc, A, u.memberA.id, runA, [row(A, 2, `QA-${tag}-M`)]);
      if (!notOwn.error || notOwn.error.message !== "import_run_gone") throw new Error(`expected import_run_gone, got ${notOwn.error?.message ?? "ok"}`);
    });
    await check("a batch of a run that is no longer applying is refused (undo waits for applying runs)", async () => {
      const runX = await mkRun(A, u.ownerA.id);
      runs.push(runX);
      loadMust(await svc.from("import_runs").update({ status: "applied", applied_at: new Date().toISOString() }).eq("id", runX).select("id"), "finish run");
      const r = await imp(svc, A, u.ownerA.id, runX, [row(A, 2, `QA-${tag}-Y`)]);
      if (!r.error || r.error.message !== "import_run_gone") throw new Error(`expected import_run_gone, got ${r.error?.message ?? "ok"}`);
      // An applying run always says when its apply started.
      const noStart = randomUUID();
      denied(await svc.from("import_runs").insert({ id: noStart, organization_id: A, section: "loads", status: "applying", file_name: "x.csv", file_path: `${A}/${noStart}/x.csv`, file_kind: "csv", file_size_bytes: 1, created_by_name: "QA" }), ["23514"]);
    });
    await check("the owner imports; a repeated old number is a row error, not a second load", async () => {
      const r = await imp(svc, A, u.ownerA.id, runA, [row(A, 2, `QA-${tag}-1`), row(A, 3, `qa-${tag}-1`), row(A, 4, `QA-${tag}-2`)]);
      ok(r);
      loadA = r.data[0].load_id;
      loadA2 = r.data[2].load_id;
      if (!loadA || !loadA2 || r.data[1].error !== "import_load_duplicate") throw new Error(JSON.stringify(r.data));
      const l = loadMust(await svc.from("loads").select("status, billing_status, imported_at, legacy_load_number, load_number").eq("id", loadA).single(), "load");
      if (l.status !== "delivered" || l.billing_status !== "not_ready" || !l.imported_at || !l.load_number.startsWith("2610-")) throw new Error(JSON.stringify(l));
    });
    await check("another room sees none of this room's history; the room itself does", async () => {
      rows(await u.ownerB.db.from("loads").select("id").eq("id", loadA), 0);
      rows(await u.ownerB.db.from("load_list").select("id").eq("id", loadA), 0);
      rows(await u.platform.db.from("load_list").select("id").eq("organization_id", B).eq("id", loadA), 0);
      rows(await u.ownerA.db.from("load_list").select("id, legacy_load_number").eq("organization_id", A).eq("id", loadA), 1);
    });
    await check("an imported load is read-only for clients but for its notes", async () => {
      denied(await u.ownerA.db.from("loads").update({ customer_ref: "X" }).eq("id", loadA), ["P0001"]);
      denied(await u.ownerA.db.from("load_charges").delete().eq("load_id", loadA), ["P0001"]);
      denied(await u.ownerA.db.from("load_stops").update({ notes: "x" }).eq("load_id", loadA), ["P0001"]);
      denied(await u.ownerA.db.from("load_charges").insert({ organization_id: A, load_id: loadA, kind: "misc", amount_cents: 100 }), ["P0001"]);
      denied(await u.ownerA.db.rpc("upload_link_issue", { p_org: A, p_load_id: loadA, p_token_hash: "a".repeat(64) }), ["P0001"]);
      ok(await u.ownerA.db.from("loads").update({ notes: "Kept by QA" }).eq("id", loadA));
    });
    await check("no document is ever added to an imported load: office upload (document_add, service key) and driver link", async () => {
      const obj = await docObject(ctx, made, A, loadA);
      docRefused(await docAdd(ctx, u.ownerA, A, loadA, obj), "imported_load_locked");
      // A load given a driver link before it became history (the link cannot be issued after: upload_link_issue is refused).
      const linked = loadMust(await svc.from("loads").insert({ organization_id: A, customer_id: loadFx[A].customer }).select("id").single(), "linked load").id;
      const link = await docIssue(ctx, linked);
      loadMust(await svc.from("loads").update({ imported_at: new Date().toISOString(), import_run_id: runA }).eq("id", linked).select("id"), "mark imported");
      docRefused(await linkAdd(svc, link.hash, await docObject(ctx, made, A, linked)), "imported_load_locked");
      rows(await svc.from("load_documents").select("id").in("load_id", [loadA, linked]), 0);
      docRefused(await linkIssue(u.ownerA.db, A, loadA, docHash(docToken())), "imported_load_locked");
    });
    await check("a city place of history is neither restored nor edited by a client", async () => {
      const place = loadMust(await svc.from("places").select("id").eq("organization_id", A).eq("imported_city", true).limit(1).single(), "city place").id;
      denied(await u.ownerA.db.from("places").update({ archived_at: null }).eq("id", place), ["P0001"]);
      denied(await u.ownerA.db.from("places").update({ notes: "x" }).eq("id", place), ["P0001"]);
      const still = loadMust(await svc.from("places").select("archived_at").eq("id", place).single(), "place");
      if (!still.archived_at) throw new Error("restored");
    });
    await check("payroll and the planner leave history out", async () => {
      const un = await u.ownerA.db.rpc("payroll_unsettled", { p_org: A, p_week_start: "2026-10-06" });
      ok(un);
      if ((un.data ?? []).some((d) => d.driver_id === loadFx[A].driver)) throw new Error("payroll_unsettled lists the imported load's driver");
      rows(await u.ownerA.db.from("planner_load_list").select("id").eq("organization_id", A).in("id", [loadA, loadA2]), 0);
    });
    await check("undo: only the person who claimed it; archives what nothing changed, names the rest", async () => {
      loadMust(await svc.from("import_runs").update({ status: "undone", applied_at: new Date().toISOString(), undone_at: new Date().toISOString(), undone_by: u.ownerA.id }).eq("id", runA).select("id"), "claim undo");
      denied(await svc.rpc("undo_load_history", { p_org: A, p_actor: u.ownerB.id, p_run: runA }));
      const r = await svc.rpc("undo_load_history", { p_org: A, p_actor: u.ownerA.id, p_run: runA });
      ok(r);
      // loadA2 archived; loadA changed since (its notes); the linked load in use (its driver link).
      if (r.data.archived !== 1 || r.data.changed_since.length !== 1 || r.data.in_use.length !== 1) throw new Error(JSON.stringify(r.data));
      rows(await u.ownerA.db.from("load_list").select("id").eq("organization_id", A).eq("id", loadA2), 0);
    });
  } finally {
    await setMemberAAccess(ctx, {});
    for (const run of runs) {
      const ids = loadMust(await svc.from("loads").select("id").eq("import_run_id", run), "run loads").map((l) => l.id);
      if (ids.length) {
        loadMust(await svc.from("load_upload_links").delete().in("load_id", ids).select("id"), "history links");
        loadMust(await svc.from("load_status_events").delete().in("load_id", ids).select("id"), "history events");
        loadMust(await svc.from("loads").delete().in("id", ids).select("id"), "history loads");
      }
      loadMust(await svc.from("import_runs").delete().eq("id", run).select("id"), "history run");
    }
    if (made.length) await svc.storage.from(DOC_BUCKET).remove(made);
  }
}

// ── 0035: files of a truck, a trailer, an accident and the company ──────────
// room_files and the bucket room-files. A truck's files are read with trucks
// view, a trailer's with trailers view, an accident's with safety view, the
// company's by any member of the room (decision 145); the bucket's objects by
// the same rules through their first two folders. Rows are written only by
// room_file_add (service key, on behalf of a user whose room and right it
// checks) and room_file_archive (edit of the owner's module, admin edit for
// the company; the Safety right gives no truck file, decision 146). No client
// writes the table, the view or the bucket. room_file_list has owner rights
// (OWNER_RIGHTS_VIEWS): each reader gets the uploader's name, and its where
// clause must answer exactly the rows the table's policy answers. Every check
// goes through the API: none needs direct database access (catalogSql).

const FILE_BUCKET = "room-files";
/** A kind each owner type takes (room_files_kind). */
const ROOM_FILE_KIND = { truck: "registration", trailer: "inspection", accident: "police_report", company: "w9" };

async function roomFilesCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none } = ctx.expect;
  await loadFixtures(ctx);
  const T = "room_files";
  const made = [];
  const st = (db) => db.storage.from(FILE_BUCKET);
  /** A refusal from the storage API: an error with a 4xx status, never success and never a 5xx. */
  const refused = (res) => {
    if (!res.error) throw new Error(`expected a refusal, got ${JSON.stringify(res.data)}`);
    const status = Number(res.error.status ?? res.error.statusCode);
    if (!(status >= 400 && status < 500)) throw new Error(`expected a 4xx refusal, got ${status} ${res.error.message}`);
  };
  const pdf = () => new Blob(["%PDF-1.7\n% qa-rls room file\n"], { type: "application/pdf" });
  /** A small PDF at <org>/<owner type>/<owner id>/<uuid>.pdf, put with the service key. */
  const put = async (org, owner) => {
    const path = `${org}/${owner.type}/${owner.id}/${randomUUID()}.pdf`;
    const blob = pdf();
    const r = await st(svc).upload(path, blob, { contentType: "application/pdf" });
    if (r.error) throw new Error(`svc upload ${path}: ${r.error.message}`);
    made.push(path);
    return { path, size: blob.size };
  };
  /** room_file_add called by the client `db` on behalf of `actor` (a user id). */
  const addAs = (db, actor, org, owner, obj) =>
    db.rpc("room_file_add", {
      p_org: org, p_actor: actor, p_owner_type: owner.type, p_owner_id: owner.id, p_kind: ROOM_FILE_KIND[owner.type],
      p_file_path: obj.path, p_original_name: "scan.pdf", p_size_bytes: obj.size, p_mime: "application/pdf",
    });
  const fileRow = async (id) => loadMust(await svc.from(T).select("*").eq("id", id).single(), "read room file");
  const archive = async (db, id, org = A) =>
    db.rpc("room_file_archive", { p_org: org, p_file_id: id, p_expected_updated_at: (await fileRow(id)).updated_at });

  const accident = loadMust(
    await svc.from("accidents").insert({ organization_id: A, occurred_at: "2026-03-04T15:00:00Z", description: "QA files" }).select("id").single(),
    "accident",
  ).id;
  const owners = {
    truck: { type: "truck", id: loadFx[A].truck },
    trailer: { type: "trailer", id: loadFx[A].trailer },
    accident: { type: "accident", id: accident },
    company: { type: "company", id: A },
  };
  const truckB = { type: "truck", id: loadFx[B].truck };
  /** Owner type (and roomB) → the filed object: { id, path }. */
  const files = {};
  try {
    await check("no client may call room_file_add, not even owner A or the platform admin", async () => {
      const obj = await put(A, owners.truck);
      for (const db of [u.ownerA.db, u.platform.db, u.viewerA.db, anon]) denied(await addAs(db, u.ownerA.id, A, owners.truck, obj));
      rows(await svc.from(T).select("id").eq("file_path", obj.path), 0);
    });
    await check("the service key files an object of each owner for owner A, and one in room B for owner B", async () => {
      for (const [type, owner] of Object.entries(owners)) {
        const obj = await put(A, owner);
        files[type] = { id: docOk(await addAs(svc, u.ownerA.id, A, owner, obj), `room_file_add ${type}`), path: obj.path };
        const r = await fileRow(files[type].id);
        if (r.owner_type !== type || r.organization_id !== A || r.uploaded_by !== u.ownerA.id || r.archived_at !== null) throw new Error(JSON.stringify(r));
      }
      const objB = await put(B, truckB);
      files.roomB = { id: docOk(await addAs(svc, u.ownerB.id, B, truckB, objB), "room_file_add in B"), path: objB.path };
    });
    const ids = Object.values(files).map((f) => f.id);
    const readable = async (db, table) =>
      loadMust(await db.from(table).select("id").eq("organization_id", A).in("id", ids), `read ${table}`).map((r) => r.id).sort();
    const of = (...types) => types.map((t) => files[t].id).sort();
    for (const [label, access, types] of [
      ["a trucks viewer reads the truck's and the company's files, not the trailer's or the accident's", { trucks: "view" }, ["truck", "company"]],
      ["a trailers viewer reads the trailer's and the company's files", { trailers: "view" }, ["trailer", "company"]],
      ["a safety viewer reads the accident's and the company's files, not the truck's", { safety: "view" }, ["accident", "company"]],
      ["a member without modules reads the company's files only (decision 145)", {}, ["company"]],
    ]) {
      await check(`${label} (table, view and bucket), each with the uploader's name in the view`, async () => {
        await setMemberAAccess(ctx, access);
        for (const table of [T, "room_file_list"]) {
          const got = await readable(u.memberA.db, table);
          if (JSON.stringify(got) !== JSON.stringify(of(...types))) throw new Error(`${table}: ${JSON.stringify(got)}`);
        }
        // Owner rights: the name comes without the loads or admin right.
        const named = loadMust(await u.memberA.db.from("room_file_list").select("id, owner_type, uploaded_by_name").eq("organization_id", A).in("id", ids), "names");
        if (named.length !== types.length || named.some((r) => !types.includes(r.owner_type) || r.uploaded_by_name !== "QA Owner A")) throw new Error(JSON.stringify(named));
        // The bucket by the same four rules: a link is signed for exactly the owner types this access reads.
        for (const type of ["truck", "trailer", "accident", "company"]) {
          const signed = await st(u.memberA.db).createSignedUrl(files[type].path, 60);
          if (types.includes(type)) {
            if (signed.error || !signed.data?.signedUrl) throw new Error(`${type} object not signed: ${signed.error?.message ?? "no URL"}`);
          } else {
            refused(signed);
          }
        }
      });
    }
    await setMemberAAccess(ctx, {});
    await check("owner B reads none of A's files, with or without the room filter; anon reads nothing", async () => {
      for (const table of [T, "room_file_list"]) {
        rows(await u.ownerB.db.from(table).select("id").eq("organization_id", A), 0);
        rows(await u.ownerB.db.from(table).select("id").in("id", of("truck", "trailer", "accident", "company")), 0);
        none(await anon.from(table).select("id"));
      }
    });
    await check("with no filter at all the view answers what the table's policy answers: owner B gets room B's file only (with his name), a trucks viewer of A no row of B", async () => {
      for (const table of [T, "room_file_list"]) {
        const got = loadMust(await u.ownerB.db.from(table).select("id"), `owner B ${table}`).map((r) => r.id);
        if (JSON.stringify(got) !== JSON.stringify([files.roomB.id])) throw new Error(`${table}: ${JSON.stringify(got)}`);
      }
      const own = loadMust(await u.ownerB.db.from("room_file_list").select("uploaded_by_name").eq("organization_id", B).eq("id", files.roomB.id).single(), "B's row");
      if (own.uploaded_by_name !== "QA Owner B") throw new Error(JSON.stringify(own));
      await setMemberAAccess(ctx, { trucks: "view" });
      const view = loadMust(await u.memberA.db.from("room_file_list").select("id, organization_id"), "member A, the view");
      const table = loadMust(await u.memberA.db.from(T).select("id, organization_id"), "member A, the table");
      if (view.some((r) => r.organization_id !== A)) throw new Error(`another room's file through the view: ${JSON.stringify(view)}`);
      if (JSON.stringify(view.map((r) => r.id).sort()) !== JSON.stringify(table.map((r) => r.id).sort())) throw new Error("the view and the table differ");
      await setMemberAAccess(ctx, {});
    });
    await check("room_file_list names the uploader for a room admin", async () => {
      const r = loadMust(await u.adminA.db.from("room_file_list").select("uploaded_by_name").eq("organization_id", A).eq("id", files.trailer.id).single(), "list row");
      if (r.uploaded_by_name !== "QA Owner A") throw new Error(JSON.stringify(r));
    });
    await check("no client inserts, updates or deletes room files, not even owner A, the room admin or the platform admin (42501)", async () => {
      const row = {
        organization_id: A, owner_type: "truck", truck_id: owners.truck.id, kind: "registration",
        file_path: `${A}/truck/${owners.truck.id}/${randomUUID()}.pdf`, original_name: "x.pdf", size_bytes: 10, mime: "application/pdf",
      };
      for (const db of [u.ownerA.db, u.adminA.db, u.platform.db]) {
        denied(await db.from(T).insert(row));
        denied(await db.from(T).update({ archived_at: new Date().toISOString() }).eq("id", files.truck.id));
        denied(await db.from(T).delete().eq("id", files.truck.id));
        denied(await db.from("room_file_list").update({ original_name: "forged.pdf" }).eq("id", files.truck.id), ["42501", "55000"]);
      }
      const r = await fileRow(files.truck.id);
      if (r.archived_at !== null || r.original_name !== "scan.pdf") throw new Error(JSON.stringify(r));
    });
    await check("only the service key may check, release or sweep objects; a released object can no longer be filed", async () => {
      const obj = await put(A, owners.truck);
      const owner = { p_org: A, p_owner_type: "truck", p_owner_id: owners.truck.id };
      for (const db of [anon, u.ownerA.db, u.viewerA.db, u.platform.db, u.ownerB.db]) {
        denied(await db.rpc("room_file_object_problem", { ...owner, p_path: obj.path, p_size: obj.size, p_mime: "application/pdf" }));
        denied(await db.rpc("room_file_object_release", { ...owner, p_path: obj.path }));
        denied(await db.rpc("room_file_objects_sweep", { ...owner, p_limit: 20 }));
      }
      if (docOk(await svc.rpc("room_file_object_release", { ...owner, p_path: obj.path }), "release") !== true) throw new Error("an unfiled object was not released");
      docRefused(await addAs(svc, u.ownerA.id, A, owners.truck, obj), "document_file_missing");
    });
    await check("storage: a trucks viewer signs a link to the truck's file and downloads it, not the accident's; a member signs the company's only; owner B none", async () => {
      await setMemberAAccess(ctx, { trucks: "view" });
      const signed = await st(u.memberA.db).createSignedUrl(files.truck.path, 60);
      if (signed.error || !signed.data?.signedUrl) throw new Error(`truck: ${signed.error?.message}`);
      const got = await fetch(signed.data.signedUrl);
      if (!got.ok) throw new Error(`the signed URL answered ${got.status}`);
      const dl = await st(u.memberA.db).download(files.truck.path);
      if (dl.error) throw new Error(dl.error.message);
      refused(await st(u.memberA.db).createSignedUrl(files.accident.path, 60));
      refused(await st(u.memberA.db).download(files.accident.path));
      await setMemberAAccess(ctx, {});
      const company = await st(u.memberA.db).createSignedUrl(files.company.path, 60);
      if (company.error) throw new Error(`company: ${company.error.message}`);
      refused(await st(u.memberA.db).createSignedUrl(files.truck.path, 60));
      for (const f of [files.truck, files.company]) refused(await st(u.ownerB.db).createSignedUrl(f.path, 60));
    });
    await check("storage: no client uploads, signs an upload, overwrites or removes, not even owner A or the platform admin; anon reads nothing", async () => {
      for (const db of [u.ownerA.db, u.adminA.db, u.platform.db]) {
        refused(await st(db).upload(`${A}/truck/${owners.truck.id}/${randomUUID()}.pdf`, pdf(), { contentType: "application/pdf" }));
        refused(await st(db).createSignedUploadUrl(`${A}/company/${A}/${randomUUID()}.pdf`));
      }
      refused(await st(u.ownerA.db).upload(files.truck.path, pdf(), { contentType: "application/pdf", upsert: true }));
      const del = await st(u.ownerA.db).remove([files.company.path]);
      if (!del.error && del.data.length !== 0) throw new Error(`removed ${JSON.stringify(del.data)}`);
      refused(await st(anon).createSignedUrl(files.company.path, 60));
      refused(await st(anon).download(files.company.path));
      const pub = await fetch(st(anon).getPublicUrl(files.company.path).data.publicUrl);
      if (pub.ok) throw new Error(`the public URL answered ${pub.status}`);
    });
    await check("room_file_archive: a trucks viewer is refused (forbidden), owner B and a Safety editor find no truck file (not_found, decision 146); a trucks editor removes it", async () => {
      await setMemberAAccess(ctx, { trucks: "view" });
      docRefused(await archive(u.memberA.db, files.truck.id), "forbidden");
      docRefused(await archive(u.ownerB.db, files.truck.id), "not_found");
      docRefused(await archive(u.ownerB.db, files.truck.id, B), "not_found");
      await setMemberAAccess(ctx, { safety: "edit" });
      docRefused(await archive(u.memberA.db, files.truck.id), "not_found");
      await setMemberAAccess(ctx, { trucks: "edit" });
      docOk(await archive(u.memberA.db, files.truck.id), "archive the truck's file");
      if (!(await fileRow(files.truck.id)).archived_at) throw new Error("not archived");
      docRefused(await archive(u.memberA.db, files.truck.id), "not_found");
    });
    await check("room_file_archive: a stale stamp is refused (stale_record); the company's file needs admin edit", async () => {
      docRefused(await u.ownerA.db.rpc("room_file_archive", { p_org: A, p_file_id: files.trailer.id, p_expected_updated_at: "2001-01-01T00:00:00Z" }), "stale_record");
      await setMemberAAccess(ctx, { trucks: "edit", trailers: "edit", safety: "edit" });
      docRefused(await archive(u.memberA.db, files.company.id), "forbidden");
      docOk(await archive(u.adminA.db, files.company.id), "the room admin archives the company's file");
    });
  } finally {
    await setMemberAAccess(ctx, {});
    if (made.length) await st(svc).remove(made);
  }
}
// ── end 0035 ──

// ── Company files and load comments (0048) ──
// A folder belongs to Safety or Accounting: its right decides the row in
// company_file_list, the object in the bucket and every writer. The tables
// company_files and load_comments have no client grant at all.

const COMPANY_BUCKET = "company-files";
const companyStamp = async (ctx, table, id) => loadMust(await ctx.svc.from(table).select("updated_at").eq("id", id).single(), `${table} stamp`).updated_at;
/** Puts a small PDF at <org>/<uuid>.pdf with the service key and files it as `actor`; the RPC's answer and the path. */
async function companyAdd(ctx, made, actor, org, folder, extra = {}, db = ctx.svc) {
  const path = `${org}/${randomUUID()}.pdf`;
  const blob = docPdf();
  const r = await ctx.svc.storage.from(COMPANY_BUCKET).upload(path, blob, { contentType: "application/pdf" });
  if (r.error) throw new Error(`svc upload ${path}: ${r.error.message}`);
  made.push(path);
  const res = await db.rpc("company_file_add", {
    p_org: org, p_actor: actor, p_folder: folder, p_category: null, p_name: "qa.pdf", p_note: null, p_document_date: null, p_expires_on: null,
    p_link_type: null, p_link_id: null, p_file_path: path, p_size_bytes: blob.size, p_mime: "application/pdf", ...extra,
  });
  return { res, path };
}

async function companyFoldersCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none } = ctx.expect;
  const T = "company_folders";
  const move = (db, org, folder, dir) => db.rpc("company_folder_move", { p_org: org, p_folder: folder, p_direction: dir });
  try {
    await check("company folders: an editor of the folder's module orders it; a viewer, the other module and another room may not; readers see their module's order only", async () => {
      await setMemberAAccess(ctx, { safety: "edit" });
      if (docOk(await move(u.memberA.db, A, "accidents", "up"), "move") !== true) throw new Error("not moved");
      docRefused(await move(u.memberA.db, A, "factoring", "up"), "not_found");
      docRefused(await move(u.ownerB.db, A, "accidents", "up"), "not_found");
      if (loadMust(await u.memberA.db.from(T).select("id").eq("organization_id", A), "safety reads").length === 0) throw new Error("no order");
      await setMemberAAccess(ctx, { safety: "view" });
      docRefused(await move(u.memberA.db, A, "accidents", "down"), "forbidden");
      await setMemberAAccess(ctx, { accounting: "view" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
      rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0);
      none(await anon.from(T).select("id"));
      for (const db of [u.ownerA.db, u.platform.db]) {
        denied(await db.from(T).insert({ organization_id: A, folder_key: "ifta", position: 1 }));
        denied(await db.from(T).update({ position: 9 }).eq("organization_id", A));
        denied(await db.from(T).delete().eq("organization_id", A));
      }
      denied(await move(anon, A, "accidents", "up"));
    });
  } finally {
    await setMemberAAccess(ctx, {});
    await svc.from(T).delete().in("organization_id", [A, B]);
  }
}

async function companyCategoriesCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none } = ctx.expect;
  const T = "company_file_categories";
  const made = [];
  const save = (db, org, folder, name, id = null, stamp = null) =>
    db.rpc("company_category_save", { p_org: org, p_folder: folder, p_category: id, p_expected_updated_at: stamp, p_name: name });
  try {
    await check("company categories: the folder's editor adds one; a repeated name, a viewer, the other module and another room are refused; no client writes the table", async () => {
      await setMemberAAccess(ctx, { safety: "edit" });
      const id = docOk(await save(u.memberA.db, A, "accidents", "Claims"), "add");
      docRefused(await save(u.memberA.db, A, "accidents", "claims"), "name_taken");
      docRefused(await save(u.memberA.db, A, "factoring", "Claims"), "not_found");
      docRefused(await save(u.ownerB.db, A, "accidents", "Other"), "not_found");
      rows(await u.memberA.db.from(T).select("id").eq("id", id), 1);
      rows(await u.ownerB.db.from(T).select("id").eq("id", id), 0);
      none(await anon.from(T).select("id"));
      await setMemberAAccess(ctx, { safety: "view" });
      docRefused(await save(u.memberA.db, A, "accidents", "More"), "forbidden");
      await setMemberAAccess(ctx, { accounting: "view" });
      rows(await u.memberA.db.from(T).select("id").eq("id", id), 0);
      denied(await u.ownerA.db.from(T).insert({ organization_id: A, folder_key: "ifta", name: "x", position: 1 }));
      denied(await u.ownerA.db.from(T).update({ name: "x" }).eq("id", id));
      denied(await u.ownerA.db.from(T).delete().eq("id", id));
    });
    await check("category not empty: a category with a live file is not archived; an empty one is", async () => {
      const id = docOk(await save(u.ownerA.db, A, "ifta", "Q1"), "add");
      const f = docOk((await companyAdd(ctx, made, u.ownerA.id, A, "ifta", { p_category: id })).res, "file");
      docRefused((await companyAdd(ctx, made, u.ownerA.id, A, "accidents", { p_category: id })).res, "invalid_choice");
      const archive = async () => u.ownerA.db.rpc("company_category_archive", { p_org: A, p_category: id, p_expected_updated_at: await companyStamp(ctx, T, id) });
      docRefused(await archive(), "category_not_empty");
      docOk(await u.ownerA.db.rpc("company_file_archive", { p_org: A, p_file: f, p_expected_updated_at: await companyStamp(ctx, "company_files", f) }), "archive the file");
      docOk(await archive(), "archive the category");
    });
  } finally {
    await setMemberAAccess(ctx, {});
    await svc.from("company_files").delete().in("organization_id", [A, B]);
    await svc.from(T).delete().in("organization_id", [A, B]);
    if (made.length) await svc.storage.from(COMPANY_BUCKET).remove(made);
  }
}

async function companyFilesCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none } = ctx.expect;
  await loadFixtures(ctx);
  const T = "company_files";
  const V = "company_file_list";
  const made = [];
  const st = (db) => db.storage.from(COMPANY_BUCKET);
  const refused = (res) => {
    if (!res.error) throw new Error(`expected a refusal, got ${JSON.stringify(res.data)}`);
    const status = Number(res.error.status ?? res.error.statusCode);
    if (!(status >= 400 && status < 500)) throw new Error(`expected a 4xx refusal, got ${status} ${res.error.message}`);
  };
  const add = async (actor, org, folder, extra) => {
    const r = await companyAdd(ctx, made, actor, org, folder, extra);
    return { id: docOk(r.res, `add to ${folder}`), path: r.path };
  };
  const sees = async (db, f, yes) => {
    rows(await db.from(V).select("id").eq("id", f.id), yes ? 1 : 0);
    const signed = await st(db).createSignedUrl(f.path, 60);
    if (yes && (signed.error || !signed.data?.signedUrl)) throw new Error(`not signed: ${signed.error?.message}`);
    if (!yes) refused(signed);
  };
  const move = async (db, f, folder, confirm) =>
    db.rpc("company_file_move", { p_org: A, p_file: f.id, p_expected_updated_at: await companyStamp(ctx, T, f.id), p_folder: folder, p_category: null, p_confirm: confirm });
  const org = loadMust(await svc.from("organizations").select("enabled_modules").eq("id", A).single(), "modules").enabled_modules;
  try {
    const safety = await add(u.ownerA.id, A, "accidents");
    const money = await add(u.ownerA.id, A, "factoring");
    const inB = await add(u.ownerB.id, B, "accidents");
    await check("folder rights: Safety reads Safety's files and objects only, Accounting its own only, a member with neither none; the audit of the other group is not writable", async () => {
      for (const [access, s, m] of [[{ safety: "view" }, true, false], [{ accounting: "view" }, false, true], [{ loads: "edit" }, false, false]]) {
        await setMemberAAccess(ctx, access);
        await sees(u.memberA.db, safety, s);
        await sees(u.memberA.db, money, m);
      }
      await setMemberAAccess(ctx, { safety: "edit" });
      denied(await u.memberA.db.rpc("record_audit_event", { p_org: A, p_entity_type: "company_file_accounting", p_entity_id: money.id, p_action: "update", p_payload: {} }));
      docRefused((await companyAdd(ctx, made, u.memberA.id, A, "factoring")).res, "not_found");
      await setMemberAAccess(ctx, { safety: "view" });
      docRefused((await companyAdd(ctx, made, u.memberA.id, A, "accidents")).res, "forbidden");
    });
    await check("company files: other room: owner B reads, signs, changes and files nothing of A; anon reads nothing", async () => {
      await sees(u.ownerB.db, safety, false);
      rows(await u.ownerB.db.from(V).select("id").eq("organization_id", A), 0);
      await sees(u.ownerB.db, inB, true);
      docRefused(await u.ownerB.db.rpc("company_file_archive", { p_org: A, p_file: safety.id, p_expected_updated_at: await companyStamp(ctx, T, safety.id) }), "not_found");
      docRefused(await u.ownerB.db.rpc("company_file_archive", { p_org: B, p_file: safety.id, p_expected_updated_at: await companyStamp(ctx, T, safety.id) }), "not_found");
      docRefused((await companyAdd(ctx, made, u.ownerB.id, A, "accidents")).res, "not_found");
      none(await anon.from(V).select("id"));
      refused(await st(anon).createSignedUrl(safety.path, 60));
      if ((await u.ownerB.db.rpc("company_files_usage", { p_org: A })).data !== null) throw new Error("usage of another room");
    });
    await check("company files: no client reads or writes the table, files, releases, sweeps or uploads", async () => {
      for (const db of [u.ownerA.db, u.platform.db]) {
        denied(await db.from(T).select("id"));
        denied(await db.from(T).insert({ organization_id: A, folder_key: "ifta", name: "x", file_path: "x", size_bytes: 1, mime: "application/pdf" }));
        denied(await db.from(T).update({ name: "x" }).eq("id", safety.id));
        denied(await db.from(T).delete().eq("id", safety.id));
        denied((await companyAdd(ctx, made, u.ownerA.id, A, "ifta", {}, db)).res);
        denied(await db.rpc("company_file_object_release", { p_org: A, p_path: safety.path }));
        denied(await db.rpc("company_file_objects_sweep", { p_org: A, p_limit: 20 }));
        refused(await st(db).upload(`${A}/${randomUUID()}.pdf`, docPdf(), { contentType: "application/pdf" }));
        refused(await st(db).createSignedUploadUrl(`${A}/${randomUUID()}.pdf`));
      }
    });
    await check("moved file: between the groups needs both rights and a confirmation; the old readers lose the row and the object at once", async () => {
      await setMemberAAccess(ctx, { safety: "edit" });
      docRefused(await move(u.memberA.db, safety, "accounting", true), "not_found");
      docRefused(await move(u.ownerA.db, safety, "accounting", false), "confirm_required");
      docOk(await move(u.ownerA.db, safety, "accounting", true), "move");
      await sees(u.memberA.db, safety, false);
      await setMemberAAccess(ctx, { accounting: "view" });
      await sees(u.memberA.db, safety, true);
      docOk(await move(u.ownerA.db, safety, "ifta", true), "move back");
      await sees(u.memberA.db, safety, false);
    });
    await check("hidden link: a reader without loads view gets no link; an editor without it neither sets nor clears one", async () => {
      const f = await add(u.ownerA.id, A, "accidents", { p_link_type: "load", p_link_id: loadFx[A].load });
      const link = async (db) => loadMust(await db.from(V).select("link_type, link_id, link_label").eq("id", f.id).single(), "link");
      await setMemberAAccess(ctx, { safety: "edit" });
      const hidden = await link(u.memberA.db);
      if (hidden.link_type !== null || hidden.link_id !== null || hidden.link_label !== null) throw new Error(JSON.stringify(hidden));
      rows(await u.memberA.db.from(V).select("id").eq("link_id", loadFx[A].load), 0);
      docRefused((await companyAdd(ctx, made, u.memberA.id, A, "accidents", { p_link_type: "load", p_link_id: loadFx[A].load })).res, "invalid_choice");
      docRefused((await companyAdd(ctx, made, u.ownerA.id, A, "accidents", { p_link_type: "truck", p_link_id: loadFx[B].truck })).res, "invalid_choice");
      docOk(await u.memberA.db.rpc("company_file_update", {
        p_org: A, p_file: f.id, p_expected_updated_at: await companyStamp(ctx, T, f.id), p_name: "renamed.pdf", p_note: null, p_document_date: null, p_expires_on: null, p_link_type: null, p_link_id: null,
      }), "rename");
      const kept = await link(u.ownerA.db);
      if (kept.link_id !== loadFx[A].load || !kept.link_label) throw new Error(JSON.stringify(kept));
      await setMemberAAccess(ctx, { safety: "edit", trucks: "view" });
      docRefused(await u.memberA.db.rpc("company_file_update", {
        p_org: A, p_file: f.id, p_expected_updated_at: await companyStamp(ctx, T, f.id), p_name: "renamed.pdf", p_note: null, p_document_date: null, p_expires_on: null, p_link_type: "truck", p_link_id: loadFx[A].truck,
      }), "forbidden");
      if ((await link(u.ownerA.db)).link_id !== loadFx[A].load) throw new Error("the hidden link was replaced");
    });
    await check("module off: a room without Accounting has no Accounting folder, not even for the owner or the platform admin", async () => {
      loadMust(await svc.from("organizations").update({ enabled_modules: org.filter((m) => m !== "accounting") }).eq("id", A).select("id").single(), "module off");
      for (const db of [u.ownerA.db, u.platform.db]) await sees(db, money, false);
      docRefused((await companyAdd(ctx, made, u.platform.id, A, "factoring")).res, "not_found");
    });
  } finally {
    await svc.from("organizations").update({ enabled_modules: org }).eq("id", A);
    await setMemberAAccess(ctx, {});
    await svc.from(T).delete().in("organization_id", [A, B]);
    if (made.length) await st(svc).remove(made);
  }
}

async function loadCommentsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none } = ctx.expect;
  await loadFixtures(ctx);
  const T = "load_comments";
  const V = "load_comment_list";
  const load = loadFx[A].load;
  const docs = [];
  const add = (db, body, org = A) => db.rpc("load_comment_add", { p_org: org, p_load: load, p_body: body });
  const edit = async (db, id) => db.rpc("load_comment_edit", { p_org: A, p_comment: id, p_expected_updated_at: await companyStamp(ctx, T, id), p_body: "Changed" });
  const remove = (db, id, org = A) => db.rpc("load_comment_remove", { p_org: org, p_comment: id });
  try {
    await check("load comments: loads edit writes, loads view reads with the author's name; no right, another room and anon get nothing; no client touches the table", async () => {
      await setMemberAAccess(ctx, { loads: "edit" });
      const id = docOk(await add(u.memberA.db, "Gate code changed"), "add");
      docRefused(await edit(u.ownerA.db, id), "forbidden");
      docOk(await edit(u.memberA.db, id), "edit");
      await setMemberAAccess(ctx, { loads: "view" });
      const r = loadMust(await u.memberA.db.from(V).select("body, author_name, edited_at").eq("id", id).single(), "read");
      if (r.body !== "Changed" || !r.author_name || !r.edited_at) throw new Error(JSON.stringify(r));
      docRefused(await add(u.memberA.db, "x"), "forbidden");
      await setMemberAAccess(ctx, { safety: "edit" });
      rows(await u.memberA.db.from(V).select("id").eq("id", id), 0);
      docRefused(await add(u.memberA.db, "x"), "not_found");
      rows(await u.ownerB.db.from(V).select("id").eq("id", id), 0);
      docRefused(await add(u.ownerB.db, "x"), "not_found");
      docRefused(await add(u.ownerB.db, "x", B), "not_found");
      docRefused(await remove(u.ownerB.db, id), "not_found");
      none(await anon.from(V).select("id"));
      for (const db of [u.ownerA.db, u.platform.db]) {
        denied(await db.from(T).select("id"));
        denied(await db.from(T).insert({ organization_id: A, load_id: load, body: "x" }));
        denied(await db.from(T).update({ body: "x" }).eq("id", id));
        denied(await db.from(T).delete().eq("id", id));
      }
    });
    await check("comment window: after 15 minutes the author may neither edit nor remove; a room admin may remove, and the text is gone", async () => {
      await setMemberAAccess(ctx, { loads: "edit" });
      const id = docOk(await add(u.memberA.db, "Old words"), "add");
      catalogSql(`update public.load_comments set created_at = now() - interval '16 minutes' where id = '${id}'`);
      docRefused(await edit(u.memberA.db, id), "comment_locked");
      docRefused(await remove(u.memberA.db, id), "comment_locked");
      docOk(await remove(u.adminA.db, id), "admin removes");
      const r = loadMust(await u.memberA.db.from(V).select("body, archived_at").eq("id", id).single(), "read");
      if (r.body !== null || !r.archived_at) throw new Error(JSON.stringify(r));
    });
    await check("permit by driver: the link takes a permit; revised by driver refused: the revised rate confirmation is the office's", async () => {
      const id = await ltNew(ctx);
      const link = await docIssue(ctx, id);
      docRefused(await linkAdd(svc, link.hash, await docObject(ctx, docs, A, id), { p_kind: "revised_rate_confirmation" }), "invalid_choice");
      docOk(await linkAdd(svc, link.hash, await docObject(ctx, docs, A, id), { p_kind: "permit" }), "permit");
      docOk(await docAdd(ctx, u.ownerA, A, id, await docObject(ctx, docs, A, id), { p_kind: "revised_rate_confirmation" }), "revised");
    });
  } finally {
    await setMemberAAccess(ctx, {});
    await svc.from(T).delete().in("organization_id", [A, B]);
    if (docs.length) await svc.storage.from(DOC_BUCKET).remove(docs);
  }
}
// ── end 0048 ──

// ── Fuel card (0043): fuel_card_lines and its three functions ──
// Read with accounting view in the room only; no client writes the table;
// import_fuel_card_lines, assign_fuel_card_unit and dismiss_fuel_card_unit
// need accounting edit in p_org (else 42501), and a line repeated is skipped.

async function fuelCardCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none } = ctx.expect;
  const T = "fuel_card_lines";
  const fx = await ltFixtures(ctx);
  const day = "2026-03-05";
  const line = (ref, truck) => ({ external_ref: ref, occurred_on: day, kind: "fuel", unit_label: "QA-9", gallons: 10, amount_cents: 4200, fee_cents: 0, truck_id: truck });
  const stored = (org, ref) => ({ organization_id: org, external_ref: ref, import_id: crypto.randomUUID(), file_name: "qa.csv", occurred_on: day, kind: "def", unit_label: "QA-8", gallons: 2, amount_cents: 900 });
  loadMust(await svc.from(T).insert([stored(A, "QA-A:DEFD"), stored(B, "QA-B:DEFD")]).select("id"), "fuel lines");
  try {
    await check("fuel card lines: accounting view reads its room only; no right and anon read nothing; no client writes", async () => {
      await setMemberAAccess(ctx, { accounting: "view" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 1);
      none(await u.memberA.db.from(T).select("id").eq("organization_id", B));
      denied(await u.memberA.db.from(T).insert(stored(A, "QA-A2:DEFD")));
      none(await u.memberA.db.from(T).update({ archived_at: new Date().toISOString() }).eq("organization_id", A).select("id"));
      denied(await u.memberA.db.rpc("import_fuel_card_lines", { p_org: A, p_file_name: "qa.csv", p_lines: [line("QA-1:ULSD", null)] }));
      denied(await u.memberA.db.rpc("dismiss_fuel_card_unit", { p_org: A, p_unit_label: "QA-8" }));
      await setMemberAAccess(ctx, {});
      none(await u.memberA.db.from(T).select("id").eq("organization_id", A));
      none(await anon.from(T).select("id"));
    });
    await check("fuel card import: accounting edit imports into its room, repeats are skipped, another room refused", async () => {
      await setMemberAAccess(ctx, { accounting: "edit" });
      const first = await u.memberA.db.rpc("import_fuel_card_lines", { p_org: A, p_file_name: "qa.csv", p_lines: [line("QA-1:ULSD", fx.trucks[0]), line("QA-2:ULSD", null)] });
      if (first.error || first.data.created !== 1 || first.data.unmatched !== 1) throw new Error(`first upload: ${JSON.stringify(first.error ?? first.data)}`);
      const again = await u.memberA.db.rpc("import_fuel_card_lines", { p_org: A, p_file_name: "qa.csv", p_lines: [line("QA-1:ULSD", fx.trucks[0])] });
      if (again.error || again.data.duplicates !== 1) throw new Error(`repeat: ${JSON.stringify(again.error ?? again.data)}`);
      denied(await u.memberA.db.rpc("import_fuel_card_lines", { p_org: B, p_file_name: "qa.csv", p_lines: [line("QA-3:ULSD", null)] }));
      denied(await u.memberA.db.rpc("assign_fuel_card_unit", { p_org: B, p_unit_label: "QA-8", p_truck: fx.trucks[0] }));
      const assigned = await u.memberA.db.rpc("assign_fuel_card_unit", { p_org: A, p_unit_label: "QA-9", p_truck: fx.trucks[0] });
      if (assigned.error || assigned.data !== 1) throw new Error(`assign: ${JSON.stringify(assigned.error ?? assigned.data)}`);
      const dismissed = await u.memberA.db.rpc("dismiss_fuel_card_unit", { p_org: A, p_unit_label: "QA-8" });
      if (dismissed.error || dismissed.data !== 1) throw new Error(`dismiss: ${JSON.stringify(dismissed.error ?? dismissed.data)}`);
      rows(await svc.from("unit_expenses").select("id").eq("organization_id", A).eq("source", "fleetone"), 2);
    });
  } finally {
    await setMemberAAccess(ctx, {});
    await svc.from(T).delete().in("organization_id", [A, B]);
    await svc.from("unit_expenses").delete().eq("organization_id", A).eq("source", "fleetone");
  }
}
// ── end Fuel card ──

// ── Route miles (0044) ──
let routeLegSeq = 0;
function routeLegRow(orgId) {
  routeLegSeq += 1;
  return { organization_id: orgId, from_lat: 40.6936, from_lng: -89.5890, to_lat: 41.2565, to_lng: -95.9345 + routeLegSeq / 10000, road_mi: 440.2, line: [[40.69, -89.59], [41.26, -95.93]], fetched_at: new Date().toISOString() };
}

// Decision 362: a member with loads edit rights (no places rights) creates a place
// from an Apple suggestion; one place per normalized address, also in parallel;
// a loads viewer and another room are refused. Actual miles are writable on a billed load.
async function routeMilesCase(ctx) {
  const { svc, A, u, check } = ctx;
  const place = (extra = {}) => ({ name: "QA Apple Dock", address_line1: "4500 Amon Carter Blvd", city: "Fort Worth", state: "TX", zip: "76155", lat: 32.8312, lng: -97.0461, timezone: "America/Chicago", ...extra });
  const access = await ltViewerAccess(ctx);
  try {
    await setMemberAAccess(ctx, { loads: "edit" });
    await check("member A (loads edit, no places) creates a place from a suggestion", async () => {
      const r = ltOk(await u.memberA.db.rpc("create_place_from_suggestion", { p_org: A, p_place: place() }));
      const row = Array.isArray(r) ? r[0] : r;
      if (!row?.id || row.created !== true) throw new Error(JSON.stringify(r));
      const p = loadMust(await svc.from("places").select("organization_id, name, zip, timezone").eq("id", row.id).single(), "read place");
      if (p.organization_id !== A || p.name !== "QA Apple Dock" || p.zip !== "76155") throw new Error(JSON.stringify(p));
    });
    await check("the same address in other case and spacing returns the same place, created = false", async () => {
      const first = ltOk(await u.memberA.db.rpc("create_place_from_suggestion", { p_org: A, p_place: place() }));
      const again = ltOk(await u.memberA.db.rpc("create_place_from_suggestion", { p_org: A, p_place: place({ name: "Other name", address_line1: "  4500  amon carter BLVD ", city: "fort worth", zip: "76155-1234" }) }));
      const a = Array.isArray(first) ? first[0] : first;
      const b = Array.isArray(again) ? again[0] : again;
      if (a.id !== b.id || b.created !== false) throw new Error(JSON.stringify({ a, b }));
    });
    await check("two parallel calls for a new address give one place", async () => {
      const p = place({ address_line1: "77 Parallel Way", zip: "76101" });
      const [x, y] = await Promise.all([u.memberA.db.rpc("create_place_from_suggestion", { p_org: A, p_place: p }), u.ownerA.db.rpc("create_place_from_suggestion", { p_org: A, p_place: p })]);
      const a = ltOk(x), b = ltOk(y);
      const ida = (Array.isArray(a) ? a[0] : a).id, idb = (Array.isArray(b) ? b[0] : b).id;
      if (ida !== idb) throw new Error(`${ida} vs ${idb}`);
      const n = loadMust(await svc.from("places").select("id").eq("organization_id", A).eq("address_line1", "77 Parallel Way"), "count");
      if (n.length !== 1) throw new Error(`${n.length} places`);
    });
    await check("viewer A (loads view) and owner B for room A are refused", async () => {
      ltRefused(await u.viewerA.db.rpc("create_place_from_suggestion", { p_org: A, p_place: place() }), "forbidden");
      ltRefused(await u.ownerB.db.rpc("create_place_from_suggestion", { p_org: A, p_place: place() }), "forbidden");
    });
    await check("a bad state or zone is refused by the places checks", async () => {
      const r = await u.memberA.db.rpc("create_place_from_suggestion", { p_org: A, p_place: place({ address_line1: "1 Bad St", state: "ZZ" }) });
      if (!r.error) throw new Error("accepted state ZZ");
    });
    await check("anon cannot execute create_place_from_suggestion", async () => {
      const r = await ctx.anon.rpc("create_place_from_suggestion", { p_org: A, p_place: place() });
      if (!r.error || !["42501", "PGRST202"].includes(r.error.code)) throw new Error(JSON.stringify(r.error ?? r.data));
    });
    await check("load_list has the actual miles columns; actual miles can be set on a billed load", async () => {
      const id = await ltNew(ctx);
      // Billing moves only after delivery (loads_billing_after_delivery): walk the load to delivered
      // through advance_load (stops stamped, as check_load_state wants), then bill as the service role.
      await ltWalk(ctx, id, 6);
      if ((await ltRow(ctx, id)).status !== "delivered") throw new Error("setup: not delivered");
      loadMust(await svc.from("loads").update({ billing_status: "billed" }).eq("id", id).select("id").single(), "bill");
      const res = await u.ownerA.db.from("loads").update({ actual_loaded_mi: 431.2, actual_empty_mi: 12.4, actual_mi_manual: true }, { count: "exact" }).eq("organization_id", A).eq("id", id);
      ctx.expect.count(res, 1);
      const row = loadMust(await u.ownerA.db.from("load_list").select("actual_loaded_mi, actual_empty_mi, actual_mi_manual, empty_mi").eq("id", id).single(), "list");
      if (Number(row.actual_loaded_mi) !== 431.2 || row.actual_mi_manual !== true) throw new Error(JSON.stringify(row));
      ctx.expect.denied(await u.ownerA.db.from("loads").update({ loaded_mi: 1 }).eq("id", id), ["P0001"]);
      ctx.expect.denied(await u.ownerA.db.from("loads").update({ actual_loaded_mi: 10000.1 }).eq("id", id), ["23514"]);
    });
  } finally {
    await setMemberAAccess(ctx, {});
    await ltSetViewerAccess(ctx, access);
  }
}

// ── Trips and rate confirmations (0046) ──
async function tripsCase(ctx) {
  const { svc, A, u, check } = ctx;
  const access = await ltViewerAccess(ctx);
  try {
    await setMemberAAccess(ctx, { loads: "view" });
    const a = await ltNew(ctx);
    const b = await ltNew(ctx, { crew: false });
    let trip;
    await check("owner A combines two loads; the crewless one gets the crew", async () => {
      const r = ltOk(await u.ownerA.db.rpc("create_trip", { p_org: A, p_load_ids: [a, b] }), "create_trip");
      if (!r?.trip_id || !/^T-\d{4}-\d{5,}$/.test(r.trip_number) || !r.assigned.includes(b)) throw new Error(JSON.stringify(r));
      trip = r;
      const row = await ltRow(ctx, b);
      if (!row.driver_id || !row.truck_id) throw new Error(JSON.stringify(row));
      const order = loadMust(await u.ownerA.db.from("trip_stop_order").select("stop_id, position").eq("organization_id", A).eq("trip_id", r.trip_id), "order");
      if (order.length !== 4) throw new Error(`${order.length} order rows`);
      const list = loadMust(await u.ownerA.db.from("load_list").select("trip_id, trip_number, truck_other_loads").eq("id", a).single(), "list");
      if (list.trip_number !== r.trip_number || list.truck_other_loads.some((o) => o.id === b)) throw new Error(JSON.stringify(list));
    });
    await check("member A (loads view) and owner B cannot combine or reorder; room B sees no trip rows of A", async () => {
      const c = await ltNew(ctx), d = await ltNew(ctx);
      ltRefused(await u.memberA.db.rpc("create_trip", { p_org: A, p_load_ids: [c, d] }), "forbidden");
      ltRefused(await u.ownerB.db.rpc("create_trip", { p_org: A, p_load_ids: [c, d] }), "forbidden");
      const t = loadMust(await u.ownerB.db.from("trips").select("id").eq("id", trip.trip_id), "trips B");
      const o = loadMust(await u.ownerB.db.from("trip_stop_order").select("id").eq("trip_id", trip.trip_id), "order B");
      if (t.length || o.length) throw new Error("room B sees room A's trip");
    });
    await check("a client cannot write trips, trip_stop_order or loads.trip_id directly", async () => {
      const ins = await u.ownerA.db.from("trips").insert({ organization_id: A, trip_number: "x" });
      // 42501 only: a missing table also answers with an error, and must not pass as a refusal.
      if (ins.error?.code !== "42501") throw new Error(`trips insert: expected 42501, got ${ins.error?.code ?? "success"}`);
      const ord = await u.ownerA.db.from("trip_stop_order").insert({ organization_id: A, trip_id: trip.trip_id, position: 99 });
      if (ord.error?.code !== "42501") throw new Error(`trip_stop_order insert: expected 42501, got ${ord.error?.code ?? "success"}`);
      const upd = await u.ownerA.db.from("loads").update({ trip_id: null }).eq("id", a);
      if (upd.error?.code !== "42501") throw new Error(`trip_id update: expected 42501, got ${upd.error?.code ?? "success"}`);
    });
    await check("save_trip_plan refuses an old updated_at, a broken order and accepts a good one", async () => {
      const t = loadMust(await svc.from("trips").select("updated_at").eq("id", trip.trip_id).single(), "trip");
      const order = loadMust(await svc.from("trip_stop_order").select("stop_id, position").eq("trip_id", trip.trip_id).order("position"), "order").map((x) => x.stop_id);
      ltRefused(await u.ownerA.db.rpc("save_trip_plan", { p_org: A, p_trip_id: trip.trip_id, p_expected_updated_at: "2000-01-01T00:00:00Z", p_order: order, p_miles: [] }), "stale_record");
      ltRefused(await u.ownerA.db.rpc("save_trip_plan", { p_org: A, p_trip_id: trip.trip_id, p_expected_updated_at: t.updated_at, p_order: [...order].reverse(), p_miles: [] }), "trip_order_invalid");
      ltOk(await u.ownerA.db.rpc("save_trip_plan", { p_org: A, p_trip_id: trip.trip_id, p_expected_updated_at: t.updated_at, p_order: order,
        p_miles: [{ load_id: a, loaded_mi: 100.5, empty_mi: 10, loaded_mi_estimated: true, empty_mi_estimated: true }] }), "save_trip_plan");
      if (Number((await ltRow(ctx, a)).loaded_mi) !== 100.5) throw new Error("miles not written");
    });
    await check("a load in a trip cannot join another; leaving ends a two-load trip", async () => {
      const c = await ltNew(ctx);
      ltRefused(await u.ownerA.db.rpc("create_trip", { p_org: A, p_load_ids: [a, c] }), "trip_load_taken");
      const r = ltOk(await u.ownerA.db.rpc("leave_trip", { p_org: A, p_load_id: b }), "leave_trip");
      if (r.ended !== true) throw new Error(JSON.stringify(r));
      const t = loadMust(await svc.from("trips").select("archived_at").eq("id", trip.trip_id).single(), "trip");
      if (!t.archived_at || (await ltRow(ctx, a)).trip_id) throw new Error("trip not ended");
    });
    await check("FCFS: save_load writes it, and load_stop_list, load_list and planner_load_list return it", async () => {
      const fx = await ltFixtures(ctx);
      const id = await ltNew(ctx, { stops: [{ ...ltStop("pickup", fx.pickups[0], 1), fcfs: true }, ltStop("delivery", fx.deliveries[0], 9)] });
      const stops = loadMust(await u.ownerA.db.from("load_stop_list").select("sequence, fcfs").eq("organization_id", A).eq("load_id", id).order("sequence"), "load_stop_list");
      if (JSON.stringify(stops.map((x) => x.fcfs)) !== "[true,false]") throw new Error(JSON.stringify(stops));
      for (const view of ["load_list", "planner_load_list"]) {
        const row = loadMust(await u.ownerA.db.from(view).select("first_pickup_fcfs, last_delivery_fcfs").eq("organization_id", A).eq("id", id).single(), view);
        if (row.first_pickup_fcfs !== true || row.last_delivery_fcfs !== false) throw new Error(`${view}: ${JSON.stringify(row)}`);
      }
    });
    await check("assign_trip_crew gives every open load the crew; after a departure the old order is refused and the departed-first one is taken", async () => {
      const fx = await ltFixtures(ctx);
      const c = await ltNew(ctx), d = await ltNew(ctx);
      const t2 = ltOk(await u.ownerA.db.rpc("create_trip", { p_org: A, p_load_ids: [c, d] }), "create_trip").trip_id;
      const changed = ltOk(await u.ownerA.db.rpc("assign_trip_crew", { p_org: A, p_trip_id: t2, p_driver_id: fx.drivers[1], p_truck_id: fx.trucks[1], p_trailer_id: null, p_co_driver_id: null }), "assign_trip_crew");
      if (JSON.stringify([...changed].sort()) !== JSON.stringify([c, d].sort())) throw new Error(`changed ${JSON.stringify(changed)}`);
      for (const id of [c, d]) {
        const row = await ltRow(ctx, id);
        if (row.driver_id !== fx.drivers[1] || row.truck_id !== fx.trucks[1]) throw new Error(JSON.stringify(row));
      }
      // Walk d until it has left its pickup.
      for (let i = 0; i < 6 && !(await ltStops(ctx, d))[0].departed_at; i++) ltOk(await ltAdvance(ctx, d), `advance ${i + 1}`);
      const [c1, c2] = (await ltStops(ctx, c)).map((x) => x.id);
      const [dep, d2] = await ltStops(ctx, d);
      if (!dep.departed_at) throw new Error("d never left its pickup");
      const save = async (order) => {
        const t = loadMust(await svc.from("trips").select("updated_at").eq("id", t2).single(), "trip");
        return u.ownerA.db.rpc("save_trip_plan", { p_org: A, p_trip_id: t2, p_expected_updated_at: t.updated_at, p_order: order, p_miles: [] });
      };
      ltRefused(await save([c1, c2, dep.id, d2.id]), "trip_order_invalid");
      ltOk(await save([dep.id, c1, c2, d2.id]), "save_trip_plan departed first");
    });
    await check("rate_con_reads: room B cannot read room A's rows; a client cannot insert", async () => {
      loadMust(await svc.from("rate_con_reads").insert({ organization_id: A, file_bytes: 10, outcome: "ok" }).select("id").single(), "insert");
      const rows = loadMust(await u.ownerB.db.from("rate_con_reads").select("id").eq("organization_id", A), "read B");
      if (rows.length) throw new Error("room B reads room A's rate con reads");
      const ins = await u.ownerA.db.from("rate_con_reads").insert({ organization_id: A, file_bytes: 1, outcome: "ok" });
      if (!ins.error) throw new Error("client insert accepted");
      await svc.from("rate_con_reads").delete().eq("organization_id", A);
    });
    await check("platform secrets: service role only", async () => {
      const r = await u.ownerA.db.rpc("has_platform_secret", { p_name: "anthropic_api_key" });
      if (r.error?.code !== "42501") throw new Error(`has_platform_secret as a user: expected 42501, got ${r.error?.code ?? "success"}`);
      equalsQa(await svc.rpc("set_platform_secret", { p_name: "qa_probe", p_secret: "qa-fake-0001" }), null);
      equalsQa(await svc.rpc("has_platform_secret", { p_name: "qa_probe" }), true);
      equalsQa(await svc.rpc("get_platform_secret", { p_name: "qa_probe" }), "qa-fake-0001");
      equalsQa(await svc.rpc("set_platform_secret", { p_name: "qa_probe", p_secret: null }), null);
      equalsQa(await svc.rpc("has_platform_secret", { p_name: "qa_probe" }), false);
    });
  } finally {
    await setMemberAAccess(ctx, {});
    await ltSetViewerAccess(ctx, access);
  }
}
function equalsQa(res, want) {
  if (res.error) throw new Error(res.error.message);
  if (JSON.stringify(res.data) !== JSON.stringify(want)) throw new Error(`${JSON.stringify(res.data)} != ${JSON.stringify(want)}`);
}
// ── end Trips and rate confirmations ──

// ── Charges, profit and reports (0047) ──
async function chargesProfitCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const owner = u.ownerA.db;
  const access = await ltViewerAccess(ctx);
  const add = (db, load, kind, cents, org = A) => db.rpc("pending_charge_add", { p_org: org, p_load_id: load, p_kind: kind, p_amount_cents: cents, p_description: null });
  const decide = (db, id, approve, org = A) => db.rpc("pending_charge_decide", { p_org: org, p_id: id, p_approve: approve });
  const onInvoice = async (fn, id, extra, db = owner, org = A) => {
    const inv = await accInvoice(ctx, id);
    const { updated_at } = await ltRow(ctx, inv.load_id);
    return db.rpc(fn, { p_org: org, p_invoice_id: id, p_expected_updated_at: updated_at, ...extra });
  };
  const terms = [];
  const loads = [];
  try {
    const set = async (id, patch) => loadMust(await svc.from("loads").update(patch).eq("id", id).select("id").single(), "date load");
    const delivered = await accDelivered(ctx, { ready: false });
    await set(delivered, { delivered_at: "2033-05-10T15:00:00Z", loaded_mi: 250, empty_mi: 0 });
    loads.push(delivered);

    await check("pending charges: only loads editors of the room add them; the agreed rate, a zero and a foreign load are refused", async () => {
      await setMemberAAccess(ctx, { loads: "view" });
      ltRefused(await add(u.memberA.db, delivered, "layover", 100), "forbidden");
      ltRefused(await add(u.ownerB.db, delivered, "layover", 100), "not_found");
      ltRefused(await add(u.ownerB.db, delivered, "layover", 100, B), "not_found");
      ctx.expect.denied(await add(anon, delivered, "layover", 100));
      ltRefused(await add(owner, delivered, "linehaul", 100), "invalid_choice");
      ltRefused(await add(owner, delivered, "layover", 0), "invalid_input");
      const ins = await owner.from("load_pending_charges").insert({ organization_id: A, load_id: delivered, kind: "layover", amount_cents: 100 });
      if (ins.error?.code !== "42501") throw new Error(`direct insert: ${ins.error?.code ?? "success"}`);
    });

    const before = await repSummary(owner, A, "2033-05-10", "2033-05-10");
    let pending;
    await check("a pending charge stays out of the load's total, RPM and reports; room B cannot see it", async () => {
      pending = ltOk(await add(owner, delivered, "layover", 15000), "add");
      const row = loadMust(await owner.from("load_list").select("total_cents, rate_basis_cents, pending_cents").eq("id", delivered).single(), "list");
      repSame(row, { total_cents: 280050, rate_basis_cents: 280050, pending_cents: 15000 }, "list");
      repSame(await repSummary(owner, A, "2033-05-10", "2033-05-10"), before, "summary");
      const by = ltOk(await repCall(owner, "report_breakdown", A, "2033-05-10", "2033-05-10", { p_by: "customer" }), "by");
      repSame(by[0], { revenue_cents: 280050, pending_cents: 15000 }, "by customer");
      const foreign = loadMust(await u.ownerB.db.from("load_pending_charges").select("id").eq("id", pending), "B");
      if (foreign.length) throw new Error("room B sees it");
    });
    await check("two approvals at once add one charge; another room's is refused", async () => {
      ltRefused(await decide(u.ownerB.db, pending, true), "not_found");
      const both = await Promise.all([decide(owner, pending, true), decide(owner, pending, true)]);
      const got = both.map((r) => ltOk(r, "approve")).sort();
      if (JSON.stringify(got) !== JSON.stringify(["approved", "unchanged"])) throw new Error(JSON.stringify(got));
      const rows = loadMust(await svc.from("load_charges").select("amount_cents").eq("load_id", delivered).eq("kind", "layover"), "charges");
      if (rows.length !== 1 || rows[0].amount_cents !== 15000) throw new Error(JSON.stringify(rows));
    });
    await check("RPM leaves lumper out, gross keeps it", async () => {
      loadMust(await svc.from("load_charges").insert({ organization_id: A, load_id: delivered, kind: "lumper", amount_cents: 5000 }).select("id"), "lumper");
      repSame(await repSummary(owner, A, "2033-05-10", "2033-05-10"), { revenue_cents: 300050, miles_revenue_cents: 295050, trucks: 1, tonu_cents: 0 }, "summary");
    });

    await check("approve is refused once the load is billed; reject still works", async () => {
      const id = await accDelivered(ctx);
      const p = ltOk(await add(owner, id, "detention", 7500), "add");
      const inv = ltOk(await accCreate(ctx, owner, A, id), "invoice");
      const doc = await accInvoice(ctx, inv);
      if (doc.total_cents !== 280050) throw new Error(`total ${doc.total_cents}`);
      ltRefused(await decide(owner, p, true), "charges_locked");
      equalsQa(await decide(owner, p, false), "rejected");
      equalsQa(await decide(owner, p, true), "unchanged");
    });

    let tonuInvoice;
    await check("a cancelled load takes only TONU; its invoice holds the TONU line and needs the rate confirmation alone", async () => {
      const id = await ltNew(ctx, { charges: [{ id: null, kind: "linehaul", amount_cents: 100000, description: null }] });
      loads.push(id);
      ltOk(await ltCancel(ctx, id), "cancel");
      ltRefused(await add(owner, id, "layover", 100), "load_cancelled");
      const p = ltOk(await add(owner, id, "tonu", 25000), "tonu");
      ltRefused(await accCreate(ctx, owner, A, id), "no_charges");
      equalsQa(await decide(owner, p, true), "approved");
      const ready = loadMust(await owner.from("accounting_ready_list").select("total_cents, documents_missing, status").eq("id", id).single(), "ready");
      repSame(ready, { total_cents: 25000, documents_missing: ["rate_confirmation"], status: "cancelled" }, "ready");
      ltRefused(await accCreate(ctx, owner, A, id), "rate_confirmation_missing");
      await qaPapers(ctx, A, id, ["rate_confirmation"]);
      tonuInvoice = ltOk(await accCreate(ctx, owner, A, id), "invoice");
      const lines = loadMust(await svc.from("invoice_lines").select("kind, amount_cents").eq("invoice_id", tonuInvoice), "lines");
      if (JSON.stringify(lines) !== JSON.stringify([{ kind: "tonu", amount_cents: 25000 }])) throw new Error(JSON.stringify(lines));
      await set(id, { cancelled_at: "2033-06-10T15:00:00Z" });
      repSame(await repSummary(owner, A, "2033-06-10", "2033-06-10"), { loads: 0, revenue_cents: 25000, tonu_cents: 25000, miles_revenue_cents: 0, cancelled_cents: 100000 }, "TONU in gross");
    });

    await check("factored: accounting editors only, not voidable while marked, the mark keeps updated_at", async () => {
      const inv = await accInvoice(ctx, tonuInvoice);
      const mark = { p_on: inv.issued_on, p_name: "QA Factor", p_fee_cents: 750, p_advance_cents: 20000 };
      await setMemberAAccess(ctx, { accounting: "view" });
      ltRefused(await onInvoice("invoice_factor", tonuInvoice, mark, u.memberA.db), "forbidden");
      ltRefused(await onInvoice("invoice_factor", tonuInvoice, mark, u.ownerB.db), "not_found");
      ltRefused(await onInvoice("invoice_factor", tonuInvoice, { ...mark, p_fee_cents: 20000 }), "factor_amounts_invalid");
      ltOk(await onInvoice("invoice_factor", tonuInvoice, mark), "factor");
      ltRefused(await onInvoice("invoice_factor", tonuInvoice, mark), "invoice_factored");
      if ((await accInvoice(ctx, tonuInvoice)).updated_at !== inv.updated_at) throw new Error("updated_at moved");
      ltRefused(await onInvoice("invoice_void", tonuInvoice, { p_reason: "QA" }), "invoice_factored");
      ltRefused(await onInvoice("invoice_unfactor", tonuInvoice, { p_reason: " " }), "reason_required");
      ltOk(await onInvoice("invoice_unfactor", tonuInvoice, { p_reason: "QA" }), "unfactor");
      ltRefused(await onInvoice("invoice_unfactor", tonuInvoice, { p_reason: "QA" }), "not_factored");
      ltOk(await onInvoice("invoice_void", tonuInvoice, { p_reason: "QA" }), "void");
      if ((await ltRow(ctx, inv.load_id)).billing_status !== "not_ready") throw new Error("not back to not_ready");
    });

    await check("commission terms: room admins add them, one per day, nobody edits or deletes", async () => {
      const m = loadMust(await svc.from("organization_members").select("id").eq("organization_id", A).eq("user_id", u.ownerA.id).single(), "member").id;
      const call = (db, extra = {}) => db.rpc("commission_terms_add", { p_org: A, p_member_id: m, p_percent: 5, p_valid_from: "2030-01-01", ...extra });
      ltRefused(await call(u.memberA.db), "forbidden");
      ltRefused(await call(u.ownerB.db), "forbidden");
      ltRefused(await call(u.ownerB.db, { p_org: B }), "not_found");
      ltRefused(await call(owner, { p_percent: 100.01 }), "invalid_input");
      terms.push(ltOk(await call(owner), "add"));
      ltRefused(await call(owner), "commission_exists");
      for (const r of [await owner.from("dispatcher_commission_terms").update({ percent: 1 }).eq("id", terms[0]), await owner.from("dispatcher_commission_terms").delete().eq("id", terms[0])]) {
        if (r.error?.code !== "42501") throw new Error(`write: ${r.error?.code ?? "success"}`);
      }
      const b = loadMust(await u.ownerB.db.from("dispatcher_commission_terms").select("id").eq("id", terms[0]), "B");
      if (b.length) throw new Error("room B sees the terms");
      await set(delivered, { dispatcher_member_id: m });
    });

    await check("estimated profit needs reports view and payroll view; another room's load gives no row", async () => {
      const call = (db, ids = [delivered], org = A) => db.rpc("load_profit", { p_org: org, p_load_ids: ids });
      const rows = ltOk(await call(owner), "profit");
      repSame(rows[0], { load_id: delivered, revenue_cents: 300050, lumper_cents: 5000, commission_cents: 15003 }, "row");
      await setMemberAAccess(ctx, { reports: "view" });
      ltRefused(await call(u.memberA.db), "forbidden");
      ltRefused(await repCall(u.memberA.db, "report_dispatcher_money", A, "2033-05-10", "2033-05-10"), "forbidden");
      await setMemberAAccess(ctx, { payroll: "view" });
      ltRefused(await call(u.memberA.db), "forbidden");
      ltRefused(await repCall(u.memberA.db, "report_dispatcher_money", A, "2033-05-10", "2033-05-10"), "forbidden");
      await setMemberAAccess(ctx, { reports: "view", payroll: "view" });
      ltOk(await call(u.memberA.db), "both rights");
      const money = ltOk(await repCall(u.memberA.db, "report_dispatcher_money", A, "2033-05-10", "2033-05-10"), "money");
      repSame(money[0], { commission_cents: 15003 }, "money");
      ltRefused(await call(u.ownerB.db), "forbidden");
      // Room B has no payroll module, so a platform admin (who may read both rooms) checks the room filter.
      ltRefused(await call(u.ownerB.db, [delivered], B), "forbidden");
      equalsQa(await call(u.platform.db, [delivered], B), []);
      ctx.expect.denied(await call(anon));
      ltRefused(await call(owner, Array.from({ length: 201 }, () => randomUUID())), "too_many");
      ctx.expect.denied(await owner.rpc("load_profit_rows", { p_org: A, p_load_ids: [delivered] }));
    });

    await check("imported history has no commission and no estimated profit in the report", async () => {
      const id = randomUUID();
      loadMust(await svc.from("import_runs").insert({ id, organization_id: A, section: "loads", status: "applying", apply_started_at: new Date().toISOString(), file_name: "qa-profit.csv", file_path: `${A}/${id}/qa-profit.csv`, file_kind: "csv", file_size_bytes: 1, created_by_name: "QA" }).select("id"), "run");
      await set(delivered, { imported_at: new Date().toISOString(), import_run_id: id });
      try {
        equalsQa(await repCall(owner, "report_dispatcher_money", A, "2033-05-10", "2033-05-10"), []);
      } finally {
        await set(delivered, { imported_at: null, import_run_id: null });
        await svc.from("import_runs").delete().eq("id", id);
      }
    });

    await check("the trend takes months and years", async () => {
      for (const [p_bucket, bucket_start] of [["month", "2033-05-01"], ["year", "2033-01-01"]]) {
        equalsQa(await repCall(owner, "report_trend", A, "2033-05-10", "2033-05-10", { p_bucket }), [{ bucket_start, loads: 1, revenue_cents: 300050 }]);
      }
    });
  } finally {
    await svc.from("loads").update({ dispatcher_member_id: null }).in("id", loads);
    await svc.from("dispatcher_commission_terms").delete().eq("organization_id", A);
    await svc.from("load_pending_charges").delete().eq("organization_id", A);
    await setMemberAAccess(ctx, {});
    await ltSetViewerAccess(ctx, access);
  }
}
// ── end Charges, profit and reports ──

// ── Brokers and notifications (0049) ──
async function brokerFieldsCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { denied } = ctx.expect;
  await loadFixtures(ctx);
  const customer = loadFx[A].customer;
  const stats = (db, org = A, c = customer) => db.rpc("customer_stats", { p_org: org, p_customer: c });
  try {
    await check("rating range: 1 to 5 or empty; credit and factoring take the four states only", async () => {
      for (const bad of [{ rating: 0 }, { rating: 6 }, { credit_status: "maybe" }, { factoring_status: "" }, { credit_limit_cents: -1 }]) {
        const r = await svc.from("customers").update(bad).eq("id", customer).select("id");
        if (!r.error) throw new Error(`accepted ${JSON.stringify(bad)}`);
      }
      loadMust(await svc.from("customers").update({ rating: 5, credit_status: "approved", factoring_status: "declined", credit_limit_cents: 100000 }).eq("id", customer).select("id").single(), "good");
      loadMust(await svc.from("customers").update({ rating: null }).eq("id", customer).select("id").single(), "unrated");
    });
    await check("stats needs customers view: customers or loads view reads the numbers; no right, another room and anon are refused", async () => {
      await setMemberAAccess(ctx, { customers: "view" });
      const rows = docOk(await stats(u.memberA.db), "customers view");
      if (rows.length !== 2 || rows[0].period !== "90d" || rows[1].period !== "all") throw new Error(JSON.stringify(rows));
      await setMemberAAccess(ctx, { loads: "view" });
      docOk(await stats(u.memberA.db), "loads view");
      await setMemberAAccess(ctx, { safety: "edit" });
      docRefused(await stats(u.memberA.db), "forbidden");
      docRefused(await stats(u.ownerB.db), "forbidden");
      docRefused(await stats(u.ownerB.db, B), "not_found");
      denied(await stats(ctx.anon));
    });
    await check("permit expiry only for permit: loads edit sets it on a permit; any other kind, a viewer and another room are refused", async () => {
      const load = loadFx[A].load;
      const doc = async (kind) => loadMust(await svc.from("load_documents").insert({ organization_id: A, load_id: load, kind, file_path: `${A}/${load}/${randomUUID()}.pdf`, original_name: "x.pdf", size_bytes: 1, mime: "application/pdf" }).select("id").single(), kind).id;
      const permit = await doc("permit");
      const bol = await doc("bol");
      const set = (db, id, org = A) => db.rpc("load_document_set_expiry", { p_org: org, p_document_id: id, p_expires_on: "2034-01-31" });
      await setMemberAAccess(ctx, { loads: "edit" });
      docOk(await set(u.memberA.db, permit), "permit");
      docRefused(await set(u.memberA.db, bol), "invalid_choice");
      if (!(await svc.from("load_documents").update({ expires_on: "2034-01-31" }).eq("id", bol).select("id")).error) throw new Error("bol took an expiry");
      await setMemberAAccess(ctx, { loads: "view" });
      docRefused(await set(u.memberA.db, permit), "forbidden");
      docRefused(await set(u.ownerB.db, permit, B), "not_found");
      docRefused(await set(u.ownerB.db, permit), "forbidden");
      await svc.from("load_documents").delete().in("id", [permit, bol]);
    });
  } finally {
    await svc.from("customers").update({ rating: null, credit_status: "unknown", factoring_status: "unknown", credit_limit_cents: null }).eq("id", customer);
    await setMemberAAccess(ctx, {});
  }
}

async function notificationsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none } = ctx.expect;
  await loadFixtures(ctx);
  const T = "notifications";
  const V = "notification_inbox";
  const load = loadFx[A].load;
  const notice = async (user, extra = {}) =>
    loadMust(await svc.from(T).insert({
      organization_id: A, user_id: user, kind: "pod_missing", module: "accounting", audience: "module", entity_type: "load", entity_id: load,
      load_id: load, title: "POD missing", href: `/loads/${load}`, dedupe_key: `pod:${randomUUID()}`, due_at: new Date().toISOString(), ...extra,
    }).select("id").single(), "notice").id;
  try {
    await check("own notices only: a member reads their own rows through the inbox; nobody reads another's; no client touches the table", async () => {
      await setMemberAAccess(ctx, { accounting: "view" });
      const mine = await notice(u.memberA.id);
      const owners = await notice(u.ownerA.id);
      rows(await u.memberA.db.from(V).select("id").eq("id", mine), 1);
      rows(await u.memberA.db.from(V).select("id").eq("id", owners), 0);
      rows(await u.ownerA.db.from(V).select("id").eq("id", mine), 0);
      rows(await u.platform.db.from(V).select("id").eq("id", mine), 0);
      none(await anon.from(V).select("id"));
      denied(await u.memberA.db.rpc("notification_visible", { p_org: A, p_user: u.ownerA.id, p_module: "accounting", p_audience: "module", p_load: null }));
      for (const db of [u.ownerA.db, u.platform.db]) {
        denied(await db.from(T).select("id"));
        denied(await db.from(T).insert({ organization_id: A, user_id: u.ownerA.id }));
        denied(await db.from(T).update({ read_at: new Date().toISOString() }).eq("id", owners));
        denied(await db.from(T).delete().eq("id", owners));
      }
      if (docOk(await u.ownerA.db.rpc("notification_mark_read", { p_ids: [mine] }), "mark") !== 0) throw new Error("marked another's row");
      if (docOk(await u.memberA.db.rpc("notification_mark_read", { p_ids: [mine] }), "mark") !== 1) throw new Error("own row not marked");
      if (docOk(await u.ownerA.db.rpc("notification_mark_all_read", { p_org: A }), "mark all") !== 1) throw new Error("owner's own row not marked");
    });
    await check("rights at read: a member who loses the module stops seeing the row; a dispatcher notice shows only to the load's dispatcher now", async () => {
      await setMemberAAccess(ctx, { accounting: "view" });
      const id = await notice(u.memberA.id);
      rows(await u.memberA.db.from(V).select("id").eq("id", id), 1);
      await setMemberAAccess(ctx, { loads: "edit" });
      rows(await u.memberA.db.from(V).select("id").eq("id", id), 0);
      await setMemberAAccess(ctx, { loads: "view", dispatch: "view" });
      const late = await notice(u.memberA.id, { kind: "late_risk", module: "loads", audience: "dispatcher", dedupe_key: `late:${randomUUID()}` });
      rows(await u.memberA.db.from(V).select("id").eq("id", late), 0);
      const member = loadMust(await svc.from("organization_members").select("id").eq("organization_id", A).eq("user_id", u.memberA.id).single(), "member").id;
      await svc.from("loads").update({ dispatcher_member_id: member }).eq("id", load);
      rows(await u.memberA.db.from(V).select("id").eq("id", late), 1);
      await svc.from("loads").update({ dispatcher_member_id: null }).eq("id", load);
      await setMemberAAccess(ctx, { loads: "view", dispatch: "edit" });
      rows(await u.memberA.db.from(V).select("id").eq("id", late), 1);
    });
    await check("other room: a row of room A for a member of room B only (made up) is not shown when they are not a member of A", async () => {
      const id = await notice(u.ownerB.id);
      rows(await u.ownerB.db.from(V).select("id").eq("id", id), 0);
      const bLoad = loadFx[B].load;
      const own = loadMust(await svc.from(T).insert({
        organization_id: B, user_id: u.ownerB.id, kind: "pod_missing", module: "loads", audience: "module", entity_type: "load", entity_id: bLoad,
        title: "POD missing", href: `/loads/${bLoad}`, dedupe_key: `pod:${randomUUID()}`, due_at: new Date().toISOString(),
      }).select("id").single(), "B notice").id;
      rows(await u.ownerB.db.from(V).select("id").eq("id", own), 1);
      if (docOk(await u.ownerB.db.rpc("notification_mark_all_read", { p_org: A }), "mark all A") !== 0) throw new Error("marked across rooms");
    });
    await check("subscription own only: a device saves for its user; another user sees nothing of it and never its keys", async () => {
      const endpoint = `https://push.example.test/${randomUUID()}`;
      docOk(await u.memberA.db.rpc("push_subscription_save", { p_endpoint: endpoint, p_p256dh: "k", p_auth: "a", p_user_agent: "QA" }), "save");
      rows(await u.memberA.db.from("push_subscriptions").select("id").eq("endpoint", endpoint), 1);
      rows(await u.ownerA.db.from("push_subscriptions").select("id").eq("endpoint", endpoint), 0);
      denied(await u.memberA.db.from("push_subscriptions").select("auth").eq("endpoint", endpoint));
      denied(await u.memberA.db.from("push_subscriptions").update({ user_id: u.ownerA.id }).eq("endpoint", endpoint));
      none(await anon.from("push_subscriptions").select("id"));
      docRefused(await u.memberA.db.rpc("notification_settings_save", { p_muted_kinds: ["nope"], p_push_enabled: true }), "invalid_choice");
      docOk(await u.memberA.db.rpc("notification_settings_save", { p_muted_kinds: ["late_risk"], p_push_enabled: true }), "settings");
      rows(await u.memberA.db.from("notification_settings").select("id"), 1);
      rows(await u.ownerA.db.from("notification_settings").select("id").eq("user_id", u.memberA.id), 0);
      docOk(await u.memberA.db.rpc("push_subscription_remove", { p_endpoint: endpoint }), "remove");
      await svc.from("push_subscriptions").delete().eq("endpoint", endpoint);
      await svc.from("notification_settings").delete().eq("user_id", u.memberA.id);
    });
  } finally {
    await svc.from("loads").update({ dispatcher_member_id: null }).eq("id", load);
    await setMemberAAccess(ctx, {});
    await svc.from(T).delete().in("organization_id", [A, B]);
  }
}

async function notificationRunsCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { denied } = ctx.expect;
  try {
    await check("sweep claim: service role only; the first claim is the first run, a second claim within 55 s is refused, done ends the first run", async () => {
      await svc.from("notification_runs").delete().in("organization_id", [A, B]);
      denied(await u.ownerA.db.rpc("claim_notification_sweep", { p_org: A }));
      denied(await u.ownerA.db.from("notification_runs").select("id"));
      const first = loadMust(await svc.rpc("claim_notification_sweep", { p_org: A }), "claim")[0];
      if (!first.claimed || !first.first_run) throw new Error(JSON.stringify(first));
      const again = loadMust(await svc.rpc("claim_notification_sweep", { p_org: A }), "again")[0];
      if (again.claimed) throw new Error("claimed twice");
      loadMust(await svc.rpc("notification_run_done", { p_org: A }), "done");
      const next = loadMust(await svc.rpc("claim_notification_sweep", { p_org: A }), "next")[0];
      if (!next.claimed || next.first_run) throw new Error(JSON.stringify(next));
    });
  } finally {
    await svc.from("notification_runs").delete().in("organization_id", [A, B]);
  }
}
// ── end Brokers and notifications ──

// ── Home time (0051): the periods, the refusal at commit, the board state ──
// Trip days and home days are calendar days in the room's zone (America/Chicago for the fixtures' room),
// both ends included. Decision 466: re-dating a load already assigned is saved, not refused.
async function homeTimeCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const fx = await ltFixtures(ctx);
  const db = u.ownerA.db;
  const T = "driver_home_time";
  const n = ++ltSeq;
  const driver = async (org, tag) =>
    loadMust(await svc.from("drivers").insert({ organization_id: org, driver_number: `QA-HT${n}${tag.toUpperCase()}`, first_name: "Hal", last_name: `Home ${n}${tag}`, status: "active" }).select("id").single(), "driver").id;
  const dMain = await driver(A, "a");
  const dCo = await driver(A, "b");
  const dFree = await driver(A, "c");
  const dB = await driver(B, "x");
  const save = (who, p, org = A) =>
    who.rpc("save_driver_home_time", { p_org: org, p_id: p.id ?? null, p_driver: p.driver, p_starts: p.starts, p_ends: p.ends, p_note: p.note ?? null });
  // Trip May 2 – May 4, 2030: pickup 09:00 CDT May 2, delivery 09:00 CDT May 4.
  const trip = (pi = 1) => [ltStop("pickup", fx.pickups[pi], 24 + 14), ltStop("delivery", fx.deliveries[pi], 72 + 14)];
  const bare = () => ltNew(ctx, { crew: false, stops: trip() });
  const refusedWith = (res, code, detail) => {
    ltRefused(res, code);
    if (detail !== undefined && res.error.details !== detail) throw new Error(`detail ${JSON.stringify(res.error.details)}, want ${detail}`);
  };
  const loads = [];
  const periods = [];
  try {
    let home = null;
    await check("owner A saves a period; owner B, anon and a member without dispatch read none of it", async () => {
      home = ltOk(await save(db, { driver: dMain, starts: "2030-05-04", ends: "2030-05-06", note: "Family" }), "save");
      periods.push(home);
      const mine = ltOk(await db.from(T).select("id, starts_on, ends_on, note").eq("organization_id", A).eq("id", home));
      if (mine.length !== 1 || mine[0].starts_on !== "2030-05-04" || mine[0].ends_on !== "2030-05-06" || mine[0].note !== "Family") throw new Error(JSON.stringify(mine));
      if (ltOk(await u.ownerB.db.from(T).select("id").eq("id", home)).length) throw new Error("owner B reads it");
      const a = await anon.from(T).select("id").eq("id", home);
      if (!a.error && a.data.length) throw new Error("anon reads it");
      await setMemberAAccess(ctx, { loads: "view" });
      if (ltOk(await u.memberA.db.from(T).select("id").eq("organization_id", A).eq("id", home)).length) throw new Error("member without dispatch reads it");
      if (ltOk(await u.memberA.db.from("driver_board_state").select("driver_id").eq("organization_id", A).eq("driver_id", dMain)).length) throw new Error("member without dispatch reads the board");
    });
    await check("owner B and anon read no board row of room A; owner A reads one per active driver", async () => {
      if (ltOk(await u.ownerB.db.from("driver_board_state").select("driver_id").eq("driver_id", dMain)).length) throw new Error("owner B reads the board");
      const a = await anon.from("driver_board_state").select("driver_id").eq("driver_id", dMain);
      if (!a.error && a.data.length) throw new Error("anon reads the board");
      const rows = ltOk(await db.from("driver_board_state").select("*").eq("organization_id", A).eq("driver_id", dMain));
      if (rows.length !== 1 || rows[0].home_starts_on !== null || rows[0].current_load_id !== null) throw new Error(JSON.stringify(rows));
    });
    await check("nobody writes the table directly; a dispatch viewer reads but cannot save; another room's driver is invalid_choice", async () => {
      const ins = await db.from(T).insert({ organization_id: A, driver_id: dFree, starts_on: "2030-06-01", ends_on: "2030-06-02" }).select("id");
      if (!ins.error && ins.data.length) throw new Error("direct insert passed");
      const upd = await db.from(T).update({ ends_on: "2030-05-07" }).eq("id", home).select("id");
      if (!upd.error && upd.data.length) throw new Error("direct update passed");
      await setMemberAAccess(ctx, { dispatch: "view" });
      if (ltOk(await u.memberA.db.from(T).select("id").eq("organization_id", A).eq("id", home)).length !== 1) throw new Error("dispatch viewer cannot read");
      const r = await save(u.memberA.db, { driver: dFree, starts: "2030-06-01", ends: "2030-06-02" });
      if (r.error?.message !== "forbidden") throw new Error(JSON.stringify(r));
      const rb = await save(u.ownerB.db, { driver: dFree, starts: "2030-06-01", ends: "2030-06-02" });
      if (rb.error?.message !== "forbidden") throw new Error(JSON.stringify(rb));
      refusedWith(await save(db, { driver: dB, starts: "2030-06-01", ends: "2030-06-02" }), "invalid_choice", "driver_id");
      refusedWith(await save(db, { driver: dFree, starts: "2030-06-03", ends: "2030-06-02" }), "invalid_input", "ends_on");
      refusedWith(await save(db, { driver: dFree, starts: "2030-06-01", ends: "2030-09-01" }), "invalid_input", "ends_on");
    });
    await check("a period meeting another only at its edge is home_time_overlap; editing a period over itself is not", async () => {
      refusedWith(await save(db, { driver: dMain, starts: "2030-05-06", ends: "2030-05-08" }), "home_time_overlap", "2030-05-04..2030-05-06");
      ltOk(await save(db, { id: home, driver: dMain, starts: "2030-05-04", ends: "2030-05-06", note: "Family trip" }), "edit over itself");
    });
    let l1 = null;
    await check("assigning a driver whose home starts on the trip's last day fails at commit with driver_home_time", async () => {
      l1 = await bare();
      loads.push(l1);
      refusedWith(await ltAssign(ctx, l1, dMain, fx.trucks[0], null), "driver_home_time", "2030-05-04..2030-05-06");
      if ((await ltRow(ctx, l1)).driver_id !== null) throw new Error("driver kept after the refusal");
    });
    await check("the same driver on the co-driver seat fails the same way", async () => {
      const { updated_at } = await ltRow(ctx, l1);
      const r = await db.rpc("assign_load", { p_org: A, p_load_id: l1, p_expected_updated_at: updated_at, p_driver_id: dFree, p_truck_id: fx.trucks[0], p_trailer_id: null, p_co_driver_id: dMain });
      refusedWith(r, "driver_home_time", "2030-05-04..2030-05-06");
    });
    await check("save_load with the driver on a home day fails too", async () => {
      const r = await ltSave(db, A, null, null, { customer_id: fx.customer, load_type: "spot", driver_id: dMain, truck_id: fx.trucks[0] }, trip());
      refusedWith(r, "driver_home_time");
    });
    let l2 = null;
    await check("a delivery at 23:30 Chicago the day before home time is that day, not the next (UTC): assigned", async () => {
      const stops = [ltStop("pickup", fx.pickups[2], 24 + 14), { ...ltStop("delivery", fx.deliveries[2], 0), appointment_start: "2030-05-04T04:30:00.000Z" }];
      l2 = await ltNew(ctx, { crew: false, stops });
      loads.push(l2);
      ltOk(await ltAssign(ctx, l2, dMain, fx.trucks[0], null), "assign before home");
      if ((await ltRow(ctx, l2)).driver_id !== dMain) throw new Error("not assigned");
    });
    await check("re-dating that assigned load into the home days is saved (466), and the board names it", async () => {
      const row = await ltRow(ctx, l2);
      const old = await ltStops(ctx, l2);
      const stops = [
        { ...ltStop("pickup", fx.pickups[2], 96 + 14, old[0].id) },
        { ...ltStop("delivery", fx.deliveries[2], 120 + 14, old[1].id) },
      ];
      ltOk(await ltSave(db, A, l2, row.updated_at, { customer_id: fx.customer, load_type: "spot", driver_id: dMain, truck_id: fx.trucks[0] }, stops), "re-date");
      const b = ltOk(await db.from("driver_board_state").select("current_load_id, current_load_status").eq("organization_id", A).eq("driver_id", dMain));
      if (b.length !== 1 || b[0].current_load_id !== l2 || b[0].current_load_status !== "assigned") throw new Error(JSON.stringify(b));
    });
    await check("that period, now in conflict (load on May 5-6), takes a note-only edit and a shortening; a day added under the load is refused", async () => {
      const { load_number } = await ltRow(ctx, l2);
      ltOk(await save(db, { id: home, driver: dMain, starts: "2030-05-04", ends: "2030-05-06", note: "Family visit" }), "note only");
      ltOk(await save(db, { id: home, driver: dMain, starts: "2030-05-04", ends: "2030-05-05" }), "shortened, still over May 5");
      refusedWith(await save(db, { id: home, driver: dMain, starts: "2030-05-04", ends: "2030-05-06" }), "home_time_load_conflict", load_number);
      ltOk(await save(db, { id: home, driver: dMain, starts: "2030-05-03", ends: "2030-05-05" }), "May 3 added, no load on it");
    });
    await check("a period over an assigned load's days is home_time_load_conflict with the load number", async () => {
      const l3 = await bare();
      loads.push(l3);
      ltOk(await ltAssign(ctx, l3, dCo, fx.trucks[1], null), "assign co");
      const { load_number } = await ltRow(ctx, l3);
      refusedWith(await save(db, { driver: dCo, starts: "2030-05-04", ends: "2030-05-05" }), "home_time_load_conflict", load_number);
      ltOk(await save(db, { driver: dCo, starts: "2030-05-05", ends: "2030-05-05" }), "the day after the trip");
      periods.push(ltOk(await db.from(T).select("id").eq("organization_id", A).eq("driver_id", dCo))[0].id);
    });
    await check("a period of today shows on the board; an archived period blocks nothing", async () => {
      const { timezone } = loadMust(await svc.from("organizations").select("timezone").eq("id", A).single(), "room");
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
      const now = ltOk(await save(db, { driver: dFree, starts: today, ends: today }), "today");
      periods.push(now);
      const b = ltOk(await db.from("driver_board_state").select("home_starts_on, home_ends_on").eq("organization_id", A).eq("driver_id", dFree));
      if (b[0]?.home_starts_on !== today || b[0]?.home_ends_on !== today) throw new Error(JSON.stringify(b));
      ltOk(await db.rpc("archive_driver_home_time", { p_org: A, p_id: home }), "archive");
      ltOk(await ltAssign(ctx, l1, dMain, fx.trucks[0], null), "assign after archive");
      const r = await u.ownerB.db.rpc("archive_driver_home_time", { p_org: A, p_id: now });
      if (r.error?.message !== "forbidden") throw new Error(JSON.stringify(r));
    });
  } finally {
    await setMemberAAccess(ctx, {});
    if (periods.length) await svc.from(T).update({ archived_at: new Date().toISOString() }).in("id", periods).is("archived_at", null);
    for (const id of loads) await ltCancel(ctx, id);
  }
}

// ── 0052: photo requests of the live map's unit card (truck_photo_requests), the still kind
// `requested` and the video library link. Written by the service key only (src/lib/telematics/).
async function photoRequestsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none, equals } = ctx.expect;
  const P = "truck_photo_requests";
  const truck = await tmFixture.truck(svc, A);
  const truckB = await tmFixture.truck(svc, B);
  await tmConnection(svc, A, true);
  const ask = (org, truckId, extra = {}) =>
    svc.from(P).insert({ organization_id: org, truck_id: truckId, external_vehicle_id: "v1", retrieval_id: `r-${++tmSeq}`, ...extra }).select("id").single();
  const ids = [];
  try {
    await check("the service key stores a request; a second open one for the truck is refused (23505); after it is fulfilled a new one is taken", async () => {
      ids.push(tmMust(await ask(A, truck.id), "request").id);
      denied(await ask(A, truck.id), ["23505"]);
      tmMust(await svc.from(P).update({ fulfilled_at: new Date().toISOString() }).eq("id", ids[0]).select("id").single(), "fulfil");
      ids.push(tmMust(await ask(A, truck.id), "second request").id);
    });
    await check("a request naming room B's truck in room A is refused (23503); bad ids are refused (23514)", async () => {
      denied(await ask(A, truckB.id), ["23503"]);
      denied(await ask(A, truck.id, { external_vehicle_id: "" }), ["23514"]);
      denied(await ask(A, truck.id, { retrieval_id: "r".repeat(201) }), ["23514"]);
    });
    await check("owner A and viewer A read the requests; member A without dispatch reads 0; with dispatch view, 2", async () => {
      rows(await u.ownerA.db.from(P).select("id").eq("organization_id", A).eq("truck_id", truck.id), 2);
      rows(await u.viewerA.db.from(P).select("id").eq("organization_id", A).eq("truck_id", truck.id), 2);
      rows(await u.memberA.db.from(P).select("id").eq("organization_id", A), 0);
      try {
        await setMemberAAccess(ctx, { dispatch: "view" });
        rows(await u.memberA.db.from(P).select("id").eq("organization_id", A).eq("truck_id", truck.id), 2);
      } finally {
        await setMemberAAccess(ctx, {});
      }
    });
    await check("owner B reads 0 of A's requests, with or without the room filter; anon reads nothing", async () => {
      rows(await u.ownerB.db.from(P).select("id").eq("organization_id", A), 0);
      rows(await u.ownerB.db.from(P).select("id").eq("truck_id", truck.id), 0);
      none(await anon.from(P).select("id"));
    });
    await check("no client writes requests: owner A and the platform admin insert, update, delete → 42501", async () => {
      for (const db of [u.ownerA.db, u.platform.db]) {
        denied(await db.from(P).insert({ organization_id: A, truck_id: truck.id, external_vehicle_id: "v1", retrieval_id: "r-client" }));
        denied(await db.from(P).update({ fulfilled_at: new Date().toISOString() }).eq("truck_id", truck.id));
        denied(await db.from(P).delete().eq("truck_id", truck.id));
      }
    });
    await check("the service key cannot move a request to room B (42501)", async () => denied(await svc.from(P).update({ organization_id: B }).eq("id", ids[1])));
    await check("a still of kind requested is written by the service key (0052 widens 0037's kinds)", async () => {
      const at = new Date(Date.now() - 60_000).toISOString();
      equals(await upStills(svc, A, [tmStill(truck.id, at, { kind: "requested" })]), 1);
      const r = tmMust(await svc.from("truck_camera_stills").select("kind").eq("truck_id", truck.id).single(), "still");
      if (r.kind !== "requested") throw new Error(JSON.stringify(r));
    });
    await check("the video library link: owner A saves a Samsara cloud link (EU too) and clears it; any other address is refused (23514)", async () => {
      const set = (v) => u.ownerA.db.from("telematics_connections").update({ video_library_url: v }).eq("organization_id", A).select("id");
      rows(await set("https://cloud.samsara.com/o/1/fleet/video_library"), 1);
      rows(await set("https://cloud.eu.samsara.com/o/1/fleet/video_library"), 1);
      for (const bad of ["https://evil.example/samsara.com/", "http://cloud.samsara.com/x", "https://cloud.samsara.com.evil.example/", "https://cloud.samsara.com/" + "a".repeat(500)]) denied(await set(bad), ["23514"]);
      rows(await set(null), 1);
    });
  } finally {
    await svc.from(P).update({ fulfilled_at: new Date().toISOString() }).eq("organization_id", A).is("fulfilled_at", null);
  }
}
