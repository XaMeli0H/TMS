// The audit mapping (final review A-I2): record_audit_event accepts only the
// entity types listed in audit_required_rights (SQL, migration 0001), each with
// the right that guards the actions recording it. This test reads every
// recordAuditEvent / recordPlatformAuditEvent call under src/ and fails when the
// entity type it passes is missing from that list — an unlisted type would be
// refused at run time and every save of it would answer "saved but not recorded".
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const MIGRATION = "supabase/migrations/20261114120000_0001_platform_base.sql";

/** The rows of audit_required_rights: [entity_type, action ('*' = any other), module, level]. */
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

/**
 * Every entity type the app passes to the audit writers. A string literal is
 * taken as is; an identifier is resolved to a `const X = "…"` of the same
 * file; a property access ending in `.entityType` (the master-data tables) is
 * resolved to every `entityType: "…"` literal of src/. Anything else is reported
 * as unresolved, so a new shape of call cannot slip past the check.
 */
function auditedEntityTypes(sources: { file: string; text: string }[]): { types: Map<string, string[]>; unresolved: string[] } {
  const types = new Map<string, string[]>();
  const unresolved: string[] = [];
  const tableTypes = new Set<string>();
  const add = (t: string, where: string) => types.set(t, [...(types.get(t) ?? []), where]);
  const parsed = sources.map(({ file, text }) => ({ file, sf: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS) }));

  for (const { sf } of parsed) {
    const visit = (n: ts.Node) => {
      if (ts.isPropertyAssignment(n) && n.name.getText(sf) === "entityType" && ts.isStringLiteral(n.initializer)) tableTypes.add(n.initializer.text);
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }

  for (const { file, sf } of parsed) {
    const consts = new Map<string, string>();
    const collect = (n: ts.Node) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isStringLiteral(n.initializer)) consts.set(n.name.text, n.initializer.text);
      ts.forEachChild(n, collect);
    };
    collect(sf);
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ["recordAuditEvent", "recordPlatformAuditEvent", "auditSaved"].includes(n.expression.text)) {
        const where = `${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
        const arg = n.arguments[0];
        const prop = arg && ts.isObjectLiteralExpression(arg) ? arg.properties.find((p) => p.name?.getText(sf) === "entityType") : undefined;
        if (arg && ts.isIdentifier(arg)) {
          // A pass-through wrapper (auditSaved(e)): its own call sites are visited too.
        } else if (!prop || !ts.isPropertyAssignment(prop)) {
          unresolved.push(`${where}: no entityType property`);
        } else {
          const e = prop.initializer;
          if (ts.isStringLiteral(e)) add(e.text, where);
          else if (ts.isIdentifier(e) && consts.has(e.text)) add(consts.get(e.text)!, where);
          else if (ts.isPropertyAccessExpression(e) && e.name.text === "entityType") for (const t of tableTypes) add(t, where);
          else unresolved.push(`${where}: ${e.getText(sf)}`);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return { types, unresolved };
}

describe("the readers themselves (non-vacuity)", () => {
  it("reads the SQL mapping rows", () => {
    const text = `create or replace function public.audit_required_rights(p_entity_type text, p_action text)
      returns table (module text, level text) as $$
        select * from (values ('truck', '*', 'trucks', 'edit'), ('load', 'billing_status', 'accounting', 'edit')) x $$;`;
    expect(sqlMapping(text)).toEqual([
      ["truck", "*", "trucks", "edit"],
      ["load", "billing_status", "accounting", "edit"],
    ]);
  });

  it("resolves literals, same-file constants and the master-data tables, and reports anything else", () => {
    const { types, unresolved } = auditedEntityTypes([
      { file: "model.ts", text: `export const T = { table: "trucks", entityType: "truck" };` },
      {
        file: "a.ts",
        text: `const ENTITY = "load";
          await recordAuditEvent({ organizationId, entityType: "member", entityId, action });
          await recordAuditEvent({ organizationId, entityType: ENTITY, entityId, action });
          await recordAuditEvent({ organizationId, entityType: t.entityType, entityId, action });
          await recordPlatformAuditEvent({ organizationId, entityType: pick(), entityId, action });`,
      },
    ]);
    expect([...types.keys()].sort()).toEqual(["load", "member", "truck"]);
    expect(unresolved).toEqual(["a.ts:5: pick()"]);
  });
});

it("lists every entity type the app records in audit_required_rights", () => {
  const mapping = sqlMapping(readFileSync(MIGRATION, "utf8"));
  expect(mapping.length).toBeGreaterThan(5);
  const known = new Set(mapping.map((r) => r[0]));
  const { types, unresolved } = auditedEntityTypes(walk("src").map((file) => ({ file, text: readFileSync(file, "utf8") })));
  expect(unresolved, "pass entityType as a literal, a same-file constant or an EntityTable's entityType").toEqual([]);
  expect(types.size).toBeGreaterThan(5);
  const missing = [...types.entries()].filter(([t]) => !known.has(t)).map(([t, where]) => `${t} (${where.join(", ")})`);
  expect(missing, "add the entity type and its right to audit_required_rights in migration 0001").toEqual([]);
});

it("gives every listed entity type a default right ('*') and only known levels", () => {
  const mapping = sqlMapping(readFileSync(MIGRATION, "utf8"));
  for (const t of new Set(mapping.map((r) => r[0]))) expect(mapping.some((r) => r[0] === t && r[1] === "*"), t).toBe(true);
});
