import { invitationNotice, inviteAuditPayload, linkAuditPayload, takeoverNotice } from "./invite-notice";

const base = { kind: "takeover" as const, firstInvitedBy: null, otherRooms: [], existingMember: false };

describe("takeoverNotice", () => {
  it("says nothing for a new account or a resumed invite", () => {
    expect(takeoverNotice({ ...base, kind: "created" })).toBeUndefined();
    expect(takeoverNotice({ ...base, kind: "resumed" })).toBeUndefined();
  });

  it("names the first room and the other rooms of a taken-over account", () => {
    const text = takeoverNotice({ ...base, firstInvitedBy: { id: "r1", name: "North Freight" }, otherRooms: [{ id: "r1", name: "North Freight" }, { id: "r2", name: "South Haul" }] });
    expect(text).toMatch(/^This person must set a new password with this link\./);
    expect(text).toContain("First invited by North Freight.");
    expect(text).toContain("Also a member of North Freight, South Haul.");
    expect(text).not.toContain("already on this team");
  });

  it("says an existing membership was left as it was (carried fix 4)", () => {
    expect(takeoverNotice({ ...base, existingMember: true })).toContain("They were already on this team: their rights and title were not changed.");
  });
});

describe("inviteAuditPayload (carried fix 4)", () => {
  const after = { is_owner: true, is_active: true, title: null, module_access: {} };

  it("records the written columns only when the invite created the membership", () => {
    expect(inviteAuditPayload({ kind: "created", voided: false, existingMember: false }, after, true)).toEqual({
      outcome: "created",
      credentials_voided: false,
      membership: "created",
      after,
      email_sent: true,
    });
  });

  it("records a kept membership without rights it did not write", () => {
    const p = inviteAuditPayload({ kind: "takeover", voided: true, existingMember: true }, after, false);
    expect(p).toEqual({ outcome: "takeover", credentials_voided: true, membership: "kept", email_sent: false });
    expect(p).not.toHaveProperty("after");
  });
});

describe("an invitation of an existing account, as the room's admins can read it (migration 0026)", () => {
  const after = { is_owner: false, is_active: true, title: "Dispatcher", module_access: { loads: "view" } };

  it("records exactly what a new account's invite records: no user id, outcome created", () => {
    for (const sent of [true, false]) {
      const created = inviteAuditPayload({ kind: "created", voided: false, existingMember: false }, after, sent);
      const invited = inviteAuditPayload({ kind: "invited", voided: false, existingMember: false }, after, sent);
      expect(invited).toEqual(created);
      expect(invited).not.toHaveProperty("user_id");
    }
  });

  it("a new link is recorded alike for both rows", () => {
    expect(linkAuditPayload("relinked", true)).toEqual({ outcome: "relinked", credentials_voided: true, email_sent: true });
    expect(linkAuditPayload("relinked", false)).not.toHaveProperty("user_id");
  });

  it("the platform admin's note says it was an invitation, and whether one could be sent", () => {
    expect(invitationNotice(true)).toMatch(/invitation/);
    expect(invitationNotice(true)).toMatch(/does not change/);
    expect(invitationNotice(false)).toMatch(/no invitation could be sent/);
    expect(takeoverNotice({ kind: "invited", firstInvitedBy: null, otherRooms: [], existingMember: false })).toBeUndefined();
  });
});
