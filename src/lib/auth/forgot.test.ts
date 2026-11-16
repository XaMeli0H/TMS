import { FORGOT_SENT, FORGOT_SENT_TEXT, RESET_LIMIT, resetDecision, resetWindowStart, type ResetFacts } from "./forgot";

const ROOM = "00000000-0000-4000-8000-0000000000aa";
const OTHER = "00000000-0000-4000-8000-0000000000bb";
const base: ResetFacts = {
  userId: "u1",
  authEmail: "dana@example.com",
  claim: null,
  enrolled: true,
  emailMismatch: false,
  isPlatformAdmin: false,
  liveRooms: [ROOM],
};

describe("forgot-password limiter rules", () => {
  it("3 per address and 10 per IP, within one hour", () => {
    expect(RESET_LIMIT).toEqual({ windowMs: 3_600_000, perEmail: 3, perIp: 10 });
    const now = new Date("2026-11-16T12:00:00Z");
    expect(resetWindowStart(now).toISOString()).toBe("2026-11-16T11:00:00.000Z");
    expect(resetWindowStart(now, 5_000).toISOString()).toBe("2026-11-16T11:59:55.000Z");
  });
});

describe("the neutral answer", () => {
  it("one frozen object, one sentence", () => {
    expect(FORGOT_SENT).toEqual({ status: "sent" });
    expect(Object.isFrozen(FORGOT_SENT)).toBe(true);
    expect(FORGOT_SENT_TEXT).toBe("If an account with that address exists, we sent a link to set a new password. It works once.");
    expect(FORGOT_SENT_TEXT).not.toContain("!");
  });
});

describe("resetDecision", () => {
  it("an established account in a live room: a self-service reset to its own address", () => {
    expect(resetDecision("dana@example.com", base)).toEqual({ kind: "reset", userId: "u1", email: "dana@example.com" });
    // An enrolled claim of any room is established too.
    expect(resetDecision("dana@example.com", { ...base, claim: { organizationId: OTHER, userId: "u1" }, enrolled: true })).toMatchObject({ kind: "reset" });
  });

  it("no account at the address", () => {
    expect(resetDecision("dana@example.com", { ...base, userId: null, authEmail: null })).toEqual({ kind: "skip", reason: "no_account" });
  });

  it("an account found through a claim whose email Auth no longer has is never written to at the typed address", () => {
    expect(resetDecision("dana@example.com", { ...base, authEmail: "dana.new@example.com" })).toEqual({ kind: "skip", reason: "no_account" });
  });

  it("never a platform administrator", () => {
    expect(resetDecision("dana@example.com", { ...base, isPlatformAdmin: true })).toEqual({ kind: "skip", reason: "platform_admin" });
  });

  it("a claim that does not match the account's email", () => {
    expect(resetDecision("dana@example.com", { ...base, emailMismatch: true })).toEqual({ kind: "skip", reason: "mismatch" });
  });

  it("no active membership in a live room (deactivated everywhere, or every room archived)", () => {
    expect(resetDecision("dana@example.com", { ...base, liveRooms: [] })).toEqual({ kind: "skip", reason: "no_room" });
  });

  it("waiting on its first invite in a live room: that room's invite again", () => {
    const f = { ...base, claim: { organizationId: ROOM, userId: "u1" }, enrolled: false };
    expect(resetDecision("dana@example.com", f)).toEqual({ kind: "reinvite", userId: "u1", email: "dana@example.com", room: ROOM });
  });

  it("a pending claim of a room the person is not active in, or not bound yet: nothing", () => {
    expect(resetDecision("dana@example.com", { ...base, claim: { organizationId: OTHER, userId: "u1" }, enrolled: false })).toEqual({ kind: "skip", reason: "pending_elsewhere" });
    expect(resetDecision("dana@example.com", { ...base, claim: { organizationId: ROOM, userId: null }, enrolled: false })).toEqual({ kind: "skip", reason: "pending_elsewhere" });
  });
});
