// inviteMember and the owner flag (B2, exploratory fix wave): the invite form can make an owner.
// The flag is read from the form but decided on the server: an owner or a platform admin may set it,
// anyone else posting it by hand is refused with owner_flag_only ("Only an owner can change who is an
// owner.", ACC-11) before anything is written. A module switched off for the room gets no level.
// The audit payload records the flag that was really written.

const ROOM = "00000000-0000-4000-8000-0000000000aa";
const V1 = "2026-11-14T12:00:00.123456+00:00";

const inviteToRoom = vi.fn();
const recordAuditEvent = vi.fn(async (e: unknown) => void e);
let session: Record<string, unknown>;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: unknown) => recordAuditEvent(e) }));
vi.mock("@/lib/platform/room-invitations", () => ({ roomInvitation: async () => null, roomLiveOwners: async () => 2, roomRealOwners: async () => 2, liveRoomCount: async () => 1, changeRoomInvitation: vi.fn(), reissueRoomInvitation: vi.fn(), recordLinkDelivery: async () => undefined, warnIfEmailUnsetWithManyRooms: async () => undefined }));
vi.mock("@/lib/platform/invites", () => ({ deactivateMember: vi.fn(), inviteToRoom: (...a: unknown[]) => inviteToRoom(...a), issueLinkForMember: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/auth/guards", () => ({ assertModule: async () => session }));

import { inviteMember } from "./team";

const org = { id: ROOM, name: "Demo Freight", timezone: "America/Chicago", enabled_modules: ["loads"], settings: {}, archived_at: null, created_at: V1, updated_at: V1 };
const row = (extra: Record<string, unknown>) => ({ id: "m-actor", organization_id: ROOM, user_id: "u1", is_owner: false, is_active: true, title: null, module_access: {}, created_at: V1, updated_at: V1, ...extra });
const profile = { full_name: "Ann Admin" };
const as = (kind: "owner" | "admin" | "platform") =>
  kind === "platform"
    ? { userId: "u1", profile, isPlatformAdmin: true, member: null, organization: org, timezone: "America/Chicago", memberships: [] }
    : { userId: "u1", profile, isPlatformAdmin: false, member: row(kind === "owner" ? { is_owner: true } : { module_access: { admin: "edit" } }), organization: org, timezone: "America/Chicago", memberships: [] };

function form(isOwner: string | null, access: Record<string, string> = { loads: "view" }): FormData {
  const f = new FormData();
  f.set("room_id", ROOM);
  f.set("email", "dana.price@example.com");
  f.set("full_name", "Dana Price");
  f.set("title", "");
  f.set("module_access", JSON.stringify(access));
  if (isOwner !== null) f.set("is_owner", isOwner);
  return f;
}

beforeEach(() => {
  inviteToRoom.mockReset().mockResolvedValue({ kind: "new", memberId: "m-new", userId: "u-new", inviteLink: "https://tms.example/l/abc", voided: false, firstInvitedBy: null, otherRooms: [], existingMember: false, delivered: true });
  recordAuditEvent.mockClear();
});

describe("inviteMember: the owner flag", () => {
  it.each(["owner", "platform"] as const)("%s: a ticked Owner box invites an owner and audits the real flag", async (kind) => {
    session = as(kind);
    const res = await inviteMember(undefined, form("true"));
    expect(res.inviteLink).toBe("https://tms.example/l/abc");
    expect(inviteToRoom).toHaveBeenCalledWith(expect.objectContaining({ isOwner: true }));
    expect(recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ after: expect.objectContaining({ is_owner: true }) }) }));
  });

  it("owner: an unticked box invites a member", async () => {
    session = as("owner");
    await inviteMember(undefined, form("false"));
    expect(inviteToRoom).toHaveBeenCalledWith(expect.objectContaining({ isOwner: false }));
    expect(recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ after: expect.objectContaining({ is_owner: false }) }) }));
  });

  it("an admin with edit who is not an owner: no flag, a member is invited", async () => {
    session = as("admin");
    await inviteMember(undefined, form(null));
    expect(inviteToRoom).toHaveBeenCalledWith(expect.objectContaining({ isOwner: false }));
  });

  it("a hand-posted flag from an admin who is not an owner is refused before anything is written", async () => {
    session = as("admin");
    await expect(inviteMember(undefined, form("true"))).resolves.toEqual({ error: "Only an owner can change who is an owner." });
    expect(inviteToRoom).not.toHaveBeenCalled();
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it("a level posted for a module switched off for the room is dropped", async () => {
    session = as("owner");
    await inviteMember(undefined, form("false", { loads: "view", safety: "edit", maintenance: "view" }));
    expect(inviteToRoom).toHaveBeenCalledWith(expect.objectContaining({ moduleAccess: { loads: "view" } }));
  });
});
