// Scanner: the service client (bypasses RLS) is imported only where the
// Global Constraints allow it. Everything else works through the user client
// so RLS stays the second layer behind the guards.
//
// Four rules: (1) only allowed files import src/lib/supabase/admin; (2) no
// file other than admin.ts re-exports createAdminClient, which would hand it
// to files outside the list; (3) SUPABASE_SERVICE_ROLE_KEY is read only in
// admin.ts and scripts/; (4) final review D, Minor 4: no exported function of
// any file but admin.ts returns the service client (`return
// createAdminClient()`, an arrow whose body is the call, or a local holding
// it), which would be a re-export by another name.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const ROOTS = ["src", "scripts"];
const SELF = "src/lib/qa/admin-client-scope.test.ts";
const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;

/** Paths (POSIX, from the repository root) that may import the service client. */
const ALLOWED: RegExp[] = [
  /^src\/lib\/supabase\/admin\.ts$/, // the module itself
  /^src\/lib\/platform\//,
  /^src\/lib\/actions\/platform[^/]*\.ts$/,
  /^src\/lib\/actions\/team\.ts$/,
  /^src\/lib\/telematics\//,
  // Phase 4: signed upload URLs, the stored object's check and document_add (service role only, ruling 1).
  /^src\/lib\/documents\//,
  // 0049 (decision 437): notifyNow and the minute sweep write notices for other members and have no session.
  /^src\/lib\/notifications\//,
  /^scripts\//,
];

/** Import specifiers in a source text: static, dynamic, re-export and require. */
function importSpecifiers(text: string): string[] {
  const out: string[] = [];
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;
  for (const m of text.matchAll(re)) out.push(m[1]);
  return out;
}

const EXT = String.raw`(?:\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs))?`;

function isAdminModule(spec: string): boolean {
  return new RegExp(String.raw`(^|/)supabase/admin${EXT}$`).test(spec);
}

/** A sibling import of admin.ts from inside src/lib/supabase. */
function isSiblingAdmin(spec: string): boolean {
  return new RegExp(String.raw`^\./admin${EXT}$`).test(spec);
}

/** Re-exports that pass createAdminClient (or the whole module) on to other files. */
function reexportsAdmin(text: string): string[] {
  const res = [
    /export\s*(?:type\s*)?\{[^}]*\bcreateAdminClient\b[^}]*\}/g,
    /export\s*\*\s*(?:as\s+\w+\s*)?from\s*["'`][^"'`]*(?:supabase\/|\.\/)admin(?:\.\w+)?["'`]/g,
    /export\s+(?:const|let|var)\s+\w+\s*(?::[^=]+)?=\s*createAdminClient\b(?!\s*\()/g,
    /export\s+default\s+createAdminClient\b(?!\s*\()/g,
  ];
  return res.flatMap((re) => [...text.matchAll(re)].map((m) => m[0]));
}

/** `createAdminClient()`, possibly awaited or wrapped in parentheses or `as`. */
function isAdminCall(e: ts.Expression | undefined): boolean {
  while (e && (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e))) e = e.expression;
  return !!e && ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "createAdminClient";
}

/** True when the function hands the service client to its caller. */
function returnsAdmin(fn: ts.FunctionLikeDeclaration): boolean {
  const body = fn.body;
  if (!body) return false;
  if (!ts.isBlock(body)) return isAdminCall(body);
  const holders = new Set<string>();
  let found = false;
  const visit = (n: ts.Node) => {
    if (found || (n !== fn && ts.isFunctionLike(n))) return; // nested functions answer for themselves
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && isAdminCall(n.initializer)) holders.add(n.name.text);
    if (ts.isReturnStatement(n) && n.expression) {
      const e = n.expression;
      if (isAdminCall(e) || (ts.isIdentifier(e) && holders.has(e.text))) found = true;
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(body, visit);
  return found;
}

/** Exported functions (declarations and const initialisers) that return the service client. */
function adminHelpers(file: string, text: string): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const exported = (n: ts.Node) => ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  const out: string[] = [];
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && exported(st) && returnsAdmin(st)) out.push(st.name?.text ?? "default");
    if (ts.isVariableStatement(st) && exported(st)) {
      for (const d of st.declarationList.declarations) {
        const init = d.initializer;
        if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) && returnsAdmin(init)) out.push(d.name.getText());
      }
    }
  }
  return out;
}

const SERVICE_KEY = /SUPABASE_SERVICE_ROLE_KEY/;
const KEY_ALLOWED: RegExp[] = [/^src\/lib\/supabase\/admin\.ts$/, /^scripts\//];

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "node_modules" && !e.name.startsWith(".")) walk(full, out);
    } else if (CODE.test(e.name)) out.push(full.split("\\").join("/"));
  }
  return out;
}

describe("the parser itself (non-vacuity)", () => {
  it("finds every import form", () => {
    const sample = [
      'import { createAdminClient } from "@/lib/supabase/admin";',
      "const m = await import('../supabase/admin');",
      'export { createAdminClient } from "./admin";',
      'const { createAdminClient: c } = require("@/lib/supabase/admin.ts");',
      'import "@/lib/supabase/server";',
    ].join("\n");
    const found = importSpecifiers(sample);
    expect(found.filter(isAdminModule)).toEqual(["@/lib/supabase/admin", "../supabase/admin", "@/lib/supabase/admin.ts"]);
    expect(found).toContain("@/lib/supabase/server");
    expect(isAdminModule("./admin")).toBe(false); // only meaningful inside src/lib/supabase, see below
  });

  it("catches extension spellings of the module", () => {
    for (const spec of ["@/lib/supabase/admin.js", "@/lib/supabase/admin.mjs", "../../lib/supabase/admin.tsx"]) expect(isAdminModule(spec), spec).toBe(true);
    for (const spec of ["@/lib/supabase/admin-helpers", "@/lib/supabase/administration", "@/lib/supabase/server"]) expect(isAdminModule(spec), spec).toBe(false);
    expect(isSiblingAdmin("./admin.js")).toBe(true);
    expect(isSiblingAdmin("./admins")).toBe(false);
  });

  it("catches re-exports of createAdminClient", () => {
    expect(reexportsAdmin('export { createAdminClient } from "@/lib/supabase/admin";')).toHaveLength(1);
    expect(reexportsAdmin("import { createAdminClient } from '@/lib/supabase/admin';\nexport { createAdminClient as svc };")).toHaveLength(1);
    expect(reexportsAdmin('export * from "@/lib/supabase/admin.js";')).toHaveLength(1);
    expect(reexportsAdmin('export * as admin from "./admin";')).toHaveLength(1);
    expect(reexportsAdmin("export const svc = createAdminClient;")).toHaveLength(1);
    expect(reexportsAdmin("export default createAdminClient;")).toHaveLength(1);
    expect(reexportsAdmin("const db = createAdminClient();\nexport const x = 1;")).toEqual([]);
    expect(reexportsAdmin("export const rows = createAdminClient().from('x');")).toEqual([]);
  });

  it("catches an exported helper that returns the service client (final review D, Minor 4)", () => {
    expect(adminHelpers("x.ts", "export function serviceDb() {\n  return createAdminClient();\n}")).toEqual(["serviceDb"]);
    expect(adminHelpers("x.ts", "export const svc = () => createAdminClient();")).toEqual(["svc"]);
    expect(adminHelpers("x.ts", "export const svc = async () => (await createAdminClient()) as Db;")).toEqual(["svc"]);
    expect(adminHelpers("x.ts", "export async function db() {\n  const c = createAdminClient();\n  if (x) return null;\n  return c;\n}")).toEqual(["db"]);
    expect(adminHelpers("x.ts", "export async function rows() {\n  const { data } = await createAdminClient().from('x').select('*');\n  return data;\n}")).toEqual([]);
    expect(adminHelpers("x.ts", "export function outer() {\n  const inner = () => createAdminClient();\n  return inner().from('x');\n}")).toEqual([]);
    expect(adminHelpers("x.ts", "function local() {\n  return createAdminClient();\n}")).toEqual([]);
  });

  it("the service key rule allows only admin.ts and scripts/", () => {
    const ok = (p: string) => KEY_ALLOWED.some((r) => r.test(p));
    expect(ok("src/lib/supabase/admin.ts")).toBe(true);
    expect(ok("scripts/seed.ts")).toBe(true);
    expect(ok("src/lib/platform/invites.ts")).toBe(false);
    expect(SERVICE_KEY.test("const k = process.env.SUPABASE_SERVICE_ROLE_KEY;")).toBe(true);
    expect(SERVICE_KEY.test('process.env["SUPABASE_SERVICE_ROLE_KEY"]')).toBe(true);
  });

  it("allow-list accepts and rejects the right paths", () => {
    const ok = (p: string) => ALLOWED.some((r) => r.test(p));
    expect(ok("src/lib/platform/invites.ts")).toBe(true);
    expect(ok("src/lib/actions/platform-rooms.ts")).toBe(true);
    expect(ok("src/lib/actions/team.ts")).toBe(true);
    expect(ok("scripts/seed.ts")).toBe(true);
    expect(ok("src/lib/actions/loads.ts")).toBe(false);
    expect(ok("src/app/(app)/platform/rooms/page.tsx")).toBe(false);
    expect(ok("src/lib/actions/team-extra.ts")).toBe(false);
    expect(ok("src/lib/documents/storage.ts")).toBe(true);
    expect(ok("src/lib/actions/documents.ts")).toBe(false);
    expect(ok("src/lib/notifications/store.ts")).toBe(true);
    expect(ok("src/lib/actions/notifications.ts")).toBe(false);
  });
});

describe("createAdminClient stays in its allowed files", () => {
  it("no other file imports @/lib/supabase/admin", () => {
    const files = ROOTS.flatMap((r) => walk(r));
    expect(files.length).toBeGreaterThan(5);
    const bad: string[] = [];
    for (const f of files) {
      if (f === SELF) continue; // its samples mention the path in strings
      if (ALLOWED.some((r) => r.test(f))) continue;
      const specs = importSpecifiers(readFileSync(f, "utf8"));
      const hits = specs.filter((s) => isAdminModule(s) || (f.startsWith("src/lib/supabase/") && isSiblingAdmin(s)));
      for (const h of hits) bad.push(`${f}: ${h}`);
    }
    expect(bad, "The service client bypasses RLS. Import it only from the paths in Global Constraints.").toEqual([]);
  });

  it("no file re-exports createAdminClient, not even an allowed one", () => {
    const bad = ROOTS.flatMap((r) => walk(r))
      .filter((f) => f !== SELF && f !== "src/lib/supabase/admin.ts")
      .flatMap((f) => reexportsAdmin(readFileSync(f, "utf8")).map((m) => `${f}: ${m}`));
    expect(bad, "A re-export would hand the service client to files outside the allow-list.").toEqual([]);
  });

  it("no exported function outside admin.ts returns the service client", () => {
    const bad = ROOTS.flatMap((r) => walk(r))
      .filter((f) => f !== SELF && f !== "src/lib/supabase/admin.ts" && !/\.test\.[cm]?[jt]sx?$/.test(f))
      .flatMap((f) => adminHelpers(f, readFileSync(f, "utf8")).map((name) => `${f}: ${name}`));
    expect(bad, "A function that returns createAdminClient() hands the service client to every importer. Return the data instead.").toEqual([]);
  });

  it("SUPABASE_SERVICE_ROLE_KEY is read only in admin.ts and scripts/", () => {
    const bad = ROOTS.flatMap((r) => walk(r)).filter((f) => f !== SELF && !KEY_ALLOWED.some((r) => r.test(f)) && SERVICE_KEY.test(readFileSync(f, "utf8")));
    expect(bad, "Use createAdminClient() from an allowed file instead of reading the service key.").toEqual([]);
  });
});
