// addCommission (0047): the guard, the room, the fields, the function's refusals and the audit row.
import { ActionError } from "@/lib/actions/action-error";

const ROOM = "00000000-0000-4000-8000-0000000000aa";
const MEMBER = "00000000-0000-4000-8000-000000000002";

const recordAuditEvent = vi.fn(async (e: unknown) => void e);
const rpc = vi.fn(async (): Promise<{ data: unknown; error: { code: string; message: string } | null }> => ({ data: "t1", error: null }));
const assertModule = vi.fn(async (): Promise<unknown> => ({ organization: { id: ROOM } }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: unknown) => recordAuditEvent(e) }));
vi.mock("@/lib/platform/room-invitations", () => ({}));
vi.mock("@/lib/platform/invites", () => ({}));
vi.mock("@/lib/platform/team-directory", () => ({}));
vi.mock("@/lib/platform/audit", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));
vi.mock("@/lib/auth/guards", () => ({ assertModule: (...a: unknown[]) => assertModule(...(a as [])) }));

import { addCommission } from "./team";

function form(over: Record<string, string> = {}): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries({ room_id: ROOM, member_id: MEMBER, percent: "3.25", valid_from: "2026-12-02", ...over })) f.set(k, v);
  return f;
}

beforeEach(() => {
  rpc.mockClear();
  recordAuditEvent.mockClear();
  assertModule.mockClear();
});

describe("addCommission", () => {
  it("asks for admin edit first", async () => {
    assertModule.mockRejectedValueOnce(new ActionError("forbidden"));
    await expect(addCommission({}, form())).rejects.toMatchObject({ code: "forbidden" });
    expect(assertModule).toHaveBeenCalledWith("admin", "edit");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses another room's form, a bad member and bad fields before any call", async () => {
    expect(await addCommission({}, form({ room_id: MEMBER }))).toEqual({ error: "room_changed" });
    expect(await addCommission({}, form({ member_id: "x" }))).toMatchObject({ error: "invalid_input" });
    expect(await addCommission({}, form({ percent: "101" }))).toMatchObject({ fieldErrors: { percent: "percent_invalid" }, values: { percent: "101", valid_from: "2026-12-02" } });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("adds in the session's room and audits the percent", async () => {
    expect(await addCommission({}, form())).toEqual({});
    expect(rpc).toHaveBeenCalledWith("commission_terms_add", { p_org: ROOM, p_member_id: MEMBER, p_percent: 3.25, p_valid_from: "2026-12-02" });
    expect(recordAuditEvent).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "member", entityId: MEMBER, action: "member.updated", payload: { after: { commission_percent: 3.25, commission_from: "2026-12-02" } } });
  });

  it("says why the database refused; nothing is audited", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "P0001", message: "commission_exists" } });
    expect(await addCommission({}, form())).toMatchObject({ fieldErrors: { valid_from: "commission_exists" } });
    rpc.mockResolvedValueOnce({ data: null, error: { code: "P0001", message: "not_found" } });
    expect(await addCommission({}, form())).toMatchObject({ error: "not_found" });
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });
});
