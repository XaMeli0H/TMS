import { linkForBrowser } from "./email-note";
import { inviteAuditPayload } from "./invite-notice";
import { inviteDecision, type AccountState, type ActorKind } from "./invite-policy";
import {
  atLeast,
  changeFloorMs,
  INVITATION_DAILY_CAP,
  INVITATION_OPEN_CAP,
  invitationDelivery,
  inviteSuccess,
  INVITE_RESPONSE_FLOOR_MS,
  responseFloorMs,
  silentEmailOutcome,
  type DeliveryFacts,
} from "./invitation-policy";

const A = "room-a";
const B = "room-b";

const base: AccountState = { authUser: true, claim: null, enrolled: true, emailMismatch: false, halfFinished: false, isPlatformAdmin: false, rooms: [] };

/** Every kind of address a room admin may type that is not on the team, with what the database would find. */
const STATES: { label: string; account: AccountState; delivery: DeliveryFacts | null }[] = [
  { label: "no account anywhere", account: { ...base, authUser: false, enrolled: false }, delivery: null },
  { label: "established, member of another room", account: { ...base, rooms: [B] }, delivery: deliverable() },
  { label: "established, in no room", account: base, delivery: deliverable() },
  { label: "established, deactivated in another room", account: { ...base, rooms: [B] }, delivery: deliverable() },
  { label: "still waiting on another room's first invite (locked by it)", account: { ...base, enrolled: false, claim: { organizationId: B, userId: "u1" }, rooms: [B] }, delivery: deliverable({ banned: true, pendingFirstInvite: true }) },
  { label: "another room's claim, no Auth user yet", account: { ...base, authUser: false, enrolled: false, claim: { organizationId: B, userId: null } }, delivery: deliverable({ account: false }) },
  { label: "banned account", account: { ...base, rooms: [B] }, delivery: deliverable({ banned: true }) },
  { label: "a platform administrator's address", account: { ...base, isPlatformAdmin: true }, delivery: deliverable({ isPlatformAdmin: true }) },
  { label: "Auth email changed behind another room's claim", account: { ...base, enrolled: false, emailMismatch: true, claim: { organizationId: B, userId: "u1" }, rooms: [B] }, delivery: deliverable({ addressMatches: false }) },
  { label: "already has 5 open invitations", account: { ...base, rooms: [B] }, delivery: deliverable({ openElsewhere: INVITATION_OPEN_CAP }) },
];

function deliverable(extra: Partial<DeliveryFacts> = {}): DeliveryFacts {
  return { account: true, isPlatformAdmin: false, banned: false, pendingFirstInvite: false, addressMatches: true, memberOfRoom: false, openElsewhere: 0, sentToday: 0, ...extra };
}

describe("invitationDelivery (the database's rule, room_invitation_delivery and _link)", () => {
  const ROWS: [string, DeliveryFacts, ReturnType<typeof invitationDelivery>][] = [
    ["an established account", deliverable(), { deliver: true }],
    ["locked by its own unfinished first invite: sent, it can finish that and then accept", deliverable({ banned: true, pendingFirstInvite: true }), { deliver: true }],
    ["no account at the address", deliverable({ account: false }), { deliver: false, reason: "no_account" }],
    ["a platform administrator", deliverable({ isPlatformAdmin: true }), { deliver: false, reason: "platform_admin" }],
    ["banned otherwise", deliverable({ banned: true }), { deliver: false, reason: "banned" }],
    ["the address is no longer the account's", deliverable({ addressMatches: false }), { deliver: false, reason: "address" }],
    ["already a member of the room", deliverable({ memberOfRoom: true }), { deliver: false, reason: "member" }],
    ["one under the open cap", deliverable({ openElsewhere: INVITATION_OPEN_CAP - 1 }), { deliver: true }],
    ["at the open cap", deliverable({ openElsewhere: INVITATION_OPEN_CAP }), { deliver: false, reason: "open_cap" }],
    ["one under the daily cap", deliverable({ sentToday: INVITATION_DAILY_CAP - 1 }), { deliver: true }],
    ["at the daily cap", deliverable({ sentToday: INVITATION_DAILY_CAP }), { deliver: false, reason: "daily_cap" }],
  ];
  for (const [label, facts, expected] of ROWS) it(label, () => expect(invitationDelivery(facts)).toEqual(expected));

  it("the caps are small: an address is no email cannon", () => {
    expect(INVITATION_OPEN_CAP).toBe(5);
    expect(INVITATION_DAILY_CAP).toBe(3);
  });
});

/**
 * What the inviter is shown and what the room's audit gets for one address,
 * following the decision and, for an invitation, the database's delivery rule;
 * email set up (the send succeeds) or not. The way inviteMember builds it
 * (src/lib/actions/team.ts), from the same functions.
 */
function inviterSees(account: AccountState, delivery: DeliveryFacts | null, actor: ActorKind, emailReady: boolean) {
  const d = inviteDecision({ account, room: A, actor, addExisting: false });
  if (d.kind === "refuse" || d.kind === "already_member") return { refused: d.kind === "refuse" ? d.code : d.kind };
  const kind = d.kind === "invitation" ? "invited" : d.kind === "resume" ? "resumed" : d.kind === "create" ? "created" : "takeover";
  const delivered = d.kind === "invitation" ? invitationDelivery(delivery ?? deliverable({ account: false })).deliver : true;
  const to = "dana@example.com";
  const mail = delivered ? (emailReady ? { emailSent: true, emailTo: to } : { emailSent: false }) : silentEmailOutcome(to, emailReady);
  const link = "https://tms.example/auth/callback?token_hash=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&type=invite";
  return {
    result: inviteSuccess({ memberId: "m1", link: linkForBrowser(link, mail), mail }),
    audit: inviteAuditPayload({ kind, voided: false, existingMember: false }, { is_owner: false, is_active: true, title: null, module_access: {} }, mail.emailSent),
  };
}

describe("the inviting room admin sees one outcome for every address not on the team", () => {
  for (const emailReady of [true, false]) {
    it(`email ${emailReady ? "set up" : "not set up"}: the same result and the same audit row for every account state`, () => {
      const seen = STATES.map((st) => JSON.stringify(inviterSees(st.account, st.delivery, "room_admin", emailReady)));
      expect(new Set(seen).size).toBe(1);
      expect(JSON.parse(seen[0])).toEqual({
        result: emailReady ? { memberId: "m1", emailSent: true, emailTo: "dana@example.com" } : { memberId: "m1", inviteLink: expect.stringContaining("/auth/callback?token_hash="), emailSent: false },
        audit: { outcome: "created", credentials_voided: false, membership: "created", after: { is_owner: false, is_active: true, title: null, module_access: {} }, email_sent: emailReady },
      });
    });
  }

  it("a platform admin without the box: the same, except a platform administrator's address, refused by name", () => {
    for (const st of STATES) {
      const seen = inviterSees(st.account, st.delivery, "platform", true);
      if (st.account.isPlatformAdmin) expect(seen).toEqual({ refused: "invite_platform_admin" });
      else expect(seen).toEqual(inviterSees(STATES[0].account, null, "room_admin", true));
    }
  });
});

describe("silentEmailOutcome and inviteSuccess", () => {
  it("nothing sent on purpose reads as sent when email is set up, and as 'not set up' otherwise", () => {
    expect(silentEmailOutcome("a@b.co", true)).toEqual({ emailSent: true, emailTo: "a@b.co" });
    expect(silentEmailOutcome("a@b.co", false)).toEqual({ emailSent: false });
  });

  it("carries the link only when there is one to show, and a notice only when given", () => {
    expect(inviteSuccess({ memberId: "m", link: undefined, mail: { emailSent: true, emailTo: "x@y.co" } })).toEqual({ memberId: "m", emailSent: true, emailTo: "x@y.co" });
    expect(inviteSuccess({ memberId: "m", link: "L", mail: { emailSent: false }, notice: "N" })).toEqual({ memberId: "m", inviteLink: "L", notice: "N", emailSent: false });
  });
});

describe("atLeast: the answer never comes sooner than the floor", () => {
  const clock = () => {
    let t = 1000;
    const slept: number[] = [];
    return { now: () => t, sleep: async (ms: number) => void (slept.push(ms), (t += ms)), advance: (ms: number) => (t += ms), slept };
  };

  it("pads a fast success up to the floor", async () => {
    const c = clock();
    await expect(atLeast(1500, async () => (c.advance(200), "ok"), c)).resolves.toBe("ok");
    expect(c.slept).toEqual([1300]);
  });

  it("pads a fast failure the same way, and passes the error on", async () => {
    const c = clock();
    await expect(atLeast(1500, async () => (c.advance(50), Promise.reject(new Error("refused"))), c)).rejects.toThrow("refused");
    expect(c.slept).toEqual([1450]);
  });

  it("never cuts a slow one short and adds nothing to it", async () => {
    const c = clock();
    await atLeast(1500, async () => void c.advance(2000), c);
    expect(c.slept).toEqual([]);
  });

  it("is off in the test run and on everywhere else", () => {
    expect(responseFloorMs("test")).toBe(0);
    expect(responseFloorMs("production")).toBe(INVITE_RESPONSE_FLOOR_MS);
    expect(responseFloorMs("development")).toBe(INVITE_RESPONSE_FLOOR_MS);
    expect(changeFloorMs("test")).toBe(0);
    expect(changeFloorMs("production")).toBeGreaterThan(0);
  });
});
