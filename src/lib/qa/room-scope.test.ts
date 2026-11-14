// Scanner: every read or update of a room table is bound to the active room.
//
// RLS answers "may this user see the row", not "which room is on screen": a
// member of two rooms, or a platform admin, sees every room RLS allows. So in
// every non-test file under src/ (outside src/lib/platform/, src/lib/supabase/
// and src/lib/qa/), a call chain that starts with `.from("<room table>")` and
// does anything other than a pure `.insert(` must contain
// `.eq("organization_id", …)` in the same chain.
//
// A `.from()` whose table is not a string literal cannot be checked here; it is
// allowed only in the generic-layer files of DYNAMIC_ALLOW, and each of those
// has a unit test with a recording query builder that proves the filter.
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
  // ── Phase 1 Task 5 ──
  "customers",
]);

/** Generic-layer files that may call `.from(<expression>)`, each with the unit test that proves the room filter. */
const DYNAMIC_ALLOW: Record<string, string> = {
  "src/lib/masterdata/run-list.ts": "src/lib/masterdata/run-list.test.ts",
  "src/lib/masterdata/mutate.ts": "src/lib/masterdata/mutate.test.ts",
};

const EXCLUDED = [/^src\/lib\/platform\//, /^src\/lib\/supabase\//, /^src\/lib\/qa\//];
const QUERY_METHODS = new Set(["select", "insert", "update", "upsert", "delete"]);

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

function roomScopeViolations(file: string, text: string): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "from") {
      const chain = chainAfter(node);
      if (chain.length > 0 && QUERY_METHODS.has(chain[0].name)) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        const table = literal(node.arguments[0]);
        if (table === null) {
          if (!Object.hasOwn(DYNAMIC_ALLOW, file)) out.push(`${file}:${line}: .from(<expression>) outside the generic layer`);
        } else if (ROOM_TABLES.has(table) && chain[0].name !== "insert") {
          const bound = chain.some((l) => l.name === "eq" && literal(l.args[0]) === "organization_id");
          if (!bound) out.push(`${file}:${line}: .from("${table}").${chain[0].name}(…) without .eq("organization_id", …)`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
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

  it("accepts bound chains, pure inserts, other tables and non-query .from()", () => {
    expect(scan('await db.from("trucks").select("*").eq("id", id).eq("organization_id", org).maybeSingle();')).toEqual([]);
    expect(scan('await db.from("trucks").insert({ organization_id: org }).select("id").single();')).toEqual([]);
    expect(scan('await db.from("profiles").select("id, full_name").in("id", ids);')).toEqual([]);
    expect(scan("const rows = Array.from({ length: 3 }, (_, i) => i);")).toEqual([]);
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
      expect(readFileSync(test, "utf8"), `${test} must assert the organization_id filter`).toMatch(/organization_id/);
    }
  });
});
