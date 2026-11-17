// @vitest-environment node
// The platform admin's Send again and Show link: guarded by requirePlatform
// before anything else, member looked up inside the named room, a NEW link
// issued each time; Send again returns no link while email is set up; Show
// link returns it and records member.link_shown. Audits never hold the link
// or the address.
const ROOM = "00000000-0000-4000-8000-0000000000aa";
const MEMBER = "00000000-0000-4000-8000-0000000000bb";
const LINK = "https://tms.example/auth/callback?token_hash=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&type=invite";

const requirePlatform = vi.fn();
const issueLinkForMember = vi.fn();
const teamDirectory = vi.fn();
const sendEmail = vi.fn();
const emailConfigured = vi.fn(() => true);
const audit = vi.fn(async (e: unknown) => void e);
const member = { data: { user_id: "u-target" } as unknown, error: null };

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({ requirePlatform: () => requirePlatform() }));
vi.mock("@/lib/platform/audit", () => ({ recordPlatformAuditEvent: (e: unknown) => audit(e) }));
const issueLinkForRow = vi.fn();
vi.mock("@/lib/platform/invites", () => ({
  issueLinkForMember: (...a: unknown[]) => issueLinkForMember(...a),
  issueLinkForRow: (...a: unknown[]) => issueLinkForRow(...a),
}));
const roomInvitation = vi.fn(async (): Promise<unknown> => null);
const touchRoomInvitation = vi.fn(async (a: unknown) => void a);
const recordLinkDelivery = vi.fn(async (e: unknown) => void e);
vi.mock("@/lib/platform/room-invitations", () => ({
  roomInvitation: () => roomInvitation(),
  touchRoomInvitation: (a: unknown) => touchRoomInvitation(a),
  recordLinkDelivery: (e: unknown) => recordLinkDelivery(e),
}));
vi.mock("@/lib/platform/team-directory", () => ({ teamDirectory: (...a: unknown[]) => teamDirectory(...a) }));
vi.mock("@/lib/email/send", () => ({ sendEmail: (...a: unknown[]) => sendEmail(...a), emailConfigured: () => emailConfigured() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => {
      const b = { select: () => b, eq: () => b, maybeSingle: async () => (t === "organizations" ? { data: { name: "South Haul" }, error: null } : member) };
      return b;
    },
  }),
}));

import { platformResendLink, platformShowLink } from "./platform-links";

beforeEach(() => {
  requirePlatform.mockReset().mockResolvedValue({ userId: "p1", profile: { full_name: "Pat Platform" } });
  issueLinkForMember.mockReset().mockResolvedValue({ kind: "relinked", inviteLink: LINK });
  teamDirectory.mockReset().mockResolvedValue(new Map([["u-target", { email: "dana@example.com" }]]));
  sendEmail.mockReset().mockResolvedValue({ sent: true });
  emailConfigured.mockReset().mockReturnValue(true);
  audit.mockClear();
  member.data = { user_id: "u-target" };
  roomInvitation.mockReset().mockResolvedValue(null);
  issueLinkForRow.mockReset().mockResolvedValue({ url: LINK, delivered: true, emailKind: "join" });
  touchRoomInvitation.mockClear();
});

const lastAudit = () => audit.mock.calls.at(-1)?.[0] as { organizationId: string; action: string; payload: Record<string, unknown> };

describe("platformResendLink", () => {
  it("issues a new link as the platform for the member of that room and emails it; no link back", async () => {
    const res = await platformResendLink(ROOM, MEMBER);
    expect(issueLinkForMember).toHaveBeenCalledWith({ organizationId: ROOM, userId: "u-target", actor: { kind: "platform", userId: "p1" } });
    expect(res).toEqual({ emailSent: true, emailTo: "dana@example.com" });
    const msg = sendEmail.mock.calls[0][0] as { to: string; subject: string };
    expect(msg).toMatchObject({ to: "dana@example.com", subject: "Pat Platform invited you to join South Haul on TMS" });
    expect(lastAudit()).toMatchObject({ organizationId: ROOM, action: "member.link_issued", payload: { outcome: expect.any(String) } });
    expect(JSON.stringify(audit.mock.calls)).not.toContain("token_hash");
    expect(JSON.stringify(audit.mock.calls)).not.toContain("dana@example.com");
  });

  it("sending fails again: still no link", async () => {
    sendEmail.mockResolvedValue({ sent: false, reason: "unavailable" });
    expect(await platformResendLink(ROOM, MEMBER)).toEqual({ emailSent: false, emailFailed: true, emailTo: "dana@example.com" });
  });

  it("email not set up: the link comes back, as everywhere else", async () => {
    emailConfigured.mockReturnValue(false);
    expect(await platformResendLink(ROOM, MEMBER)).toEqual({ inviteLink: LINK, emailSent: false });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("not a platform admin: refused before anything is read or issued", async () => {
    const { ActionError } = await import("./action-error");
    requirePlatform.mockRejectedValue(new ActionError("forbidden"));
    await expect(platformResendLink(ROOM, MEMBER)).rejects.toMatchObject({ code: "forbidden" });
    expect(issueLinkForMember).not.toHaveBeenCalled();
  });

  it("bad ids or a member of another room: refused, nothing issued", async () => {
    await expect(platformResendLink("x", MEMBER)).rejects.toMatchObject({ code: "invalid_input" });
    member.data = null;
    await expect(platformResendLink(ROOM, MEMBER)).rejects.toMatchObject({ code: "not_found" });
    expect(issueLinkForMember).not.toHaveBeenCalled();
  });
});

describe("platformShowLink", () => {
  it("issues a new link and returns it to the platform admin only; recorded without the link", async () => {
    const res = await platformShowLink(ROOM, MEMBER);
    expect(res).toEqual({ inviteLink: LINK });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(lastAudit()).toEqual({
      organizationId: ROOM,
      entityType: "member",
      entityId: MEMBER,
      action: "member.link_shown",
      payload: { outcome: "relinked", credentials_voided: true },
    });
    expect(JSON.stringify(audit.mock.calls)).not.toContain("token_hash");
  });

  it("not a platform admin: refused before anything is issued", async () => {
    const { ActionError } = await import("./action-error");
    requirePlatform.mockRejectedValue(new ActionError("forbidden"));
    await expect(platformShowLink(ROOM, MEMBER)).rejects.toMatchObject({ code: "forbidden" });
    expect(issueLinkForMember).not.toHaveBeenCalled();
  });
});

describe("a room invitation's row (migration 0026)", () => {
  beforeEach(() => {
    member.data = null;
    roomInvitation.mockResolvedValue({ id: MEMBER, email: "lee@example.com", kind: "existing", user_id: "u-lee" });
  });

  it("Send again: a new invitation link, the join email to the invitation's address, audited like any new link", async () => {
    const res = await platformResendLink(ROOM, MEMBER);
    expect(touchRoomInvitation).toHaveBeenCalledWith({ organizationId: ROOM, id: MEMBER, by: "p1" });
    expect(issueLinkForRow).toHaveBeenCalledWith(expect.objectContaining({ actor: { kind: "platform", userId: "p1" } }));
    expect(issueLinkForMember).not.toHaveBeenCalled();
    expect(res).toEqual({ emailSent: true, emailTo: "lee@example.com" });
    expect((sendEmail.mock.calls[0][0] as { subject: string }).subject).toBe("You were invited to join South Haul on TMS");
    expect(lastAudit().payload).toEqual({ outcome: "relinked", credentials_voided: true });
  });

  it("not delivered: nothing sent, the same answer", async () => {
    issueLinkForRow.mockResolvedValue({ url: LINK, delivered: false, emailKind: "join" });
    expect(await platformResendLink(ROOM, MEMBER)).toEqual({ emailSent: true, emailTo: "lee@example.com" });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("Show link: the invitation's new link", async () => {
    expect(await platformShowLink(ROOM, MEMBER)).toEqual({ inviteLink: LINK });
    expect(lastAudit().action).toBe("member.link_shown");
  });
});

describe("a new account's pending row (H1)", () => {
  beforeEach(() => {
    member.data = null;
    roomInvitation.mockResolvedValue({ id: MEMBER, email: "new@example.com", kind: "new", user_id: "u-new" });
    issueLinkForRow.mockResolvedValue({ url: LINK, delivered: true, emailKind: "invite" });
  });

  it("Send again: the row's link by what is behind it (a new account's set-password link), touched first, the invite email", async () => {
    const res = await platformResendLink(ROOM, MEMBER);
    expect(issueLinkForRow).toHaveBeenCalledWith(expect.objectContaining({ row: expect.objectContaining({ kind: "new" }) }));
    expect(touchRoomInvitation).toHaveBeenCalled();
    expect(res).toEqual({ emailSent: true, emailTo: "new@example.com" });
    expect((sendEmail.mock.calls[0][0] as { subject: string }).subject).toBe("Pat Platform invited you to join South Haul on TMS");
  });
});
