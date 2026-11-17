// continueFromLink (review M1): the GET of every type=invite link is one
// neutral page, and only Continue tells them apart: a room invitation's link
// goes to its own step (which asks for the invited account's session), a new
// account's link to its countdown, anything else to "This link is invalid or
// has expired." on the sign-in page.
const TOKEN = "D".repeat(43);
const prepareInviteLink = vi.fn();
const invitationForLink = vi.fn();

vi.mock("next/headers", () => ({ cookies: async () => ({ set: vi.fn(), get: vi.fn(), delete: vi.fn(), getAll: () => [] }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/lib/auth/guards", () => ({ hasFreshLinkSession: vi.fn(), requireSession: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getSessionContext: async () => null }));
vi.mock("@/lib/platform/invites", () => ({
  bindInviteSession: vi.fn(),
  finishInviteLink: vi.fn(),
  inviteEnroll: vi.fn(),
  inviteEnrollCheck: vi.fn(),
  LINK_TOKEN_RE: /^[A-Za-z0-9_-]{43}$/,
  prepareInviteLink: (t: string) => prepareInviteLink(t),
}));
const grantHolds = vi.fn(async (t: string) => (void t, true));
vi.mock("@/lib/platform/room-invitations", () => ({ invitationForLink: (t: string) => invitationForLink(t), inviteLinkGrantHolds: (t: string) => grantHolds(t) }));
vi.mock("@/lib/platform/password-reset", () => ({ beginSelfReset: vi.fn(), handlePasswordResetRequest: vi.fn() }));
vi.mock("@/lib/platform/login-limit", () => ({}));
vi.mock("@/lib/supabase/detached", () => ({ createDetachedClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { continueFromLink } from "./auth";

const form = (type = "invite") => {
  const f = new FormData();
  f.set("token_hash", TOKEN);
  f.set("type", type);
  return f;
};
const redirectOf = async () => {
  try {
    await continueFromLink(form());
  } catch (e) {
    return (e as { to?: string }).to;
  }
  throw new Error("no redirect");
};

beforeEach(() => {
  prepareInviteLink.mockReset();
  invitationForLink.mockReset().mockResolvedValue(null);
  grantHolds.mockReset().mockResolvedValue(true);
});

describe("continueFromLink routes by what is behind the token", () => {
  it("a room invitation's link: its own step; the account behind it is not touched", async () => {
    invitationForLink.mockResolvedValue({ invitationId: "i1", userId: "u1", roomName: "R", inviterName: "A", state: "open" });
    expect(await redirectOf()).toBe(`/auth/callback?token_hash=${TOKEN}&type=invite&step=invitation`);
    expect(prepareInviteLink).not.toHaveBeenCalled();
  });

  it("a used or expired invitation goes to the same step (it says so only to the invited account)", async () => {
    invitationForLink.mockResolvedValue({ invitationId: "i1", userId: "u1", roomName: "R", inviterName: "A", state: "used" });
    expect(await redirectOf()).toBe(`/auth/callback?token_hash=${TOKEN}&type=invite&step=invitation`);
  });

  it("a new account's link: step 1 of its own flow, as before", async () => {
    prepareInviteLink.mockResolvedValue({ status: "ok", preparedAt: new Date().toISOString() });
    expect(await redirectOf()).toMatch(/[?&]step=finish/);
    expect(prepareInviteLink).toHaveBeenCalledWith(TOKEN);
  });

  it("a new account's link whose grant no longer holds: refused before anything opens, nothing prepared", async () => {
    grantHolds.mockResolvedValue(false);
    expect(await redirectOf()).toBe("/login?error=invitation_revoked");
    expect(prepareInviteLink).not.toHaveBeenCalled();
  });

  it("a link that opens nothing (held back, spent, mistyped): the neutral invalid-link answer", async () => {
    prepareInviteLink.mockResolvedValue({ status: "invalid", preparedAt: null });
    expect(await redirectOf()).toBe("/login?error=link_invalid");
  });
});
