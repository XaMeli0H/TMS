// Scanner: every page and route guards itself (final review D, scanner 2).
//
// AGENTS.md: list and card pages are guarded by requireModule(module) at
// "view", and edit controls are hidden with hasModuleAccess(…, "edit");
// requiring "edit" in a page guard would throw a view-only user off the page.
//
// 1. Every page.tsx and route.ts under src/app/ (outside PUBLIC) has, in its
//    default export (a page) or in each exported HTTP handler (a route), a
//    first statement that awaits requireModule(, requirePlatform( or
//    requireSession( — or its whole body hands over to a guarded shell:
//    `return <MasterListPage …/>` or `return csvExportResponse(…)`, which
//    call requireModule(module, "view") themselves (checked below).
// 2. No page.tsx calls requireModule(…, "edit").
// 3. Every route under src/app/api/ checks the cron secret (cronSecretMatches),
//    except the driver upload link's routes (src/app/api/u/, Phase 4 task 5):
//    each of those is exactly `export const POST = <driver handler>;`, whose
//    limiter and token check live in src/lib/documents/driver-upload.ts —
//    and the session routes listed in SESSION_API_ROUTES, which start with a
//    guard like any page (the MapKit token for the signed-in live map).
//
// Parsing uses the TypeScript compiler API, so comments and strings cannot fool it.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const APP = "src/app";
const GUARDS = new Set(["requireModule", "requirePlatform", "requireSession"]);
const HTTP = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
/** Shells that guard themselves at "view": the JSX element or the call a page or route may return as its whole body. */
const SHELLS = { jsx: "MasterListPage", call: "csvExportResponse" };
const SHELL_FILES: Record<string, RegExp> = {
  "src/components/masterdata/master-list-page.tsx": /await requireModule\(p\.module, "view"\)/,
  "src/lib/masterdata/export.ts": /await requireModule\(o\.module, "view"\)/,
};

/** Pages and routes that run without a session by design, each with its reason. */
const PUBLIC: Record<string, string> = {
  "src/app/(auth)/login/page.tsx": "the sign-in page: there is no session yet",
  "src/app/(auth)/login/forgot/page.tsx": "Forgot password: there is no session yet; it reads no data, and its action answers the same for every address",
  "src/app/auth/callback/page.tsx": "the one-time link's confirmation page: there is no session yet (the link is the credential)",
  "src/app/dev/ui/page.tsx": "the component gallery: notFound() unless NODE_ENV is development or test",
  "src/app/u/[token]/page.tsx": "the driver upload link's page: no session by design; the limiter and the token check run first (driverPage)",
};

/** The driver upload link's routes and the one handler each may export as POST (and nothing else). */
const DRIVER_ROUTES: Record<string, string> = {
  "src/app/api/u/[token]/start/route.ts": "handleDriverStart",
  "src/app/api/u/[token]/confirm/route.ts": "handleDriverConfirm",
};

/** API routes for signed-in users: each starts with a guard (rule 1) instead of the cron secret. */
const SESSION_API_ROUTES: Record<string, string> = {
  "src/app/api/maps/token/route.ts": "the MapKit JS token for the live map: requireModule for dispatch first, as the page",
  "src/app/api/platform/speed/route.ts": "the speed check in Platform settings: requirePlatform first, as the platform pages",
};

/** True when the file's only export is `export const POST = <handler>;`. */
function handsToDriverHandler(file: string, text: string, handler: string): boolean {
  const sf = parse(file, text);
  const exportsFound = sf.statements.filter((st) => exported(st) || ts.isExportAssignment(st) || ts.isExportDeclaration(st));
  if (exportsFound.length !== 1) return false;
  const [st] = exportsFound;
  if (!ts.isVariableStatement(st) || st.declarationList.declarations.length !== 1) return false;
  const [d] = st.declarationList.declarations;
  return ts.isIdentifier(d.name) && d.name.text === "POST" && !!d.initializer && ts.isIdentifier(d.initializer) && d.initializer.text === handler;
}

function parse(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

const exported = (n: ts.Node) => ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
const isDefault = (n: ts.Node) => ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);

/** Top-level functions by name (declarations and const initialisers). */
function locals(sf: ts.SourceFile): Map<string, ts.FunctionLikeDeclaration> {
  const out = new Map<string, ts.FunctionLikeDeclaration>();
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) out.set(st.name.text, st);
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        const init = d.initializer;
        if (ts.isIdentifier(d.name) && init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) out.set(d.name.text, init);
      }
    }
  }
  return out;
}

/** The functions a page (default export) or a route (exported HTTP handlers) consists of, by name. */
function entryPoints(file: string, sf: ts.SourceFile): [string, ts.FunctionLikeDeclaration | null][] {
  const scope = locals(sf);
  const resolve = (e: ts.Expression | undefined): ts.FunctionLikeDeclaration | null => {
    if (!e) return null;
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return e;
    return ts.isIdentifier(e) ? (scope.get(e.text) ?? null) : null;
  };
  const out: [string, ts.FunctionLikeDeclaration | null][] = [];
  const route = /\/route\.ts$/.test(file);
  for (const st of sf.statements) {
    if (!route) {
      if (ts.isFunctionDeclaration(st) && exported(st) && isDefault(st)) out.push(["default", st]);
      if (ts.isExportAssignment(st)) out.push(["default", resolve(st.expression)]);
      continue;
    }
    if (ts.isFunctionDeclaration(st) && exported(st) && st.name && HTTP.has(st.name.text)) out.push([st.name.text, st]);
    if (ts.isVariableStatement(st) && exported(st)) {
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && HTTP.has(d.name.text)) out.push([d.name.text, resolve(d.initializer)]);
    }
  }
  return out;
}

/** True when `node` contains `await <guard>(…)`. */
function awaitsGuard(node: ts.Node): boolean {
  if (ts.isAwaitExpression(node)) {
    const c = node.expression;
    if (ts.isCallExpression(c) && ts.isIdentifier(c.expression) && GUARDS.has(c.expression.text)) return true;
  }
  return ts.forEachChild(node, (c) => (awaitsGuard(c) ? true : undefined)) ?? false;
}

/** `return <MasterListPage …>` or `return csvExportResponse(…)` as the whole body. */
function handsToShell(fn: ts.FunctionLikeDeclaration): boolean {
  const body = fn.body;
  if (!body) return false;
  let e: ts.Expression | undefined;
  if (ts.isBlock(body)) {
    const [only] = body.statements;
    if (body.statements.length !== 1 || !only || !ts.isReturnStatement(only)) return false;
    e = only.expression;
  } else e = body;
  while (e && ts.isParenthesizedExpression(e)) e = e.expression;
  if (!e) return false;
  if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e)) {
    const tag = ts.isJsxElement(e) ? e.openingElement.tagName : e.tagName;
    return tag.getText() === SHELLS.jsx;
  }
  return ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === SHELLS.call;
}

function guardProblems(file: string, text: string): string[] {
  const sf = parse(file, text);
  const entries = entryPoints(file, sf);
  if (entries.length === 0) return [`${file}: no default export or HTTP handler found`];
  const out: string[] = [];
  for (const [name, fn] of entries) {
    if (!fn) {
      out.push(`${file}:${name}: cannot be resolved to a function in this file`);
      continue;
    }
    if (handsToShell(fn)) continue;
    const body = fn.body;
    const first = body && ts.isBlock(body) ? body.statements[0] : body;
    if (!first || !awaitsGuard(first)) out.push(`${file}:${name}: the first statement does not await requireModule, requirePlatform or requireSession`);
  }
  return out;
}

/** `requireModule(…, "edit")` calls in a file. */
function editGuards(file: string, text: string): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "requireModule") {
      const level = n.arguments[1];
      if (level && ts.isStringLiteral(level) && level.text === "edit") out.push(`${file}: ${n.getText()}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(parse(file, text));
  return out;
}

/** True when the route calls cronSecretMatches anywhere. */
function checksCronSecret(file: string, text: string): boolean {
  let found = false;
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "cronSecretMatches") found = true;
    if (!found) ts.forEachChild(n, visit);
  };
  visit(parse(file, text));
  return found;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name).split("\\").join("/");
    if (e.isDirectory()) walk(full, out);
    else if (e.name === "page.tsx" || e.name === "route.ts") out.push(full);
  }
  return out;
}

describe("the scanner itself (non-vacuity)", () => {
  const page = (src: string) => guardProblems("src/app/(app)/x/page.tsx", src);
  const route = (src: string) => guardProblems("src/app/(app)/x/export/route.ts", src);

  it("accepts guarded pages and routes, and the guarded shells", () => {
    expect(page('export default async function P() {\n  const s = await requireModule("trucks");\n  return <div />;\n}')).toEqual([]);
    expect(page("export default async function P() {\n  redirect(homePath(await requireSession()));\n}")).toEqual([]);
    expect(page("async function P() {\n  await requirePlatform({ page: true });\n  return null;\n}\nexport default P;")).toEqual([]);
    expect(page("export default async function P({ searchParams }) {\n  return <MasterListPage module=\"trucks\" searchParams={searchParams} />;\n}")).toEqual([]);
    expect(route("export async function GET(request: Request) {\n  return csvExportResponse({ module: \"trucks\", request });\n}")).toEqual([]);
    expect(route('export async function GET() {\n  const s = await requireModule("loads", "view");\n  return csvExportResponse({ s });\n}')).toEqual([]);
  });

  const BAD: Record<string, () => string[]> = {
    "a page without a guard": () => page("export default async function P() {\n  return <div />;\n}"),
    "a page that reads before its guard": () => page('export default async function P() {\n  const rows = await load();\n  await requireModule("trucks");\n  return rows;\n}'),
    "a guard that is not awaited": () => page('export default async function P() {\n  requireModule("trucks");\n  return <div />;\n}'),
    "a guard in a comment": () => page("export default async function P() {\n  // await requireModule(\n  return <div />;\n}"),
    "a shell plus other work": () => page("export default async function P() {\n  await audit();\n  return <MasterListPage />;\n}"),
    "another component as the whole body": () => page("export default async function P() {\n  return <OtherPage />;\n}"),
    "a route handler without a guard": () => route("export async function GET() {\n  return new Response(\"x\");\n}"),
    "a route's second handler without a guard": () => route('export async function GET() {\n  await requireSession();\n  return null;\n}\nexport async function POST() {\n  return null;\n}'),
    "a page without a default export": () => page("export const metadata = {};"),
  };
  for (const [label, run] of Object.entries(BAD)) {
    it(`flags: ${label}`, () => {
      expect(run().length).toBeGreaterThan(0);
    });
  }

  it("flags requireModule at edit, and only that", () => {
    expect(editGuards("p.tsx", 'await requireModule("loads", "edit");')).toHaveLength(1);
    expect(editGuards("p.tsx", 'await requireModule("loads", "view"); await requireModule("loads"); hasModuleAccess(s, "loads", "edit");')).toEqual([]);
  });

  it("finds the cron secret check", () => {
    expect(checksCronSecret("r.ts", "export async function GET(r: Request) {\n  if (!cronSecretMatches(h, s)) return deny();\n}")).toBe(true);
    expect(checksCronSecret("r.ts", "// cronSecretMatches(\nexport async function GET() {}")).toBe(false);
  });
});

describe("pages and routes", () => {
  const files = walk(APP);
  const appFiles = files.filter((f) => !f.startsWith("src/app/api/") && !Object.hasOwn(PUBLIC, f));

  it("finds the pages and routes", () => {
    expect(appFiles).toEqual(expect.arrayContaining(["src/app/(app)/loads/page.tsx", "src/app/(app)/trucks/export/route.ts", "src/app/page.tsx"]));
  });

  it("every page and route starts with a guard or hands over to a guarded shell", () => {
    const bad = appFiles.flatMap((f) => guardProblems(f, readFileSync(f, "utf8")));
    expect(bad, "Start the page or route with await requireModule(module), requirePlatform() or requireSession().").toEqual([]);
  });

  it("the shells guard at view themselves", () => {
    for (const [file, re] of Object.entries(SHELL_FILES)) expect(readFileSync(file, "utf8"), file).toMatch(re);
  });

  it('no page requires "edit" in its guard', () => {
    const bad = files.filter((f) => f.endsWith("page.tsx")).flatMap((f) => editGuards(f, readFileSync(f, "utf8")));
    expect(bad, 'Guard pages at "view"; hide edit controls with hasModuleAccess(session, module, "edit") (AGENTS.md).').toEqual([]);
  });

  it("every API route checks the cron secret, but the driver link's routes, which hand over to their handler, and the session routes", () => {
    const api = files.filter((f) => f.startsWith("src/app/api/"));
    expect(api.length).toBeGreaterThan(0);
    expect(api.filter((f) => !Object.hasOwn(DRIVER_ROUTES, f) && !Object.hasOwn(SESSION_API_ROUTES, f) && !checksCronSecret(f, readFileSync(f, "utf8")))).toEqual([]);
    expect(api.filter((f) => f.startsWith("src/app/api/u/")).sort()).toEqual(Object.keys(DRIVER_ROUTES).sort());
    for (const [f, handler] of Object.entries(DRIVER_ROUTES)) expect(handsToDriverHandler(f, readFileSync(f, "utf8"), handler), f).toBe(true);
  });

  it("the session API routes exist and start with a guard", () => {
    for (const f of Object.keys(SESSION_API_ROUTES)) {
      expect(files, f).toContain(f);
      expect(guardProblems(f, readFileSync(f, "utf8")), f).toEqual([]);
    }
  });

  it("recognises a driver route that does more than hand over", () => {
    expect(handsToDriverHandler("r.ts", "export const POST = handleDriverStart;", "handleDriverStart")).toBe(true);
    expect(handsToDriverHandler("r.ts", "export const POST = handleDriverStart;\nexport const GET = other;", "handleDriverStart")).toBe(false);
    expect(handsToDriverHandler("r.ts", "export async function POST() { return null; }", "handleDriverStart")).toBe(false);
    expect(handsToDriverHandler("r.ts", "export const POST = handleDriverConfirm;", "handleDriverStart")).toBe(false);
  });

  it("PUBLIC entries name pages that exist, each with a reason", () => {
    for (const [file, why] of Object.entries(PUBLIC)) {
      expect(files, file).toContain(file);
      expect(why.trim().length).toBeGreaterThan(10);
    }
  });
});
