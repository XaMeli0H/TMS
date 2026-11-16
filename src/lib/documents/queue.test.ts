// The Unconfirmed uploads queue's reads: the session's room only, pending and
// live, newest first with id as the tie-break, a page at a time, then the
// loads of that page (same room).
const ROOM = "11111111-1111-4111-8111-111111111111";
const LOAD = "55555555-5555-4555-8555-555555555555";
const calls: { table: string; method: string; args: unknown[] }[] = [];
let docResults: { data: unknown[] | null; count: number | null; error?: { code: string; message: string } }[] = [];
let loadRows: unknown[] = [];

function builder(table: string) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "in", "order", "limit", "range"]) {
    b[m] = (...args: unknown[]) => {
      calls.push({ table, method: m, args });
      return b;
    };
  }
  b.then = (ok: (r: unknown) => unknown) => {
    const r = table === "load_document_list" ? { error: null, ...(docResults.shift() ?? { data: [], count: 0 }) } : { data: loadRows, error: null };
    return Promise.resolve(r).then(ok);
  };
  return b;
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (t: string) => builder(t) }) }));

import { getPendingDocuments, QUEUE_PAGE_SIZE, queuePageParam } from "./queue";

const doc = (id: string, load = LOAD) => ({ id, load_id: load, organization_id: ROOM, review_status: "pending" });

beforeEach(() => {
  calls.length = 0;
  docResults = [];
  loadRows = [];
});

describe("getPendingDocuments", () => {
  it("reads the room's pending live documents newest first, one page, and their loads in the same room", async () => {
    docResults = [{ data: [doc("d1"), doc("d2")], count: 2 }];
    loadRows = [{ id: LOAD, load_number: "L-1", status: "delivered", billing_status: "not_ready" }];
    const r = await getPendingDocuments(ROOM, 1);
    const d = calls.filter((c) => c.table === "load_document_list");
    expect(d.filter((c) => c.method === "eq").map((c) => c.args)).toEqual([["organization_id", ROOM], ["review_status", "pending"]]);
    expect(d.filter((c) => c.method === "is").map((c) => c.args)).toEqual([["archived_at", null], ["load_archived_at", null]]);
    expect(d.filter((c) => c.method === "order").map((c) => c.args)).toEqual([["created_at", { ascending: false }], ["id", { ascending: false }]]);
    expect(d.find((c) => c.method === "range")?.args).toEqual([0, QUEUE_PAGE_SIZE - 1]);
    const l = calls.filter((c) => c.table === "load_list");
    expect(l.filter((c) => c.method === "eq").map((c) => c.args)).toEqual([["organization_id", ROOM]]);
    expect(l.find((c) => c.method === "in")?.args).toEqual(["id", [LOAD]]);
    expect(r.rows.map((x) => x.load?.load_number)).toEqual(["L-1", "L-1"]);
    expect(r).toMatchObject({ total: 2, page: 1, pageCount: 1 });
  });

  it("documents of archived loads are left out by the read itself, so the count and pages agree (review ruling 3)", async () => {
    docResults = [{ data: [], count: 0 }];
    const r = await getPendingDocuments(ROOM, 1);
    expect(calls.filter((c) => c.table === "load_document_list" && c.method === "is").map((c) => c.args)).toContainEqual(["load_archived_at", null]);
    expect(r.total).toBe(0);
  });

  it("a load archived between the two reads leaves its row without a load", async () => {
    docResults = [{ data: [doc("d1", "66666666-6666-4666-8666-666666666666")], count: 1 }];
    const r = await getPendingDocuments(ROOM, 1);
    expect(r.rows[0].load).toBeNull();
  });

  it("an empty queue reads no loads", async () => {
    const r = await getPendingDocuments(ROOM, 1);
    expect(r).toEqual({ rows: [], total: 0, page: 1, pageCount: 1 });
    expect(calls.some((c) => c.table === "load_list")).toBe(false);
  });

  it("a page past the end reads the last page", async () => {
    docResults = [{ data: [], count: 60 }, { data: [doc("d1")], count: 60 }, { data: [doc("d51")], count: 60 }];
    const r = await getPendingDocuments(ROOM, 9);
    const ranges = calls.filter((c) => c.method === "range").map((c) => c.args);
    expect(ranges).toEqual([[400, 449], [0, 49], [50, 99]]);
    expect(r.page).toBe(2);
  });

  it("an offset PostgREST refuses (416, PGRST103) reads the last page instead of failing (QA MON-1)", async () => {
    docResults = [
      { data: null, count: null, error: { code: "PGRST103", message: "Requested range not satisfiable" } },
      { data: [doc("d1")], count: 60 },
      { data: [doc("d51")], count: 60 },
    ];
    const r = await getPendingDocuments(ROOM, 99);
    expect(r).toMatchObject({ page: 2, total: 60, pageCount: 2 });
    expect(r.rows.map((x) => x.id)).toEqual(["d51"]);
  });
});

describe("queuePageParam", () => {
  it("is a whole number from 1", () => {
    expect([undefined, "", "0", "-2", "x", "1.5", "2", ["3", "4"], "9999999"].map(queuePageParam)).toEqual([1, 1, 1, 1, 1, 1, 2, 3, 1]);
  });
});
