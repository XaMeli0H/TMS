// Test double for the service client used by the sync tests: an in-memory
// table store that evaluates the filters the sync code uses (eq, neq, in, is,
// not … is null, order, range, limit, single, maybeSingle) and records every
// query chain and every rpc call, so a test can assert both what was read and
// that each read carried the room filter. Never imported by app code.

import type { SupabaseClient } from "@supabase/supabase-js";

export type Op = { name: string; args: unknown[] };
export type RecordedQuery = { table: string; ops: Op[] };
export type RpcCall = { fn: string; args: Record<string, unknown> };
export type Answer = { data: unknown; error: { code?: string; message: string } | null };
type Row = Record<string, unknown>;

export interface FakeAdmin {
  client: SupabaseClient;
  queries: RecordedQuery[];
  rpcs: RpcCall[];
  /** Calls of `fn`, in order. */
  calls(fn: string): Record<string, unknown>[];
}

function cmp(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1; // nulls last
  if (b === null || b === undefined) return -1;
  return String(a) < String(b) ? -1 : 1;
}

/** Applies the recorded chain to `rows` the way PostgREST would. */
function evaluate(rows: Row[], ops: Op[]): Answer {
  let out = [...rows];
  const orders: { col: string; asc: boolean }[] = [];
  let range: [number, number] | null = null;
  let single: "single" | "maybeSingle" | null = null;
  for (const { name, args } of ops) {
    const [col, v, w] = args as [string, unknown, unknown];
    switch (name) {
      case "eq":
        out = out.filter((r) => r[col] === v);
        break;
      case "neq":
        out = out.filter((r) => r[col] !== v);
        break;
      case "in":
        out = out.filter((r) => (v as unknown[]).includes(r[col]));
        break;
      case "gte":
        out = out.filter((r) => r[col] !== null && r[col] !== undefined && cmp(r[col], v) >= 0);
        break;
      case "lt":
        out = out.filter((r) => r[col] !== null && r[col] !== undefined && cmp(r[col], v) < 0);
        break;
      case "lte":
        out = out.filter((r) => r[col] !== null && r[col] !== undefined && cmp(r[col], v) <= 0);
        break;
      case "is":
        out = out.filter((r) => (r[col] ?? null) === v);
        break;
      case "not":
        if (v !== "is" || w !== null) throw new Error(`fake: unsupported not(${String(v)})`);
        out = out.filter((r) => (r[col] ?? null) !== null);
        break;
      case "order":
        orders.push({ col, asc: (v as { ascending?: boolean } | undefined)?.ascending !== false });
        break;
      case "range":
        range = [args[0] as number, args[1] as number];
        break;
      case "limit":
        range = [0, (args[0] as number) - 1];
        break;
      case "single":
      case "maybeSingle":
        single = name;
        break;
      case "select":
      case "delete":
      case "update":
      case "insert":
        break;
      default:
        throw new Error(`fake: unsupported .${name}()`);
    }
  }
  if (orders.length) {
    out.sort((a, b) => {
      for (const o of orders) {
        const c = cmp(a[o.col], b[o.col]);
        if (c !== 0) return o.asc ? c : -c;
      }
      return 0;
    });
  }
  if (range) out = out.slice(range[0], range[1] + 1);
  if (single) {
    if (out.length > 1) return { data: null, error: { code: "PGRST116", message: "more than one row" } };
    if (out.length === 0) return single === "single" ? { data: null, error: { code: "PGRST116", message: "no rows" } } : { data: null, error: null };
    return { data: out[0], error: null };
  }
  return { data: out, error: null };
}

/** A thenable chain: every method call is recorded; awaiting it runs `run`. */
function chain(ops: Op[], run: () => Promise<Answer>): unknown {
  const proxy: unknown = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "then") return (ok: (a: Answer) => unknown, bad: (e: unknown) => unknown) => run().then(ok, bad);
        if (typeof prop !== "string") return undefined;
        return (...args: unknown[]) => {
          ops.push({ name: prop, args });
          return proxy;
        };
      },
    },
  );
  return proxy;
}

/**
 * `tables` holds the rows of every table the code may read (rows of other
 * rooms included, so a missing room filter shows up in the data too). `rpc`
 * answers function calls; it may throw to simulate a failing client.
 * Writes through `.from()` are refused: the sync writes only through functions,
 * except `.update()` on a table listed in `updatable`, and `.delete()` on a table the test lists in `deletable` (the trailer step
 * drops contradicted points): it removes the rows the filters select and
 * answers with them, as PostgREST does after `.select()`.
 */
export function fakeAdmin(opts: {
  tables?: Record<string, Row[]>;
  deletable?: string[];
  /** Tables whose delete answers with an error (the rows stay). */
  deleteError?: string[];
  /** Tables `.update()` may write: the patch lands on the rows the filters select, which are the answer. */
  updatable?: string[];
  /** Tables `.insert()` may write: the row is added and is the answer. */
  insertable?: string[];
  rpc?: (fn: string, args: Record<string, unknown>) => Answer | Promise<Answer>;
}): FakeAdmin {
  const queries: RecordedQuery[] = [];
  const rpcs: RpcCall[] = [];
  const client = {
    from(table: string) {
      const q: RecordedQuery = { table, ops: [] };
      queries.push(q);
      return chain(q.ops, async () => {
        const write = q.ops.find((o) => ["insert", "update", "upsert", "delete"].includes(o.name));
        if (write?.name === "update" && opts.updatable?.includes(table)) {
          const rows = opts.tables?.[table] ?? [];
          const hit = evaluate(rows, q.ops.filter((o) => o.name !== "update")).data as Row[];
          for (const r of hit) Object.assign(r, write.args[0] as Row);
          return { data: hit, error: null };
        }
        if (write?.name === "insert" && opts.insertable?.includes(table)) {
          const row = { ...(write.args[0] as Row) };
          (opts.tables![table] ??= []).push(row);
          return { data: q.ops.some((o) => o.name === "single" || o.name === "maybeSingle") ? row : [row], error: null };
        }
        if (write && !(write.name === "delete" && opts.deletable?.includes(table))) throw new Error(`fake: the sync must not ${write.name} ${table}`);
        const rows = opts.tables?.[table];
        if (!rows) throw new Error(`fake: unexpected read of ${table}`);
        if (write && opts.deleteError?.includes(table)) return { data: null, error: { code: "XX000", message: `fake: delete of ${table} failed` } };
        if (write) {
          const gone = evaluate(rows, q.ops);
          const goneRows = gone.data as Row[];
          for (const r of goneRows) rows.splice(rows.indexOf(r), 1);
          return gone;
        }
        return evaluate(rows, q.ops);
      });
    },
    rpc(fn: string, args: Record<string, unknown> = {}) {
      const call = { fn, args };
      rpcs.push(call);
      const ops: Op[] = [];
      return chain(ops, async () => {
        if (!opts.rpc) throw new Error(`fake: unexpected rpc ${fn}`);
        return opts.rpc(fn, args);
      });
    },
  };
  return {
    client: client as unknown as SupabaseClient,
    queries,
    rpcs,
    calls: (fn) => rpcs.filter((c) => c.fn === fn).map((c) => c.args),
  };
}

/** True when the chain filters `organization_id` by exactly `org`. */
export function boundTo(q: RecordedQuery, org: string): boolean {
  return q.ops.some((o) => o.name === "eq" && o.args[0] === "organization_id" && o.args[1] === org);
}
