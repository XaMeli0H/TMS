// Scanner over server actions: every file under src/ whose directive prologue
// says "use server" (final review D, Minor 1: not only src/lib/actions).
//
// 1. Every exported function, however it is exported, starts with an awaited
//    call to assertModule(, requirePlatform( or requireSession( as its FIRST
//    statement (AGENTS.md: the guard runs before the form is read or any other
//    work), or is in ALLOW with a reason. A server action is a public POST
//    endpoint: the proxy and the page around it do not protect it. The first
//    statement is `await guard(...)` or `const x = await guard(...)`. An export
//    the scanner cannot resolve to a function fails, it is not skipped.
// 2. No `throw new Error("code")`: in a production build Next erases the
//    message, and only ActionError's digest reaches the client.
// 3. The room check (final review A-I1): an action guarded by assertModule
//    changes or reads the data of the session's room, so its second statement
//    compares the room the form was opened in with the session's room:
//    `assertRoom(<session>, <parameter>);` or
//    `if (roomChanged(<session>, <parameter>)) return …;` (src/lib/auth/room.ts),
//    where <parameter> is a parameter of the action itself: the posted form or
//    the bound room id, never the session's own room or a constant (fix round
//    1, ruling 3). ROOM_CHECK_EXEMPT names the exceptions with a reason. An
//    action guarded by requireSession or requirePlatform passes only in a file
//    on NON_ROOM_FILES (personal settings; the platform's own actions).
//    What it cannot see: whether the form really carries the room (the
//    components' tests and RoomIdField do), and what the action does after
//    the check.
// 4. Audit reachability (final review D, scanner 1): every exported action
//    reaches recordAuditEvent, recordPlatformAuditEvent or the master-data
//    write helpers (insertRecord, updateRecord, setArchived) through calls in
//    its own file, or ALLOW_UNAUDITED names it with a reason. Syntactic: a
//    call that is reachable in the text counts, even in a branch never taken.
// 5. `"use server"` appears only as a file's first statement (fix round 1,
//    Minor 7): an inline action in a component would escape rules 1-4.
//
// Parsing uses the TypeScript compiler API, so comments, strings and
// formatting cannot fool it.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import ts from "typescript";

const ROOT = "src";
const GUARDS = new Set(["assertModule", "requirePlatform", "requireSession"]);

/** `path from the repository root:export name` → why it may run without a guard. */
const ALLOW: Record<string, string> = {
  "src/lib/actions/auth.ts:signIn": "runs before there is a session: it creates one",
  "src/lib/actions/auth.ts:signOut": "ends the caller's own session; harmless without one",
  "src/lib/actions/auth.ts:setInitialPassword": "runs on the invite or recovery session from /auth/callback, before the user has a room; checks the session's link freshness itself",
  "src/lib/actions/auth.ts:continueFromLink": "runs before there is a session: step 1 of a one-time link (prepares the account it names)",
  "src/lib/actions/auth.ts:finishFromLink": "runs before there is a session: step 2 of a one-time link (opens the account it names and creates the session)",
  "src/lib/actions/auth.ts:requestPasswordReset":
    "Forgot password runs before there is a session: like signIn it is public by nature. It answers the same for every address, is limited per address and per IP (migration 0021), and changes nothing on any account (the link it emails locks the account only when its holder presses Continue)",
};

/** assertModule actions that need no room check, each with its reason. */
const ROOM_CHECK_EXEMPT: Record<string, string> = {
  "src/lib/actions/load-pickers.ts:searchLoadCustomers":
    "read-only search of the session's room for a picker; a stale tab sees options of the room it may read now, and saving any of them is refused by saveLoad's own room check",
  "src/lib/actions/load-pickers.ts:searchLoadPlaces": "read-only search, as searchLoadCustomers",
  "src/lib/actions/company-files.ts:searchFileLinks": "read-only search of the session's room for a picker, as searchLoadCustomers; saving any choice is refused by the save's own room check",
  "src/lib/actions/places.ts:findPlaceCoordinates": "looks up the posted address with the geocoder; reads and writes no room data",
  "src/lib/actions/load-route.ts:estimateLoadRoute":
    "read-only miles estimate for the open form, from the session's room; saveLoad recomputes the miles under its own room check",
};

/**
 * Files whose actions are guarded by requireSession or requirePlatform and act on no session room,
 * each with its reason (fix round 1, ruling 3). Such a guard anywhere else is a finding: room
 * actions start with assertModule and the room check.
 */
const NON_ROOM_FILES: Record<string, string> = {
  "src/lib/actions/auth.ts": "authentication; its one guarded action, changePassword, is the user's own password (a personal setting under requireSession, may run without a room)",
  "src/lib/actions/shell.ts": "personal settings (AGENTS.md): theme, menu mode, active room, own name, own time zone, release notes read; requireSession, may run without a room",
  "src/lib/actions/table-prefs.ts": "the user's own column layout; requireSession, a personal preference kept per room",
  "src/lib/actions/push.ts": "the user's own push devices and notification switches; requireSession, not room data",
  "src/lib/actions/notifications.ts": "the user's own read marks on their own notices; requireSession, the 0049 functions touch only the caller's rows",
  "src/lib/actions/platform-rooms.ts": "the platform's own actions behind requirePlatform; each names the room it acts on",
  "src/lib/actions/platform-settings.ts": "the platform-wide Anthropic key behind requirePlatform; no room's data (the audit row only goes to the admin's active room)",
  "src/lib/actions/platform-links.ts": "the platform's one-time links (Send again, Show link) behind requirePlatform; each names the room and member it acts on",
  "src/lib/actions/invitations.ts":
    "the person's own answer to a room invitation (migration 0026) under requireSession: the person is not in that room yet; the room comes from the link's invitation and the database acts only for the session's own account",
};

/** Exports that change nothing in a room (or nothing at all), each with why it is not audited. */
const ALLOW_UNAUDITED: Record<string, string> = {
  "src/lib/actions/truck-photo.ts:refreshTruckPhotoAction": "the unit card's check of a photo already asked for (and audited as truck.photo_requested); it stores only the provider's answer to that request, as the sync does",
  "src/lib/actions/rate-con.ts:readRateConfirmation": "returns a draft for the open new-load form and changes no record; every read is logged in rate_con_reads instead (src/lib/documents/rate-con.ts)",
  "src/lib/actions/load-route.ts:estimateLoadRoute": "a miles estimate for the open form; it only fills the shared road-leg cache (route_legs), no record the user changed",
  "src/lib/actions/auth.ts:signIn": "authentication, not room data",
  "src/lib/actions/auth.ts:signOut": "authentication, not room data",
  "src/lib/actions/auth.ts:setInitialPassword": "the person's own password, set through the invite flow (which audits the invite)",
  "src/lib/actions/auth.ts:continueFromLink": "authentication step of a one-time link",
  "src/lib/actions/auth.ts:finishFromLink": "authentication step of a one-time link",
  "src/lib/actions/auth.ts:requestPasswordReset": "authentication, not room data: changes no account; there is no room and no actor to record it under, so each request leaves a code-only server log line (src/lib/platform/password-reset.ts)",
  "src/lib/actions/auth.ts:changePassword": "personal setting (AGENTS.md): the user's own password, after the current one is checked; no room data",
  "src/lib/actions/shell.ts:setActiveOrg": "personal setting (AGENTS.md): the active room",
  "src/lib/actions/shell.ts:setNavMode": "personal setting (AGENTS.md): the menu mode",
  "src/lib/actions/shell.ts:setTheme": "personal setting (AGENTS.md): the theme",
  "src/lib/actions/shell.ts:syncThemeCookie": "personal setting (AGENTS.md): the theme cookie",
  "src/lib/actions/shell.ts:updateProfile": "personal setting (AGENTS.md): the user's own name",
  "src/lib/actions/shell.ts:setTimezone": "personal setting: the zone the user's own screens show event times in (profiles.timezone); no room data, may run without a room",
  "src/lib/actions/shell.ts:markReleasesRead": "personal setting (AGENTS.md): the release notes the user marked as read",
  "src/lib/actions/table-prefs.ts:saveTablePrefs": "personal setting: the user's own column layout",
  "src/lib/actions/table-prefs.ts:saveTableSettings": "personal setting: the user's own page size and loose-trailers toggle",
  "src/lib/actions/push.ts:savePushSubscription": "personal setting: the user's own push device",
  "src/lib/actions/push.ts:removePushSubscription": "personal setting: the user's own push device",
  "src/lib/actions/push.ts:sendTestPush": "personal: a test push to the user's own devices, writes no data",
  "src/lib/actions/push.ts:saveNotificationSettings": "personal setting: the user's own notification switches",
  "src/lib/actions/notifications.ts:markNotificationsRead": "personal: the user's own read marks",
  "src/lib/actions/notifications.ts:markAllNotificationsRead": "personal: the user's own read marks in the active room",
  "src/lib/actions/load-pickers.ts:searchLoadCustomers": "read-only search",
  "src/lib/actions/load-pickers.ts:searchLoadPlaces": "read-only search",
  "src/lib/actions/places.ts:findPlaceCoordinates": "writes nothing: returns coordinates to the form",
  "src/lib/actions/invitations.ts:joinRoomInvitation":
    "audited in the database: room_invitation_accept writes member.joined into the room in the same transaction as the membership (the person has no right in the room that record_audit_event could check yet)",
  "src/lib/actions/invitations.ts:declineRoomInvitation":
    "by design nothing goes where the room can read it: its admins must not tell a decline from a link nobody used (a new account cannot decline); only the invitation's own state changes",
  "src/lib/actions/platform-rooms.ts:enterRoom": "the platform administrator's active room, a personal setting (unaudited by ruling, Phase 0)",
  "src/lib/actions/room-files.ts:startTruckFileUpload": "writes no row: signs a one-time upload URL; the file exists, and is audited, only when confirmTruckFileUpload files it",
  "src/lib/actions/room-files.ts:startTrailerFileUpload": "writes no row: signs a one-time upload URL; the file exists, and is audited, only when confirmTrailerFileUpload files it",
  "src/lib/actions/room-files.ts:startAccidentFileUpload": "writes no row: signs a one-time upload URL; the file exists, and is audited, only when confirmAccidentFileUpload files it",
  "src/lib/actions/room-files.ts:startCompanyFileUpload": "writes no row: signs a one-time upload URL; the file exists, and is audited, only when confirmCompanyFileUpload files it",
  "src/lib/actions/company-files.ts:startSafetyUpload": "writes no row: signs a one-time upload URL; the file exists, and is audited, only when confirmSafetyUpload files it",
  "src/lib/actions/company-files.ts:startAccountingUpload": "writes no row: signs a one-time upload URL; the file exists, and is audited, only when confirmAccountingUpload files it",
  "src/lib/actions/company-files.ts:searchFileLinks": "read-only search",
  "src/lib/actions/documents.ts:startDocumentUpload": "writes no row: signs a one-time upload URL; the document exists, and is audited, only when confirmDocumentUpload files it",
  "src/lib/actions/imports.ts:startImportUpload": "changes no record: opens the upload's journal row (import_runs) and signs a one-time upload URL; an import is audited when applied (import.applied)",
  "src/lib/actions/imports.ts:previewImport": "changes no record: reads the file and the room's records and returns the plan; only the journal row learns the section and row count",
};

/** Calls that write an audit row (directly, or inside the master-data write helpers). */
// recordPlatformOnlyAuditEvent: platform-wide changes (the Anthropic key) that are no room's data.
const AUDIT_CALLS = new Set(["recordAuditEvent", "recordPlatformAuditEvent", "recordPlatformOnlyAuditEvent", "insertRecord", "updateRecord", "setArchived"]);

type FunctionNode = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;
type ExportCheck = { name: string; problem: string | null; room: string | null; audited: boolean };

function parse(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

/** The file's directive prologue contains "use server". */
function isServerFile(sf: ts.SourceFile): boolean {
  for (const st of sf.statements) {
    if (!ts.isExpressionStatement(st) || !ts.isStringLiteral(st.expression)) return false;
    if (st.expression.text === "use server") return true;
  }
  return false;
}

/**
 * Every `"use server"` directive that is not the file's first statement (fix round 1, Minor 7): an
 * inline action inside a function, or a directive after another statement, escapes the rules above,
 * which read only the file's prologue. Each hit is `file:line`.
 */
function misplacedUseServer(file: string, text: string): string[] {
  const sf = parse(file, text);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isExpressionStatement(n) && ts.isStringLiteral(n.expression) && n.expression.text === "use server" && n !== sf.statements[0]) {
      out.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
}

function unwrap(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isTypeAssertionExpression(e) || ts.isNonNullExpression(e)) {
    e = e.expression;
  }
  return e;
}

/** Top-level names bound to a function declaration or a variable initializer. */
function locals(sf: ts.SourceFile): Map<string, ts.FunctionDeclaration | ts.Expression | null> {
  const out = new Map<string, ts.FunctionDeclaration | ts.Expression | null>();
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) out.set(st.name.text, st);
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) out.set(d.name.text, d.initializer ?? null);
    }
  }
  return out;
}

/**
 * The function an exported value is. Identifiers follow top-level bindings;
 * a call (a wrapper such as `withX(async () => …)`) resolves to its first
 * function argument, which must carry the guard itself.
 */
function resolveFunction(node: ts.FunctionDeclaration | ts.Expression | null | undefined, scope: ReturnType<typeof locals>, seen = new Set<string>()): FunctionNode | null {
  if (!node) return null;
  if (ts.isFunctionDeclaration(node)) return node;
  const e = unwrap(node);
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return e;
  if (ts.isIdentifier(e)) {
    if (seen.has(e.text) || !scope.has(e.text)) return null;
    seen.add(e.text);
    return resolveFunction(scope.get(e.text), scope, seen);
  }
  if (ts.isCallExpression(e)) {
    for (const arg of e.arguments) {
      const f = resolveFunction(arg, scope, seen);
      if (f) return f;
    }
  }
  return null;
}

/** The guard call of an awaited guard expression, or null. */
function guardCall(e: ts.Expression | undefined): ts.CallExpression | null {
  if (!e) return null;
  const a = unwrap(e);
  if (!ts.isAwaitExpression(a)) return null;
  const call = unwrap(a.expression);
  return ts.isCallExpression(call) && ts.isIdentifier(call.expression) && GUARDS.has(call.expression.text) ? call : null;
}

type Guarded = { guard: string; session: string | null; rest: readonly ts.Statement[] };

/** The function's guard (its first statement), the name its session is kept in, and the statements after it; or why not. */
function guardOf(fn: FunctionNode): Guarded | string {
  const body = fn.body;
  if (!body || !ts.isBlock(body)) return "no block body, so no guard statement";
  const [first, ...rest] = body.statements;
  if (!first) return "no guard call";
  if (ts.isExpressionStatement(first)) {
    const call = guardCall(first.expression);
    if (call) return { guard: (call.expression as ts.Identifier).text, session: null, rest };
  }
  if (ts.isVariableStatement(first)) {
    const decls = first.declarationList.declarations;
    const call = decls.length === 1 ? guardCall(decls[0].initializer) : null;
    if (call) return { guard: (call.expression as ts.Identifier).text, session: ts.isIdentifier(decls[0].name) ? decls[0].name.text : null, rest };
  }
  return `first statement is not an awaited guard: ${first.getText().split("\n")[0].slice(0, 80)}`;
}

/** Null when the function starts with an awaited guard; otherwise why not. */
function guardProblem(fn: FunctionNode): string | null {
  const g = guardOf(fn);
  return typeof g === "string" ? g : null;
}

/** `name(<session>, …)` with `name` a plain identifier. */
function isCallOn(e: ts.Expression, name: string, session: string): boolean {
  const c = unwrap(e);
  if (!ts.isCallExpression(c) || !ts.isIdentifier(c.expression) || c.expression.text !== name) return false;
  const arg = c.arguments[0] ? unwrap(c.arguments[0]) : undefined;
  return !!arg && ts.isIdentifier(arg) && arg.text === session;
}

/** Every name the function's parameters bind. */
function paramNames(fn: FunctionNode): Set<string> {
  const out = new Set<string>();
  const add = (n: ts.BindingName) => {
    if (ts.isIdentifier(n)) out.add(n.text);
    else for (const el of n.elements) if (!ts.isOmittedExpression(el)) add(el.name);
  };
  for (const p of fn.parameters) add(p.name);
  return out;
}

/** The second argument of the check is a parameter of the action itself: the posted form or a bound room id (fix round 1, ruling 3). */
function comparesParam(e: ts.Expression, params: Set<string>): boolean {
  const c = unwrap(e);
  if (!ts.isCallExpression(c) || c.arguments.length !== 2) return false;
  const v = unwrap(c.arguments[1]);
  return ts.isIdentifier(v) && params.has(v.text);
}

/** `assertRoom(s, <param>);` or `if (roomChanged(s, <param>)) return …;` (or throw), without an else. */
function isRoomCheck(st: ts.Statement | undefined, session: string, params: Set<string>): boolean {
  if (!st) return false;
  if (ts.isExpressionStatement(st)) return isCallOn(st.expression, "assertRoom", session) && comparesParam(st.expression, params);
  if (!ts.isIfStatement(st) || st.elseStatement || !isCallOn(st.expression, "roomChanged", session) || !comparesParam(st.expression, params)) return false;
  const then = ts.isBlock(st.thenStatement) && st.thenStatement.statements.length === 1 ? st.thenStatement.statements[0] : st.thenStatement;
  return ts.isReturnStatement(then) || ts.isThrowStatement(then);
}

/**
 * Null when an assertModule action checks the room right after its guard, comparing a parameter of
 * the action; or when a requireSession / requirePlatform action sits in a NON_ROOM_FILES file.
 * Otherwise why not. (An action without a guard is the guard rule's finding, not this one's.)
 */
function roomProblem(fn: FunctionNode, file: string): string | null {
  const g = guardOf(fn);
  if (typeof g === "string") return null;
  if (g.guard !== "assertModule") {
    return Object.hasOwn(NON_ROOM_FILES, file) ? null : `guarded by ${g.guard} outside the files listed in NON_ROOM_FILES: a room action starts with assertModule and the room check`;
  }
  if (!g.session) return "the guard's session is not kept in a variable, so the room cannot be compared";
  return isRoomCheck(g.rest[0], g.session, paramNames(fn))
    ? null
    : `second statement is not the room check on a parameter of the action (assertRoom(${g.session}, roomId) or if (roomChanged(${g.session}, form)) return …)`;
}

/** True when `fn` calls an audit writer, directly or through functions of its own file. */
function reachesAudit(fn: ts.Node, scope: ReturnType<typeof locals>, seen = new Set<string>()): boolean {
  let found = false;
  const visit = (n: ts.Node) => {
    if (found) return;
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const name = n.expression.text;
      if (AUDIT_CALLS.has(name)) {
        found = true;
        return;
      }
      if (!seen.has(name) && scope.has(name)) {
        seen.add(name);
        const target = resolveFunction(scope.get(name), scope);
        if (target && reachesAudit(target, scope, seen)) {
          found = true;
          return;
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(fn);
  return found;
}

/** Every export of a "use server" file, resolved to its function and checked. */
function checkExports(file: string, text: string): ExportCheck[] {
  const sf = parse(file, text);
  if (!isServerFile(sf)) return [];
  const scope = locals(sf);
  const out: ExportCheck[] = [];
  const add = (name: string, fn: FunctionNode | null) => {
    if (!fn) out.push({ name, problem: "cannot be resolved to a function in this file", room: null, audited: false });
    else out.push({ name, problem: guardProblem(fn), room: roomProblem(fn, file), audited: reachesAudit(fn, scope) });
  };

  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && hasModifier(st, ts.SyntaxKind.ExportKeyword)) {
      add(hasModifier(st, ts.SyntaxKind.DefaultKeyword) ? "default" : (st.name?.text ?? "default"), resolveFunction(st, scope));
    } else if (ts.isVariableStatement(st) && hasModifier(st, ts.SyntaxKind.ExportKeyword)) {
      for (const d of st.declarationList.declarations) add(d.name.getText(), ts.isIdentifier(d.name) ? resolveFunction(d.initializer, scope) : null);
    } else if (ts.isExportAssignment(st)) {
      add("default", resolveFunction(st.expression, scope));
    } else if (ts.isExportDeclaration(st)) {
      if (st.isTypeOnly) continue;
      if (st.moduleSpecifier || !st.exportClause || !ts.isNamedExports(st.exportClause)) {
        out.push({ name: st.getText(), problem: "re-export from another module cannot be checked", room: null, audited: false });
        continue;
      }
      for (const spec of st.exportClause.elements) {
        if (spec.isTypeOnly) continue;
        add(spec.name.getText(), resolveFunction(ts.factory.createIdentifier((spec.propertyName ?? spec.name).getText()), scope));
      }
    } else if ((ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) && hasModifier(st, ts.SyntaxKind.ExportKeyword)) {
      out.push({ name: st.name?.text ?? "default", problem: "not a function", room: null, audited: false });
    }
  }
  return out;
}

function unguarded(file: string, text: string): string[] {
  return checkExports(file, text)
    .filter((c) => c.problem !== null && !(`${file}:${c.name}` in ALLOW))
    .map((c) => `${file}:${c.name} (${c.problem})`);
}

function withoutRoomCheck(file: string, text: string): string[] {
  return checkExports(file, text)
    .filter((c) => c.room !== null && !(`${file}:${c.name}` in ROOM_CHECK_EXEMPT))
    .map((c) => `${file}:${c.name} (${c.room})`);
}

function unaudited(file: string, text: string): string[] {
  return checkExports(file, text)
    .filter((c) => !c.audited && !(`${file}:${c.name}` in ALLOW_UNAUDITED))
    .map((c) => `${file}:${c.name}`);
}

const CODE_ERROR = [/throw new Error\(\s*["'`][A-Za-z0-9_ ]+["'`]\s*\)/g, /throw new Error\((?!\s*["'`][^"'`]*["'`]\s*\))[^;\n]*["'`][a-z][a-z0-9_]*["'`][^;\n]*\)/g];

function codeErrors(text: string): string[] {
  return CODE_ERROR.flatMap((re) => [...text.matchAll(re)].map((m) => m[0]));
}

/** Source files under `dir`, recursively, as paths relative to `dir` with `/`. */
function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(relative(dir, full).split("\\").join("/"));
    }
  };
  walk(dir);
  return out.sort();
}

const GUARDED = 'export async function next(id: string) {\n  await assertModule("loads", "edit");\n  return id;\n}\n';
const flagged = (src: string) => unguarded("x.ts", `"use server";\n${src}`);

describe("the scanner itself (non-vacuity)", () => {
  it("accepts a guarded action, also through a const and with destructured arguments", () => {
    expect(flagged(GUARDED)).toEqual([]);
    expect(flagged('export async function a({ id }: { id: string }, form: FormData) {\n  const s = await requirePlatform();\n  return [id, s, form];\n}')).toEqual([]);
    expect(flagged('export const b = async (): Promise<void> => {\n  await requireSession();\n};')).toEqual([]);
    expect(flagged('/* header */\n"use strict";\nexport async function c() {\n  await (assertModule("loads"));\n}')).toEqual([]);
  });

  it("files without the directive are not actions", () => {
    expect(unguarded("util.ts", "export async function load() {\n  return 1;\n}\n")).toEqual([]);
    expect(unguarded("util.ts", 'const x = 1;\n"use server";\nexport async function load() {\n  return 1;\n}\n')).toEqual([]);
  });

  // Each bypass the review found must be caught on its own.
  const BYPASSES: Record<string, string> = {
    "one-line arrow borrowing the next function's guard": "export const del = async (id: string) => db.delete(id);\n" + GUARDED,
    "one-line function borrowing the next function's guard": "export async function del(id: string) { return db.delete(id); }\n" + GUARDED,
    "local function exported through export {}": "async function del(id: string) {\n  await db.delete(id);\n}\nexport { del };\n",
    "renamed in export {}": "async function del(id: string) {\n  await db.delete(id);\n}\nexport { del as remove };\n",
    "export default async function": "export default async function (id: string) {\n  await db.delete(id);\n}\n",
    "export default of a local": "const del = async (id: string) => {\n  await db.delete(id);\n};\nexport default del;\n",
    "call-wrapped initializer": "export const del = withX(async (id: string) => {\n  await db.delete(id);\n});\n",
    "type-annotated arrow": "export const del: (id: string) => Promise<void> = async (id) => {\n  await db.delete(id);\n};\n",
    "guard only in a comment": "export async function del(id: string) {\n  // TODO assertModule(\n  await db.delete(id);\n}\n",
    "guard only in a string": 'export async function del(id: string) {\n  await db.log("assertModule(");\n}\n',
    "guard not awaited": 'export async function del(id: string) {\n  assertModule("loads", "edit");\n  await db.delete(id);\n}\n',
    "work before the guard": 'export async function del(id: string) {\n  await db.delete(id);\n  await assertModule("loads", "edit");\n}\n',
    "un-awaited call hidden in a declaration": 'export async function del(id: string) {\n  const p = db.delete(id);\n  await assertModule("loads", "edit");\n  return p;\n}\n',
    "guard inside a nested helper only": 'export async function del(id: string) {\n  const check = async () => {\n    await assertModule("loads", "edit");\n  };\n  await db.delete(id);\n  return check;\n}\n',
    "guard in a branch": 'export async function del(id: string) {\n  if (id) await assertModule("loads", "edit");\n  await db.delete(id);\n}\n',
    "unresolvable export": "export const del = makeAction();\n",
    "re-export from another module": 'export { del } from "./other";\n',
    "export star": 'export * from "./other";\n',
    // AGENTS.md: the guard is the first line, before even a plain read of the form.
    "a plain declaration before the guard": 'export async function del(id: string, form: FormData) {\n  const x = form.get("id");\n  await assertModule("loads", "edit");\n  return [id, x];\n}\n',
  };
  for (const [label, src] of Object.entries(BYPASSES)) {
    it(`flags: ${label}`, () => {
      expect(flagged(src).length, flagged(src).join("\n")).toBeGreaterThan(0);
      expect(flagged(src).some((f) => !f.startsWith("x.ts:next "))).toBe(true);
    });
  }

  it("type-only exports are not actions", () => {
    expect(flagged('export type { Foo } from "./types";\nexport type Bar = string;\n' + GUARDED)).toEqual([]);
  });

  it("honours the allow-list", () => {
    expect(unguarded("src/lib/actions/auth.ts", '"use server";\nexport async function signIn() {\n  return 1;\n}\n')).toEqual([]);
    expect(unguarded("src/lib/actions/auth.ts", '"use server";\nexport async function other() {\n  return 1;\n}\n')).toHaveLength(1);
  });

  it("walks subdirectories", () => {
    const root = mkdtempSync(join(tmpdir(), "tms-action-guards-"));
    try {
      mkdirSync(join(root, "nested", "deeper"), { recursive: true });
      writeFileSync(join(root, "top.ts"), "");
      writeFileSync(join(root, "nested", "deeper", "inner.ts"), "");
      writeFileSync(join(root, "nested", "inner.test.ts"), "");
      expect(sourceFiles(root)).toEqual(["nested/deeper/inner.ts", "top.ts"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("catches error codes thrown through plain Error", () => {
    expect(codeErrors('throw new Error("forbidden");')).toHaveLength(1);
    expect(codeErrors('throw new Error(ok ? "x" : "not_found");')).toHaveLength(1);
    expect(codeErrors("throw new Error(error.message);")).toEqual([]);
    expect(codeErrors('throw new ActionError("forbidden");')).toEqual([]);
  });
});

describe("the room check (non-vacuity)", () => {
  const room = (src: string) => withoutRoomCheck("x.ts", `"use server";\n${src}`);

  it("accepts both shapes of the check right after the guard", () => {
    expect(room('export async function a(_p: unknown, form: FormData) {\n  const s = await assertModule("trucks", "edit");\n  if (roomChanged(s, form)) return { error: "room_changed" };\n  return form.get("x");\n}')).toEqual([]);
    expect(room('export async function b(_p: unknown, form: FormData) {\n  const s = await assertModule("trucks", "edit");\n  if (roomChanged(s, form)) {\n    return { error: errorMessage("room_changed") };\n  }\n  return 1;\n}')).toEqual([]);
    expect(room('export async function c(roomId: string, id: string) {\n  const s = await assertModule("trucks", "edit");\n  assertRoom(s, roomId);\n  return id;\n}')).toEqual([]);
  });

  it("platform and personal actions are not room actions, in the files listed for them only (fix round 1)", () => {
    const platform = '"use server";\nexport async function d(id: string) {\n  await requirePlatform();\n  return id;\n}';
    const personal = '"use server";\nexport async function e() {\n  const s = await requireSession();\n  return s;\n}';
    expect(withoutRoomCheck("src/lib/actions/platform-rooms.ts", platform)).toEqual([]);
    expect(withoutRoomCheck("src/lib/actions/shell.ts", personal)).toEqual([]);
    expect(withoutRoomCheck("src/lib/actions/table-prefs.ts", personal)).toEqual([]);
    expect(withoutRoomCheck("src/lib/actions/trucks.ts", platform)).toHaveLength(1);
    expect(withoutRoomCheck("src/lib/actions/trucks.ts", personal)).toHaveLength(1);
    expect(withoutRoomCheck("src/app/x/actions.ts", personal)).toHaveLength(1);
  });

  const MISSING: Record<string, string> = {
    "no check at all": 'export async function a(_p: unknown, form: FormData) {\n  const s = await assertModule("trucks", "edit");\n  return form.get("x");\n}',
    "the check after a read of the form": 'export async function a(_p: unknown, form: FormData) {\n  const s = await assertModule("trucks", "edit");\n  const v = form.get("x");\n  if (roomChanged(s, form)) return { error: "room_changed" };\n  return v;\n}',
    "the check on another value than the session": 'export async function a(roomId: string) {\n  const s = await assertModule("trucks", "edit");\n  assertRoom(other, roomId);\n  return s;\n}',
    "the check whose refusal does not return": 'export async function a(_p: unknown, form: FormData) {\n  const s = await assertModule("trucks", "edit");\n  if (roomChanged(s, form)) console.log("x");\n  return form;\n}',
    "the check with an else": 'export async function a(_p: unknown, form: FormData) {\n  const s = await assertModule("trucks", "edit");\n  if (roomChanged(s, form)) return 1;\n  else return 2;\n}',
    "the check only computed": 'export async function a(_p: unknown, form: FormData) {\n  const s = await assertModule("trucks", "edit");\n  roomChanged(s, form);\n  return form;\n}',
    "a guard whose session is dropped": 'export async function a(_p: unknown, form: FormData) {\n  await assertModule("trucks", "edit");\n  return form;\n}',
    // ── fix round 1, ruling 3: the compared value is a parameter of the action ──
    "assertRoom on the session's own room": 'export async function a(roomId: string, id: string) {\n  const s = await assertModule("trucks", "edit");\n  assertRoom(s, s.organization.id);\n  return id;\n}',
    "assertRoom on a literal": 'export async function a(id: string) {\n  const s = await assertModule("trucks", "edit");\n  assertRoom(s, "11111111-1111-4111-8111-111111111111");\n  return id;\n}',
    "assertRoom on nothing": 'export async function a(id: string) {\n  const s = await assertModule("trucks", "edit");\n  assertRoom(s);\n  return id;\n}',
    "assertRoom on a module-level name": 'export async function a(id: string) {\n  const s = await assertModule("trucks", "edit");\n  assertRoom(s, ROOM);\n  return id;\n}',
    "roomChanged on a fresh form": 'export async function a(_p: unknown, form: FormData) {\n  const s = await assertModule("trucks", "edit");\n  if (roomChanged(s, new FormData())) return { error: "room_changed" };\n  return form;\n}',
    "roomChanged on a parameter's property": 'export async function a(ctx: { form: FormData }) {\n  const s = await assertModule("trucks", "edit");\n  if (roomChanged(s, ctx.form)) return { error: "room_changed" };\n  return ctx;\n}',
  };
  for (const [label, src] of Object.entries(MISSING)) {
    it(`flags: ${label}`, () => {
      expect(room(src)).toHaveLength(1);
    });
  }

  it("honours the exemptions", () => {
    const src = '"use server";\nexport async function findPlaceCoordinates(_p: unknown, form: FormData) {\n  await assertModule("places", "edit");\n  return form;\n}';
    expect(withoutRoomCheck("src/lib/actions/places.ts", src)).toEqual([]);
    expect(withoutRoomCheck("src/lib/actions/trucks.ts", src)).toHaveLength(1);
  });
});

describe("the directive is the file's first statement (fix round 1, Minor 7)", () => {
  it("accepts a file that starts with it, and files without it", () => {
    expect(misplacedUseServer("a.ts", '"use server";\nexport async function a() {}')).toEqual([]);
    expect(misplacedUseServer("a.ts", '// header\n"use server";\nimport x from "y";')).toEqual([]);
    expect(misplacedUseServer("a.ts", 'const s = "use server";\nexport const t = ["use server"];')).toEqual([]);
  });

  const MISPLACED: Record<string, string> = {
    "inside a component's function": 'export function Form() {\n  async function save(form: FormData) {\n    "use server";\n    await db.insert(form);\n  }\n  return <form action={save} />;\n}',
    "inside an arrow": 'export const save = async () => {\n  "use server";\n};',
    "after another directive": '"use client";\n"use server";\nexport async function a() {}',
    "after an import": 'import x from "y";\n"use server";\nexport async function a() {}',
  };
  for (const [label, src] of Object.entries(MISPLACED)) {
    it(`flags: ${label}`, () => {
      expect(misplacedUseServer("a.tsx", src).length).toBeGreaterThan(0);
    });
  }
});

describe("audit reachability (non-vacuity)", () => {
  const audit = (src: string) => unaudited("x.ts", `"use server";\n${src}`);

  it("accepts an audit call, directly or through local helpers", () => {
    expect(audit('export async function a() {\n  await requirePlatform();\n  await recordAuditEvent({});\n}')).toEqual([]);
    expect(audit('async function audited() {\n  await recordAuditEvent({});\n}\nconst helper = async () => audited();\nexport async function b() {\n  await requirePlatform();\n  await helper();\n}')).toEqual([]);
    expect(audit('export async function c() {\n  await requirePlatform();\n  return insertRecord(ctx, T, v);\n}')).toEqual([]);
  });

  it("flags an action that writes without reaching the audit", () => {
    expect(audit('export async function a() {\n  await requirePlatform();\n  await db.from("x").update({});\n}')).toHaveLength(1);
    expect(audit('function recordAuditEventLater() {}\nexport async function b() {\n  await requirePlatform();\n  recordAuditEventLater();\n}')).toHaveLength(1);
    expect(audit('export async function c() {\n  await requirePlatform();\n  // recordAuditEvent(\n  return "recordAuditEvent(";\n}')).toHaveLength(1);
    expect(audit('async function loop() {\n  return loop();\n}\nexport async function d() {\n  await requirePlatform();\n  await loop();\n}')).toHaveLength(1);
  });

  it("honours ALLOW_UNAUDITED", () => {
    expect(unaudited("src/lib/actions/shell.ts", '"use server";\nexport async function setTheme() {\n  await requireSession();\n}')).toEqual([]);
    expect(unaudited("src/lib/actions/shell.ts", '"use server";\nexport async function other() {\n  await requireSession();\n}')).toHaveLength(1);
  });
});

describe("server actions", () => {
  /** Every non-test source file under src/ with the directive, from the repository root. */
  const files = sourceFiles(ROOT)
    .map((f) => `${ROOT}/${f}`)
    .filter((f) => isServerFile(parse(f, readFileSync(f, "utf8"))));
  const scan = (fn: (file: string, text: string) => string[]) => files.flatMap((f) => fn(f, readFileSync(f, "utf8")));

  it('no "use server" directive anywhere but as a file\'s first statement (inline actions escape every rule here)', () => {
    const all = sourceFiles(ROOT).map((f) => `${ROOT}/${f}`);
    expect(all.flatMap((f) => misplacedUseServer(f, readFileSync(f, "utf8")))).toEqual([]);
  });

  it("finds the action files, src/lib/actions and anywhere else under src/", () => {
    expect(files).toEqual(expect.arrayContaining(["src/lib/actions/loads.ts", "src/lib/actions/team.ts", "src/lib/actions/telematics.ts"]));
  });

  it("every exported action starts with an awaited guard or is allow-listed with a reason", () => {
    expect(scan(unguarded), "A server action is a public endpoint. Start it with await assertModule, requirePlatform or requireSession.").toEqual([]);
  });

  it("every assertModule action checks the room right after its guard, or is exempt with a reason", () => {
    expect(scan(withoutRoomCheck), "Add `if (roomChanged(s, form)) return …` or `assertRoom(s, roomId)` right after the guard (src/lib/auth/room.ts).").toEqual([]);
  });

  it("every exported action reaches the audit, or is allow-listed with a reason", () => {
    expect(scan(unaudited), "Record the change with recordAuditEvent (AGENTS.md), or add the export to ALLOW_UNAUDITED with its reason.").toEqual([]);
  });

  it("NON_ROOM_FILES name existing action files, each with a reason", () => {
    for (const [file, why] of Object.entries(NON_ROOM_FILES)) {
      expect(files, file).toContain(file);
      expect(why.trim().length, file).toBeGreaterThan(10);
    }
  });

  it("allow-list and exemption entries name exports that exist, each with a reason", () => {
    const stale: string[] = [];
    for (const list of [ALLOW, ROOM_CHECK_EXEMPT, ALLOW_UNAUDITED]) {
      for (const [key, why] of Object.entries(list)) {
        expect(why.trim().length, `${key} needs a reason`).toBeGreaterThan(10);
        const i = key.lastIndexOf(":");
        const [file, name] = [key.slice(0, i), key.slice(i + 1)];
        if (!existsSync(file) || !checkExports(file, readFileSync(file, "utf8")).some((c) => c.name === name)) stale.push(key);
      }
    }
    expect(stale).toEqual([]);
  });

  it('no throw new Error("code"): the code would not reach the production client', () => {
    const bad = files.flatMap((f) => codeErrors(readFileSync(f, "utf8")).map((m) => `${f}: ${m}`));
    expect(bad, 'Throw new ActionError("code") instead.').toEqual([]);
  });
});
