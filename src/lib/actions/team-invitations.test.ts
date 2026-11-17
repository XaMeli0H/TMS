// The team actions with a room invitation (migration 0026) next to a new
// account's invite: what the inviting room admin gets back, and what the room's
// audit gets, must be the same whether the address already had an account or
// not, and whether the invitation was really sent or not (owner's decision,
// 2026-11-17). Every action takes either kind of row by its id.
import { errorMessage } from "@/lib/errors/messages";
import { ActionError } from "./action-error";

const ROOM = "00000000-0000-4000-8000-0000000000aa";
const MEMBER = "00000000-0000-4000-8000-0000000000bb";
const INVITATION = "00000000-0000-4000-8000-0000000000cc";
const V1 = "2026-11-14T12:00:00.123456+00:00";
const LINK = "https://tms.example/auth/callback?token_hash=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&type=invite";

const inviteToRoom = vi.fn();
const startRoomInvite = vi.fn();
const completeRoomInvite = vi.fn();
const issueLinkForMember = vi.fn();
const deactivateMember = vi.fn();
const roomInvitation = vi.fn();
const changeRoomInvitation = vi.fn();
const reissueRoomInvitation = vi.fn();
const teamDirectory = vi.fn();
const sendEmail = vi.fn();
const emailConfigured = vi.fn(() => true);
const recordAuditEvent = vi.fn(async (e: unknown) => void e);
const recordLinkDelivery = vi.fn(async (e: unknown) => void e);
let platform = false;
let liveRooms = 1;
const recordPlatformOnlyAuditEvent = vi.fn(async (e: unknown) => void e);

const memberRow = { id: MEMBER, organization_id: ROOM, user_id: "u-new", is_owner: false, is_active: true, title: "Dispatcher", module_access: { loads: "view" }, created_at: V1, updated_at: V1 };
const invitationRow = { id: INVITATION, organization_id: ROOM, user_id: "u-existing", kind: "existing", email: "lee@example.com", full_name: "Lee Typed", title: "Dispatcher", is_owner: false, is_active: true, module_access: { loads: "view" }, created_at: V1, updated_at: V1 };

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: unknown) => recordAuditEvent(e) }));
vi.mock("@/lib/platform/audit", () => ({ recordPlatformOnlyAuditEvent: (e: unknown) => recordPlatformOnlyAuditEvent(e) }));
vi.mock("@/lib/platform/invites", () => ({
  deactivateMember: (...a: unknown[]) => deactivateMember(...a),
  inviteToRoom: (...a: unknown[]) => inviteToRoom(...a),
  issueLinkForMember: (...a: unknown[]) => issueLinkForMember(...a),
  startRoomInvite: (...a: unknown[]) => startRoomInvite(...a),
  completeRoomInvite: (...a: unknown[]) => completeRoomInvite(...a),
  issueLinkForRow: (...a: unknown[]) => reissueRoomInvitation(...a),
}));
vi.mock("@/lib/platform/room-invitations", () => ({
  roomInvitation: (...a: unknown[]) => roomInvitation(...a),
  roomLiveOwners: async () => 2,
  roomRealOwners: async () => 2,
  liveRoomCount: async () => liveRooms,
  changeRoomInvitation: (...a: unknown[]) => changeRoomInvitation(...a),
  touchRoomInvitation: async () => undefined,
  recordLinkDelivery: (e: unknown) => recordLinkDelivery(e),
  warnIfEmailUnsetWithManyRooms: async () => undefined,
}));
vi.mock("@/lib/platform/team-directory", () => ({ teamDirectory: (...a: unknown[]) => teamDirectory(...a) }));
vi.mock("@/lib/email/send", () => ({ sendEmail: (...a: unknown[]) => sendEmail(...a), emailConfigured: () => emailConfigured() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const filters: Record<string, unknown> = {};
    const b = {
      select: () => b,
      eq: (k: string, v: unknown) => ((filters[k] = v), b),
      update: () => b,
      maybeSingle: async () => ({ data: filters.id === MEMBER ? { ...memberRow } : null, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [{ id: MEMBER }], error: null }).then(ok),
    };
    return { from: () => b };
  },
}));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async () => ({
    userId: "u-admin",
    email: "ann@example.com",
    profile: { full_name: "Ann Admin" },
    isPlatformAdmin: platform,
    member: platform ? null : { id: "m-admin", organization_id: ROOM, user_id: "u-admin", is_owner: true, is_active: true, title: null, module_access: {}, created_at: V1, updated_at: V1 },
    organization: { id: ROOM, name: "Demo Freight", timezone: "America/Chicago", enabled_modules: ["loads"], settings: {}, archived_at: null, created_at: V1, updated_at: V1 },
    timezone: "America/Chicago",
    memberships: [],
  }),
}));

import { inviteMember, regenerateInviteLink, setMemberActive, updateMember } from "./team";

const outcome = (kind: "created" | "invited", delivered = true) => ({
  kind,
  memberId: "m-row",
  userId: kind === "created" ? "u-new" : "u-existing",
  inviteLink: LINK,
  delivered,
  voided: false,
  firstInvitedBy: null,
  otherRooms: [],
  existingMember: false,
});

function inviteForm(): FormData {
  const f = new FormData();
  f.set("room_id", ROOM);
  f.set("email", "Lee@Example.com");
  f.set("full_name", "Lee Typed");
  f.set("title", "Dispatcher");
  f.set("module_access", JSON.stringify({ loads: "view" }));
  return f;
}

const lastAudit = () => recordAuditEvent.mock.calls.at(-1)?.[0] as { action: string; entityId: string; payload: Record<string, unknown> };

beforeEach(() => {
  platform = false;
  liveRooms = 1;
  recordPlatformOnlyAuditEvent.mockClear();
  delete process.env.INVITE_LINKS_WITHOUT_EMAIL;
  inviteToRoom.mockReset();
  startRoomInvite.mockReset().mockResolvedValue("m-row");
  completeRoomInvite.mockReset();
  issueLinkForMember.mockReset().mockResolvedValue({ kind: "relinked", inviteLink: LINK });
  deactivateMember.mockReset().mockResolvedValue({ linkVoided: true });
  roomInvitation.mockReset().mockImplementation(async (_room: string, id: string) => (id === INVITATION ? { ...invitationRow } : null));
  changeRoomInvitation.mockReset().mockResolvedValue({ linkVoided: true });
  reissueRoomInvitation.mockReset().mockResolvedValue({ url: LINK, delivered: true, emailKind: "join" });
  teamDirectory.mockReset().mockResolvedValue(new Map([["u-new", { email: "lee@example.com", fullName: "Lee Typed" }]]));
  sendEmail.mockReset().mockResolvedValue({ sent: true });
  emailConfigured.mockReset().mockReturnValue(true);
  recordAuditEvent.mockClear();
  recordLinkDelivery.mockClear();
});

/** One invite with this outcome: what the browser got, the audit payload, and what was emailed. */
async function invite(o: ReturnType<typeof outcome>) {
  // A room admin with email set up goes through startRoomInvite and completeRoomInvite (after the answer); anyone else through inviteToRoom.
  if (platform || !emailConfigured()) inviteToRoom.mockResolvedValueOnce(o);
  else completeRoomInvite.mockResolvedValueOnce(o);
  sendEmail.mockClear();
  const res = await inviteMember(undefined, inviteForm());
  return { res, audit: lastAudit().payload, sent: sendEmail.mock.calls.map((c) => (c[0] as { subject: string }).subject) };
}

describe("inviteMember: a new account and an existing one look the same to the room admin", () => {
  it("email set up: the same answer and audit row for a new account, an invitation sent and one not sent", async () => {
    const created = await invite(outcome("created"));
    const invited = await invite(outcome("invited"));
    const silent = await invite(outcome("invited", false));
    expect(created.res).toEqual({ memberId: "m-row", emailSent: true, emailTo: "lee@example.com" });
    expect(invited.res).toEqual(created.res);
    expect(silent.res).toEqual(created.res);
    expect(invited.audit).toEqual(created.audit);
    expect(silent.audit).toEqual(created.audit);
    expect(created.audit).not.toHaveProperty("user_id");
    // Behind the same answer: a set-password email, a join email, and nothing.
    expect(created.sent).toEqual(["Ann Admin invited you to join Demo Freight on TMS"]);
    expect(invited.sent).toEqual(["You were invited to join Demo Freight on TMS"]);
    expect(silent.sent).toEqual([]);
  });

  it("H1/L1: a room admin's answer, audit row and pending-row write come before anything is known about the address, and are the same for every address", async () => {
    const seen: string[] = [];
    for (const o of [outcome("created"), outcome("invited"), outcome("invited", false)]) {
      startRoomInvite.mockClear();
      const r = await invite(o);
      const args = startRoomInvite.mock.calls[0][0] as Record<string, unknown>;
      seen.push(JSON.stringify({ res: r.res, audit: r.audit, args }));
    }
    expect(new Set(seen).size).toBe(1);
    expect(inviteToRoom).not.toHaveBeenCalled();
  });

  it("email not set up: the link is shown for every kind, the same shape", async () => {
    emailConfigured.mockReturnValue(false);
    sendEmail.mockResolvedValue({ sent: false, reason: "not_configured" });
    const created = await invite(outcome("created"));
    const invited = await invite(outcome("invited"));
    const silent = await invite(outcome("invited", false));
    expect(created.res).toEqual({ inviteLink: LINK, memberId: "m-row", emailSent: false });
    expect(invited.res).toEqual(created.res);
    expect(silent.res).toEqual(created.res);
    expect(silent.audit).toEqual(created.audit);
  });

  it("0029 (C1): email not set up and more than one live room: a room admin is refused before anything is written; a platform admin is not", async () => {
    emailConfigured.mockReturnValue(false);
    liveRooms = 2;
    const refused = await inviteMember(undefined, inviteForm());
    expect(refused).toEqual({ error: errorMessage("email_not_set_up") });
    expect(errorMessage("email_not_set_up")).toMatch(/^Email is not set up\. Ask the platform administrator/);
    expect(inviteToRoom).not.toHaveBeenCalled();
    expect(startRoomInvite).not.toHaveBeenCalled();
    expect(recordAuditEvent).not.toHaveBeenCalled();
    await expect(regenerateInviteLink(ROOM, INVITATION)).rejects.toMatchObject({ code: "email_not_set_up" });
    await expect(regenerateInviteLink(ROOM, MEMBER)).rejects.toMatchObject({ code: "email_not_set_up" });
    expect(reissueRoomInvitation).not.toHaveBeenCalled();
    expect(issueLinkForMember).not.toHaveBeenCalled();
    platform = true;
    inviteToRoom.mockResolvedValue(outcome("created"));
    expect((await inviteMember(undefined, inviteForm())).inviteLink).toBe(LINK);
    expect((await regenerateInviteLink(ROOM, INVITATION)).inviteLink).toBe(LINK);
  });

  it("0029 (C1): one live room, email set up, or the operator's explicit override: a room admin is not refused", async () => {
    emailConfigured.mockReturnValue(false);
    inviteToRoom.mockResolvedValue(outcome("created"));
    expect((await inviteMember(undefined, inviteForm())).inviteLink).toBe(LINK);
    liveRooms = 3;
    process.env.INVITE_LINKS_WITHOUT_EMAIL = "allow";
    expect((await inviteMember(undefined, inviteForm())).inviteLink).toBe(LINK);
    delete process.env.INVITE_LINKS_WITHOUT_EMAIL;
    emailConfigured.mockReturnValue(true);
    expect((await inviteMember(undefined, inviteForm())).error).toBeUndefined();
  });

  it("0029 (C2): a platform admin's takeover is a plain creation in the room's audit; the detail goes to the platform's own record", async () => {
    platform = true;
    emailConfigured.mockReturnValue(false);
    inviteToRoom.mockResolvedValue({ ...outcome("created"), kind: "takeover", voided: true, otherRooms: [{ id: "r2", name: "South" }] });
    await inviteMember(undefined, inviteForm());
    const takeover = lastAudit();
    inviteToRoom.mockResolvedValue(outcome("created"));
    await inviteMember(undefined, inviteForm());
    expect(takeover.payload).toEqual(lastAudit().payload);
    expect(takeover.payload.outcome).toBe("created");
    expect(recordPlatformOnlyAuditEvent).toHaveBeenCalledTimes(1);
    expect(recordPlatformOnlyAuditEvent.mock.calls[0][0]).toMatchObject({ organizationId: ROOM, action: "member.takeover", payload: { outcome: "takeover", credentials_voided: true, other_rooms: ["r2"] } });
  });

  it("the email service failing changes nothing a room admin sees; the truth is stored for platform admins", async () => {
    const ok = await invite(outcome("created"));
    sendEmail.mockResolvedValue({ sent: false, reason: "unavailable" });
    recordLinkDelivery.mockClear();
    const failed = await invite(outcome("created"));
    const failedInvitation = await invite(outcome("invited"));
    expect(failed.res).toEqual(ok.res);
    expect(failedInvitation.res).toEqual(ok.res);
    expect(failed.audit).toEqual(ok.audit);
    expect(recordLinkDelivery.mock.calls.map((c) => c[0])).toEqual([
      { organizationId: ROOM, target: { kind: "invitation", id: "m-row" }, state: "failed" },
      { organizationId: ROOM, target: { kind: "invitation", id: "m-row" }, state: "failed" },
    ]);
  });

  it("an invitation held back is stored as not sent", async () => {
    recordLinkDelivery.mockClear();
    await invite(outcome("invited", false));
    expect(recordLinkDelivery).toHaveBeenCalledWith({ organizationId: ROOM, target: { kind: "invitation", id: "m-row" }, state: "suppressed" });
  });

  it("a platform admin is told a failed send as it is", async () => {
    platform = true;
    sendEmail.mockResolvedValue({ sent: false, reason: "unavailable" });
    const res = (await invite(outcome("created"))).res;
    expect(res).toMatchObject({ emailSent: false, emailFailed: true, emailTo: "lee@example.com" });
  });

  it("a room admin's New invite link: a failed send reads as sent", async () => {
    const ok = await regenerateInviteLink(ROOM, INVITATION);
    sendEmail.mockResolvedValue({ sent: false, reason: "refused" });
    expect(await regenerateInviteLink(ROOM, INVITATION)).toEqual(ok);
    expect(await regenerateInviteLink(ROOM, MEMBER)).toEqual(ok);
  });

  it("no notice for a room admin; a platform admin is told it was an invitation", async () => {
    expect((await invite(outcome("invited"))).res).not.toHaveProperty("notice");
    platform = true;
    expect((await invite(outcome("invited"))).res.notice).toMatch(/invitation/);
    expect((await invite(outcome("created"))).res).not.toHaveProperty("notice");
  });

  it("the inviter's name goes to the invite flow for the acceptance page", async () => {
    await invite(outcome("invited"));
    expect(startRoomInvite).toHaveBeenCalledWith(expect.objectContaining({ inviterName: "Ann Admin", fullName: "Lee Typed", email: "lee@example.com" }));
  });

  it("an address already on the team is the only refusal, on the email field", async () => {
    inviteToRoom.mockRejectedValueOnce(new ActionError("already_member"));
    startRoomInvite.mockRejectedValueOnce(new ActionError("already_member"));
    const res = await inviteMember(undefined, inviteForm());
    expect(res.field).toBe("email");
    expect(res.error).toBeTruthy();
  });
});

describe("New invite link on either kind of row", () => {
  it("the same answer and audit row; the invitation's link goes to its address as a join email", async () => {
    const member = await regenerateInviteLink(ROOM, MEMBER);
    const memberAudit = lastAudit().payload;
    const invited = await regenerateInviteLink(ROOM, INVITATION);
    expect(reissueRoomInvitation).toHaveBeenCalledWith(expect.objectContaining({ row: expect.objectContaining({ id: INVITATION }) }));
    expect(invited).toEqual(member);
    expect(lastAudit().payload).toEqual(memberAudit);
    expect(lastAudit().payload).toEqual({ outcome: "relinked", credentials_voided: true });
    expect((sendEmail.mock.calls.at(-1)?.[0] as { to: string; subject: string })).toMatchObject({ to: "lee@example.com", subject: "You were invited to join Demo Freight on TMS" });
  });

  it("not delivered: nothing sent, the same answer", async () => {
    reissueRoomInvitation.mockResolvedValue({ url: LINK, delivered: false, emailKind: "join" });
    const member = await regenerateInviteLink(ROOM, MEMBER);
    sendEmail.mockClear();
    expect(await regenerateInviteLink(ROOM, INVITATION)).toEqual(member);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("an id that is neither: not found", async () => {
    await expect(regenerateInviteLink(ROOM, "00000000-0000-4000-8000-0000000000dd")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("Deactivate and Edit on either kind of row", () => {
  it("Deactivate: the same audit row; the invitation is written through its own function with its version", async () => {
    await setMemberActive(ROOM, MEMBER, false);
    const memberAudit = lastAudit().payload;
    await setMemberActive(ROOM, INVITATION, false);
    expect(lastAudit().payload).toEqual(memberAudit);
    expect(lastAudit().payload).toEqual({ before: { is_active: true }, after: { is_active: false }, invite_link_voided: true });
    expect(changeRoomInvitation).toHaveBeenCalledWith({
      organizationId: ROOM,
      id: INVITATION,
      expectedUpdatedAt: V1,
      actorId: "u-admin",
      next: { is_owner: false, is_active: false, title: "Dispatcher", module_access: { loads: "view" } },
    });
  });

  it("a refusal of the invitation's function comes back as the member's would", async () => {
    changeRoomInvitation.mockRejectedValueOnce(new ActionError("last_owner"));
    await expect(setMemberActive(ROOM, INVITATION, false)).rejects.toMatchObject({ code: "last_owner" });
  });

  it("Edit: the same audit row, and a stale invitation is record_changed like a stale member", async () => {
    const form = (id: string) => {
      const f = new FormData();
      f.set("room_id", ROOM);
      f.set("member_id", id);
      f.set("title", "Planner");
      f.set("module_access", JSON.stringify({ loads: "edit" }));
      f.set("updated_at", V1);
      return f;
    };
    expect(await updateMember(undefined, form(MEMBER))).toEqual({ saved: true });
    const memberAudit = lastAudit().payload;
    expect(await updateMember(undefined, form(INVITATION))).toEqual({ saved: true });
    expect(lastAudit().payload).toEqual(memberAudit);
    changeRoomInvitation.mockRejectedValueOnce(new ActionError("stale_record"));
    expect(await updateMember(undefined, form(INVITATION))).toEqual({ error: errorMessage("record_changed") });
  });
});
