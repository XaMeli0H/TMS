// setMemberActive itself (fix round 1, ruling 1): the guard first, the room check
// second, the database's deactivation (deactivateMember → member_deactivate) with the
// session's room and actor, its refusals passed on as readable codes, and the audit row.
import { ActionError } from "@/lib/actions/action-error";
import { errorMessage } from "@/lib/errors/messages";

const ROOM = "00000000-0000-4000-8000-0000000000aa";
const OTHER_ROOM = "00000000-0000-4000-8000-0000000000bb";
const ADMIN = "00000000-0000-4000-8000-000000000001";
const TARGET = "00000000-0000-4000-8000-000000000004";
const V1 = "2026-11-14T12:00:00.123456+00:00";

const calls: string[] = [];
let guard: () => Promise<unknown>;
const deactivateMember = vi.fn();
const recordAuditEvent = vi.fn(async () => undefined);
let target: Record<string, unknown>;

const admin = { id: ADMIN, organization_id: ROOM, user_id: "u1", is_owner: true, is_active: true, title: null, module_access: {}, created_at: V1, updated_at: V1 };
const session = () => ({ userId: "u1", isPlatformAdmin: false, member: { ...admin }, organization: { id: ROOM, name: "Demo Freight", timezone: "America/Chicago", enabled_modules: [], settings: {}, archived_at: null, created_at: V1, updated_at: V1 }, timezone: "America/Chicago", memberships: [] });

function from(table: string) {
  calls.push(`from ${table}`);
  const filters: Record<string, unknown> = {};
  const b = {
    select: () => b,
    eq: (k: string, v: unknown) => ((filters[k] = v), b),
    update: () => b,
    maybeSingle: async () => ({ data: filters.id === TARGET ? { ...target } : null, error: null }),
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], count: 2, error: null }).then(ok),
  };
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (...a: unknown[]) => recordAuditEvent(...(a as [])) }));
vi.mock("@/lib/platform/room-invitations", () => ({ roomInvitation: async () => null, roomLiveOwners: async () => 2, roomRealOwners: async () => 2, liveRoomCount: async () => 1, changeRoomInvitation: vi.fn(), reissueRoomInvitation: vi.fn(), recordLinkDelivery: async () => undefined, warnIfEmailUnsetWithManyRooms: async () => undefined }));
vi.mock("@/lib/platform/invites", () => ({ deactivateMember: (...a: unknown[]) => deactivateMember(...a), inviteToRoom: vi.fn(), issueLinkForMember: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    calls.push("client");
    return { from };
  },
}));
vi.mock("@/lib/auth/guards", () => ({ assertModule: () => guard() }));

import { setMemberActive } from "./team";

beforeEach(() => {
  calls.length = 0;
  guard = async () => {
    calls.push("guard");
    return session();
  };
  target = { id: TARGET, organization_id: ROOM, user_id: "u4", is_owner: false, is_active: true, title: "Dispatcher", module_access: { loads: "view" }, created_at: V1, updated_at: V1 };
  deactivateMember.mockReset().mockResolvedValue({ linkVoided: false });
  recordAuditEvent.mockClear();
});

describe("setMemberActive", () => {
  it("runs the guard first: a refused guard reads and writes nothing", async () => {
    guard = async () => {
      calls.push("guard");
      throw new ActionError("forbidden");
    };
    await expect(setMemberActive(ROOM, TARGET, false)).rejects.toEqual(new ActionError("forbidden"));
    expect(calls).toEqual(["guard"]);
    expect(deactivateMember).not.toHaveBeenCalled();
  });

  it("checks the room second: a form of another room is refused before anything is read", async () => {
    await expect(setMemberActive(OTHER_ROOM, TARGET, false)).rejects.toEqual(new ActionError("room_changed"));
    expect(calls).toEqual(["guard"]);
    expect(deactivateMember).not.toHaveBeenCalled();
  });

  it("deactivates through the database function with the session's room, the row's version and the session's user", async () => {
    deactivateMember.mockResolvedValue({ linkVoided: true });
    await setMemberActive(ROOM, TARGET, false);
    expect(calls[0]).toBe("guard");
    expect(deactivateMember).toHaveBeenCalledWith({ organizationId: ROOM, memberId: TARGET, expectedUpdatedAt: V1, actorId: "u1" });
    expect(recordAuditEvent).toHaveBeenCalledWith({
      organizationId: ROOM,
      entityType: "member",
      entityId: TARGET,
      action: "member.deactivated",
      payload: { before: { is_active: true }, after: { is_active: false }, invite_link_voided: true },
    });
  });

  it("does not claim a voided link when the database voided none", async () => {
    await setMemberActive(ROOM, TARGET, false);
    expect(recordAuditEvent.mock.calls[0]).toEqual([expect.objectContaining({ payload: { before: { is_active: true }, after: { is_active: false } } })]);
  });

  it("passes each refusal of the database on as a readable code, and records nothing", async () => {
    for (const code of ["forbidden", "not_found", "stale_record", "owner_only", "last_owner", "cannot_deactivate_self", "save_failed"]) {
      deactivateMember.mockRejectedValueOnce(new ActionError(code));
      await expect(setMemberActive(ROOM, TARGET, false)).rejects.toEqual(new ActionError(code));
      expect(errorMessage(code)).not.toBe(errorMessage("an_unknown_code"));
    }
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it("an already inactive member is left alone", async () => {
    target.is_active = false;
    await setMemberActive(ROOM, TARGET, false);
    expect(deactivateMember).not.toHaveBeenCalled();
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });
});
