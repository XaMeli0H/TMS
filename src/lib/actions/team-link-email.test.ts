// The one-time link also goes out by email (inviteMember, regenerateInviteLink).
// Sending never undoes or fails the invite. When email is set up the link is
// never returned to the browser (emailed or failed alike); only without email
// is it returned, as before. The audit records nothing about the email (only
// the platform's delivery record does), never the
// address or the link.

const ROOM = "00000000-0000-4000-8000-0000000000aa";
const MEMBER = "00000000-0000-4000-8000-0000000000bb";
const V1 = "2026-11-14T12:00:00.123456+00:00";
const LINK = "https://tms.example/auth/callback?token_hash=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&type=invite";

const inviteToRoom = vi.fn();
const issueLinkForMember = vi.fn();
const teamDirectory = vi.fn();
const sendEmail = vi.fn();
const emailConfigured = vi.fn(() => true);
const recordAuditEvent = vi.fn(async (e: unknown) => void e);

const target = { id: MEMBER, organization_id: ROOM, user_id: "u-target", is_owner: false, is_active: true, title: null, module_access: {}, created_at: V1, updated_at: V1 };

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: unknown) => recordAuditEvent(e) }));
vi.mock("@/lib/platform/room-invitations", () => ({ roomInvitation: async () => null, roomLiveOwners: async () => 2, roomRealOwners: async () => 2, liveRoomCount: async () => 1, changeRoomInvitation: vi.fn(), reissueRoomInvitation: vi.fn(), recordLinkDelivery: async () => undefined, warnIfEmailUnsetWithManyRooms: async () => undefined }));
vi.mock("@/lib/platform/invites", () => ({
  deactivateMember: vi.fn(),
  inviteToRoom: (...a: unknown[]) => inviteToRoom(...a),
  issueLinkForMember: (...a: unknown[]) => issueLinkForMember(...a),
}));
vi.mock("@/lib/platform/team-directory", () => ({ teamDirectory: (...a: unknown[]) => teamDirectory(...a) }));
vi.mock("@/lib/email/send", () => ({ sendEmail: (...a: unknown[]) => sendEmail(...a), emailConfigured: () => emailConfigured() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const b = { select: () => b, eq: () => b, maybeSingle: async () => ({ data: target, error: null }) };
    return { from: () => b };
  },
}));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async () => ({
    userId: "u1",
    email: "ann@example.com",
    profile: { full_name: "Ann Admin" },
    isPlatformAdmin: true,
    member: null,
    organization: { id: ROOM, name: "Demo Freight", timezone: "America/Chicago", enabled_modules: [], settings: {}, archived_at: null, created_at: V1, updated_at: V1 },
    timezone: "America/Chicago",
    memberships: [],
  }),
}));

import { inviteMember, regenerateInviteLink } from "./team";

function form(): FormData {
  const f = new FormData();
  f.set("room_id", ROOM);
  f.set("email", " Dana.Price@Example.com ");
  f.set("full_name", "Dana Price");
  f.set("title", "");
  f.set("module_access", JSON.stringify({ loads: "view" }));
  return f;
}

const auditPayload = () => (recordAuditEvent.mock.calls.at(-1)?.[0] as { payload: Record<string, unknown> }).payload;

beforeEach(() => {
  inviteToRoom.mockReset().mockResolvedValue({ kind: "created", memberId: "m-new", userId: "u-new", inviteLink: LINK, voided: false, firstInvitedBy: null, otherRooms: [], existingMember: false, delivered: true });
  issueLinkForMember.mockReset().mockResolvedValue({ kind: "reset", inviteLink: LINK });
  teamDirectory.mockReset().mockResolvedValue(new Map([["u-target", { email: "sam.ortiz@example.com", fullName: "Sam Ortiz" }]]));
  sendEmail.mockReset().mockResolvedValue({ sent: true });
  emailConfigured.mockReset().mockReturnValue(true);
  recordAuditEvent.mockClear();
});

describe("inviteMember: the link by email", () => {
  it("emails the invite to the normalised address and says so", async () => {
    const res = await inviteMember(undefined, form());
    expect(res).toEqual({ memberId: "m-new", emailSent: true, emailTo: "dana.price@example.com" });
    expect(JSON.stringify(res)).not.toContain("token_hash");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const msg = sendEmail.mock.calls[0][0] as { to: string; subject: string; text: string };
    expect(msg.to).toBe("dana.price@example.com");
    expect(msg.subject).toBe("Ann Admin invited you to join Demo Freight on TMS");
    expect(msg.text).toContain(`Set your password: ${LINK}`);
    expect(auditPayload()).not.toHaveProperty("email_sent");
  });

  it("email not set up: the link as before, no reason line", async () => {
    sendEmail.mockResolvedValue({ sent: false, reason: "not_configured" });
    const res = await inviteMember(undefined, form());
    expect(res).toEqual({ inviteLink: LINK, memberId: "m-new", emailSent: false });
    expect(auditPayload()).not.toHaveProperty("email_sent");
  });

  it.each(["refused", "unavailable"] as const)("sending %s: the invite stands, the link stays on the server", async (reason) => {
    sendEmail.mockResolvedValue({ sent: false, reason });
    const res = await inviteMember(undefined, form());
    expect(res).toEqual({ memberId: "m-new", emailSent: false, emailFailed: true, emailTo: "dana.price@example.com" });
    expect(JSON.stringify(res)).not.toContain("token_hash");
    expect(auditPayload()).not.toHaveProperty("email_sent");
  });

  it("a sender that throws anyway does not fail the invite, and no link comes back", async () => {
    sendEmail.mockRejectedValue(new Error("boom"));
    const res = await inviteMember(undefined, form());
    expect(res).toEqual({ memberId: "m-new", emailSent: false, emailFailed: true, emailTo: "dana.price@example.com" });
  });

  it("the audit holds neither the address nor the link", async () => {
    await inviteMember(undefined, form());
    const json = JSON.stringify(recordAuditEvent.mock.calls);
    expect(json).not.toContain("dana.price@example.com");
    expect(json).not.toContain("token_hash");
  });

  it("a refused invite sends nothing", async () => {
    const { ActionError } = await import("./action-error");
    inviteToRoom.mockRejectedValue(new ActionError("invite_existing_account"));
    const res = await inviteMember(undefined, form());
    expect(res.error).toBeTruthy();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("regenerateInviteLink: the link by email", () => {
  it("Reset access: the reset email to the member's address", async () => {
    const res = await regenerateInviteLink(ROOM, MEMBER);
    expect(res).toEqual({ emailSent: true, emailTo: "sam.ortiz@example.com" });
    expect(teamDirectory).toHaveBeenCalledWith(ROOM, ["u-target"]);
    const msg = sendEmail.mock.calls[0][0] as { to: string; subject: string; text: string };
    expect(msg.to).toBe("sam.ortiz@example.com");
    expect(msg.subject).toBe("Ann Admin reset your access to Demo Freight on TMS");
    expect(msg.text).toContain(`Set a new password: ${LINK}`);
    expect(auditPayload()).toEqual({ outcome: "reset", credentials_voided: true });
  });

  it("a new link for this room's own unfinished invite: the invite email again", async () => {
    issueLinkForMember.mockResolvedValue({ kind: "relinked", inviteLink: LINK });
    await regenerateInviteLink(ROOM, MEMBER);
    expect((sendEmail.mock.calls[0][0] as { subject: string }).subject).toBe("Ann Admin invited you to join Demo Freight on TMS");
  });

  it("email not set up: no address lookup, no send", async () => {
    emailConfigured.mockReturnValue(false);
    const res = await regenerateInviteLink(ROOM, MEMBER);
    expect(res).toEqual({ inviteLink: LINK, emailSent: false });
    expect(teamDirectory).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
    expect(auditPayload()).not.toHaveProperty("email_sent");
  });

  it("the address cannot be read: the link stands, sending counts as failed", async () => {
    teamDirectory.mockRejectedValue(new Error("team directory: down"));
    const res = await regenerateInviteLink(ROOM, MEMBER);
    expect(res).toEqual({ emailSent: false, emailFailed: true });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("sending fails: the link stands on the server, none comes back", async () => {
    sendEmail.mockResolvedValue({ sent: false, reason: "unavailable" });
    const res = await regenerateInviteLink(ROOM, MEMBER);
    expect(res).toEqual({ emailSent: false, emailFailed: true, emailTo: "sam.ortiz@example.com" });
    expect(auditPayload()).not.toHaveProperty("email_sent");
  });
});
