import { linkForBrowser } from "./email-note";
import { inviteAuditPayload } from "./invite-notice";
import { inviteDecision, type AccountState, type ActorKind } from "./invite-policy";
import {
  INVITE_DAILY_CAP_PER_ADMIN,
  linksNeedEmail,
  linksWithoutEmailAllowed,
  ROOM_LINK_DAILY_CAP,
  atLeast,
  changeFloorMs,
  INVITATION_DAILY_CAP,
  INVITATION_OPEN_CAP,
  DECLINE_QUIET_DAYS,
  deliveryState,
  inviterMailView,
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
  { label: "declined this room's invitation a week ago", account: { ...base, rooms: [B] }, delivery: deliverable({ declinedRecently: true }) },
  { label: "this invitation already had 3 links today", account: { ...base, rooms: [B] }, delivery: deliverable({ sentToday: INVITATION_DAILY_CAP }) },
];

function deliverable(extra: Partial<DeliveryFacts> = {}): DeliveryFacts {
  return { account: true, isPlatformAdmin: false, banned: false, pendingFirstInvite: false, addressMatches: true, memberOfRoom: false, declinedRecently: false, sentToday: 0, ...extra };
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
    ["declined fewer than 30 days ago: this room sends nothing", deliverable({ declinedRecently: true }), { deliver: false, reason: "declined_recently" }],
    ["one under the daily cap", deliverable({ sentToday: INVITATION_DAILY_CAP - 1 }), { deliver: true }],
    ["at the daily cap", deliverable({ sentToday: INVITATION_DAILY_CAP }), { deliver: false, reason: "daily_cap" }],
  ];
  for (const [label, facts, expected] of ROWS) it(label, () => expect(invitationDelivery(facts)).toEqual(expected));

  it("the caps: 3 links a day per invitation; 20 open links per account, the oldest expiring; 30 quiet days after a decline", () => {
    expect(INVITATION_DAILY_CAP).toBe(3);
    expect(INVITATION_OPEN_CAP).toBe(20);
    expect(DECLINE_QUIET_DAYS).toBe(30);
  });
});

/**
 * What the inviter is shown and what the room's audit gets for one address,
 * following the decision and, for an invitation, the database's delivery rule;
 * email set up (the send succeeds) or not. The way inviteMember builds it
 * (src/lib/actions/team.ts), from the same functions.
 */
function inviterSees(account: AccountState, delivery: DeliveryFacts | null, actor: ActorKind, emailReady: boolean, send: "sent" | "failed" = "sent") {
  const d = inviteDecision({ account, room: A, actor, addExisting: false });
  if (d.kind === "refuse" || d.kind === "already_member") return { refused: d.kind === "refuse" ? d.code : d.kind };
  const kind = d.kind === "invitation" ? "invited" : d.kind === "resume" ? "resumed" : d.kind === "create" ? "created" : "takeover";
  const delivered = d.kind === "invitation" ? invitationDelivery(delivery ?? deliverable({ account: false })).deliver : true;
  const to = "dana@example.com";
  const actual = !emailReady ? { emailSent: false } : !delivered ? silentEmailOutcome(to, true) : send === "sent" ? { emailSent: true, emailTo: to } : { emailSent: false, emailFailed: true, emailTo: to };
  const mail = inviterMailView(actual, to, emailReady, actor === "platform");
  const link = "https://tms.example/auth/callback?token_hash=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&type=invite";
  return {
    result: inviteSuccess({ memberId: "m1", link: linkForBrowser(link, mail), mail }),
    audit: inviteAuditPayload({ kind, voided: false, existingMember: false }, { is_owner: false, is_active: true, title: null, module_access: {} }),
  };
}

describe("the inviting room admin sees one outcome for every address not on the team", () => {
  for (const [emailReady, send] of [[true, "sent"], [true, "failed"], [false, "sent"]] as const) {
    it(`email ${emailReady ? `set up, the send ${send}` : "not set up"}: the same result and the same audit row for every account state`, () => {
      const seen = STATES.map((st) => JSON.stringify(inviterSees(st.account, st.delivery, "room_admin", emailReady, send)));
      expect(new Set(seen).size).toBe(1);
      expect(JSON.parse(seen[0])).toEqual({
        result: emailReady ? { memberId: "m1", emailSent: true, emailTo: "dana@example.com" } : { memberId: "m1", inviteLink: expect.stringContaining("/auth/callback?token_hash="), emailSent: false },
        audit: { outcome: "created", credentials_voided: false, membership: "created", after: { is_owner: false, is_active: true, title: null, module_access: {} } },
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

describe("the truth about the email is for platform admins only", () => {
  const to = "dana@example.com";
  it("a platform admin sees a failed send as failed; a room admin never does", () => {
    const failed = { emailSent: false, emailFailed: true, emailTo: to };
    expect(inviterMailView(failed, to, true, true)).toEqual(failed);
    expect(inviterMailView(failed, to, true, false)).toEqual({ emailSent: true, emailTo: to });
    expect(inviterMailView({ emailSent: false }, to, false, false)).toEqual({ emailSent: false });
  });

  it("the stored state: delivered, failed, suppressed; nothing when email is not set up", () => {
    expect(deliveryState(true, { emailSent: true, emailTo: to }, true)).toBe("delivered");
    expect(deliveryState(true, { emailSent: false, emailFailed: true }, true)).toBe("failed");
    expect(deliveryState(false, { emailSent: true, emailTo: to }, true)).toBe("suppressed");
    expect(deliveryState(true, { emailSent: false }, false)).toBeNull();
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

describe("0029: links without email (review C1)", () => {
  const base = { platform: false, emailReady: false, liveRooms: 2, allowWithoutEmail: false };
  it("refuses a room admin only with email unset and more than one live room", () => {
    expect(linksNeedEmail(base)).toBe(true);
    expect(linksNeedEmail({ ...base, liveRooms: 1 })).toBe(false);
    expect(linksNeedEmail({ ...base, emailReady: true })).toBe(false);
    expect(linksNeedEmail({ ...base, platform: true })).toBe(false);
    expect(linksNeedEmail({ ...base, allowWithoutEmail: true })).toBe(false);
  });
  it("the override is exactly INVITE_LINKS_WITHOUT_EMAIL=allow", () => {
    expect(linksWithoutEmailAllowed({ INVITE_LINKS_WITHOUT_EMAIL: "allow" })).toBe(true);
    for (const v of [undefined, "", "1", "true", "ALLOW", "yes"]) expect(linksWithoutEmailAllowed({ INVITE_LINKS_WITHOUT_EMAIL: v })).toBe(false);
  });
  it("the caps", () => {
    expect(ROOM_LINK_DAILY_CAP).toBe(3);
    expect(INVITE_DAILY_CAP_PER_ADMIN).toBe(50);
  });
});
