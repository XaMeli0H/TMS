// Scanner over server actions: every "use server" file under src/lib/actions
// (recursively).
//
// 1. Every exported function, however it is exported, starts with an awaited
//    call to assertModule(, requirePlatform( or requireSession(, or is in ALLOW
//    with a reason. A server action is a public POST endpoint: the proxy and
//    the page around it do not protect it.
//    "Starts with": the first statement that is not a plain variable
//    declaration (one without calls or awaits, e.g. destructuring the
//    arguments) must be `await guard(...)` or `const x = await guard(...)`.
//    An export the scanner cannot resolve to a function fails, it is not skipped.
// 2. No `throw new Error("code")`: in a production build Next erases the
//    message, and only ActionError's digest reaches the client.
//
// Parsing uses the TypeScript compiler API, so comments, strings and
// formatting cannot fool it.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import ts from "typescript";

const DIR = "src/lib/actions";
const GUARDS = new Set(["assertModule", "requirePlatform", "requireSession"]);

/** `path relative to src/lib/actions:export name` → why it may run without a guard. */
const ALLOW: Record<string, string> = {
  "auth.ts:signIn": "runs before there is a session: it creates one",
  "auth.ts:signOut": "ends the caller's own session; harmless without one",
  "auth.ts:setInitialPassword": "runs on the invite or recovery session from /auth/callback, before the user has a room; checks the session's link freshness itself",
  "auth.ts:continueFromLink": "runs before there is a session: step 1 of a one-time link (prepares the account it names)",
  "auth.ts:finishFromLink": "runs before there is a session: step 2 of a one-time link (opens the account it names and creates the session)",
};

type FunctionNode = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;
type ExportCheck = { name: string; problem: string | null };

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

/** An expression (or anything inside it) that does work: a call, await, construction, assignment. */
function doesWork(node: ts.Node): boolean {
  if (
    ts.isCallExpression(node) ||
    ts.isAwaitExpression(node) ||
    ts.isNewExpression(node) ||
    ts.isTaggedTemplateExpression(node) ||
    ts.isYieldExpression(node) ||
    ts.isDeleteExpression(node) ||
    (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) ||
    (ts.isPrefixUnaryExpression(node) && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) ||
    ts.isPostfixUnaryExpression(node)
  ) {
    return true;
  }
  return ts.forEachChild(node, (c) => (doesWork(c) ? true : undefined)) ?? false;
}

function isGuardAwait(e: ts.Expression | undefined): boolean {
  if (!e) return false;
  const a = unwrap(e);
  if (!ts.isAwaitExpression(a)) return false;
  const call = unwrap(a.expression);
  return ts.isCallExpression(call) && ts.isIdentifier(call.expression) && GUARDS.has(call.expression.text);
}

/** Null when the function starts with an awaited guard; otherwise why not. */
function guardProblem(fn: FunctionNode): string | null {
  const body = fn.body;
  if (!body || !ts.isBlock(body)) return "no block body, so no guard statement";
  for (const st of body.statements) {
    if (ts.isExpressionStatement(st) && isGuardAwait(st.expression)) return null;
    if (ts.isVariableStatement(st)) {
      const decls = st.declarationList.declarations;
      if (decls.length === 1 && isGuardAwait(decls[0].initializer)) return null;
      if (decls.every((d) => !d.initializer || !doesWork(d.initializer))) continue; // plain read of the arguments
    }
    return `first statement is not an awaited guard: ${st.getText().split("\n")[0].slice(0, 80)}`;
  }
  return "no guard call";
}

/** Every export of a "use server" file, resolved to its function and checked. */
function checkExports(file: string, text: string): ExportCheck[] {
  const sf = parse(file, text);
  if (!isServerFile(sf)) return [];
  const scope = locals(sf);
  const out: ExportCheck[] = [];
  const check = (name: string, target: ts.FunctionDeclaration | ts.Expression | null | undefined) => {
    const fn = resolveFunction(target, scope);
    out.push({ name, problem: fn ? guardProblem(fn) : "cannot be resolved to a function in this file" });
  };

  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && hasModifier(st, ts.SyntaxKind.ExportKeyword)) {
      check(hasModifier(st, ts.SyntaxKind.DefaultKeyword) ? "default" : (st.name?.text ?? "default"), st);
    } else if (ts.isVariableStatement(st) && hasModifier(st, ts.SyntaxKind.ExportKeyword)) {
      for (const d of st.declarationList.declarations) check(d.name.getText(), ts.isIdentifier(d.name) ? d.initializer : null);
    } else if (ts.isExportAssignment(st)) {
      check("default", st.expression);
    } else if (ts.isExportDeclaration(st)) {
      if (st.isTypeOnly) continue;
      if (st.moduleSpecifier || !st.exportClause || !ts.isNamedExports(st.exportClause)) {
        out.push({ name: st.getText(), problem: "re-export from another module cannot be checked" });
        continue;
      }
      for (const spec of st.exportClause.elements) {
        if (spec.isTypeOnly) continue;
        const local = (spec.propertyName ?? spec.name).getText();
        const fn = resolveFunction(ts.factory.createIdentifier(local), scope);
        out.push({ name: spec.name.getText(), problem: fn ? guardProblem(fn) : "cannot be resolved to a function in this file" });
      }
    } else if ((ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) && hasModifier(st, ts.SyntaxKind.ExportKeyword)) {
      out.push({ name: st.name?.text ?? "default", problem: "not a function" });
    }
  }
  return out;
}

function unguarded(file: string, text: string): string[] {
  return checkExports(file, text)
    .filter((c) => c.problem !== null && !(`${file}:${c.name}` in ALLOW))
    .map((c) => `${file}:${c.name} (${c.problem})`);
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
  it("accepts a guarded action, also after plain reads of its arguments and through a const", () => {
    expect(flagged(GUARDED)).toEqual([]);
    expect(flagged('export async function a({ id }: { id: string }, form: FormData) {\n  const x = id;\n  const s = await requirePlatform();\n  return [x, s, form];\n}')).toEqual([]);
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
    expect(unguarded("auth.ts", '"use server";\nexport async function signIn() {\n  return 1;\n}\n')).toEqual([]);
    expect(unguarded("auth.ts", '"use server";\nexport async function other() {\n  return 1;\n}\n')).toHaveLength(1);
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

describe("server actions", () => {
  const files = sourceFiles(DIR);

  it("every exported action starts with an awaited guard or is allow-listed with a reason", () => {
    const bad = files.flatMap((f) => unguarded(f, readFileSync(join(DIR, f), "utf8")));
    expect(bad, "A server action is a public endpoint. Start it with await assertModule, requirePlatform or requireSession.").toEqual([]);
  });

  it("allow-list entries name exports that exist (once their file exists)", () => {
    const stale: string[] = [];
    for (const key of Object.keys(ALLOW)) {
      const i = key.lastIndexOf(":");
      const [file, name] = [key.slice(0, i), key.slice(i + 1)];
      const path = join(DIR, file);
      if (!existsSync(path)) continue;
      if (!checkExports(file, readFileSync(path, "utf8")).some((c) => c.name === name)) stale.push(key);
    }
    expect(stale).toEqual([]);
  });

  it('no throw new Error("code"): the code would not reach the production client', () => {
    const bad = files.flatMap((f) => codeErrors(readFileSync(join(DIR, f), "utf8")).map((m) => `${f}: ${m}`));
    expect(bad, 'Throw new ActionError("code") instead.').toEqual([]);
  });
});
