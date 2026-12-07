// Home time actions (0051): the guard first, the room, the form checked before any call,
// the database's refusals as form errors with their values, one audit row on success.
import { ActionError } from "./action-error";
import { errorMessage } from "@/lib/errors/messages";

const ROOM = "11111111-1111-4111-8111-111111111111";
const D1 = "33333333-3333-4333-8333-333333333333";
const P1 = "44444444-4444-4444-8444-444444444444";

type Result = { data: unknown; error: { code?: string; message: string; details?: string | null } | null };
let rpcResult: Result;
const rpc = vi.fn();
const audit = vi.fn();
const order: string[] = [];
let guardFails: ActionError | null = null;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (m: string, level: string) => {
    order.push(`guard:${m}:${level}`);
    if (guardFails) throw guardFails;
    return { userId: "u1", organization: { id: ROOM } };
  },
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async (e: unknown) => audit(e) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string, args: unknown) => {
      order.push(`rpc:${name}`);
      rpc(name, args);
      return rpcResult;
    },
  }),
}));

import { archiveHomeTime, saveHomeTime } from "./home-time";

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries({ room_id: ROOM, ...fields })) f.set(k, v);
  return f;
}
const VALID = { driver_id: D1, starts_on: "2026-12-10", ends_on: "2026-12-14", note: "Family" };

beforeEach(() => {
  order.length = 0;
  rpc.mockClear();
  audit.mockClear();
  guardFails = null;
  rpcResult = { data: P1, error: null };
});

describe("saveHomeTime", () => {
  it("runs the guard first, at dispatch edit", async () => {
    guardFails = new ActionError("forbidden");
    await expect(saveHomeTime({}, form(VALID))).rejects.toThrow("forbidden");
    expect(order).toEqual(["guard:dispatch:edit"]);
  });

  it("refuses a form opened in another room", async () => {
    const f = form(VALID);
    f.set("room_id", "22222222-2222-4222-8222-222222222222");
    expect((await saveHomeTime({}, f)).error).toBe("room_changed");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("returns field errors without a call", async () => {
    const r = await saveHomeTime({}, form({ ...VALID, ends_on: "2026-12-01" }));
    expect(r.fieldErrors).toEqual({ ends_on: "home_time_order" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("saves with the session's room, passing the id when editing, and audits", async () => {
    const r = await saveHomeTime({}, form({ ...VALID, id: P1 }));
    expect(r).toEqual({});
    expect(rpc).toHaveBeenCalledWith("save_driver_home_time", { p_org: ROOM, p_id: P1, p_driver: D1, p_starts: "2026-12-10", p_ends: "2026-12-14", p_note: "Family" });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ROOM, entityType: "driver_home_time", entityId: P1, action: "driver_home_time.saved", payload: { driver_id: D1, starts_on: "2026-12-10", ends_on: "2026-12-14" } }));
  });

  it("names the load that is on these days", async () => {
    rpcResult = { data: null, error: { code: "P0001", message: "home_time_load_conflict", details: "1042-00017" } };
    const r = await saveHomeTime({}, form(VALID));
    expect(errorMessage(r.error!)).toBe("Driver has load 1042-00017 on these days. Move or reassign it first.");
    expect(audit).not.toHaveBeenCalled();
  });

  it("names the period it overlaps", async () => {
    rpcResult = { data: null, error: { code: "P0001", message: "home_time_overlap", details: "2026-12-12..2026-12-15" } };
    const r = await saveHomeTime({}, form(VALID));
    expect(errorMessage(r.error!)).toBe("This driver already has home time 12/12–12/15.");
  });

  it("maps a driver of another room and a refused right", async () => {
    rpcResult = { data: null, error: { code: "P0001", message: "invalid_choice", details: "driver_id" } };
    expect((await saveHomeTime({}, form(VALID))).fieldErrors).toEqual({ driver_id: "invalid_choice" });
    rpcResult = { data: null, error: { code: "42501", message: "forbidden" } };
    expect((await saveHomeTime({}, form(VALID))).error).toBe("forbidden");
  });
});

describe("archiveHomeTime", () => {
  it("runs the guard first and checks the room", async () => {
    guardFails = new ActionError("forbidden");
    await expect(archiveHomeTime(ROOM, P1)).rejects.toThrow("forbidden");
    expect(order).toEqual(["guard:dispatch:edit"]);
    guardFails = null;
    await expect(archiveHomeTime("22222222-2222-4222-8222-222222222222", P1)).rejects.toThrow("room_changed");
  });

  it("archives and audits", async () => {
    rpcResult = { data: null, error: null };
    expect(await archiveHomeTime(ROOM, P1)).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("archive_driver_home_time", { p_org: ROOM, p_id: P1 });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ROOM, entityType: "driver_home_time", entityId: P1, action: "driver_home_time.archived" }));
  });

  it("returns the refusal", async () => {
    rpcResult = { data: null, error: { code: "P0001", message: "not_found" } };
    expect(await archiveHomeTime(ROOM, P1)).toEqual({ ok: false, error: "not_found" });
  });
});
