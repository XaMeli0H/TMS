// Scanner over supabase/migrations: the security rules every table must follow,
// checked from the SQL text without a running database. `npm run qa:rls` proves
// the same rules by execution; this file catches a forgotten line before that.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CASES, OWNER_RIGHTS_VIEWS } from "../../../scripts/qa-rls.cases.mjs";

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

// ── Functions and views (final review D-I4, A-Minor 1; fix round 1, review I4) ──
// A security definer function or procedure runs with the owner's rights: it
// must pin search_path to exactly '' (every name qualified) and state who may
// execute it (a revoke from public, then a grant or an explicit revoke from
// authenticated). Making a function definer, or giving it another path, later
// with `alter function` is refused outright. A view or materialized view that
// is not security_invoker reads with the owner's rights: only the allow-listed
// owner-rights views (OWNER_RIGHTS_VIEWS in scripts/qa-rls.cases.mjs, each with
// its reason and the qa-rls case that proves its room gate) may do that, in
// schema public. Any schema is read. The live catalog is asserted the same way
// by the qa-rls case "catalog" (catalogCase).

/** A possibly schema-qualified, possibly quoted name: [schema or null, name], lower case. */
const QNAME = String.raw`((?:"[^"]+"|\w+)(?:\s*\.\s*(?:"[^"]+"|\w+))?)`;
function splitName(q: string): { schema: string | null; name: string } {
  const parts = q.split(/\s*\.\s*/).map((x) => x.replace(/^"|"$/g, "").toLowerCase());
  return parts.length === 2 ? { schema: parts[0], name: parts[1] } : { schema: null, name: parts[0] };
}
const label = (n: { schema: string | null; name: string }) => (n.schema && n.schema !== "public" ? `${n.schema}.${n.name}` : n.name);
/** A pattern for one function's name as revoke and grant lines may write it (public is the default schema). */
function namePattern(n: { schema: string | null; name: string }): string {
  const schema = n.schema && n.schema !== "public" ? String.raw`"?${n.schema}"?\s*\.\s*` : String.raw`(?:"?public"?\s*\.\s*)?`;
  return String.raw`${schema}"?${n.name}"?`;
}

type FnDef = { name: { schema: string | null; name: string }; attrs: string; body: [number, number] };

/** End of a single-quoted literal starting at `i` (the opening quote): the index after its closing quote. */
function quotedEnd(text: string, i: number): number {
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === "'") {
      if (text[j + 1] === "'") j++;
      else return j + 1;
    }
  }
  return text.length;
}

/**
 * Every `create [or replace] function|procedure <name>(…)` with the text outside
 * its body (header and tail), where security, search_path and language are
 * stated. Bodies may be dollar-quoted, single-quoted or `begin atomic … end`.
 */
function functionDefs(text: string): FnDef[] {
  const out: FnDef[] = [];
  const head = new RegExp(String.raw`create\s+(?:or\s+replace\s+)?(?:function|procedure)\s+${QNAME}\s*\(`, "gi");
  for (let m = head.exec(text); m; m = head.exec(text)) {
    const start = m.index;
    const rest = text.slice(head.lastIndex);
    const dollar = /\bas\s+(\$\w*\$)/i.exec(rest);
    const single = /\bas\s+'/i.exec(rest);
    const atomic = /\bbegin\s+atomic\b/i.exec(rest);
    const firstSemi = rest.indexOf(";");
    const candidates = [dollar, single, atomic].filter((x): x is RegExpExecArray => !!x && (firstSemi < 0 || x.index < firstSemi || x === dollar || x === atomic));
    const body = candidates.sort((a, b) => a.index - b.index)[0];
    let bodyStart: number;
    let bodyEnd: number;
    if (!body) {
      bodyStart = bodyEnd = head.lastIndex + (firstSemi < 0 ? rest.length : firstSemi);
    } else if (body === dollar) {
      bodyStart = head.lastIndex + body.index;
      const open = bodyStart + body[0].length;
      const close = text.indexOf(body[1], open);
      bodyEnd = close < 0 ? text.length : close + body[1].length;
    } else if (body === single) {
      bodyStart = head.lastIndex + body.index;
      bodyEnd = quotedEnd(text, bodyStart + body[0].length - 1);
    } else {
      bodyStart = head.lastIndex + body.index;
      const end = /\bend\s*;/i.exec(text.slice(bodyStart));
      bodyEnd = end ? bodyStart + end.index + end[0].length - 1 : text.length;
    }
    const semi = text.indexOf(";", bodyEnd);
    const stop = semi < 0 ? text.length : semi;
    out.push({ name: splitName(m[1]), attrs: text.slice(start, bodyStart) + " " + text.slice(bodyEnd, stop), body: [bodyStart, bodyEnd] });
    head.lastIndex = Math.max(stop, head.lastIndex);
  }
  return out;
}

/** `text` with every function body blanked out (same length, so positions hold). */
function withoutBodies(text: string): string {
  let out = text;
  for (const f of functionDefs(text)) out = out.slice(0, f.body[0]) + " ".repeat(f.body[1] - f.body[0]) + out.slice(f.body[1]);
  return out;
}

const isDefiner = (f: FnDef) => /\bsecurity\s+definer\b/i.test(f.attrs);
/** Every value a `set search_path` clause gives, as written ("''", "'', public", "public"). */
const PATH_VALUE = String.raw`((?:'(?:[^']|'')*'|"[^"]*"|[\w$]+)(?:\s*,\s*(?:'(?:[^']|'')*'|"[^"]*"|[\w$]+))*)`;
function searchPaths(text: string): string[] {
  return [...text.matchAll(new RegExp(String.raw`\bset\s+search_path\s*(?:=|\bto\b)\s*${PATH_VALUE}`, "gi"))].map((m) => m[1].replace(/\s+/g, ""));
}
const pinsEmptyPath = (f: FnDef) => {
  const paths = searchPaths(f.attrs);
  return paths.length > 0 && paths.every((p) => p === "''");
};

/** Definer functions without `set search_path = ''` alone, or without a revoke from public plus an explicit decision for authenticated. */
function definerProblems(text: string): string[] {
  const problems: string[] = [];
  for (const f of functionDefs(text).filter(isDefiner)) {
    const n = label(f.name);
    if (!pinsEmptyPath(f)) problems.push(`${n}: security definer without set search_path = '' (exactly)`);
    const name = namePattern(f.name);
    const revokes = [...text.matchAll(new RegExp(String.raw`revoke\s+(?:all(?:\s+privileges)?|execute)\s+on\s+(?:function|procedure|routine)\s+${name}\s*\([^;]*?\bfrom\s+([^;]*)`, "gi"))].map((m) => m[1]);
    const fromPublic = revokes.some((r) => /\bpublic\b/i.test(r));
    const decided =
      revokes.some((r) => /\bauthenticated\b/i.test(r)) ||
      new RegExp(String.raw`grant\s+(?:all(?:\s+privileges)?|execute)\s+on\s+(?:function|procedure|routine)\s+${name}\s*\([^;]*\bto\s+[^;]*\b(?:authenticated|service_role)\b`, "i").test(text);
    if (!fromPublic || !decided) problems.push(`${n}: security definer without revoke from public and an explicit grant or revoke for authenticated`);
  }
  // A function made definer, or given another path, after its creation escapes the checks above.
  // Read outside function bodies only: a body may mention such a statement in a string.
  for (const m of withoutBodies(text).matchAll(new RegExp(String.raw`alter\s+(?:function|procedure|routine)\s+${QNAME}\s*(?:\([^)]*\))?([^;]*)`, "gi"))) {
    const n = label(splitName(m[1]));
    if (/\bsecurity\s+definer\b/i.test(m[2])) problems.push(`${n}: alter … security definer (declare it in create function, where it is checked)`);
    if (searchPaths(m[2]).some((p) => p !== "''") || /\breset\s+(?:search_path|all)\b/i.test(m[2]) || /\bset\s+search_path\s+from\s+current\b/i.test(m[2])) {
      problems.push(`${n}: alter … search_path other than ''`);
    }
  }
  return problems;
}

/** Views and materialized views that are neither security_invoker = true nor on the owner-rights allow-list (schema public only). */
function viewProblems(text: string, allow: Record<string, unknown> = OWNER_RIGHTS_VIEWS): string[] {
  const problems: string[] = [];
  const allowed = (n: { schema: string | null; name: string }) => (n.schema === null || n.schema === "public") && Object.hasOwn(allow, n.name);
  const head = new RegExp(String.raw`create\s+(?:or\s+replace\s+)?((?:(?:temp|temporary|recursive|materialized)\s+)*)view\s+(?:if\s+not\s+exists\s+)?${QNAME}`, "gi");
  for (const m of text.matchAll(head)) {
    const n = splitName(m[2]);
    // The text between the name and the query's `as` (column list, using, with (…), tablespace).
    let i = m.index + m[0].length;
    let depth = 0;
    for (; i < text.length; i++) {
      const c = text[i];
      if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (depth === 0 && /\bas\b/i.test(text.slice(i, i + 3)) && /\W/.test(text[i - 1] ?? " ")) break;
    }
    const prefix = text.slice(m.index + m[0].length, i);
    const options = /\bwith\s*\(([^)]*)\)/i.exec(prefix)?.[1] ?? "";
    const invoker = !/materialized/i.test(m[1]) && /security_invoker\s*(?:=\s*'?(?:true|on|yes|y|t|1)'?(?![\w'])|(?=\s*(?:,|$)))/i.test(options);
    if (!invoker && !allowed(n)) problems.push(`${label(n)}: owner-rights ${/materialized/i.test(m[1]) ? "materialized view" : "view"} not on the allow-list`);
  }
  for (const m of text.matchAll(new RegExp(String.raw`alter\s+(materialized\s+)?view\s+(?:if\s+exists\s+)?${QNAME}\s+(set|reset)\s*\(([^)]*)\)`, "gi"))) {
    const n = splitName(m[2]);
    const off = m[3].toLowerCase() === "reset" ? /security_invoker/i.test(m[4]) : /security_invoker\s*=\s*'?(?:false|off|no|n|f|0)'?(?![\w'])/i.test(m[4]);
    if (off && !allowed(n)) problems.push(`${label(n)}: alter view turns security_invoker off`);
  }
  return problems;
}

describe("functions and views: the scanner itself (non-vacuity)", () => {
  it("flags a definer without an empty search_path, with search_path = public or '', public, or without revokes", () => {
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
      create function public.zz_two() returns int language sql security definer set search_path = '', public as $$ select 1 $$;
      revoke all on function public.zz_two() from public, anon, authenticated;
    `;
    expect(definerProblems(leak)).toEqual([
      "zz_leak: security definer without set search_path = '' (exactly)",
      "zz_leak: security definer without revoke from public and an explicit grant or revoke for authenticated",
      "zz_public: security definer without set search_path = '' (exactly)",
      "zz_norevoke: security definer without revoke from public and an explicit grant or revoke for authenticated",
      "zz_two: security definer without set search_path = '' (exactly)",
    ]);
  });

  it("flags the forms review I4 found unflagged: single-quoted and atomic bodies, procedures, other schemas, quoted names, alter function", () => {
    const forms = `
      create function public.zz_quoted() returns int language sql security definer as 'select 1';
      grant execute on function public.zz_quoted() to authenticated;
      create function public.zz_quoted_ok() returns int language sql security definer set search_path = '' as 'select ''a''; select 2';
      revoke all on function public.zz_quoted_ok() from public, anon, authenticated;
      create function public.zz_atomic() returns int language sql security definer
      begin atomic select 1; end;
      grant execute on function public.zz_atomic() to authenticated;
      create procedure public.zz_proc() language plpgsql security definer as $$ begin null; end; $$;
      create or replace function private.zz_other() returns int language sql security definer as $$ select 1 $$;
      create function "public"."ZZ_Quoted_Name"() returns int language sql security definer as $$ select 1 $$;
      create function public.zz_altered() returns int language sql set search_path = '' as $$ select 1 $$;
      alter function public.zz_altered() security definer;
      alter function public.zz_altered() set search_path = public;
      alter function public.zz_reset() reset search_path;
      alter function public.zz_fine() set search_path = '';
      alter function public.zz_current() set search_path from current;
      create function public.zz_body() returns void language plpgsql set search_path = '' as $$ begin execute 'alter function public.zz_x() security definer'; end; $$;
    `;
    expect(definerProblems(forms)).toEqual([
      "zz_quoted: security definer without set search_path = '' (exactly)",
      "zz_quoted: security definer without revoke from public and an explicit grant or revoke for authenticated",
      "zz_atomic: security definer without set search_path = '' (exactly)",
      "zz_atomic: security definer without revoke from public and an explicit grant or revoke for authenticated",
      "zz_proc: security definer without set search_path = '' (exactly)",
      "zz_proc: security definer without revoke from public and an explicit grant or revoke for authenticated",
      "private.zz_other: security definer without set search_path = '' (exactly)",
      "private.zz_other: security definer without revoke from public and an explicit grant or revoke for authenticated",
      "zz_quoted_name: security definer without set search_path = '' (exactly)",
      "zz_quoted_name: security definer without revoke from public and an explicit grant or revoke for authenticated",
      "zz_altered: alter … security definer (declare it in create function, where it is checked)",
      "zz_altered: alter … search_path other than ''",
      "zz_reset: alter … search_path other than ''",
      "zz_current: alter … search_path other than ''",
    ]);
  });

  it("flags an owner-rights view that is not allow-listed, in any form", () => {
    const views = `
      create view public.zz_owner as select 1;
      create or replace view public.zz_barrier with (security_barrier = true) as select 1;
      create view public.zz_invoker with (security_invoker = true) as select 1;
      create view public.zz_cols (a, b) as select 1, 2;
      create view public.zz_cols_ok (a, b) with (security_invoker = true) as select 1, 2;
      create view public.zz_false with (security_invoker = false) as select 1;
      create materialized view public.zz_mat as select 1;
      create view private.zz_other as select 1;
      create view private.load_list as select 1;
      alter view public.zz_invoker set (security_invoker = false);
      alter view public.zz_cols_ok reset (security_invoker);
      alter view public.zz_invoker set (security_barrier = true);
      create view public.zz_no with (security_invoker = true) as select 1;
      alter view public.zz_no set (security_invoker = no);
      create view public.zz_f with (security_invoker = 'true') as select 1;
      alter view public.zz_f set (security_invoker = f);
      create view public.load_list with (security_invoker = false, security_barrier = true) as select 1;
      alter view public.load_list set (security_invoker = false);
    `;
    expect(viewProblems(views)).toEqual([
      "zz_owner: owner-rights view not on the allow-list",
      "zz_barrier: owner-rights view not on the allow-list",
      "zz_cols: owner-rights view not on the allow-list",
      "zz_false: owner-rights view not on the allow-list",
      "zz_mat: owner-rights materialized view not on the allow-list",
      "private.zz_other: owner-rights view not on the allow-list",
      "private.load_list: owner-rights view not on the allow-list",
      "zz_invoker: alter view turns security_invoker off",
      "zz_cols_ok: alter view turns security_invoker off",
      "zz_no: alter view turns security_invoker off",
      "zz_f: alter view turns security_invoker off",
    ]);
  });
});

it("finds the definer functions and views of the migrations", () => {
  expect(functionDefs(sql).filter(isDefiner).length).toBeGreaterThan(20);
  expect(functionDefs(sql).some((f) => f.name.name === "verified_uid" && isDefiner(f))).toBe(true);
});

it("pins search_path = '' and states execute rights on every security definer function", () => {
  const problems = files.flatMap((f) => definerProblems(stripComments(raw.get(f)!)).map((p) => `${f}: ${p}`));
  expect(problems).toEqual([]);
});

it("makes every view security_invoker, or lists it as an owner-rights view with a reason and a qa-rls case", () => {
  expect(viewProblems(sql)).toEqual([]);
  const cases = readFileSync("scripts/qa-rls.cases.mjs", "utf8");
  for (const [view, { reason, qaCase }] of Object.entries(OWNER_RIGHTS_VIEWS as Record<string, { reason: string; qaCase: string }>)) {
    expect(reason.length, view).toBeGreaterThan(20);
    expect(sql, `${view} is not created by any migration: drop it from the allow-list`).toMatch(new RegExp(String.raw`create\s+(?:or\s+replace\s+)?view\s+(?:public\.)?${view}\b`, "i"));
    expect(cases, `${view}: the named qa case ${qaCase} must exist`).toMatch(new RegExp(String.raw`async function ${qaCase}\s*\(`));
    const body = cases.slice(cases.indexOf(`async function ${qaCase}(`));
    expect(body.slice(0, body.indexOf("\n}\n")), `${qaCase} must read ${view}`).toContain(view);
  }
});
