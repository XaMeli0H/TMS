// The dispatcher reassign actions against a mocked client: guard first, the room from
// the session, one audit event per changed driver and load, refusals as form errors.
import { ActionError } from "./action-error";

const ROOM = "11111111-1111-4111-8111-111111111111";
const D1 = "33333333-3333-4333-8333-333333333333";
const D2 = "33333333-3333-4333-8333-333333333334";
const L1 = "44444444-4444-4444-8444-444444444444";
const M_OLD = "55555555-5555-4555-8555-555555555555";
const M_NEW = "66666666-6666-4666-8666-666666666666";

type Result = { data: unknown; error: { code?: string; message: string } | null };
let rpcResult: Result;
const rpc = vi.fn();
const audit = vi.fn();
const order: string[] = [];
let guardFails: ActionError | null = null;
let loadsEdit = true;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (m: string, level: string) => {
    order.push(`guard:${m}:${level}`);
    if (guardFails) throw guardFails;
    return { userId: "u1", organization: { id: ROOM } };
  },
}));
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: (_s: unknown, m: string, l: string) => m === "loads" && l === "edit" ? loadsEdit : true }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: unknown) => audit(e) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string, args: unknown) => {
      rpc(name, args);
      return rpcResult;
    },
  }),
}));

import { reassignDrivers, reassignLoads } from "./dispatchers";

/** A FormData that records the first read, to prove the guard ran before it. */
function form(entries: [string, string][]) {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  for (const m of ["get", "getAll", "has", "entries"] as const) {
    const orig = f[m].bind(f) as (...a: unknown[]) => unknown;
    (f as unknown as Record<string, unknown>)[m] = (...a: unknown[]) => {
      if (!order.includes("form")) order.push("form");
      return orig(...a);
    };
  }
  return f;
}

beforeEach(() => {
  rpc.mockClear();
  audit.mockClear();
  order.length = 0;
  guardFails = null;
  loadsEdit = true;
  rpcResult = { data: { drivers: [], loads: [], loads_kept: 0 }, error: null };
});

describe("reassignDrivers", () => {
  const drivers = () => form([["room_id", ROOM], ["driver_id", D1], ["driver_id", D2], ["dispatcher_member_id", M_NEW], ["move_loads", "on"]]);

  it("guards before reading the form, calls the function with the session's room, audits each changed row", async () => {
    rpcResult = { data: { drivers: [{ id: D1, from: M_OLD }], loads: [{ id: L1, from: M_OLD }], loads_kept: 2 }, error: null };
    const res = await reassignDrivers({}, drivers());
    expect(order[0]).toBe("guard:drivers:edit");
    expect(order.indexOf("form")).toBeGreaterThan(0);
    expect(rpc).toHaveBeenCalledWith("reassign_drivers_dispatcher", { p_org: ROOM, p_driver_ids: [D1, D2], p_to: M_NEW, p_move_loads: true });
    expect(audit).toHaveBeenCalledTimes(2);
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "driver", entityId: D1, action: "update", payload: { changes: { fleet_manager_member_id: { from: M_OLD, to: M_NEW } } } });
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "load", entityId: L1, action: "update", payload: { changes: { dispatcher_member_id: { from: M_OLD, to: M_NEW } } } });
    expect(res).toEqual({ done: "Moved 1 driver and 1 load. 2 loads kept their dispatcher." });
  });

  it("an empty target means No dispatcher; without move_loads the loads stay", async () => {
    await reassignDrivers({}, form([["room_id", ROOM], ["driver_id", D1], ["dispatcher_member_id", ""]]));
    expect(rpc).toHaveBeenCalledWith("reassign_drivers_dispatcher", { p_org: ROOM, p_driver_ids: [D1], p_to: null, p_move_loads: false });
  });

  it("move_loads without loads edit is an ActionError(forbidden) before the call", async () => {
    loadsEdit = false;
    await expect(reassignDrivers({}, drivers())).rejects.toEqual(new ActionError("forbidden"));
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a refused guard throws before the form is read", async () => {
    guardFails = new ActionError("forbidden");
    await expect(reassignDrivers({}, drivers())).rejects.toEqual(new ActionError("forbidden"));
    expect(order).toEqual(["guard:drivers:edit"]);
  });

  it.each([
    [{ code: "42501", message: "forbidden" }, "forbidden"],
    [{ code: "P0001", message: "invalid_choice" }, "invalid_choice"],
    [{ code: "XX000", message: "broken" }, "save_failed"],
  ])("maps %o to the form error %s and keeps the values", async (error, code) => {
    rpcResult = { data: null, error };
    const res = await reassignDrivers({}, drivers());
    expect(res.error).toBe(code);
    expect(res.values).toMatchObject({ dispatcher_member_id: M_NEW });
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses a posted room other than the session's, and bad ids, before the call", async () => {
    expect(await reassignDrivers({}, form([["room_id", "22222222-2222-4222-8222-222222222222"], ["driver_id", D1]]))).toEqual({ error: "room_changed" });
    expect((await reassignDrivers({}, form([["room_id", ROOM], ["driver_id", "x"]]))).error).toBe("invalid_input");
    expect((await reassignDrivers({}, form([["room_id", ROOM]]))).error).toBe("invalid_input");
    expect((await reassignDrivers({}, form([["room_id", ROOM], ["driver_id", D1], ["dispatcher_member_id", "x"]]))).error).toBe("invalid_choice");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("an audit failure after the write is audit_failed", async () => {
    rpcResult = { data: { drivers: [{ id: D1, from: null }], loads: [], loads_kept: 0 }, error: null };
    audit.mockImplementationOnce(() => {
      throw new ActionError("audit_failed");
    });
    expect((await reassignDrivers({}, drivers())).error).toBe("audit_failed");
  });
});

describe("reassignLoads", () => {
  it("guards loads edit first and audits each moved load", async () => {
    rpcResult = { data: { loads: [{ id: L1, from: null }], loads_kept: 1 }, error: null };
    const res = await reassignLoads({}, form([["room_id", ROOM], ["load_id", L1], ["dispatcher_member_id", M_NEW]]));
    expect(order[0]).toBe("guard:loads:edit");
    expect(rpc).toHaveBeenCalledWith("reassign_loads_dispatcher", { p_org: ROOM, p_load_ids: [L1], p_to: M_NEW });
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "load", entityId: L1, action: "update", payload: { changes: { dispatcher_member_id: { from: null, to: M_NEW } } } });
    expect(res).toEqual({ done: "Moved 1 load. 1 load kept its dispatcher." });
  });

  it("forbidden from the function is a form error", async () => {
    rpcResult = { data: null, error: { code: "42501", message: "forbidden" } };
    expect((await reassignLoads({}, form([["room_id", ROOM], ["load_id", L1], ["dispatcher_member_id", M_NEW]]))).error).toBe("forbidden");
  });
});
