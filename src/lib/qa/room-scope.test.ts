// Scanner: every read or update of a room table is bound to the active room.
//
// RLS answers "may this user see the row", not "which room is on screen": a
// member of two rooms, or a platform admin, sees every room RLS allows. So in
// every non-test file under src/ (outside src/lib/platform/, src/lib/supabase/
// and src/lib/qa/) the rules of roomScopeViolations apply: a room table's chain
// carries `.eq("organization_id", …)` unless it is an insert or upsert, and a
// `.from(<expression>)` lives only in the generic-layer files of DYNAMIC_ALLOW,
// each with a unit test (recording query builder) that proves the filter.
// The registry test below keeps ROOM_TABLES complete against the migrations.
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
  // ── Phase 1 Task 4 ──
  "equipment_assignments",
  // ── Phase 3 Task 1 ──
  "telematics_connections",
  "truck_positions",
  "driver_hos",
  "live_truck_list",
]);

/** Generic-layer files that may call `.from(<expression>)`, each with the unit test that proves the room filter. */
const DYNAMIC_ALLOW: Record<string, string> = {
  "src/lib/masterdata/run-list.ts": "src/lib/masterdata/run-list.test.ts",
  "src/lib/masterdata/mutate.ts": "src/lib/masterdata/mutate.test.ts",
};

const EXCLUDED = [/^src\/lib\/platform\//, /^src\/lib\/supabase\//, /^src\/lib\/qa\//];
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
 */
function roomScopeViolations(file: string, text: string): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "from" && !isStaticFrom(node)) {
      const chain = chainAfter(node);
      const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      const table = literal(node.arguments[0]);
      if (table === null) {
        if (!Object.hasOwn(DYNAMIC_ALLOW, file)) out.push(`${file}:${line}: .from(<expression>) outside the generic layer`);
      } else if (ROOM_TABLES.has(table) && !WRITES_WITH_ROOM.has(chain[0]?.name ?? "")) {
        const bound = chain.some((l) => l.name === "eq" && literal(l.args[0]) === "organization_id");
        if (!bound) out.push(`${file}:${line}: .from("${table}")${chain.map((l) => `.${l.name}(…)`).join("")} without .eq("organization_id", …)`);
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
  organization_members:
    "the session reads the user's own memberships in every room (by user_id) to choose the active room; writes go through the service client",
  user_table_prefs:
    "personal column prefs, always selected by user_id and room; table-prefs.ts binds the room with .match({ …, organization_id }), which the chain rule does not read",
  invite_claims:
    "service key only (no grants to signed-in users); read by claim id, email or link hash inside the invite flow in src/lib/platform/ and the 0001c functions, never listed per room",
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
