// Records in use (undo, FL-11): which tables name a truck or a trailer, and how
// each is read (the room, the ids, only the open ones, in pages with an order).
const ROOM = "11111111-1111-4111-8111-111111111111";

type Call = { method: string; args: unknown[] };
const chains: { table: string; calls: Call[] }[] = [];
let rows: Record<string, Record<string, unknown>[]> = {};

function builder(table: string) {
  const calls: Call[] = [];
  chains.push({ table, calls });
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "is", "order", "range"])
    b[m] = (...args: unknown[]) => {
      calls.push({ method: m, args });
      return b;
    };
  b.then = (ok: (r: unknown) => unknown) => Promise.resolve({ data: rows[table] ?? [], error: null }).then(ok);
  return b;
}

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => builder(t) }) }));

import { readRecordsInUse } from "./imports";

beforeEach(() => {
  chains.length = 0;
  rows = {};
});

describe("readRecordsInUse", () => {
  it("a truck is in use when an open hook names it; the hook is read in the room, open only, in pages by id", async () => {
    rows = { truck_trailer_hooks: [{ id: "h1", truck_id: "T1" }] };
    const used = await readRecordsInUse(ROOM, "trucks", ["T1", "T2"]);
    expect([...used]).toEqual(["T1"]);
    const hook = chains.find((c) => c.table === "truck_trailer_hooks")!;
    expect(hook.calls).toEqual([
      { method: "select", args: ["id, truck_id"] },
      { method: "eq", args: ["organization_id", ROOM] },
      { method: "in", args: ["truck_id", ["T1", "T2"]] },
      { method: "is", args: ["ended_at", null] },
      { method: "order", args: ["id"] },
      { method: "range", args: [0, 999] },
    ]);
  });

  it("a trailer is in use when an open hook names it", async () => {
    rows = { truck_trailer_hooks: [{ id: "h1", trailer_id: "R1" }] };
    const used = await readRecordsInUse(ROOM, "trailers", ["R1", "R2"]);
    expect([...used]).toEqual(["R1"]);
    const hook = chains.find((c) => c.table === "truck_trailer_hooks")!;
    expect(hook.calls).toContainEqual({ method: "in", args: ["trailer_id", ["R1", "R2"]] });
    expect(hook.calls).toContainEqual({ method: "is", args: ["ended_at", null] });
  });

  it("a driver's use does not read hooks", async () => {
    await readRecordsInUse(ROOM, "drivers", ["D1"]);
    expect(chains.map((c) => c.table)).not.toContain("truck_trailer_hooks");
  });
});
