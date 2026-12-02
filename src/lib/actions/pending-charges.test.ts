// Pending charge actions (0047): the guard first, the room filter, the database's refusals as form errors, the audit rows.
const ROOM = "11111111-1111-4111-8111-111111111111";
const LOAD = "22222222-2222-4222-8222-222222222222";
const ROW = "33333333-3333-4333-8333-333333333333";

type Res = { data: unknown; error: { code: string; message: string; details?: string } | null };
const calls: string[] = [];
const filters: [string, unknown][] = [];
const rpc = vi.fn();
const audit = vi.fn();
let denied = false;
let rpcRes: Res;
let row: Res;

function builder() {
  const b: Record<string, unknown> = {};
  b.select = () => b;
  b.eq = (c: string, v: unknown) => {
    filters.push([c, v]);
    return b;
  };
  b.maybeSingle = async () => row;
  return b;
}
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (m: string, l: string) => {
    calls.push(`guard:${m}:${l}`);
    if (denied) throw new Error("forbidden");
    return { userId: "u1", isPlatformAdmin: false, organization: { id: ROOM }, member: { id: "m1" }, timezone: "America/Chicago" };
  },
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async (e: unknown) => audit(e) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => {
      calls.push(`from:${t}`);
      return builder();
    },
    rpc: async (name: string, args: unknown) => {
      calls.push(`rpc:${name}`);
      rpc(name, args);
      return rpcRes;
    },
  }),
}));

import { errorMessage } from "@/lib/errors/messages";
import { addPendingCharge, decidePendingCharge } from "./pending-charges";

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ room_id: ROOM, ...o })) f.set(k, v);
  return f;
};
const add = (o: Record<string, string> = {}) => addPendingCharge({}, fd({ load_id: LOAD, kind: "detention", amount: "150.00", description: " 3 h ", ...o }));
const decide = (o: Record<string, string> = {}) => decidePendingCharge({}, fd({ id: ROW, decision: "approve", ...o }));
const refusal = (message: string, details?: string) => ({ data: null, error: { code: "P0001", message, details } });

beforeEach(() => {
  calls.length = 0;
  filters.length = 0;
  rpc.mockClear();
  audit.mockReset();
  denied = false;
  rpcRes = { data: ROW, error: null };
  row = { data: { id: ROW, load_id: LOAD, kind: "detention", amount_cents: 15000 }, error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("addPendingCharge", () => {
  it("guards before reading the form and throws the refusal", async () => {
    denied = true;
    const f = fd({});
    const get = vi.spyOn(f, "get");
    await expect(addPendingCharge({}, f)).rejects.toThrow("forbidden");
    expect(get).not.toHaveBeenCalled();
    expect(calls).toEqual(["guard:loads:edit"]);
  });

  it("calls the function with the session's room and audits", async () => {
    expect(await add()).toEqual({});
    expect(rpc).toHaveBeenCalledWith("pending_charge_add", { p_org: ROOM, p_load_id: LOAD, p_kind: "detention", p_amount_cents: 15000, p_description: "3 h" });
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "load", entityId: LOAD, action: "pending_add", payload: { kind: "detention", amount_cents: 15000 } });
  });

  it.each([
    [{ kind: "linehaul" }, { kind: "invalid_choice" }],
    [{ amount: "" }, { amount: "required" }],
    [{ amount: "abc" }, { amount: "invalid_money" }],
    [{ amount: "0" }, { amount: "invalid_money" }],
    [{ amount: "1000000.01" }, { amount: "invalid_money" }],
    [{ description: "x".repeat(201) }, { description: "too_long" }],
  ])("refuses %j without a write", async (o, errors) => {
    const s = await add(o as Record<string, string>);
    expect(s.fieldErrors).toEqual(errors);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("another room on screen, and a malformed load id", async () => {
    expect((await add({ room_id: LOAD })).error).toBe("room_changed");
    expect((await add({ load_id: "x" })).error).toBe("not_found");
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["load_cancelled", "pending_tonu_only"],
    ["too_many", "pending_too_many"],
    ["not_found", "not_found"],
    ["surprise", "save_failed"],
  ])("%s becomes %s", async (code, error) => {
    rpcRes = refusal(code);
    expect((await add()).error).toBe(error);
    expect(audit).not.toHaveBeenCalled();
  });

  it("a failed audit keeps the saved row and clears the form, so it is not added twice", async () => {
    audit.mockRejectedValue(new Error("down"));
    expect(await add()).toEqual({ error: "audit_failed", values: {} });
  });
});

describe("decidePendingCharge", () => {
  it("guards first", async () => {
    denied = true;
    await expect(decide()).rejects.toThrow("forbidden");
    expect(calls).toEqual(["guard:loads:edit"]);
  });

  it.each([
    ["approve", true, "approved", "pending_approve"],
    ["reject", false, "rejected", "pending_reject"],
  ])("%s: reads the row in the room, decides, audits", async (decision, p_approve, result, action) => {
    rpcRes = { data: result, error: null };
    expect(await decide({ decision })).toEqual({});
    expect(filters).toEqual([["organization_id", ROOM], ["id", ROW]]);
    expect(rpc).toHaveBeenCalledWith("pending_charge_decide", { p_org: ROOM, p_id: ROW, p_approve });
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "load", entityId: LOAD, action, payload: { kind: "detention", amount_cents: 15000 } });
  });

  it("a second approve succeeds silently, without an audit row", async () => {
    rpcRes = { data: "unchanged", error: null };
    expect(await decide()).toEqual({});
    expect(audit).not.toHaveBeenCalled();
  });

  it("an invoiced load", async () => {
    rpcRes = refusal("charges_locked");
    const s = await decide();
    expect(errorMessage(s.error!)).toBe("This load is already invoiced. Void the invoice to add a charge.");
  });

  it("a full load, a cancelled load, an unknown row, a bad decision", async () => {
    rpcRes = refusal("too_many");
    expect((await decide()).error).toBe("too_many_charges");
    rpcRes = refusal("load_cancelled");
    expect((await decide()).error).toBe("pending_tonu_only");
    row = { data: null, error: null };
    expect((await decide()).error).toBe("not_found");
    expect((await decide({ decision: "maybe" })).error).toBe("invalid_choice");
  });
});
