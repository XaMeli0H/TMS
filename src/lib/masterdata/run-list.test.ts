import { createClient } from "@/lib/supabase/server";
import { readListRecord, runList, tabCounts } from "./run-list";
import type { ListPlan, ListSpec } from "./list";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

// The generic list layer builds queries from a table name chosen at run time,
// so the room scanner (src/lib/qa/room-scope.test.ts) cannot see its filters:
// these tests are the proof that every query it sends is bound to the room.

type Call = [method: string, ...args: unknown[]];
type Result = { data?: unknown[] | null; error?: { code?: string; message: string } | null; count?: number | null; status?: number };

/** A query builder that records every call of every query and answers through `answer`. */
function recordingClient(answer: (calls: Call[]) => Result) {
  const queries: Call[][] = [];
  const client = {
    from(table: string) {
      const calls: Call[] = [["from", table]];
      queries.push(calls);
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "overlaps", "is", "not", "or", "order", "range", "gte", "lt"]) {
        b[m] = (...args: unknown[]) => {
          calls.push([m, ...args]);
          return b;
        };
      }
      b.then = (ok: (r: Result) => unknown, bad: (e: unknown) => unknown) =>
        Promise.resolve({ data: null, error: null, count: null, ...answer(calls) }).then(ok, bad);
      return b;
    },
  };
  vi.mocked(createClient).mockResolvedValue(client as never);
  return queries;
}

const ORG = "00000000-0000-4000-8000-00000000000a";
const PLAN: ListPlan = {
  source: "things",
  select: "id, name",
  archived: false,
  eq: [["status", "active"]],
  in: [],
  overlaps: [],
  isNull: [],
  or: null,
  anyOf: [],
  range: [],
  order: [
    { column: "name", ascending: true },
    { column: "id", ascending: true },
  ],
};
const SPEC: ListSpec = {
  source: "things",
  select: "id",
  tabs: { active: { label: "Active", archived: false, eq: { status: "active" } }, archived: { label: "Archived", archived: true } },
  defaultTab: "active",
  search: [],
  sort: { name: "name" },
  defaultSort: { key: "name", dir: "asc" },
  filters: {},
};
const isPage = (calls: Call[]) => calls.some((c) => c[0] === "range");
const rangeOf = (calls: Call[]) => calls.find((c) => c[0] === "range")!.slice(1);
const roomBound = (calls: Call[]) => calls.some((c) => c[0] === "eq" && c[1] === "organization_id" && c[2] === ORG);

describe("runList and tabCounts are bound to the active room (R1)", () => {
  it("every page, count and export query filters organization_id", async () => {
    const queries = recordingClient((calls) => (isPage(calls) ? { data: [{ id: "a" }], count: 1 } : { count: 1 }));
    await runList(ORG, PLAN, { page: 1 });
    await runList(ORG, PLAN, "all");
    await tabCounts(ORG, SPEC);
    expect(queries.length).toBeGreaterThanOrEqual(5);
    for (const q of queries) expect(roomBound(q), JSON.stringify(q)).toBe(true);
  });
});

/**
 * PostgREST's paging as measured on the local stack (qa-rls pins it): an offset
 * past the total is 416 PGRST103 without a count; an offset equal to the total
 * is an empty page with the count; head counts answer the count.
 */
function postgrest(totalAt: () => number) {
  return (calls: Call[]): Result => {
    const total = totalAt();
    if (!isPage(calls)) return { count: total };
    const [from, to] = rangeOf(calls) as number[];
    if (from > total) return { error: { code: "PGRST103", message: "Requested range not satisfiable" }, status: 416 };
    const n = Math.max(0, Math.min(to, total - 1) - from + 1);
    return { data: Array.from({ length: n }, (_, i) => ({ id: `r${from + i}` })), count: total };
  };
}

describe("an overlaps filter (the board's tags) is applied to every query", () => {
  it("rows, count and export queries call .overlaps and stay room-bound", async () => {
    const queries = recordingClient((calls) => (isPage(calls) ? { data: [{ id: "a" }], count: 1 } : { count: 1 }));
    const plan: ListPlan = { ...PLAN, overlaps: [["tag_ids", ["t1", "t2"]]] };
    await runList(ORG, plan, { page: 1 });
    await runList(ORG, plan, "all");
    expect(queries.length).toBeGreaterThanOrEqual(3);
    for (const q of queries) {
      expect(roomBound(q), JSON.stringify(q)).toBe(true);
      expect(q).toContainEqual(["overlaps", "tag_ids", ["t1", "t2"]]);
    }
  });
});

// ── Phase 2 Task 2: date ranges and "in" tabs are room-bound too ──
describe("date ranges and in-tabs stay bound to the active room (Phase 2)", () => {
  const RANGED: ListPlan = {
    ...PLAN,
    in: [["status", ["assigned", "loaded"]]],
    range: [
      ["first_pickup_at", { gte: "2026-11-16T06:00:00.000Z", lt: "2026-11-23T06:00:00.000Z" }],
      ["last_delivery_at", { lt: "2026-12-01T06:00:00.000Z" }],
    ],
  };
  const IN_SPEC: ListSpec = {
    ...SPEC,
    tabs: {
      active: { label: "Active", archived: false, in: { status: ["assigned", "loaded"] } },
      needs_billing: { label: "Needs billing", archived: false, eq: { status: "delivered" }, in: { billing_status: ["not_ready", "ready_to_bill"] } },
    },
    defaultTab: "active",
  };

  it("every page, count and export query of a ranged plan filters organization_id and applies gte/lt and in", async () => {
    const queries = recordingClient((calls) => (isPage(calls) ? { data: [{ id: "a" }], count: 1 } : { count: 1 }));
    await runList(ORG, RANGED, { page: 1 });
    await runList(ORG, RANGED, "all");
    expect(queries.length).toBeGreaterThanOrEqual(3);
    for (const q of queries) {
      expect(roomBound(q), JSON.stringify(q)).toBe(true);
      expect(q).toContainEqual(["gte", "first_pickup_at", "2026-11-16T06:00:00.000Z"]);
      expect(q).toContainEqual(["lt", "first_pickup_at", "2026-11-23T06:00:00.000Z"]);
      expect(q).toContainEqual(["lt", "last_delivery_at", "2026-12-01T06:00:00.000Z"]);
      expect(q.filter((c) => c[0] === "gte")).toHaveLength(1); // no side the plan left open
      expect(q).toContainEqual(["in", "status", ["assigned", "loaded"]]);
    }
  });

  it("a past-the-end re-query keeps the room, the range and the in-list", async () => {
    const queries = recordingClient(postgrest(() => 120));
    await runList(ORG, RANGED, { page: 7 });
    expect(queries.length).toBeGreaterThanOrEqual(3);
    for (const q of queries) {
      expect(roomBound(q)).toBe(true);
      expect(q).toContainEqual(["gte", "first_pickup_at", "2026-11-16T06:00:00.000Z"]);
      expect(q).toContainEqual(["in", "status", ["assigned", "loaded"]]);
    }
  });

  it("tab counts apply each tab's in-lists, bound to the room", async () => {
    const queries = recordingClient(() => ({ count: 3 }));
    expect(await tabCounts(ORG, IN_SPEC)).toEqual({ active: 3, needs_billing: 3 });
    expect(queries).toHaveLength(2);
    for (const q of queries) expect(roomBound(q), JSON.stringify(q)).toBe(true);
    expect(queries[0]).toContainEqual(["in", "status", ["assigned", "loaded"]]);
    expect(queries[1]).toContainEqual(["in", "billing_status", ["not_ready", "ready_to_bill"]]);
    expect(queries[1]).toContainEqual(["eq", "status", "delivered"]);
  });

  it("master-data plans without ranges or in-tabs send no gte, lt or in", async () => {
    const queries = recordingClient((calls) => (isPage(calls) ? { data: [], count: 0 } : { count: 0 }));
    await runList(ORG, PLAN, { page: 1 });
    await tabCounts(ORG, SPEC);
    for (const q of queries) expect(q.filter((c) => ["gte", "lt", "in"].includes(c[0]))).toEqual([]);
  });
});

describe("a page past the end (R2, fix round 2)", () => {
  it("offset past the total (PGRST103): shows the last page", async () => {
    const queries = recordingClient(postgrest(() => 120));
    const r = await runList(ORG, PLAN, { page: 7 });
    expect([r.total, r.page, r.rows.length]).toEqual([120, 3, 20]);
    expect(queries.filter(isPage).map(rangeOf)).toEqual([
      [300, 349],
      [100, 149],
    ]);
    const last = queries.filter(isPage)[1];
    expect(last.filter((c) => c[0] === "order").map((c) => c[1])).toEqual(["name", "id"]);
    for (const q of queries) expect(roomBound(q)).toBe(true);
  });

  it("offset equal to the total (206, no rows, count): shows the last page — the only row of page 3 was archived", async () => {
    const queries = recordingClient(postgrest(() => 100));
    const r = await runList(ORG, PLAN, { page: 3 });
    expect([r.total, r.page, r.rows.length]).toEqual([100, 2, 50]);
    expect(queries.filter(isPage).map(rangeOf)).toEqual([
      [100, 149],
      [50, 99],
    ]);
  });

  it("page 1 of an empty list stays page 1 without a re-query", async () => {
    const queries = recordingClient(postgrest(() => 0));
    expect(await runList(ORG, PLAN, { page: 1 })).toEqual({ rows: [], total: 0, page: 1 });
    expect(queries.filter(isPage)).toHaveLength(1);
  });

  it("an empty list past the end is page 1 with no rows", async () => {
    recordingClient(postgrest(() => 0));
    expect(await runList(ORG, PLAN, { page: 4 })).toEqual({ rows: [], total: 0, page: 1 });
  });

  it("rows vanishing between the count and the re-query give an empty page 1, not an error", async () => {
    let total = 120;
    const answer = postgrest(() => total);
    recordingClient((calls) => {
      const r = answer(calls);
      if (!isPage(calls)) total = 40; // the count saw 120; the re-query of page 3 meets 40
      return r;
    });
    expect(await runList(ORG, PLAN, { page: 7 })).toEqual({ rows: [], total: 0, page: 1 });
  });

  it("any other error still fails", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    recordingClient(() => ({ error: { code: "42501", message: "permission denied" } }));
    await expect(runList(ORG, PLAN, { page: 1 })).rejects.toThrow();
    spy.mockRestore();
  });
});

// Group 2, point 17: the moved note reads the one record by id, in the active room.
describe("readListRecord", () => {
  it("reads one row by id, bound to the room; null when none", async () => {
    const queries = recordingClient((calls) => (calls.some((c) => c[0] === "eq" && c[1] === "id" && c[2] === "a") ? { data: [{ id: "a" }] } : { data: [] }));
    expect(await readListRecord(ORG, SPEC, "a")).toEqual({ id: "a" });
    expect(await readListRecord(ORG, SPEC, "b")).toBeNull();
    for (const q of queries) expect(roomBound(q), JSON.stringify(q)).toBe(true);
    expect(queries[0]).toContainEqual(["select", "id", undefined]);
  });
});
