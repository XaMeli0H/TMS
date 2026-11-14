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
