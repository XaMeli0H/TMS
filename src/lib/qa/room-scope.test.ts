// Scanner: every read or update of a room table is bound to the active room.
//
// RLS answers "may this user see the row", not "which room is on screen": a
// member of two rooms, or a platform admin, sees every room RLS allows. So in
// every non-test file under src/ (outside src/lib/supabase/ and src/lib/qa/)
// the rules of roomScopeViolations apply: a room table's chain carries
// `.eq("organization_id", …)` unless it is an insert or upsert, and a
// `.from(<expression>)` lives only in the generic-layer files of DYNAMIC_ALLOW,
// each with a unit test (recording query builder) that proves the filter; and
// a call of a room function (`.rpc("<ROOM_FUNCTIONS entry>", { p_org: … })`)
// passes its room argument from the session or from a guarded caller.
// Final review A-I4 / D-I2: src/lib/platform/ is scanned too (service-client
// code has no RLS behind it; no file is exempt as a whole), and
// organization_members is a room table exempt only in the session loader
// (FILE_EXEMPT). The registry tests below keep ROOM_TABLES and ROOM_FUNCTIONS
// complete against the migrations.
//
// What the room-argument rule guarantees (fix round 1, ruling 1): read inside
// the functions that enclose the call, the room is (a) a parameter of one of
// them, (b) `<root>.organization.id` or `<root>.organizationId|orgId|org|room|roomId`
// where <root> is such a parameter or a `const` holding an awaited guard
// (`const s = await assertModule(…)`), or (c) a `const` initialised with (a)
// or (b). A request name (params, searchParams, body, form, formData, values,
// req, request, query, headers, cookies) anywhere on the way fails it, as does
// a `let`, a name from outside every function, a call, an element access, a
// literal, a spread or a missing key.
// What it cannot see: whether the CALLER of a function passed the session's
// room as that parameter (the guard scanners and the actions' own tests cover
// the callers); a parameter reassigned inside the function; a parameter whose
// name is neutral but which the caller filled from the request; and
// `.eq("organization_id", <value>)` is still not traced (rule 2 checks only
// that the filter is there).
// Fix round 2: a parameter of an export of a "use server" file is not an
// accepted source (it comes from the client), and neither is a parameter of a
// callback, an inner function or an event handler. A function passed straight
// to the call that initialises a top-level const (`export const x =
// cache(async (organizationId) => …)`, src/lib/loads/queries.ts) counts as
// top level: the wrapper is trusted not to supply the room itself. Calls are found only as `<x>.rpc("<name>", …)`: an
// element access (`db["rpc"](…)`), a destructured `rpc`, `.rpc.bind(…)` or
// `.call(…)` is not seen. Names are resolved by function, not by block: a
// `const` in a nested block can stand in for a same-named one elsewhere in the
// function, and a parameter reassigned in the body still counts.
//
// Parsing uses the TypeScript compiler API, so comments and strings cannot fool it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/** Tables and views whose rows belong to a room. Each module adds its own. */
const ROOM_TABLES = new Set<string>([
  "audit_log",
  // ── Phase 1 Task 1 ──
  "trucks",
  // ── Phase 1 Task 2 ──
  "trailers",
  // ── Phase 1 Task 3 ──
  "teams",
  "drivers",
  "driver_list",
  "team_list",
  // ── Phase 1 Task 5 ──
  "customers",
  // ── Phase 1 Task 6 ──
  "places",
  // ── Phase 2 Task 1 ──
  "loads",
  "load_stops",
  "load_charges",
  "load_status_events",
  "load_documents",
  "load_number_counters",
  "load_list",
  "load_stop_list",
  "load_event_list",
  // ── Phase 4 Task 1 ──
  "load_upload_links",
  // ── Phase 4 Task 3 ──
  "load_document_list",
  // ── Phase 1 Task 4 ──
  "equipment_assignments",
  // ── Phase 3 Task 1 ──
  "telematics_connections",
  "truck_positions",
  "driver_hos",
  "live_truck_list",
  // ── 0036: the latest GPS point of each trailer (read per room by the live unit card) ──
  "trailer_positions",
  // ── 0037: the last road camera still of each truck (read per room by the live unit card; url is not readable by clients) ──
  "truck_camera_stills",
  // ── Final review (A-I4 / D-I2): read per room by the team screen, the member pickers and the invite flow ──
  "organization_members",
  // ── Phase 5 Task 1 ──
  "accounting_settings",
  "invoices",
  "invoice_lines",
  "invoice_list",
  "accounting_ready_list",
  "load_invoice_summary",
  // ── Safety (Phase 7) Task 1 ──
  "compliance_items",
  "accidents",
  "compliance_expirations",
  "accident_list",
  // ── end Safety ──
  // ── Maintenance (Phase 8) ──
  "repair_orders",
  "repair_order_events",
  "repair_order_number_counters",
  "repair_order_list",
  "repair_order_event_list",
  // ── end Maintenance ──
  // ── Planner (Phase 9) ──
  "planner_driver_list",
  "planner_load_list",
  // ── end Planner ──
  // ── Payroll (Phase 10) ──
  "settlement_number_counters",
  "driver_pay_terms",
  "driver_settlements",
  "driver_pay_items",
  "driver_settlement_lines",
  "driver_settlement_list",
  "driver_pay_item_list",
  // ── end Payroll ──
  // ── Truck expenses (Phase 11) ──
  "unit_expenses",
  // 0043: the fuel card lines (the import page's open lines)
  "fuel_card_lines",
  "unit_expense_list",
  // ── end Truck expenses ──
  // ── Route miles (0044): the road legs cache of the route map and the planned miles ──
  "route_legs",
  // ── Imports (Phase 12) ──
  "import_runs",
  "import_row_snapshots",
  // ── end Imports ──
  // ── Room invitations (0026) ──
  "room_invitations",
  // ── end Room invitations ──
  // ── Fleet lists (0032) ──
  "fleet_options",
  // ── end Fleet lists ──
  // ── Room files (0035) ──
  "room_files",
  "room_file_list",
  // ── end Room files ──
  // ── Company files and load comments (0048) ──
  "company_folders",
  "company_file_categories",
  "company_files",
  "company_file_list",
  "load_comments",
  "load_comment_list",
  // ── end Company files and load comments ──
  // ── Status, board and lists (0045) ──
  "fleet_board_layout",
  "fleet_list_entries",
  // ── Fleet tags (0053) ──
  "truck_tags",
  "truck_tag_links",
  // ── Fleet board (0040) ──
  "fleet_board",
  "fleet_unattached_trailers",
  "fleet_assignment_history",
  // ── end Fleet board ──
  // ── Trips and rate confirmations (0046) ──
  "trip_number_counters",
  "trips",
  "trip_stop_order",
  // ── Charges, profit and reports (0047) ──
  "load_pending_charges",
  "dispatcher_commission_terms",
  "rate_con_reads",
  // ── end Trips ──
  // ── Brokers and notifications (0049) ──
  "notifications",
  "notification_inbox",
  // ── end Brokers and notifications ──
  // ── Home time (0051) ──
  "driver_home_time",
  "driver_board_state",
  // ── end Home time ──
  // ── Photo requests (0052) ──
  "truck_photo_requests",
  // ── end Photo requests ──
  // ── Trailer hooks (0054) ──
  "truck_trailer_hooks",
  // ── end Trailer hooks ──
]);

/** Database functions that act in one room: their room argument (p_org or p_organization_id) must be passed. Each module adds its own. */
const ROOM_FUNCTIONS = new Set<string>([
  // ── Phase 0 ──
  "team_auth_directory",
  "invite_issue",
  // ── Room invitations (0026; room_invitation_by_link, _accept and _decline take a link hash, not a room) ──
  "room_live_owner_count",
  "room_invitation_delivery",
  "room_invitation_create",
  "room_invitation_link",
  "room_invitation_update",
  "room_invitation_bind_new",
  "room_invitation_touch",
  // ── Final review, fix wave W1a: the audit function, the Changes feed, the actor name, deactivation ──
  "record_audit_event",
  "audit_entity_feed",
  "room_actor_name",
  "member_deactivate",
  // ── Phase 1 Task 4 ──
  "assign_equipment",
  "release_equipment",
  "equipment_assignment_labels",
  // ── Phase 2 Task 3 ──
  "next_load_number",
  "lock_load_for_change",
  "load_crew_problem",
  "assign_load",
  "advance_load",
  "step_back_load",
  "cancel_load",
  "set_load_billing_status",
  "save_load",
  "load_form_options",
  "search_load_customers",
  "search_load_places",
  "load_places_by_id",
  "load_filter_customers",
  // ── 0027: the loads right of a load's dispatcher or sales rep (decision 13) ──
  "member_has_loads_access",
  // ── Phase 3 Task 1 ──
  "set_room_secret",
  "get_room_secret",
  "has_room_secret",
  "upsert_truck_positions",
  "upsert_driver_hos",
  "claim_telematics_sync",
  "finish_telematics_sync",
  "reset_telematics_sync",
  // ── 0017: "Add new vehicles automatically" ──
  "claim_telematics_auto_import",
  "telematics_import_truck",
  "finish_telematics_auto_import",
  // ── 0033: fuel level and engine state on a truck's position ──
  "upsert_truck_vitals",
  // ── 0036: the latest GPS point of each trailer ──
  "upsert_trailer_positions",
  // ── 0037: the last road camera still of each truck ──
  "upsert_truck_camera_stills",
  // ── Phase 4 Task 1 (upload_link_resolve and upload_link_add_document take a token hash, not a room) ──
  "document_add",
  "document_review",
  "document_archive",
  "upload_link_issue",
  "document_object_problem",
  // ── Phase 4 Task 5 ──
  "upload_link_revoke",
  // ── Phase 4 fix 1 (review rulings 1 and 2; upload_link_start takes a token hash, not a room) ──
  "document_object_release",
  "document_objects_sweep",
  // ── Phase 5 Task 1 ──
  "lock_load_for_invoice",
  "room_today",
  "invoice_load_of",
  "invoice_papers_missing", // Company rules (2026-11-16)
  "invoice_papers_missing_row",
  "invoice_create",
  "invoice_mark_paid",
  "invoice_void",
  // ── Phase 6 Task 1 ──
  "report_period",
  "report_loads",
  "report_summary",
  "report_breakdown",
  "report_trend",
  // ── Safety (Phase 7) Task 1 (declared in 0008, its body in 0012) ──
  "crew_compliance",
  "safety_crew_options",
  // ── end Safety ──
  // ── Maintenance (Phase 8) ──
  "next_repair_order_number",
  "lock_repair_order",
  "repair_order_advance",
  "repair_order_step_back",
  "repair_order_cancel",
  "repair_unit_options",
  "unit_open_repair",
  "unit_open_repair_row",
  "unit_in_repair",
  // ── end Maintenance ──
  // ── Stats charts (Phase 6b) ──
  "stats_period",
  "stats_entered",
  "stats_moved",
  "stats_weekly",
  "stats_sales",
  "stats_fleet_ownership",
  "stats_trucks_by_hour",
  "stats_maintenance",
  // ── end Stats charts (Phase 6b) ──
  // ── Payroll (Phase 10) ──
  "next_settlement_number",
  "escrow_balance_of",
  "lock_settlement",
  "settlement_build",
  "settlement_recalculate",
  "settlement_add_item",
  "settlement_remove_item",
  "settlement_approve",
  "settlement_mark_paid",
  "settlement_mark_sent",
  "settlement_void",
  "driver_escrow_balance",
  "payroll_unsettled",
  "payroll_load_options",
  // ── end Payroll ──
  // ── Truck expenses (Phase 11) ──
  "expense_options",
  "expense_load_lookup",
  // 0043: the fuel card import (each checks accounting in p_org; fuel_card_live_truck is internal, after that check)
  "fuel_card_live_truck",
  "import_fuel_card_lines",
  "assign_fuel_card_unit",
  "dismiss_fuel_card_unit",
  "stats_expenses",
  "stats_expenses_monthly",
  "report_truck_costs",
  // 0028 (owner decision 2026-11-17): the fuel of the trucks that delivered.
  "stats_delivering_fuel",
  // ── end Truck expenses ──
  // ── QuickBooks file (0022) ──
  "invoice_mark_qbo_exported",
  // ── end QuickBooks file ──
  // ── Load history (0031) ──
  "user_edits_module",
  "import_city_place",
  "import_load_history",
  "undo_load_history",
  // ── end Load history ──
  // ── Room files (0035) ──
  "room_file_object_problem",
  "room_file_add",
  "room_file_archive",
  "room_file_object_release",
  "room_file_objects_sweep",
  // ── end Room files ──
  // ── Company files and load comments (0048): each checks the folder's or the load's right in p_org; the helpers are definer-only ──
  "company_actor_level",
  "company_folder_require_edit",
  "company_category_lock",
  "company_link_check",
  "company_file_add",
  "company_file_lock",
  "company_file_update",
  "company_file_move",
  "company_file_archive",
  "company_category_save",
  "company_category_archive",
  "company_folder_move",
  "company_category_move",
  "company_files_usage",
  "company_file_object_release",
  "company_file_objects_sweep",
  "load_comment_load",
  "load_comment_add",
  "load_comment_edit",
  "load_comment_remove",
  // ── end Company files and load comments ──
  // ── Route miles (0044): a place from an Apple suggestion (checks loads edit in p_org) ──
  "create_place_from_suggestion",
  // ── end Route miles ──
  // ── Dispatchers (0042 §4): reassigning, the summary, the member name helper (definer-only) ──
  "member_display_name",
  "reassign_drivers_dispatcher",
  "reassign_loads_dispatcher",
  "dispatcher_summary",
  "dispatcher_options",
  // ── Charges, profit and reports (0047): each checks its module rights in p_org; the helpers are definer-only ──
  "lock_load_for_pending",
  "pending_charge_add",
  "pending_charge_decide",
  "invoice_factor",
  "invoice_unfactor",
  "commission_terms_add",
  "load_commission_cents",
  "load_driver_pay",
  "truck_cost_window",
  "load_profit_rows",
  "load_profit",
  "report_tonu",
  "report_dispatcher_money",
  // ── Trips (0046): the trip functions check loads edit in p_org; the helpers are definer-only ──
  "next_trip_number",
  "require_trip_edit",
  "lock_trip",
  "trip_copy_crew",
  "trip_write_default_order",
  "create_trip",
  "add_to_trip",
  "leave_trip",
  "save_trip_plan",
  "assign_trip_crew",
  "trip_last_drop",
  // ── end Trips ──
  // ── Brokers and notifications (0049) ──
  "customer_stats",
  "load_document_set_expiry",
  "notification_visible",
  "notification_visible_to_me",
  "notification_mark_all_read",
  "claim_notification_sweep",
  "notification_run_done",
  // ── end Brokers and notifications ──
  // ── Home time (0051) ──
  "load_trip_days",
  "driver_home_time_on",
  "save_driver_home_time",
  "archive_driver_home_time",
  // ── end Home time ──
  // ── Trailer hooks (0054) ──
  "hook_trailer",
  "unhook_trailer",
  // ── end Trailer hooks ──
]);
/** The parameter names a room function takes its room by. */
const ROOM_PARAMS = new Set(["p_org", "p_organization_id"]);

/** One file, one room table: a read that is room-wide by design, with its reason. */
const FILE_EXEMPT: Record<string, Record<string, string>> = {
  "src/lib/auth/session.ts": {
    organization_members: "the session loader reads the user's OWN memberships in every room (by user_id) to choose the active room; nothing else reads the table without the room",
  },
  "src/lib/platform/rate-con-usage.ts": {
    rate_con_reads: "the platform settings page sums every room's rate confirmation reads per room (requirePlatform first, service client); a platform-wide usage table, not one room's screen",
  },
  "src/app/(app)/notifications/[id]/route.ts": {
    notification_inbox:
      "opening a notice from a push: the caller's OWN row (the view filters by user and right) may belong to another of their rooms; the route switches to that room only for an active member (openTarget)",
  },
  "src/lib/platform/password-reset.ts": {
    organization_members:
      "Forgot password runs with no session and no active room: it reads one account's active memberships (by user_id) only to decide whether it may get a link; nothing is shown or returned",
  },
};

/** Generic-layer files that may call `.from(<expression>)`, each with the unit test that proves the room filter. */
const DYNAMIC_ALLOW: Record<string, string> = {
  "src/lib/masterdata/run-list.ts": "src/lib/masterdata/run-list.test.ts",
  "src/lib/masterdata/mutate.ts": "src/lib/masterdata/mutate.test.ts",
  // Phase 12: Import reads the section's table (trucks, trailers, drivers, customers or places) by its EntityTable.
  "src/lib/imports/records.ts": "src/lib/imports/records.test.ts",
};

/** src/lib/telematics/testing/ holds the sync tests' in-memory service client, never imported by app code. */
const EXCLUDED = [/^src\/lib\/supabase\//, /^src\/lib\/qa\//, /^src\/lib\/telematics\/testing\//];

/** Files that may call `.rpc(<expression>)`, each with its reason; the room argument is still checked. */
const DYNAMIC_RPC_ALLOW: Record<string, string> = {
  "src/lib/telematics/sync-core.ts": "rpcCount's fn is typed as the union of upsert_truck_positions, upsert_driver_hos, upsert_truck_vitals (0033), upsert_trailer_positions (0036) and upsert_truck_camera_stills (0037), all room functions, and passes p_org",
};
/** Chains that write the room in their payload and need no filter. */
const WRITES_WITH_ROOM = new Set(["insert", "upsert"]);

type Link = { name: string; args: readonly ts.Expression[] };

/** The methods called on the result of `call`, in order: `.from(x).select().eq(…)` → select, eq. */
function chainAfter(call: ts.CallExpression): Link[] {
  const out: Link[] = [];
  let node: ts.Node = call;
  for (;;) {
    const access = node.parent;
    if (!access || !ts.isPropertyAccessExpression(access) || access.expression !== node) break;
    const next = access.parent;
    if (!next || !ts.isCallExpression(next) || next.expression !== access) break;
    out.push({ name: access.name.text, args: next.arguments });
    node = next;
  }
  return out;
}

const literal = (e: ts.Expression | undefined): string | null => (e && (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) ? e.text : null);

/** `Array.from(…)`, `Buffer.from(…)`: a static on a capitalised global, not a query builder. */
function isStaticFrom(call: ts.CallExpression): boolean {
  const recv = (call.expression as ts.PropertyAccessExpression).expression;
  return ts.isIdentifier(recv) && /^[A-Z]/.test(recv.text);
}

/**
 * Rules (fix round 2):
 *  1. `.from(<anything but a string literal>)` is flagged outside DYNAMIC_ALLOW, whatever follows it.
 *  2. `.from("<ROOM_TABLES entry>")` is flagged unless its chain starts with `.insert(` or `.upsert(`
 *     (the room is in the payload) or contains `.eq("organization_id", …)`; an empty chain
 *     (a helper returning the builder) is flagged too.
 *  3. Literal tables outside ROOM_TABLES are not checked (the registry test keeps that list complete).
 *  4. `.rpc(<anything but a string literal>)` is flagged outside DYNAMIC_RPC_ALLOW;
 *     `.rpc("<ROOM_FUNCTIONS entry>", args)` is flagged unless `args` is an object literal whose
 *     p_org / p_organization_id property passes roomValueOk (see the header): a parameter, the
 *     session's room, or a const holding either.
 *  5. FILE_EXEMPT lifts rule 2 for one table in one file; no file is exempt as a whole.
 */
function roomScopeViolations(file: string, text: string): string[] {
  const exempt = FILE_EXEMPT[file] ?? {};
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "rpc") {
      const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      const fn = literal(node.arguments[0]);
      if (fn === null) {
        if (!Object.hasOwn(DYNAMIC_RPC_ALLOW, file)) out.push(`${file}:${line}: .rpc(<expression>): name the function`);
        else {
          const problem = roomArgProblem(node, node.arguments[1]);
          if (problem) out.push(`${file}:${line}: .rpc(<expression>) ${problem}`);
        }
      } else if (ROOM_FUNCTIONS.has(fn)) {
        const problem = roomArgProblem(node, node.arguments[1]);
        if (problem) out.push(`${file}:${line}: .rpc("${fn}") ${problem}`);
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "from" && !isStaticFrom(node)) {
      const chain = chainAfter(node);
      const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      const table = literal(node.arguments[0]);
      if (table === null) {
        if (!Object.hasOwn(DYNAMIC_ALLOW, file)) out.push(`${file}:${line}: .from(<expression>) outside the generic layer`);
      } else if (ROOM_TABLES.has(table) && !Object.hasOwn(exempt, table) && !WRITES_WITH_ROOM.has(chain[0]?.name ?? "")) {
        const bound = chain.some((l) => l.name === "eq" && literal(l.args[0]) === "organization_id");
        if (!bound) out.push(`${file}:${line}: .from("${table}")${chain.map((l) => `.${l.name}(…)`).join("")} without .eq("organization_id", …)`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Strips parentheses, `as`, `!` and `satisfies` around an expression. */
function bare(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return e;
}

/** Property names that hold a room id handed down from a guarded caller (`ctx.organizationId`, `input.room`). */
const ROOM_NAMES = new Set(["organizationId", "orgId", "org", "room", "roomId"]);
/** Names of what a request carries: never a source of the room, whatever follows. */
const REQUEST_NAMES = new Set(["params", "searchParams", "body", "form", "formData", "values", "req", "request", "query", "headers", "cookies"]);
/** Calls whose awaited result is the session. */
const SESSION_CALLS = new Set(["assertModule", "requireModule", "requirePlatform", "requireSession", "getSessionContext"]);

/** Strips parentheses, `as`, `!`, `satisfies` and `await` around an expression. */
function stripped(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) || ts.isAwaitExpression(e)) e = e.expression;
  return e;
}

/** The functions around `node`, innermost first. */
function enclosingFunctions(node: ts.Node): ts.FunctionLikeDeclaration[] {
  const out: ts.FunctionLikeDeclaration[] = [];
  for (let n = node.parent; n; n = n.parent) if (ts.isFunctionLike(n) && "body" in n && n.body) out.push(n as ts.FunctionLikeDeclaration);
  return out;
}

/** Every name a parameter binds (destructuring included). */
function bindingNames(name: ts.BindingName, out: Set<string>): Set<string> {
  if (ts.isIdentifier(name)) out.add(name.text);
  else for (const el of name.elements) if (!ts.isOmittedExpression(el)) bindingNames(el.name, out);
  return out;
}

/** True when the file's first statement is the "use server" directive: its exports are public endpoints. */
function isActionFile(sf: ts.SourceFile): boolean {
  const first = sf.statements[0];
  return !!first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "use server";
}

/**
 * The statement that declares `f` at the top of its file, or null when `f` is nested (a callback,
 * an inner function, a method, an event handler). Fix round 2, addendum: a function passed directly
 * as an argument to a call that initialises a top-level `const` (`export const x = cache(async
 * (organizationId) => …)`) counts as top level; the wrapper is trusted not to supply the room itself.
 */
function topLevelStatement(f: ts.FunctionLikeDeclaration): ts.Statement | null {
  const p = f.parent;
  if (ts.isFunctionDeclaration(f) && ts.isSourceFile(p)) return f;
  if (ts.isExportAssignment(p) && ts.isSourceFile(p.parent)) return p;
  // `const x = wrap(fn)`: the declaration is the call's parent.
  const decl = ts.isCallExpression(p) && p.arguments.includes(f as ts.Expression) ? p.parent : p;
  const init = decl === p ? f : p;
  if (ts.isVariableDeclaration(decl) && decl.initializer === init) {
    const list = decl.parent;
    const stmt = list?.parent;
    if (stmt && ts.isVariableStatement(stmt) && ts.isSourceFile(stmt.parent) && (decl === p || ts.getCombinedNodeFlags(list) & ts.NodeFlags.Const)) return stmt;
  }
  return null;
}

/** The function's name as the file exports it: `export function`, `export const`, `export default`, or a later `export { name }`. */
function isExported(f: ts.FunctionLikeDeclaration, stmt: ts.Statement): boolean {
  if (ts.isExportAssignment(stmt)) return true;
  if (ts.canHaveModifiers(stmt) && (ts.getModifiers(stmt) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return true;
  const decl = ts.isVariableStatement(stmt) ? stmt.declarationList.declarations[0] : undefined;
  const name = ts.isFunctionDeclaration(f) ? f.name?.text : decl && ts.isIdentifier(decl.name) ? decl.name.text : undefined;
  if (!name) return false;
  return stmt.getSourceFile().statements.some(
    (st) => ts.isExportDeclaration(st) && !!st.exportClause && ts.isNamedExports(st.exportClause) && st.exportClause.elements.some((e) => (e.propertyName ?? e.name).text === name),
  );
}

/**
 * Fix round 2, item 3 and its addendum: the innermost function that binds the name decides. Its
 * parameter is an accepted source of the room only when that function is declared at the top of
 * its file (topLevelStatement: a declaration, a top-level const's function, or a function passed
 * straight to the call that initialises a top-level const, the cache(fn) shape) and is not an
 * export of a "use server" file (that parameter comes from the client: a bound room id is only
 * compared, never passed on). A callback, an inner function or an event handler is refused: the
 * scanner cannot see what it is called with.
 */
function isParam(name: string, fns: ts.FunctionLikeDeclaration[]): boolean {
  for (const f of fns) {
    if (!f.parameters.some((p) => bindingNames(p.name, new Set()).has(name))) continue;
    const stmt = topLevelStatement(f);
    if (!stmt) return false;
    return !(isActionFile(stmt.getSourceFile()) && isExported(f, stmt));
  }
  return false;
}

/** The initialiser of a `const <name> = …` declared in one of the functions (its own scope or a nested block), or undefined. */
function constInitializer(name: string, fns: ts.FunctionLikeDeclaration[]): ts.Expression | undefined {
  for (const f of fns) {
    let found: ts.Expression | undefined;
    const visit = (n: ts.Node) => {
      if (found) return;
      if (n !== f && ts.isFunctionLike(n)) return; // another function's locals are not in scope here
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && n.initializer && ts.getCombinedNodeFlags(n) & ts.NodeFlags.Const) found = n.initializer;
      ts.forEachChild(n, visit);
    };
    if (f.body) visit(f.body);
    if (found) return found;
  }
  return undefined;
}

/** A const holding the session: `const s = await assertModule(…)` and the other guards. */
function isSessionVar(name: string, fns: ts.FunctionLikeDeclaration[]): boolean {
  const init = constInitializer(name, fns);
  if (!init) return false;
  const e = stripped(init);
  return ts.isCallExpression(e) && ts.isIdentifier(e.expression) && SESSION_CALLS.has(e.expression.text);
}

/**
 * `<root>.organization.id` or `<root>.<ROOM_NAMES entry>`, where the root is a
 * parameter or a session variable of an enclosing function and no name on the
 * way is a request name. Non-null assertions inside the chain are ignored.
 */
function roomPropertyOk(e: ts.Expression, fns: ts.FunctionLikeDeclaration[]): boolean {
  const names: string[] = [];
  let cur = stripped(e);
  while (ts.isPropertyAccessExpression(cur)) {
    names.unshift(cur.name.text);
    cur = stripped(cur.expression);
  }
  if (!ts.isIdentifier(cur)) return false; // a call, an element access, a literal…
  const root = cur.text;
  if (REQUEST_NAMES.has(root) || names.some((n) => REQUEST_NAMES.has(n))) return false;
  const shape = (names.length === 1 && ROOM_NAMES.has(names[0])) || (names.length === 2 && names[0] === "organization" && names[1] === "id");
  return shape && (isParam(root, fns) || isSessionVar(root, fns));
}

/**
 * Fix round 1, ruling 1: where the room value comes from, read inside the
 * enclosing functions of the call. Passes:
 *  - a parameter of an enclosing function (the caller's guard handed it down);
 *  - a `const` whose initialiser passes roomPropertyOk (`s.organization.id`, `ctx.organizationId`),
 *    or is itself a name that passes (`const org = organizationId`, a parameter; sync-core.ts does this);
 *  - roomPropertyOk itself.
 * Everything else fails: a name from outside every function, a `let`, a const
 * built from anything else (`String(form.get(…))`), a request name.
 */
function roomValueOk(expr: ts.Expression, fns: ts.FunctionLikeDeclaration[], depth = 0): boolean {
  const e = stripped(expr);
  if (ts.isIdentifier(e)) {
    if (REQUEST_NAMES.has(e.text)) return false;
    if (isParam(e.text, fns)) return true;
    const init = constInitializer(e.text, fns);
    if (init === undefined) return false;
    return roomPropertyOk(init, fns) || (depth < 4 && ts.isIdentifier(stripped(init)) && roomValueOk(init, fns, depth + 1));
  }
  return ts.isPropertyAccessExpression(stripped(e)) && roomPropertyOk(e, fns);
}

/** Null when the room argument of a room function's call comes from the session or a guarded caller; otherwise why not. */
function roomArgProblem(call: ts.CallExpression, args: ts.Expression | undefined): string | null {
  if (!args || !ts.isObjectLiteralExpression(bare(args))) return "needs an object literal of arguments with the room (p_org or p_organization_id)";
  const props = (bare(args) as ts.ObjectLiteralExpression).properties;
  if (props.some((p) => ts.isSpreadAssignment(p))) return "spreads its arguments: pass the room as its own property";
  const room = props.find((p) => p.name !== undefined && ROOM_PARAMS.has(p.name.getText().replace(/^["']|["']$/g, "")));
  if (!room) return "does not pass its room (p_org or p_organization_id)";
  const value = ts.isShorthandPropertyAssignment(room) ? room.name : ts.isPropertyAssignment(room) ? room.initializer : null;
  if (!value) return "passes its room in an unreadable form";
  if (roomValueOk(value, enclosingFunctions(call))) return null;
  return `passes its room as \`${value.getText()}\`: pass the session's room (s.organization.id, or a const holding it) or a parameter of the function, never a value read from the request`;
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name).split("\\").join("/");
    if (e.isDirectory()) sourceFiles(full, out);
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !EXCLUDED.some((r) => r.test(full))) out.push(full);
  }
  return out;
}

describe("the scanner itself (non-vacuity)", () => {
  const scan = (src: string, file = "src/x.ts") => roomScopeViolations(file, src);

  it("flags reads and updates of a room table without the room", () => {
    expect(scan('await db.from("trucks").select("*").eq("id", id).maybeSingle();')).toHaveLength(1);
    expect(scan('await db.from("trucks").update({ notes: "x" }).eq("id", id);')).toHaveLength(1);
    expect(scan('await db.from("audit_log").select("id").eq("entity_id", id).limit(20);')).toHaveLength(1);
    expect(scan('await db.from("trucks").select("id").eq("organisation_id", org);')).toHaveLength(1);
    expect(scan('await db.from(`trucks`).delete().eq("id", id);')).toHaveLength(1);
    expect(scan('// .eq("organization_id", org)\nawait db.from("trucks").select("id");')).toHaveLength(1);
  });

  it("flags a dynamic table outside the generic layer", () => {
    expect(scan("await db.from(table).select('id');")).toHaveLength(1);
    expect(scan("await db.from(table).select('id');", "src/lib/masterdata/run-list.ts")).toEqual([]);
  });

  // ── fix round 2: one fixture per new rule ──
  it("flags a dynamic .from() outside the allow-list whatever follows it, even nothing", () => {
    expect(scan("const q = (t: string) => db.from(t);")).toHaveLength(1);
    expect(scan("const b = db.from(table);\nawait b.select('id');")).toHaveLength(1);
  });

  it("flags a room table whose chain is empty or ends without the room filter", () => {
    expect(scan('const trucks = () => db.from("trucks");')).toHaveLength(1);
    expect(scan('const q = db.from("trucks");\nawait q.select("id").eq("organization_id", org);')).toHaveLength(1);
    expect(scan('await db.from("trucks").rpc("x");')).toHaveLength(1);
  });

  it("exempts upsert like insert: the room is in the payload", () => {
    expect(scan('await db.from("trucks").upsert({ organization_id: org, unit_number: "1" }).select("id");')).toEqual([]);
  });

  // ── Final review A-I4 / D-I2: one fixture per blind spot ──
  it("flags organization_members read without the room, except in the session loader", () => {
    const loadTeam = 'await db.from("organization_members").select("id, user_id, title").order("created_at");';
    expect(scan(loadTeam, "src/lib/team/queries.ts")).toHaveLength(1);
    expect(scan(loadTeam, "src/lib/masterdata/member-options.ts")).toHaveLength(1);
    expect(scan('await db.from("organization_members").select("*").eq("user_id", uid);', "src/lib/auth/session.ts")).toEqual([]);
    expect(scan('await db.from("trucks").select("*").eq("id", id);', "src/lib/auth/session.ts")).toHaveLength(1);
    expect(scan('await db.from("organization_members").select("id").eq("organization_id", org).eq("id", id);', "src/lib/actions/team.ts")).toEqual([]);
  });

  it("flags a room function called without its room, or with a room read from the request", () => {
    expect(scan('await db.rpc("advance_load", { p_org: form.get("org"), p_load_id: id });')).toHaveLength(1);
    expect(scan('await db.rpc("load_form_options", { p_organization_id: String(form.get("org")) });')).toHaveLength(1);
    expect(scan('await db.rpc("assign_equipment", { p_organization_id: body["org"], p_driver_id: d });')).toHaveLength(1);
    expect(scan('await db.rpc("search_load_places", { p_q: q });')).toHaveLength(1);
    expect(scan('await db.rpc("save_load", { ...args, p_load_id: id });')).toHaveLength(1);
    expect(scan('await db.rpc("save_load", args);')).toHaveLength(1);
    expect(scan('await db.rpc("save_load", { p_org: "11111111-1111-4111-8111-111111111111" });')).toHaveLength(1);
    expect(scan("await db.rpc(fnName, { p_org: org });")).toHaveLength(1);
    expect(scan('await db.rpc("advance_load", { p_org: req.body.orgName });')).toHaveLength(1);
    expect(scan('await db.rpc("advance_load", { p_org: parse(body).room });')).toHaveLength(1);
    expect(scan("await admin.rpc(fn, { p_rows: rows });", "src/lib/telematics/sync-core.ts")).toHaveLength(1);
  });

  // ── Fix round 1, ruling 1: where the room value comes from, inside the enclosing function ──
  const FROM_REQUEST: Record<string, string> = {
    "a page's params": 'export default async function P({ params }: Props) {\n  await db.rpc("advance_load", { p_org: params.org });\n}',
    "searchParams": 'export default async function P({ searchParams }: Props) {\n  const sp = await searchParams;\n  await db.rpc("load_form_options", { p_org: searchParams.room });\n}',
    "a request body": 'export async function POST(request: Request) {\n  const body = await request.json();\n  await db.rpc("advance_load", { p_org: body.roomId });\n}',
    "a form value passed on through a const": 'export async function a(_p: unknown, form: FormData) {\n  const s = await assertModule("loads", "edit");\n  const org = String(form.get("org"));\n  await db.rpc("advance_load", { p_org: org });\n}',
    "a form value cast and passed on": 'export async function a(_p: unknown, form: FormData) {\n  const org = form.get("org") as string;\n  await db.rpc("advance_load", { p_org: org });\n}',
    "a form value in shorthand": 'export async function a(_p: unknown, form: FormData) {\n  const p_org = form.get("org") as string;\n  await db.rpc("advance_load", { p_org });\n}',
    "a parameter named like a request": 'export async function a(req: Req) {\n  await db.rpc("advance_load", { p_org: req.organizationId });\n}',
    "a parameter's form": 'export async function a(ctx: Ctx) {\n  await db.rpc("advance_load", { p_org: ctx.form.org });\n}',
    "a let that can be reassigned": 'export async function a(organizationId: string, form: FormData) {\n  let org = organizationId;\n  org = String(form.get("org"));\n  await db.rpc("advance_load", { p_org: org });\n}',
    "a name from outside any function": 'const organizationId = process.argv[2];\nawait db.rpc("advance_load", { p_org: organizationId });',
    "a const copied from an unknown variable": 'export async function a() {\n  const org = globalRoom;\n  await db.rpc("advance_load", { p_org: org });\n}',
    "an unrelated property of the session": 'export async function a() {\n  const s = await requireSession();\n  await db.rpc("advance_load", { p_org: s.userId });\n}',
    // ── fix round 2, item 3 ──
    "a parameter of an exported action (it comes from the client)": '"use server";\nexport async function act(orgId: string) {\n  await assertModule("loads", "edit");\n  await db.rpc("advance_load", { p_org: orgId });\n}',
    "a property of an exported action's parameter": '"use server";\nexport const act = async (ctx: { organizationId: string }) => {\n  await db.rpc("advance_load", { p_org: ctx.organizationId });\n};',
    "a const copied from an exported action's parameter": '"use server";\nexport default async function act(roomId: string) {\n  const org = roomId;\n  await db.rpc("advance_load", { p_org: org });\n}',
    // ── fix round 2, addendum: callback and inner-function parameters ──
    "a parameter of a callback": 'export async function a(rows: string[]) {\n  await Promise.all(rows.map((org) => db.rpc("advance_load", { p_org: org })));\n}',
    "a parameter of an inner function": 'export async function a(ids: string[]) {\n  async function one(organizationId: string) {\n    await db.rpc("advance_load", { p_org: organizationId });\n  }\n  for (const id of ids) await one(id);\n}',
    "a parameter of an event handler": 'export function Panel() {\n  const onPick = async (room: { organizationId: string }) => db.rpc("load_form_options", { p_org: room.organizationId });\n  return onPick;\n}',
    "a function passed to a call that is not a top-level const": 'export function a() {\n  const get = cache(async (organizationId: string) => db.rpc("load_form_options", { p_org: organizationId }));\n  return get;\n}',
    "a wrapped function exported from an action file": '"use server";\nexport const act = cache(async (organizationId: string) => db.rpc("load_form_options", { p_org: organizationId }));',
  };
  for (const [label, src] of Object.entries(FROM_REQUEST)) {
    it(`flags a room argument from ${label}`, () => {
      expect(scan(src)).toHaveLength(1);
    });
  }

  it("accepts the room arguments the tree uses: a parameter, the session's room, a parameter's organizationId or room", () => {
    const ok = [
      'export async function a(organizationId: string) {\n  await db.rpc("load_form_options", { p_org: organizationId });\n}',
      'export async function a(org: string) {\n  const run = async () => db.rpc("reset_telematics_sync", { p_org: org });\n  await run();\n}',
      'export async function a(p_org: string) {\n  await db.rpc("reset_telematics_sync", { p_org });\n}',
      'export async function a() {\n  const s = await assertModule("loads", "edit");\n  await db.rpc("search_load_places", { p_org: s.organization.id, p_q: q });\n}',
      'export async function a() {\n  const s = await assertModule("loads", "edit");\n  const organizationId = s.organization.id;\n  await db.rpc("advance_load", { p_org: organizationId });\n}',
      'export async function a() {\n  const s = await requireModule("loads");\n  await db.rpc("advance_load", { p_org: s.organization!.id });\n}',
      'export async function a(ctx: Ctx) {\n  await db.rpc("release_equipment", { p_organization_id: ctx.organizationId });\n}',
      'export async function a(ctx: Ctx) {\n  const organizationId = ctx.organizationId;\n  await db.rpc("release_equipment", { p_organization_id: organizationId });\n}',
      'export async function a(organizationId: string) {\n  const org = organizationId;\n  await db.rpc("claim_telematics_sync", { p_org: org });\n}',
      '"use server";\nasync function helper(organizationId: string) {\n  await db.rpc("load_form_options", { p_org: organizationId });\n}\nexport async function act() {\n  const s = await assertModule("loads", "edit");\n  await helper(s.organization.id);\n}',
      '"use server";\nexport async function act() {\n  const s = await assertModule("loads", "edit");\n  const organizationId = s.organization.id;\n  await Promise.all([1, 2].map(() => db.rpc("advance_load", { p_org: organizationId })));\n}',
      'export const helper = async (organizationId: string) => db.rpc("load_form_options", { p_org: organizationId });',
      // the cache(fn) shape of src/lib/loads/queries.ts: the wrapper is trusted not to supply the room itself
      'export const getOptions = cache(async (organizationId: string, excludeId: string | null = null) => {\n  return supabase.rpc("load_form_options", { p_org: organizationId, p_exclude_load_id: excludeId });\n});',
      'const getOptions = cache(async (org: string) => db.rpc("load_filter_customers", { p_org: org }));',
      'export async function a(input: Input) {\n  await svc.rpc("invite_issue", { p_user_id: u, p_org: input.room });\n}',
      'export async function a(session: OrgSessionContext) {\n  await db.rpc("load_filter_customers", { p_org: session.organization.id });\n}',
    ];
    for (const src of ok) expect(scan(src), src).toEqual([]);
  });

  it("accepts other functions, and a dynamic room function in the allowed file with a parameter's room", () => {
    expect(scan('await db.rpc("platform_room_list", { ...args, p_offset: 0 });')).toEqual([]);
    expect(scan("async function rpcCount(admin: Db, fn: Fn, org: string) {\n  await admin.rpc(fn, { p_org: org, p_rows: rows });\n}", "src/lib/telematics/sync-core.ts")).toEqual([]);
  });

  it("scans every file of src/lib/platform/, the rooms screen too (fix round 1: no whole-file exemption)", () => {
    const unbound = 'await svc.from("organization_members").select("id").eq("user_id", uid);';
    expect(scan(unbound, "src/lib/platform/invite-core.ts")).toHaveLength(1);
    expect(scan(unbound, "src/lib/platform/room-queries.ts")).toHaveLength(1);
    expect(sourceFiles("src")).toEqual(expect.arrayContaining(["src/lib/platform/invite-core.ts", "src/lib/platform/team-directory.ts"]));
  });

  it("accepts bound chains, pure inserts, other tables and non-query .from()", () => {
    expect(scan('await db.from("trucks").select("*").eq("id", id).eq("organization_id", org).maybeSingle();')).toEqual([]);
    expect(scan('await db.from("trucks").insert({ organization_id: org }).select("id").single();')).toEqual([]);
    expect(scan('await db.from("profiles").select("id, full_name").in("id", ids);')).toEqual([]);
    expect(scan("const rows = Array.from({ length: 3 }, (_, i) => i);")).toEqual([]);
    expect(scan("const b = Buffer.from(text, 'utf8');")).toEqual([]);
  });
});

// ── Registry completeness (fix round 2) ───────────────────────────────────
// Derived from the migrations (the text the scanner in migrations.test.ts also
// reads): every table with an organization_id column, from `create table`
// bodies or a later `add column`, and every view whose defining query names
// organization_id. Migrations are what this checkout ships; the live column
// list would depend on a running stack.

/** Tables with organization_id that are deliberately not in ROOM_TABLES, each with its reason. */
const ROOM_EXEMPT: Record<string, string> = {
  user_table_prefs:
    "personal column prefs, always selected by user_id and room; table-prefs.ts binds the room with .match({ …, organization_id }), which the chain rule does not read",
  invite_claims:
    "service key only (no grants to signed-in users); read by claim id, email or link hash inside the invite flow in src/lib/platform/ and the 0001c functions, never listed per room",
  platform_audit_log:
    "service key only (0029: no grants to signed-in users); only ever inserted (src/lib/platform/audit.ts recordPlatformOnlyAuditEvent), never read by the app",
  notification_runs:
    "service key only (0049: no grants to signed-in users); touched only through claim_notification_sweep and notification_run_done, which take the room",
};

const MIGRATIONS = "supabase/migrations";
const stripSql = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--.*$/gm, "");

function roomRelations(sql: string): Set<string> {
  const out = new Set<string>();
  const T = String.raw`(?:public\.)?"?(\w+)"?`;
  const head = new RegExp(String.raw`create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?${T}\s*\(`, "gi");
  for (let m = head.exec(sql); m; m = head.exec(sql)) {
    let depth = 1;
    let i = head.lastIndex;
    for (; i < sql.length && depth > 0; i++) {
      if (sql[i] === "(") depth++;
      else if (sql[i] === ")") depth--;
    }
    if (/(^|[\s,(])organization_id\b/i.test(sql.slice(head.lastIndex, i))) out.add(m[1].toLowerCase());
  }
  for (const m of sql.matchAll(new RegExp(String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${T}[^;]*add\s+column\s+(?:if\s+not\s+exists\s+)?organization_id\b`, "gi"))) {
    out.add(m[1].toLowerCase());
  }
  const views: [string, string][] = [];
  for (const m of sql.matchAll(new RegExp(String.raw`create\s+(?:or\s+replace\s+)?(?:materialized\s+)?view\s+${T}[^;]*?\bas\b([^;]*)`, "gi"))) {
    if (/\borganization_id\b/i.test(m[2])) out.add(m[1].toLowerCase());
    else views.push([m[1].toLowerCase(), m[2]]);
  }
  // Phase 1 Task 3: a view that never names organization_id but selects `*` or `alias.*`
  // of a room relation carries its organization_id all the same (repeated for views on views).
  for (let grew = true; grew; ) {
    grew = false;
    for (const [name, body] of views) {
      if (!out.has(name) && starOfRoomRelation(body, out)) {
        out.add(name);
        grew = true;
      }
    }
  }
  return out;
}

/** True when `body` (a view's query) selects `*`, or `x.*` where `x` is a room relation or its alias in a from/join. */
function starOfRoomRelation(body: string, room: Set<string>): boolean {
  const aliases = new Map<string, string>();
  const KEYWORDS = /^(on|where|join|left|right|inner|full|cross|natural|lateral|group|order|limit|union|using)$/i;
  for (const m of body.matchAll(/\b(?:from|join)\s+(?:only\s+)?(?:public\.)?"?(\w+)"?(?:\s+(?:as\s+)?"?(\w+)"?)?/gi)) {
    const rel = m[1].toLowerCase();
    aliases.set(rel, rel);
    if (m[2] && !KEYWORDS.test(m[2])) aliases.set(m[2].toLowerCase(), rel);
  }
  if (/\bselect\s+(?:distinct\s+)?\*/i.test(body) && [...aliases.values()].some((r) => room.has(r))) return true;
  for (const m of body.matchAll(/(?:^|[\s,(])"?(\w+)"?\.\*/g)) {
    const rel = aliases.get(m[1].toLowerCase());
    if (rel && room.has(rel)) return true;
  }
  return false;
}

describe("registry completeness", () => {
  it("the parser finds tables (create and add column) and views (non-vacuity)", () => {
    const sample = stripSql(`
      create table public.a (id uuid, organization_id uuid not null);
      create table public.b (id uuid);
      alter table public.b add column organization_id uuid;
      create table public.c (id uuid, note text);
      create or replace view public.v_room as select t.id, t.organization_id from public.a t;
      create view public.v_plain as select 1 as x;
      -- create table public.ghost (organization_id uuid);
    `);
    expect([...roomRelations(sample)].sort()).toEqual(["a", "b", "v_room"]);
  });

  // Phase 1 Task 3: views that carry organization_id through `*` without naming it.
  it("the parser finds views that select alias.* or * of a room relation, also views on views (non-vacuity)", () => {
    const sample = stripSql(`
      create table public.a (id uuid, organization_id uuid not null, x_id uuid);
      create table public.x (id uuid, name text);
      create view public.v_alias with (security_invoker = true) as
        select d.*, t.name as x_name from public.a d left join public.x t on t.id = d.x_id;
      create view public.v_plain_star as select * from public.a;
      create view public.v_on_view as select v.* from public.v_alias v;
      create view public.v_other_star as select t.* from public.x t join public.a d on d.x_id = t.id;
      create view public.v_no_room as select * from public.x;
    `);
    expect([...roomRelations(sample)].sort()).toEqual(["a", "v_alias", "v_on_view", "v_plain_star"]);
  });

  it("every table and view with organization_id is in ROOM_TABLES or ROOM_EXEMPT (with a reason)", () => {
    const files = existsSync(MIGRATIONS) ? readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")) : [];
    const sql = stripSql(files.map((f) => readFileSync(join(MIGRATIONS, f), "utf8")).join("\n"));
    const found = [...roomRelations(sql)];
    expect(found).toEqual(expect.arrayContaining(["trucks", "audit_log"]));
    const missing = found.filter((t) => !ROOM_TABLES.has(t) && !Object.hasOwn(ROOM_EXEMPT, t));
    expect(
      missing,
      'Register each in src/lib/qa/room-scope.test.ts: add "<name>" to ROOM_TABLES inside your module\'s "── Phase N Task M ──" block, ' +
        "or, only if it is never read per room, to ROOM_EXEMPT with a one-line reason.",
    ).toEqual([]);
    for (const [t, why] of Object.entries(ROOM_EXEMPT)) expect(why.trim().length, `ROOM_EXEMPT.${t} needs a reason`).toBeGreaterThan(10);
    const stale = [...ROOM_TABLES, ...Object.keys(ROOM_EXEMPT)].filter((t) => !found.includes(t));
    expect(stale, "entries that name no table or view with organization_id").toEqual([]);
  });
});

/** Functions with a room parameter (p_org or p_organization_id), from the migrations' `create function` heads. */
function roomFunctions(sql: string): Set<string> {
  const out = new Set<string>();
  const head = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?(\w+)"?\s*\(/gi;
  for (let m = head.exec(sql); m; m = head.exec(sql)) {
    let depth = 1;
    let i = head.lastIndex;
    for (; i < sql.length && depth > 0; i++) {
      if (sql[i] === "(") depth++;
      else if (sql[i] === ")") depth--;
    }
    if (/(^|[\s,(])p_(?:org|organization_id)\s/i.test(sql.slice(head.lastIndex, i))) out.add(m[1].toLowerCase());
  }
  return out;
}

describe("room function registry", () => {
  it("the parser finds functions with a room parameter (non-vacuity)", () => {
    const sample = stripSql(`
      create or replace function public.a(p_org uuid, p_q text) returns int language sql as $$ select 1 $$;
      create function public.b(
        p_organization_id uuid,
        p_ids uuid[]
      ) returns int language sql as $$ select 1 $$;
      create function public.c(p_org_name text) returns int language sql as $$ select 1 $$;
      create function public.d() returns int language sql as $$ select 1 $$;
      -- create function public.ghost(p_org uuid) returns int;
    `);
    expect([...roomFunctions(sample)].sort()).toEqual(["a", "b"]);
  });

  it("every function with a room parameter is in ROOM_FUNCTIONS, and every entry is such a function", () => {
    const files = existsSync(MIGRATIONS) ? readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")) : [];
    const found = [...roomFunctions(stripSql(files.map((f) => readFileSync(join(MIGRATIONS, f), "utf8")).join("\n")))];
    expect(found).toEqual(expect.arrayContaining(["save_load", "assign_equipment"]));
    expect(found.filter((f) => !ROOM_FUNCTIONS.has(f)), 'Add each to ROOM_FUNCTIONS in src/lib/qa/room-scope.test.ts inside your module\'s block.').toEqual([]);
    expect([...ROOM_FUNCTIONS].filter((f) => !found.includes(f)), "entries that name no function with a room parameter").toEqual([]);
  });

  it("FILE_EXEMPT and DYNAMIC_RPC_ALLOW name existing files, each with a reason", () => {
    for (const [file, why] of Object.entries(DYNAMIC_RPC_ALLOW)) {
      expect(existsSync(file), file).toBe(true);
      expect(why.trim().length, `DYNAMIC_RPC_ALLOW ${file} needs a reason`).toBeGreaterThan(10);
    }
    for (const [file, tables] of Object.entries(FILE_EXEMPT)) {
      expect(existsSync(file), file).toBe(true);
      for (const [t, why] of Object.entries(tables)) {
        expect(ROOM_TABLES.has(t), `${file}: ${t} is not a room table`).toBe(true);
        expect(why.trim().length, `FILE_EXEMPT ${file} ${t} needs a reason`).toBeGreaterThan(10);
      }
    }
  });
});

describe("room scope", () => {
  it("every read or update of a room table filters organization_id", () => {
    const files = sourceFiles("src");
    expect(files.length).toBeGreaterThan(10);
    const bad = files.flatMap((f) => roomScopeViolations(f, readFileSync(f, "utf8")));
    expect(bad, 'Add .eq("organization_id", <active room>) to the chain; RLS alone shows every room the user may see.').toEqual([]);
  });

  it("each generic-layer file on the allow-list exists and has its room-filter unit test", () => {
    for (const [file, test] of Object.entries(DYNAMIC_ALLOW)) {
      expect(existsSync(file), file).toBe(true);
      expect(existsSync(test), test).toBe(true);
      // Final review D, Minor 10: not just the word (a comment satisfies that): a recorded `eq` call on organization_id.
      expect(readFileSync(test, "utf8"), `${test} must assert the recorded .eq("organization_id", …) call`).toMatch(/["']eq["']\s*(?:,|&&)[\s\S]{0,40}["']organization_id["']/);
    }
  });
});
