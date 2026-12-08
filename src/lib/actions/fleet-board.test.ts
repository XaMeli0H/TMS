// The board's edit mode (Status board, Task 7): the eye and the order, behind the trucks edit guard.
const ROOM = "11111111-1111-4111-8111-111111111111";
const TRUCK = "77777777-7777-4777-8777-777777777777";

const order: string[] = [];
const upserts: { table: string; row: unknown; opts: unknown }[] = [];
const updates: { table: string; patch: Record<string, unknown>; eqs: Record<string, unknown> }[] = [];
const inserts: { table: string; row: unknown }[] = [];
let updateRows: { id: string }[][] = [];
let insertError: { code: string; message: string } | null = null;
const rpcs: { fn: string; args: unknown }[] = [];
let truckRows: { id: string }[] = [];
let rpcError: { code: string; message: string } | null = null;
const inFilters: { col: string; ids: unknown[] }[] = [];
const reads: { table: string; eqs: Record<string, unknown> }[] = [];
let readError: { code: string; message: string } | null = null;
const audit = vi.fn();
const revalidate = vi.fn();

function builder(table: string) {
  const b: Record<string, unknown> = {};
  let id: unknown = null;
  let patch: Record<string, unknown> | null = null;
  const eqs: Record<string, unknown> = {};
  let insertRow: unknown = null;
  let inIds: unknown[] | null = null;
  b.in = (col: string, ids: unknown[]) => {
    inIds = ids;
    inFilters.push({ col, ids });
    return b;
  };
  for (const m of ["select", "eq", "maybeSingle"]) {
    b[m] = (...a: unknown[]) => {
      if (m === "eq") {
        eqs[a[0] as string] = a[1];
        if (a[0] === "id") id = a[1];
      }
      return b;
    };
  }
  b.update = (p: Record<string, unknown>) => {
    patch = p;
    return b;
  };
  b.insert = (row: unknown) => {
    insertRow = row;
    order.push("insert");
    inserts.push({ table, row });
    return b;
  };
  b.upsert = (row: unknown, opts: unknown) => {
    order.push("upsert");
    upserts.push({ table, row, opts });
    return Promise.resolve({ error: null });
  };
  b.then = (ok: (r: unknown) => unknown) => {
    if (insertRow) return Promise.resolve({ data: null, error: insertError }).then(ok);
    if (patch) {
      order.push("update");
      updates.push({ table, patch, eqs });
      return Promise.resolve({ data: updateRows.shift() ?? [], error: null }).then(ok);
    }
    order.push(`read:${table}`);
    if (inIds) {
      reads.push({ table, eqs });
      if (readError) return Promise.resolve({ data: null, error: readError }).then(ok);
      return Promise.resolve({ data: truckRows.filter((r) => inIds!.includes(r.id)), error: null }).then(ok);
    }
    return Promise.resolve({ data: truckRows.find((r) => r.id === id) ?? null, error: null }).then(ok);
  };
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidate(p) }));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (...a: unknown[]) => {
    order.push(`guard:${a.join(":")}`);
    return { userId: "u1", organization: { id: ROOM } };
  },
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: unknown) => audit(e) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => builder(t),
    rpc: (fn: string, args: unknown) => {
      order.push("rpc");
      rpcs.push({ fn, args });
      return Promise.resolve({ error: rpcError });
    },
  }),
}));

import { ActionError } from "./action-error";
import { placeBoardUnit, setBoardHidden } from "./fleet-board";

beforeEach(() => {
  order.length = 0;
  upserts.length = 0;
  updates.length = 0;
  inserts.length = 0;
  updateRows = [[{ id: "L1" }]];
  insertError = null;
  rpcs.length = 0;
  inFilters.length = 0;
  reads.length = 0;
  readError = null;
  audit.mockReset();
  revalidate.mockReset();
  truckRows = [{ id: TRUCK }, { id: "88888888-8888-4888-8888-888888888888" }];
  rpcError = null;
});

describe("setBoardHidden", () => {
  it("runs the guard before any read, updates the hand choice with allowed columns only and audits it", async () => {
    await setBoardHidden(ROOM, TRUCK, true);
    expect(order[0]).toBe("guard:trucks:edit");
    expect(order.indexOf("read:trucks")).toBeLessThan(order.indexOf("update"));
    expect(upserts).toEqual([]);
    expect(updates).toEqual([{ table: "fleet_board_layout", patch: { hidden: true }, eqs: { organization_id: ROOM, truck_id: TRUCK } }]);
    expect(inserts).toEqual([]);
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "truck", entityId: TRUCK, action: "board_visibility", payload: { hidden: true } });
    expect(revalidate).toHaveBeenCalledWith("/fleet");
  });

  it("inserts the row when there is none yet (never an upsert: the column grants allow updating only hidden and position)", async () => {
    updateRows = [[]];
    await setBoardHidden(ROOM, TRUCK, null);
    expect(upserts).toEqual([]);
    expect(inserts).toEqual([{ table: "fleet_board_layout", row: { organization_id: ROOM, truck_id: TRUCK, hidden: null } }]);
  });

  it("after a lost insert race (23505) updates once more and requires one row", async () => {
    updateRows = [[], [{ id: "L1" }]];
    insertError = { code: "23505", message: "dup" };
    await setBoardHidden(ROOM, TRUCK, false);
    expect(updates).toHaveLength(2);
    updateRows = [[], []];
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(setBoardHidden(ROOM, TRUCK, false)).rejects.toMatchObject({ code: "save_failed" });
    insertError = { code: "XX000", message: "x" };
    updateRows = [[]];
    await expect(setBoardHidden(ROOM, TRUCK, false)).rejects.toMatchObject({ code: "save_failed" });
  });

  it("refuses a truck of another room with not_found and no write", async () => {
    truckRows = [];
    await expect(setBoardHidden(ROOM, TRUCK, true)).rejects.toMatchObject({ code: "not_found" });
    expect(updates).toEqual([]);
    expect(inserts).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses crafted input", async () => {
    await expect(setBoardHidden(ROOM, "nope", true)).rejects.toBeInstanceOf(ActionError);
    await expect(setBoardHidden(ROOM, TRUCK, "yes" as unknown as boolean)).rejects.toMatchObject({ code: "invalid_input" });
    expect(updates).toEqual([]);
  });
});

describe("placeBoardUnit", () => {
  const TARGET = "88888888-8888-4888-8888-888888888888";

  it("runs the guard first, calls the locked placement function, audits once and revalidates", async () => {
    await placeBoardUnit(ROOM, TRUCK, TARGET, true);
    expect(order[0]).toBe("guard:trucks:edit");
    expect(rpcs).toEqual([{ fn: "place_fleet_board_unit", args: { p_truck: TRUCK, p_target: TARGET, p_after: true } }]);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "truck", entityId: TRUCK, action: "board_order", payload: { target: TARGET, after: true } });
    expect(revalidate).toHaveBeenCalledWith("/fleet");
  });

  it("reads both trucks filtered by the room before the rpc", async () => {
    await placeBoardUnit(ROOM, TRUCK, TARGET, true);
    expect(inFilters).toEqual([{ col: "id", ids: [TRUCK, TARGET] }]);
    expect(reads[0].eqs).toEqual({ organization_id: ROOM });
    expect(order.indexOf("read:trucks")).toBeLessThan(order.indexOf("rpc"));
  });

  it("refuses a truck of another room with not_found, no rpc and no audit", async () => {
    truckRows = [{ id: TARGET }];
    await expect(placeBoardUnit(ROOM, TRUCK, TARGET, true)).rejects.toMatchObject({ code: "not_found" });
    expect(rpcs).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses a target of another room with not_found, no rpc and no audit", async () => {
    truckRows = [{ id: TRUCK }];
    await expect(placeBoardUnit(ROOM, TRUCK, TARGET, false)).rejects.toMatchObject({ code: "not_found" });
    expect(rpcs).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("turns a read error into save_failed and a self-drop into invalid_input", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    readError = { code: "XX000", message: "x" };
    await expect(placeBoardUnit(ROOM, TRUCK, TARGET, true)).rejects.toMatchObject({ code: "save_failed" });
    await expect(placeBoardUnit(ROOM, TRUCK, TRUCK, true)).rejects.toMatchObject({ code: "invalid_input" });
    expect(rpcs).toEqual([]);
  });

  it("refuses crafted input without calling the database", async () => {
    await expect(placeBoardUnit(ROOM, "nope", TARGET, true)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(placeBoardUnit(ROOM, TRUCK, "nope", true)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(placeBoardUnit(ROOM, TRUCK, TARGET, "yes" as unknown as boolean)).rejects.toMatchObject({ code: "invalid_input" });
    expect(rpcs).toEqual([]);
  });

  it("maps P0002, 22023 and 42501 and treats anything else as save_failed, with no audit", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const [code, want] of [["P0002", "not_found"], ["22023", "invalid_input"], ["42501", "forbidden"], ["XX000", "save_failed"]] as const) {
      rpcError = { code, message: "x" };
      await expect(placeBoardUnit(ROOM, TRUCK, TARGET, false)).rejects.toMatchObject({ code: want });
    }
    expect(audit).not.toHaveBeenCalled();
  });
});
