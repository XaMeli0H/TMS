// setInitialPassword with the time zone chosen on the same form: the zone is
// checked before anything is written and saved only after the password is set;
// the password's own checks and order are as before.
const calls: string[] = [];
const updateUser = vi.fn(async (attrs: { password: string }) => {
  void attrs;
  calls.push("password");
  return { error: null as null | { code?: string; status?: number } };
});
const profileUpdate = vi.fn((row: unknown) => {
  calls.push(`profile:${JSON.stringify(row)}`);
  return { eq: () => ({ select: async () => ({ data: [{ id: "u1" }], error: null }) }) };
});
const redirect = vi.fn((to: string) => {
  calls.push(`redirect:${to}`);
  throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;${to}` });
});

vi.mock("next/headers", () => ({ cookies: async () => ({ set: vi.fn(), get: vi.fn(), delete: vi.fn(), getAll: () => [] }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirect(to) }));
vi.mock("@/lib/auth/guards", () => ({ hasFreshLinkSession: vi.fn(async () => true), requireSession: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getSessionContext: async () => null }));
vi.mock("@/lib/platform/invites", () => ({
  bindInviteSession: vi.fn(),
  finishInviteLink: vi.fn(),
  inviteEnroll: vi.fn(async () => {
    calls.push("enroll");
    return "enrolled";
  }),
  inviteEnrollCheck: vi.fn(async () => "bound"),
  LINK_TOKEN_RE: /x/,
  prepareInviteLink: vi.fn(),
}));
vi.mock("@/lib/platform/login-limit", () => ({}));
vi.mock("@/lib/supabase/detached", () => ({ createDetachedClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getClaims: async () => ({ data: { claims: { sub: "u1", session_id: "s1" } } }),
      updateUser: (a: { password: string }) => updateUser(a),
    },
    from: (table: string) => {
      if (table !== "profiles") throw new Error(`unexpected table ${table}`);
      return { update: (row: unknown) => profileUpdate(row) };
    },
  }),
}));

import { hasFreshLinkSession } from "@/lib/auth/guards";
import { setInitialPassword } from "./auth";

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}
const GOOD = { password: "a-long-password", confirm: "a-long-password" };

beforeEach(() => {
  calls.length = 0;
  updateUser.mockClear();
  profileUpdate.mockClear();
});

describe("setInitialPassword and the time zone", () => {
  it("sets the password, enrols, then saves the zone, then goes home", async () => {
    await expect(setInitialPassword(undefined, form({ ...GOOD, timezone: "America/Denver" }))).rejects.toMatchObject({ digest: "NEXT_REDIRECT;/login" });
    expect(calls).toEqual(["password", "enroll", 'profile:{"timezone":"America/Denver"}', "redirect:/login"]);
    expect(updateUser).toHaveBeenCalledWith({ password: "a-long-password" });
  });

  it("refuses a zone outside the list as the field's error and writes nothing", async () => {
    for (const bad of ["Europe/Berlin", "", "America/Detroit"]) {
      expect(await setInitialPassword(undefined, form({ ...GOOD, timezone: bad }))).toEqual({ fieldErrors: { timezone: "Choose a time zone from the list." } });
    }
    expect(updateUser).not.toHaveBeenCalled();
    expect(profileUpdate).not.toHaveBeenCalled();
  });

  it("the password's own checks come first, unchanged", async () => {
    expect(await setInitialPassword(undefined, form({ password: "short", confirm: "short", timezone: "Europe/Berlin" }))).toEqual({ error: "Use at least 10 characters." });
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("a password Auth refuses saves no zone", async () => {
    updateUser.mockImplementationOnce(async () => ({ error: { code: "weak_password" } }));
    expect(await setInitialPassword(undefined, form({ ...GOOD, timezone: "America/Denver" }))).toEqual({ error: "Choose a stronger password." });
    expect(profileUpdate).not.toHaveBeenCalled();
  });

  it("a form without the field (an older page) leaves the profile following the room", async () => {
    await expect(setInitialPassword(undefined, form(GOOD))).rejects.toMatchObject({ digest: "NEXT_REDIRECT;/login" });
    expect(profileUpdate).not.toHaveBeenCalled();
  });

  it("a stale link still throws before anything is checked or written", async () => {
    vi.mocked(hasFreshLinkSession).mockResolvedValueOnce(false);
    await expect(setInitialPassword(undefined, form({ ...GOOD, timezone: "America/Denver" }))).rejects.toMatchObject({ digest: "link_expired" });
    expect(updateUser).not.toHaveBeenCalled();
    expect(profileUpdate).not.toHaveBeenCalled();
  });
});
