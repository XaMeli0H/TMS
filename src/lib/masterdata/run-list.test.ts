import { createClient } from "@/lib/supabase/server";
import { runList, tabCounts } from "./run-list";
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
      for (const m of ["select", "eq", "in", "is", "not", "or", "order", "range"]) {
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
  isNull: [],
  or: null,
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

describe("a page past the end (R2)", () => {
  it("shows the last page instead of failing on PGRST103", async () => {
    const queries = recordingClient((calls) => {
      if (!isPage(calls)) return { count: 120 };
      const [from] = rangeOf(calls) as number[];
      return from >= 120 ? { error: { code: "PGRST103", message: "Requested range not satisfiable" }, status: 416 } : { data: [{ id: "x" }], count: 120 };
    });
    expect(await runList(ORG, PLAN, { page: 7 })).toEqual({ rows: [{ id: "x" }], total: 120, page: 3 });
    const pages = queries.filter(isPage).map(rangeOf);
    expect(pages).toEqual([
      [300, 349],
      [100, 149],
    ]);
    const last = queries.filter(isPage)[1];
    expect(last.filter((c) => c[0] === "order").map((c) => c[1])).toEqual(["name", "id"]);
    for (const q of queries) expect(roomBound(q)).toBe(true);
  });

  it("an empty list past the end is page 1 with no rows", async () => {
    recordingClient((calls) => (isPage(calls) ? { error: { code: "PGRST103", message: "Requested range not satisfiable" }, status: 416 } : { count: 0 }));
    expect(await runList(ORG, PLAN, { page: 4 })).toEqual({ rows: [], total: 0, page: 1 });
  });

  it("any other error still fails", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    recordingClient(() => ({ error: { code: "42501", message: "permission denied" } }));
    await expect(runList(ORG, PLAN, { page: 1 })).rejects.toThrow();
    spy.mockRestore();
  });
});
