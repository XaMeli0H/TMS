// The audit mapping (final review A-I2; fix round 1, review I3): record_audit_event
// accepts exactly the (entity type, action) pairs listed in audit_required_rights
// (SQL; its last definition in the migrations), each with the right that guards the actions recording
// it. This test reads every recordAuditEvent call under src/, resolves the
// entity types and the actions each one can pass (through same-file wrappers
// such as `audited(…, "advance", …)`), and fails when a pair is missing from
// the SQL list — it would be refused at run time and the save would answer
// "saved but not recorded" — or when the SQL lists a pair no call site records.
// The platform's own writer (recordPlatformAuditEvent, service key) does not go
// through the function and is not part of the list.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const MIGRATIONS = "supabase/migrations";
const DEFINES = /create\s+or\s+replace\s+function\s+public\.audit_required_rights\s*\(/i;

/**
 * Every migration that defines audit_required_rights, in the order they apply
 * (by file name). 0001 created it; a migration applied after production took
 * the earlier ones replaces it whole instead of editing them (0018 adds the
 * import pairs, 0022 the QuickBooks pair), so the last one is in force.
 */
function definingMigrations(): string[] {
  return readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .filter((f) => DEFINES.test(readFileSync(join(MIGRATIONS, f), "utf8")));
}
const DEFINING = definingMigrations();
const MIGRATION = join(MIGRATIONS, DEFINING.at(-1) ?? "20261114120000_0001_platform_base.sql");

/** The text of the migration whose definition is in force. */
function lastMappingMigration(): string {
  return readFileSync(MIGRATION, "utf8");
}

/** The rows of audit_required_rights: [entity_type, action, module, level]. */
function sqlMapping(text: string): [string, string, string, string][] {
  const start = text.search(/create\s+or\s+replace\s+function\s+public\.audit_required_rights\s*\(/i);
  if (start < 0) return [];
  const body = text.slice(start, text.indexOf("$$;", start));
  return [...body.matchAll(/\('([a-z_.]+)',\s*'([a-z_.*]+)',\s*'([a-z_]+)',\s*'(view|edit)'\)/g)].map((m) => [m[1], m[2], m[3], m[4]]);
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.(ts|tsx)$/.test(e.name) && !/\.test\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

type Source = { file: string; text: string };

/**
 * Every (entity type, action) pair the app passes to recordAuditEvent. A value
 * is resolved when it is a string literal, a conditional of resolvable values,
 * a same-file `const X = "…"`, or a parameter of the enclosing function (then
 * every call of that function in the same file is resolved at that argument).
 * An entity type written as `….entityType` (the master-data tables) is every
 * master-data table (`{ table: …, entityType: "…" }`) of src/. Anything else is reported as unresolved.
 */
function auditedPairs(sources: Source[]): { pairs: Map<string, string[]>; unresolved: string[] } {
  const pairs = new Map<string, string[]>();
  const unresolved: string[] = [];
  const tableTypes = new Set<string>();
  const parsed = sources.map(({ file, text }) => ({ file, sf: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS) }));

  for (const { sf } of parsed) {
    const visit = (n: ts.Node) => {
      // A master-data table: an object literal with both `table` and a literal `entityType`.
      if (ts.isObjectLiteralExpression(n) && n.properties.some((p) => p.name?.getText(sf) === "table")) {
        const t = n.properties.find((p) => p.name?.getText(sf) === "entityType");
        if (t && ts.isPropertyAssignment(t) && ts.isStringLiteral(t.initializer)) tableTypes.add(t.initializer.text);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }

  for (const { file, sf } of parsed) {
    const consts = new Map<string, string>();
    const calls: ts.CallExpression[] = [];
    const collect = (n: ts.Node) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isStringLiteral(n.initializer)) consts.set(n.name.text, n.initializer.text);
      if (ts.isCallExpression(n)) calls.push(n);
      ts.forEachChild(n, collect);
    };
    collect(sf);

    const enclosingFunction = (n: ts.Node): ts.FunctionLikeDeclaration | null => {
      for (let p = n.parent; p; p = p.parent) if (ts.isFunctionDeclaration(p) || ts.isArrowFunction(p) || ts.isFunctionExpression(p) || ts.isMethodDeclaration(p)) return p;
      return null;
    };
    const functionName = (f: ts.FunctionLikeDeclaration): string | null => {
      if (f.name && ts.isIdentifier(f.name)) return f.name.text;
      if (f.parent && ts.isVariableDeclaration(f.parent) && ts.isIdentifier(f.parent.name)) return f.parent.name.text;
      return null;
    };

    /** The string values `e` can take, or null when it cannot be resolved. */
    const resolve = (e: ts.Expression, depth = 0): string[] | null => {
      if (depth > 6) return null;
      if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
      if (ts.isParenthesizedExpression(e)) return resolve(e.expression, depth);
      if (ts.isConditionalExpression(e)) {
        const a = resolve(e.whenTrue, depth);
        const b = resolve(e.whenFalse, depth);
        return a && b ? [...a, ...b] : null;
      }
      if (ts.isIdentifier(e)) {
        if (consts.has(e.text)) return [consts.get(e.text)!];
        const fn = enclosingFunction(e);
        const index = fn ? fn.parameters.findIndex((p) => ts.isIdentifier(p.name) && p.name.text === e.text) : -1;
        const name = fn ? functionName(fn) : null;
        if (!fn || index < 0 || !name) return null;
        const sites = calls.filter((c) => ts.isIdentifier(c.expression) && c.expression.text === name);
        if (sites.length === 0) return null;
        const out: string[] = [];
        for (const c of sites) {
          const arg = c.arguments[index];
          const got = arg ? resolve(arg, depth + 1) : null;
          if (!got) return null;
          out.push(...got);
        }
        return out;
      }
      return null;
    };

    for (const n of calls) {
      if (!(ts.isIdentifier(n.expression) && n.expression.text === "recordAuditEvent")) continue;
      const where = `${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
      const arg = n.arguments[0];
      if (!arg || !ts.isObjectLiteralExpression(arg)) {
        unresolved.push(`${where}: the argument is not an object literal`);
        continue;
      }
      const valueOf = (key: string): ts.Expression | null => {
        const p = arg.properties.find((x) => x.name?.getText(sf) === key);
        if (!p) return null;
        if (ts.isPropertyAssignment(p)) return p.initializer;
        if (ts.isShorthandPropertyAssignment(p)) return p.name;
        return null;
      };
      const typeExpr = valueOf("entityType");
      const actionExpr = valueOf("action");
      let types: string[] | null = null;
      if (typeExpr && ts.isPropertyAccessExpression(typeExpr) && typeExpr.name.text === "entityType") types = [...tableTypes];
      else if (typeExpr) types = resolve(typeExpr);
      const actions = actionExpr ? resolve(actionExpr) : null;
      if (!types) unresolved.push(`${where}: entityType ${typeExpr?.getText(sf) ?? "(missing)"}`);
      if (!actions) unresolved.push(`${where}: action ${actionExpr?.getText(sf) ?? "(missing)"}`);
      if (!types || !actions) continue;
      for (const t of types) for (const a of actions) pairs.set(`${t} ${a}`, [...(pairs.get(`${t} ${a}`) ?? []), where]);
    }
  }
  return { pairs, unresolved };
}

describe("the readers themselves (non-vacuity)", () => {
  it("reads the SQL mapping rows", () => {
    const text = `create or replace function public.audit_required_rights(p_entity_type text, p_action text)
      returns table (module text, level text) as $$
        select * from (values ('truck', 'update', 'trucks', 'edit'), ('load', 'billing_status', 'accounting', 'edit')) x $$;`;
    expect(sqlMapping(text)).toEqual([
      ["truck", "update", "trucks", "edit"],
      ["load", "billing_status", "accounting", "edit"],
    ]);
  });

  it("resolves literals, constants, conditionals, wrappers and the master-data tables, and reports anything else", () => {
    const { pairs, unresolved } = auditedPairs([
      { file: "model.ts", text: `export const T = { table: "trucks", entityType: "truck" };` },
      {
        file: "a.ts",
        text: `const ENTITY = "load";
          async function audited(org: string, action: string) { await recordAuditEvent({ organizationId: org, entityType: ENTITY, entityId: "x", action }); }
          await audited(o, "advance");
          await audited(o, done ? "cancel" : "step_back");
          await recordAuditEvent({ organizationId, entityType: "member", entityId, action: on ? "member.activated" : "member.deactivated" });
          await recordAuditEvent({ organizationId, entityType: t.entityType, entityId, action: "archive" });
          await recordAuditEvent({ organizationId, entityType: pick(), entityId, action: "x" });
          await recordAuditEvent({ organizationId, entityType: "truck", entityId, action: \`free \${text}\` });`,
      },
    ]);
    expect([...pairs.keys()].sort()).toEqual(["load advance", "load cancel", "load step_back", "member member.activated", "member member.deactivated", "truck archive"]);
    expect(unresolved).toEqual(["a.ts:7: entityType pick()", "a.ts:8: action `free ${text}`"]);
  });
});

it("lists exactly the (entity type, action) pairs the app records in audit_required_rights", () => {
  const mapping = sqlMapping(lastMappingMigration());
  expect(mapping.length).toBeGreaterThan(20);
  const known = new Set(mapping.map((r) => `${r[0]} ${r[1]}`));
  const { pairs, unresolved } = auditedPairs(walk("src").map((file) => ({ file, text: readFileSync(file, "utf8") })));
  expect(unresolved, "pass entityType and action as literals, same-file constants, conditionals or wrapper parameters").toEqual([]);
  expect(pairs.size).toBeGreaterThan(20);
  const missing = [...pairs.entries()].filter(([p]) => !known.has(p)).map(([p, where]) => `${p} (${where.join(", ")})`);
  expect(missing, "add the pair and its right to audit_required_rights in the latest migration that defines it (a new migration replaces the function whole)").toEqual([]);
  const unused = [...known].filter((p) => !pairs.has(p));
  expect(unused, "the SQL lists pairs no call site records: drop them from audit_required_rights").toEqual([]);
});

it("reads the latest definition, which keeps every pair of every earlier one (a replacement never drops one by accident)", () => {
  // 0001 and 0018 are applied in production; the last definition must still hold their pairs.
  expect(DEFINING).toEqual(expect.arrayContaining(["20261114120000_0001_platform_base.sql", "20261117110000_0018_imports.sql"]));
  expect(DEFINING.length).toBeGreaterThanOrEqual(3);
  expect(MIGRATION).toBe(join(MIGRATIONS, DEFINING.at(-1)!));
  const latest = new Set(sqlMapping(lastMappingMigration()).map((r) => r.join(" ")));
  for (const file of DEFINING.slice(0, -1)) {
    const earlier = sqlMapping(readFileSync(join(MIGRATIONS, file), "utf8")).map((r) => r.join(" "));
    expect(earlier.length, file).toBeGreaterThan(20);
    expect(earlier.filter((r) => !latest.has(r)), `${file}: pairs the last definition dropped`).toEqual([]);
  }
});

it("uses only known levels and modules, and gives a load's billing status loads view plus accounting edit", () => {
  const mapping = sqlMapping(lastMappingMigration());
  const billing = mapping.filter((r) => r[0] === "load" && r[1] === "billing_status").map((r) => `${r[2]}:${r[3]}`).sort();
  expect(billing).toEqual(["accounting:edit", "loads:view"]);
  for (const r of mapping) expect(["view", "edit"]).toContain(r[3]);
  expect(mapping.some((r) => r[1] === "*")).toBe(false);
});
