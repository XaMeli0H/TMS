import { accountForInvitation, accountFromDirectory, inviteDecision, isInvitePending, relinkDecision, type AccountState, type ActorKind } from "./invite-policy";

const A = "room-a";
const B = "room-b";

const base: AccountState = { authUser: true, claim: null, enrolled: true, emailMismatch: false, halfFinished: false, isPlatformAdmin: false, rooms: [] };
const none: AccountState = { ...base, authUser: false, enrolled: false };
const established = (rooms: string[] = []): AccountState => ({ ...base, rooms });
/** An account our flow bound to a claim of `org`; `enrolled`: its password was set on the bound session. */
const claimed = (org: string, enrolled: boolean, rooms: string[] = [org], extra: Partial<AccountState> = {}): AccountState => ({
  ...base,
  claim: { organizationId: org, userId: "u1" },
  enrolled,
  rooms,
  ...extra,
});
const platformAdmin: AccountState = { ...base, isPlatformAdmin: true };
const unboundClaim = (org: string): AccountState => ({ ...none, claim: { organizationId: org, userId: null } });
const halfFinished = (org: string): AccountState => ({ ...base, enrolled: false, claim: { organizationId: org, userId: null }, halfFinished: true });
const mismatch = (org: string, rooms: string[] = [org]): AccountState => ({ ...claimed(org, false, rooms), emailMismatch: true });

type Row<T> = [string, AccountState, string, ActorKind, boolean, T];

describe("inviteDecision", () => {
  const ROWS: Row<ReturnType<typeof inviteDecision>>[] = [
    ["new email, room admin", none, A, "room_admin", false, { kind: "create" }],
    ["new email, platform", none, A, "platform", false, { kind: "create" }],
    ["new email, platform with the box", none, A, "platform", true, { kind: "create" }],
    ["already in this room, room admin", claimed(A, false), A, "room_admin", false, { kind: "already_member" }],
    ["already in this room, room admin posts the box", established([A]), A, "room_admin", true, { kind: "already_member" }],
    ["already in this room, platform, box off", established([A]), A, "platform", false, { kind: "already_member" }],
    ["platform issues again for an existing membership (box on)", established([A]), A, "platform", true, { kind: "takeover" }],
    ["platform issues again after a takeover that failed half-way", claimed(A, false, [A, B]), A, "platform", true, { kind: "takeover" }],
    ["platform admin's account already in the room, box on", { ...platformAdmin, rooms: [A] }, A, "platform", true, { kind: "already_member" }],

    ["room admin: member of another room", established([B]), A, "room_admin", false, { kind: "invitation" }],
    ["room admin: platform-admin account", platformAdmin, A, "room_admin", false, { kind: "invitation" }],
    ["room admin: established account in no room", established(), A, "room_admin", false, { kind: "invitation" }],
    ["room admin: not-enrolled account of another room", claimed(B, false), A, "room_admin", false, { kind: "invitation" }],
    ["room admin: enrolled account of another room", claimed(B, true), A, "room_admin", false, { kind: "invitation" }],
    ["room admin posts the box: member of another room", established([B]), A, "room_admin", true, { kind: "invitation" }],
    ["room admin posts the box: another room's account", claimed(B, false), A, "room_admin", true, { kind: "invitation" }],
    ["room admin posts the box: platform admin", platformAdmin, A, "room_admin", true, { kind: "invitation" }],
    ["room admin posts the box: established in no room", established(), A, "room_admin", true, { kind: "invitation" }],

    ["own claim, no Auth user yet", unboundClaim(A), A, "room_admin", false, { kind: "resume", step: "create_user" }],
    ["own claim, half-finished create", halfFinished(A), A, "room_admin", false, { kind: "resume", step: "bind" }],
    ["own not-enrolled account, membership missing", claimed(A, false, []), A, "room_admin", false, { kind: "resume", step: "membership" }],
    ["own not-enrolled account, membership missing, platform", claimed(A, false, [B]), A, "platform", false, { kind: "resume", step: "membership" }],
    ["own enrolled account, membership missing", claimed(A, true, []), A, "room_admin", false, { kind: "invitation" }],
    ["own not-enrolled account that is in another room", claimed(A, false, [B]), A, "room_admin", false, { kind: "invitation" }],
    ["half-finished create of another room", halfFinished(B), A, "room_admin", false, { kind: "invitation" }],
    ["claim without user next to an established account (not half-finished)", { ...base, claim: { organizationId: A, userId: null } }, A, "room_admin", false, { kind: "invitation" }],
    ["own claim whose Auth email changed, room admin", mismatch(A, []), A, "room_admin", false, { kind: "invitation" }],

    ["platform: platform-admin account, box off", platformAdmin, A, "platform", false, { kind: "refuse", code: "invite_platform_admin" }],
    ["platform: platform-admin account, box on", platformAdmin, A, "platform", true, { kind: "refuse", code: "invite_platform_admin" }],
    ["platform: established account, box off (an invitation, not a reset)", established([B]), A, "platform", false, { kind: "invitation" }],
    ["platform: established account in no room, box on", established(), A, "platform", true, { kind: "takeover" }],
    ["platform: member of another room, box on", established([B]), A, "platform", true, { kind: "takeover" }],
    ["platform: another room's enrolled account, box on", claimed(B, true), A, "platform", true, { kind: "takeover" }],
    ["platform: another room's not-enrolled account, box off", claimed(B, false), A, "platform", false, { kind: "invitation" }],
    ["platform: another room's not-enrolled account, box on", claimed(B, false), A, "platform", true, { kind: "takeover" }],
    ["platform: half-finished create of another room, box on", halfFinished(B), A, "platform", true, { kind: "takeover" }],
    ["platform: Auth email changed behind another room's claim, box on (re-sync)", mismatch(B), A, "platform", true, { kind: "takeover" }],
    ["platform: another room's claim with no Auth user, box on", unboundClaim(B), A, "platform", true, { kind: "refuse", code: "invite_pending_elsewhere" }],
    ["platform: another room's claim with no Auth user, box off", unboundClaim(B), A, "platform", false, { kind: "invitation" }],
    ["room admin: another room's claim with no Auth user", unboundClaim(B), A, "room_admin", false, { kind: "invitation" }],
    ["room admin posts the box: another room's claim with no Auth user", unboundClaim(B), A, "room_admin", true, { kind: "invitation" }],
    ["room admin: Auth email changed behind another room's claim", mismatch(B), A, "room_admin", false, { kind: "invitation" }],
  ];

  for (const [label, account, room, actor, box, expected] of ROWS) {
    it(label, () => {
      expect(inviteDecision({ account, room, actor, addExisting: box })).toEqual(expected);
    });
  }

  it("a room admin is never refused for an existing account outside the room, box or not: always an invitation", () => {
    const accounts = [established([B]), platformAdmin, established(), claimed(B, false), claimed(B, true), halfFinished(B), mismatch(B), unboundClaim(B), claimed(A, true, []), mismatch(A, [])];
    const answers = accounts.flatMap((account) => [true, false].map((addExisting) => inviteDecision({ account, room: A, actor: "room_admin", addExisting })));
    expect(new Set(answers.map((a) => JSON.stringify(a)))).toEqual(new Set([JSON.stringify({ kind: "invitation" })]));
  });

  it("a room admin is refused nothing but already_member, for any address", () => {
    const accounts = [none, established([B]), platformAdmin, established(), claimed(B, false), claimed(B, true), halfFinished(B), mismatch(B), unboundClaim(B), unboundClaim(A), halfFinished(A), claimed(A, false, []), claimed(A, true, []), established([A]), claimed(A, false)];
    for (const account of accounts) {
      for (const addExisting of [true, false]) {
        const d = inviteDecision({ account, room: A, actor: "room_admin", addExisting });
        expect(d.kind, JSON.stringify(account)).not.toBe("refuse");
        expect(d.kind).not.toBe("takeover");
      }
    }
  });
});

describe("relinkDecision", () => {
  const ROWS: Row<ReturnType<typeof relinkDecision>>[] = [
    ["room admin: own not-enrolled account", claimed(A, false), A, "room_admin", true, { ok: true, kind: "relinked" }],
    ["room admin: member deactivated", claimed(A, false), A, "room_admin", false, { ok: false, code: "member_inactive" }],
    ["room admin: enrolled", claimed(A, true), A, "room_admin", true, { ok: false, code: "invite_not_pending" }],
    ["room admin: no claim (seeded or established)", established([A]), A, "room_admin", true, { ok: false, code: "invite_not_pending" }],
    ["room admin: another room's account", claimed(B, false, [A, B]), A, "room_admin", true, { ok: false, code: "invite_not_pending" }],
    ["room admin: own account also in another room", claimed(A, false, [A, B]), A, "room_admin", true, { ok: false, code: "invite_not_pending" }],
    ["room admin: platform-admin account (same answer as any other)", { ...claimed(A, false), isPlatformAdmin: true }, A, "room_admin", true, { ok: false, code: "invite_not_pending" }],
    ["room admin: Auth email changed behind the claim", mismatch(A), A, "room_admin", true, { ok: false, code: "invite_not_pending" }],
    ["platform: own not-enrolled account", claimed(A, false), A, "platform", true, { ok: true, kind: "relinked" }],
    ["platform: established member (Reset access)", established([A]), A, "platform", true, { ok: true, kind: "reset" }],
    ["platform: enrolled account of this room", claimed(A, true), A, "platform", true, { ok: true, kind: "reset" }],
    ["platform: another room's account", claimed(B, false, [A, B]), A, "platform", true, { ok: true, kind: "reset" }],
    ["platform: Auth email changed behind the claim (re-sync)", mismatch(A), A, "platform", true, { ok: true, kind: "reset" }],
    ["platform: member deactivated", established([A]), A, "platform", false, { ok: false, code: "member_inactive" }],
    ["platform: platform-admin account", { ...established([A]), isPlatformAdmin: true }, A, "platform", true, { ok: false, code: "invite_platform_admin" }],
  ];
  for (const [label, account, room, actor, active, expected] of ROWS) {
    it(label, () => {
      expect(relinkDecision({ account, room, actor, memberActive: active })).toEqual(expected);
    });
  }
});

describe("accountFromDirectory", () => {
  const row = (claimState: "none" | "enrolled" | "pending_here" | "pending_elsewhere" | "mismatch", extra = {}) =>
    accountFromDirectory({ userId: "u1", room: A, claimState, isPlatformAdmin: false, inOtherRoom: false, ...extra });

  it("feeds relinkDecision the same answers as the server's own facts", () => {
    expect(relinkDecision({ account: row("pending_here"), room: A, actor: "room_admin", memberActive: true })).toEqual({ ok: true, kind: "relinked" });
    expect(relinkDecision({ account: row("pending_here", { inOtherRoom: true }), room: A, actor: "room_admin", memberActive: true })).toEqual({ ok: false, code: "invite_not_pending" });
    for (const s of ["none", "enrolled", "pending_elsewhere", "mismatch"] as const) {
      expect(relinkDecision({ account: row(s), room: A, actor: "room_admin", memberActive: true })).toEqual({ ok: false, code: "invite_not_pending" });
    }
    expect(relinkDecision({ account: row("enrolled"), room: A, actor: "platform", memberActive: true })).toEqual({ ok: true, kind: "reset" });
    expect(relinkDecision({ account: row("pending_here"), room: A, actor: "platform", memberActive: true })).toEqual({ ok: true, kind: "relinked" });
    expect(relinkDecision({ account: row("none", { isPlatformAdmin: true }), room: A, actor: "platform", memberActive: true })).toEqual({ ok: false, code: "invite_platform_admin" });
  });

  it("Invited means a not-enrolled claim of this room only", () => {
    expect(isInvitePending(row("pending_here"), A)).toBe(true);
    for (const s of ["none", "enrolled", "pending_elsewhere", "mismatch"] as const) expect(isInvitePending(row(s), A)).toBe(false);
  });
});

describe("accountForInvitation", () => {
  it("is exactly what the directory gives this room's own unfinished invite of a new account", () => {
    expect(accountForInvitation(A, "u1")).toEqual(accountFromDirectory({ userId: "u1", room: A, claimState: "pending_here", isPlatformAdmin: false, inOtherRoom: false }));
  });

  it("so the row is Invited and offers the same New invite link, for a room admin and a platform admin", () => {
    const a = accountForInvitation(A, "u1");
    expect(isInvitePending(a, A)).toBe(true);
    expect(relinkDecision({ account: a, room: A, actor: "room_admin", memberActive: true })).toEqual({ ok: true, kind: "relinked" });
    expect(relinkDecision({ account: a, room: A, actor: "platform", memberActive: true })).toEqual({ ok: true, kind: "relinked" });
    expect(relinkDecision({ account: a, room: A, actor: "room_admin", memberActive: false })).toEqual({ ok: false, code: "member_inactive" });
  });
});
