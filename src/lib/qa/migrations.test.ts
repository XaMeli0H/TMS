// Scanner over supabase/migrations: the security rules every table must follow,
// checked from the SQL text without a running database. `npm run qa:rls` proves
// the same rules by execution; this file catches a forgotten line before that.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CASES } from "../../../scripts/qa-rls.cases.mjs";

const DIR = "supabase/migrations";
const files = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort() : [];
const raw = new Map(files.map((f) => [f, readFileSync(join(DIR, f), "utf8")]));
const allSql = [...raw.values()].join("\n");

/** SQL without `--` and `/* *\/` comments, so prose about a rule never satisfies or breaks it. */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--.*$/gm, "");
}
const sql = stripComments(allSql);

const T = String.raw`(?:public\.)?"?(\w+)"?`;
const CREATE_TABLE = String.raw`create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?${T}`;

/** Every `create [unlogged] table public.X` with its column body (balanced parentheses) or, for `create table … as`, its query. */
function createdTables(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const head = new RegExp(String.raw`${CREATE_TABLE}\s*(\(|as\b)`, "gi");
  for (let m = head.exec(text); m; m = head.exec(text)) {
    const name = m[1].toLowerCase();
    let body: string;
    if (m[2] === "(") {
      let depth = 1;
      let i = head.lastIndex;
      for (; i < text.length && depth > 0; i++) {
        if (text[i] === "(") depth++;
        else if (text[i] === ")") depth--;
      }
      body = text.slice(head.lastIndex, i);
    } else {
      const end = text.indexOf(";", head.lastIndex);
      body = text.slice(head.lastIndex, end < 0 ? undefined : end);
    }
    out.set(name, (out.get(name) ?? "") + body);
  }
  return out;
}

/** Tables that have column `col`, from `create table` bodies or a later `add column`. */
function tablesWithColumn(text: string, col: string): Set<string> {
  const out = new Set<string>();
  for (const [name, body] of createdTables(text)) if (new RegExp(String.raw`(^|[\s,(.])${col}\b`, "i").test(body)) out.add(name);
  const alter = new RegExp(String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${T}[^;]*add\s+column\s+(?:if\s+not\s+exists\s+)?${col}\b`, "gi");
  for (const m of text.matchAll(alter)) out.add(m[1].toLowerCase());
  return out;
}

function tablesWithBeforeUpdateTrigger(text: string, fn: string): Set<string> {
  const re = new RegExp(
    String.raw`create (?:or replace )?trigger\s+\w+\s+before\s+(?:insert\s+or\s+)?update(?:\s+of\s+[^;]*?)?\s+on\s+${T}[^;]*?execute (?:function|procedure) (?:public\.)?${fn}\(\)`,
    "gi",
  );
  return new Set([...text.matchAll(re)].map((m) => m[1].toLowerCase()));
}

/** Tables created in one migration file without a grant to authenticated and without a `-- no client access:` marker right above. */
function tablesWithoutClientDecision(file: string): string[] {
  const text = stripComments(file);
  const missing: string[] = [];
  for (const t of createdTables(text).keys()) {
    const granted = new RegExp(String.raw`grant\s[^;]*?\bon\s+(?:table\s+)?[^;]*?[\s,.]"?${t}"?\b[^;]*\bto\s+[^;]*\bauthenticated\b`, "i").test(text);
    const marked = new RegExp(String.raw`--\s*no client access:\s*\S[^\n]*\n(?:\s*--[^\n]*\n)*\s*${CREATE_TABLE.replace("(\\w+)", t)}`, "i").test(file);
    if (!granted && !marked) missing.push(t);
  }
  return missing;
}

describe("the parser itself (non-vacuity)", () => {
  it("recognises unlogged, multi-line, commented and `as` tables", () => {
    const sample = stripComments(`
      /* create table public.ghost (organization_id uuid); */
      create unlogged table public.a (id uuid, organization_id uuid);
      create table
        public.b (id uuid, updated_at timestamptz);
      create table if not exists public.c as select organization_id from public.a;
      -- create table public.ghost2 (id uuid);
    `);
    expect([...createdTables(sample).keys()].sort()).toEqual(["a", "b", "c"]);
    expect([...tablesWithColumn(sample, "organization_id")].sort()).toEqual(["a", "c"]);
    expect([...tablesWithColumn(sample, "updated_at")]).toEqual(["b"]);
  });

  it("asks every new table for a grant or a no-client-access marker", () => {
    const file = `
      create table public.granted (id uuid);
      grant select on table public.granted, public.other to authenticated;
      -- no client access: written only by the server
      create table public.server_only (id uuid);
      create table public.forgotten (id uuid);
      /* grant select on public.forgotten to authenticated; */
    `;
    expect(tablesWithoutClientDecision(file)).toEqual(["forgotten"]);
  });
});

it("finds the migrations", () => {
  expect(files.length).toBeGreaterThan(0);
  expect(createdTables(sql).size).toBeGreaterThan(0);
});

it("enables RLS on every public table", () => {
  const missing = [...createdTables(sql).keys()].filter(
    (t) => !new RegExp(String.raw`alter\s+table\s+(?:only\s+)?(?:public\.)?"?${t}"?\s+enable\s+row\s+level\s+security`, "i").test(sql),
  );
  expect(missing, "add: alter table public.<t> enable row level security;").toEqual([]);
});

it("gives every table with organization_id a policy and the org-change guard", () => {
  const guarded = tablesWithBeforeUpdateTrigger(sql, "prevent_org_change");
  const tables = [...tablesWithColumn(sql, "organization_id")].filter((t) => t !== "organizations");
  expect(tables.length).toBeGreaterThan(0);
  const noPolicy = tables.filter((t) => !new RegExp(String.raw`create policy [^;]*?\bon\s+(?:public\.)?"?${t}"?\s`, "i").test(sql));
  const noGuard = tables.filter((t) => !guarded.has(t));
  expect(noPolicy, "tables with organization_id and no policy").toEqual([]);
  expect(noGuard, "add: create trigger <t>_prevent_org_change before update on public.<t> for each row execute function public.prevent_org_change();").toEqual([]);
});

it("gives every table with organization_id a live isolation case in qa-rls.cases.mjs", () => {
  const tables = [...tablesWithColumn(sql, "organization_id")].filter((t) => t !== "organizations");
  expect(tables.length).toBeGreaterThan(0);
  const covered = new Set(CASES.map((c) => c.table));
  const missing = tables.filter((t) => !covered.has(t));
  expect(missing, "append a case to scripts/qa-rls.cases.mjs for each table").toEqual([]);
});

it("gives every table with updated_at the set_updated_at trigger", () => {
  const triggered = tablesWithBeforeUpdateTrigger(sql, "set_updated_at");
  const tables = [...tablesWithColumn(sql, "updated_at")];
  expect(tables.length).toBeGreaterThan(0);
  const missing = tables.filter((t) => !triggered.has(t));
  expect(missing, "add: create trigger <t>_set_updated_at before update on public.<t> for each row execute function public.set_updated_at();").toEqual([]);
});

it("grants every new table to authenticated explicitly or marks it `-- no client access: <reason>`", () => {
  const missing = files.flatMap((f) => tablesWithoutClientDecision(raw.get(f)!).map((t) => `${f}: ${t}`));
  expect(missing, "default privileges deny everything; grant what clients need or add the marker above the create table").toEqual([]);
});

it("never grants anything to anon", () => {
  expect(allSql).not.toMatch(/grant[^;]*\bto\s+anon\b/i);
  expect(allSql).not.toMatch(/grant[^;]*\bto\s+[^;]*,\s*anon\b/i);
  expect(allSql).not.toMatch(/grant[^;]*\bto\s+public\b/i);
});

it("uses verified_uid(), never auth.uid(), inside policies and helpers", () => {
  const body = /create\s+(?:or\s+replace\s+)?function\s+public\.verified_uid\s*\(\s*\)[\s\S]*?as\s+(\$\w*\$)[\s\S]*?\1/i;
  expect(sql).toMatch(body);
  const rest = sql.replace(new RegExp(body.source, "gi"), "");
  expect(rest).not.toMatch(/auth\.uid\s*\(/i);
});

// ── Functions and views (final review D-I4, A-Minor 1) ─────────────────────
// A security definer function runs with the owner's rights: it must pin an
// empty search_path (every name qualified) and state who may execute it (a
// revoke from public, then a grant or an explicit revoke from authenticated).
// A view without security_invoker reads with the owner's rights: only the
// allow-listed owner-rights views below may do that, each with its reason and
// the qa-rls case that proves its room gate.

/** Owner-rights views: why each one bypasses the caller's RLS, and the qa-rls case function that proves its gate. */
const OWNER_RIGHTS_VIEWS: Record<string, { reason: string; qaCase: string }> = {
  load_list: { reason: "a loads viewer needs the customer, places, crew and member names of a load without the rights of those modules; gated on module_org_ids('loads')", qaCase: "loadViewsCase" },
  load_stop_list: { reason: "the stops of a load with their place names and zones for any loads viewer; gated on module_org_ids('loads')", qaCase: "loadViewsCase" },
  load_event_list: { reason: "status history with the names of current and former members (room_actor_name); gated on module_org_ids('loads')", qaCase: "loadEventNamesCase" },
  live_truck_list: { reason: "the live map joins trucks, positions, drivers, hours and loads for any dispatch viewer; gated per room on module_org_ids('dispatch')", qaCase: "liveTruckListCase" },
};

type FnDef = { file: string; name: string; attrs: string };

/** Every `create [or replace] function public.x(...)` with the text outside its body (header and tail): where security, search_path and language are stated. */
function functionDefs(text: string, file = ""): FnDef[] {
  const out: FnDef[] = [];
  const head = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?(\w+)"?\s*\(/gi;
  for (let m = head.exec(text); m; m = head.exec(text)) {
    const start = m.index;
    const as = /\bas\s+(\$\w*\$)/gi;
    as.lastIndex = head.lastIndex;
    const a = as.exec(text);
    if (!a) continue;
    const bodyEnd = text.indexOf(a[1], as.lastIndex);
    if (bodyEnd < 0) continue;
    const afterBody = bodyEnd + a[1].length;
    const semi = text.indexOf(";", afterBody);
    out.push({ file, name: m[1].toLowerCase(), attrs: text.slice(start, a.index) + " " + text.slice(afterBody, semi < 0 ? undefined : semi) });
    head.lastIndex = afterBody;
  }
  return out;
}

const isDefiner = (f: FnDef) => /\bsecurity\s+definer\b/i.test(f.attrs);
const pinsEmptyPath = (f: FnDef) => /\bset\s+search_path\s*(?:=|to)\s*''/i.test(f.attrs);

/** Definer functions without `set search_path = ''`, or without a revoke from public plus an explicit decision for authenticated. */
function definerProblems(text: string, file = ""): string[] {
  const problems: string[] = [];
  for (const f of functionDefs(text, file).filter(isDefiner)) {
    if (!pinsEmptyPath(f)) problems.push(`${f.name}: security definer without set search_path = ''`);
    const revokes = [...text.matchAll(new RegExp(String.raw`revoke\s+(?:all|execute)[^;]*?\bon\s+function\s+(?:public\.)?${f.name}\s*\([^;]*?\bfrom\s+([^;]*)`, "gi"))].map((m) => m[1]);
    const fromPublic = revokes.some((r) => /\bpublic\b/i.test(r));
    const decided =
      revokes.some((r) => /\bauthenticated\b/i.test(r)) ||
      new RegExp(String.raw`grant\s+execute\s+on\s+function\s+(?:public\.)?${f.name}\s*\([^;]*\bto\s+[^;]*\b(?:authenticated|service_role)\b`, "i").test(text);
    if (!fromPublic || !decided) problems.push(`${f.name}: security definer without revoke from public and an explicit grant or revoke for authenticated`);
  }
  return problems;
}

/** Views that are neither security_invoker = true nor on the owner-rights allow-list. */
function viewProblems(text: string, allow: Record<string, unknown> = OWNER_RIGHTS_VIEWS): string[] {
  const problems: string[] = [];
  const re = /create\s+(?:or\s+replace\s+)?view\s+(?:public\.)?"?(\w+)"?\s*(?:with\s*\(([^)]*)\))?\s*as\b/gi;
  for (const m of text.matchAll(re)) {
    const name = m[1].toLowerCase();
    const invoker = /security_invoker\s*=\s*(?:true|on|1)\b/i.test(m[2] ?? "");
    if (!invoker && !(name in allow)) problems.push(`${name}: owner-rights view not on the allow-list`);
  }
  return problems;
}

describe("functions and views: the scanner itself (non-vacuity)", () => {
  it("flags a definer without an empty search_path, with search_path = public, or without revokes", () => {
    const leak = `
      create function public.zz_leak(p_org uuid) returns setof uuid language sql security definer as $$ select p_org $$;
      grant execute on function public.zz_leak(uuid) to authenticated;
      create or replace function public.zz_public() returns int language sql stable security definer set search_path = public as $$ select 1 $$;
      revoke all on function public.zz_public() from public, anon, authenticated;
      create or replace function public.zz_norevoke() returns int language sql security definer set search_path = '' as $$ select 1 $$;
      grant execute on function public.zz_norevoke() to authenticated;
      create or replace function public.zz_ok() returns int language plpgsql
      security definer
      set search_path = ''
      as $body$ begin return 1; end; $body$;
      revoke all on function public.zz_ok() from public, anon;
      grant execute on function public.zz_ok() to authenticated;
      create or replace function public.zz_tail() returns int as $$ select 1 $$ language sql security definer set search_path = '';
      revoke all on function public.zz_tail() from public, anon, authenticated;
      create function public.zz_invoker() returns int language sql as $$ select 1 $$;
    `;
    expect(definerProblems(leak)).toEqual([
      "zz_leak: security definer without set search_path = ''",
      "zz_leak: security definer without revoke from public and an explicit grant or revoke for authenticated",
      "zz_public: security definer without set search_path = ''",
      "zz_norevoke: security definer without revoke from public and an explicit grant or revoke for authenticated",
    ]);
  });

  it("flags an owner-rights view that is not allow-listed", () => {
    const views = `
      create view public.zz_owner as select 1;
      create or replace view public.zz_barrier with (security_barrier = true) as select 1;
      create view public.zz_invoker with (security_invoker = true) as select 1;
      create view public.load_list with (security_invoker = false, security_barrier = true) as select 1;
    `;
    expect(viewProblems(views)).toEqual(["zz_owner: owner-rights view not on the allow-list", "zz_barrier: owner-rights view not on the allow-list"]);
  });
});

it("finds the definer functions and views of the migrations", () => {
  expect(functionDefs(sql).filter(isDefiner).length).toBeGreaterThan(20);
  expect(functionDefs(sql).some((f) => f.name === "verified_uid" && isDefiner(f))).toBe(true);
});

it("pins search_path = '' and states execute rights on every security definer function", () => {
  const problems = files.flatMap((f) => definerProblems(stripComments(raw.get(f)!), f).map((p) => `${f}: ${p}`));
  expect(problems).toEqual([]);
});

it("makes every view security_invoker, or lists it as an owner-rights view with a reason and a qa-rls case", () => {
  expect(viewProblems(sql)).toEqual([]);
  const cases = readFileSync("scripts/qa-rls.cases.mjs", "utf8");
  for (const [view, { reason, qaCase }] of Object.entries(OWNER_RIGHTS_VIEWS)) {
    expect(reason.length, view).toBeGreaterThan(20);
    expect(sql, `${view} is not created by any migration: drop it from the allow-list`).toMatch(new RegExp(String.raw`create\s+(?:or\s+replace\s+)?view\s+(?:public\.)?${view}\b`, "i"));
    expect(cases, `${view}: the named qa case ${qaCase} must exist`).toMatch(new RegExp(String.raw`async function ${qaCase}\s*\(`));
    const body = cases.slice(cases.indexOf(`async function ${qaCase}(`));
    expect(body.slice(0, body.indexOf("\n}\n")), `${qaCase} must read ${view}`).toContain(view);
  }
});
