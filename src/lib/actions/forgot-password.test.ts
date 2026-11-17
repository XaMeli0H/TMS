// @vitest-environment node
// requestPasswordReset (Forgot password) and Continue on a self-service link.
// The answer is the same frozen object for every well-formed address, decided
// before anything is looked up; the work runs in after(), whatever it finds.
// Email not set up: nothing is scheduled. Logs carry a code only.
import { FORGOT_SENT, FORGOT_UNAVAILABLE } from "@/lib/auth/forgot";

const handle = vi.fn();
const begin = vi.fn();
const prepare = vi.fn();
const configured = vi.fn(() => true);
const scheduled: (() => Promise<void>)[] = [];

vi.mock("next/server", () => ({ after: (f: () => Promise<void>) => void scheduled.push(f) }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }),
  cookies: async () => ({ getAll: () => [], delete: vi.fn(), set: vi.fn() }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/lib/email/send", () => ({ emailConfigured: () => configured() }));
vi.mock("@/lib/platform/password-reset", () => ({
  handlePasswordResetRequest: (...a: unknown[]) => handle(...a),
  beginSelfReset: (...a: unknown[]) => begin(...a),
}));
vi.mock("@/lib/platform/invites", () => ({
  LINK_TOKEN_RE: /^[A-Za-z0-9_-]{43}$/,
  prepareInviteLink: (...a: unknown[]) => prepare(...a),
  finishInviteLink: vi.fn(),
  bindInviteSession: vi.fn(),
  inviteEnroll: vi.fn(),
  inviteEnrollCheck: vi.fn(),
}));
vi.mock("@/lib/platform/login-limit", async (orig) => ({
  ...(await orig<typeof import("@/lib/platform/login-limit")>()),
  reserveLoginAttempt: vi.fn(),
  releaseLoginAttempt: vi.fn(),
  clearLoginFailures: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/detached", () => ({ createDetachedClient: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({ hasFreshLinkSession: vi.fn(), requireSession: vi.fn() }));

import { reserveLoginAttempt } from "@/lib/platform/login-limit";
import { continueFromLink, requestPasswordReset, signIn } from "./auth";

const EMAIL = "dana.price@example.com";
const TOKEN = "A".repeat(43);

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

async function runScheduled() {
  while (scheduled.length) await scheduled.shift()!();
}

async function redirectOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { to: string }).to;
  }
  throw new Error("no redirect");
}

let logs: string[] = [];
beforeEach(() => {
  scheduled.length = 0;
  handle.mockReset().mockResolvedValue("sent_reset");
  begin.mockReset();
  prepare.mockReset();
  configured.mockReset().mockReturnValue(true);
  logs = [];
  for (const m of ["error", "warn", "log", "info"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
});
afterEach(() => vi.restoreAllMocks());

describe("requestPasswordReset", () => {
  it("answers with the one neutral object before any work, then does the work after the response", async () => {
    const res = await requestPasswordReset(undefined, form({ email: ` ${EMAIL.toUpperCase()} ` }));
    expect(res).toBe(FORGOT_SENT);
    expect(handle).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(1);
    await runScheduled();
    expect(handle).toHaveBeenCalledWith({ email: EMAIL, ip: "203.0.113.7" });
  });

  it.each(["sent_reset", "pending_invite", "send_failed", "no_account", "platform_admin", "no_room", "pending_elsewhere", "limited_email", "limited_ip", "issue_failed"])(
    "the same answer whatever happens behind it (%s)",
    async (code) => {
      handle.mockResolvedValue(code);
      const res = await requestPasswordReset(undefined, form({ email: EMAIL }));
      expect(res).toBe(FORGOT_SENT);
      await runScheduled();
      // The log line holds the code, never the address.
      expect(logs.join("\n")).toContain(code);
      expect(logs.join("\n")).not.toContain(EMAIL);
    },
  );

  it("a failure behind the answer (the limiter down) changes nothing for the visitor and is logged by name only", async () => {
    handle.mockRejectedValue(new TypeError(`database down for ${EMAIL}`));
    const res = await requestPasswordReset(undefined, form({ email: EMAIL }));
    expect(res).toBe(FORGOT_SENT);
    await expect(runScheduled()).resolves.toBeUndefined();
    expect(logs.join("\n")).toContain("TypeError");
    expect(logs.join("\n")).not.toContain(EMAIL);
  });

  it("a malformed address is refused on the form; nothing is scheduled", async () => {
    for (const email of ["", "not-an-email", "a@b"]) {
      const res = await requestPasswordReset(undefined, form({ email }));
      expect(res).toEqual({ status: "invalid", error: "Enter a valid email." });
    }
    expect(scheduled).toHaveLength(0);
  });

  it("email not set up: the 'ask an administrator' answer, and nothing is scheduled or sent", async () => {
    configured.mockReturnValue(false);
    const res = await requestPasswordReset(undefined, form({ email: EMAIL }));
    expect(res).toBe(FORGOT_UNAVAILABLE);
    expect(scheduled).toHaveLength(0);
    expect(handle).not.toHaveBeenCalled();
  });
});

describe("the security check (Turnstile) comes first", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "site-key");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "secret-key");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }), { status: 200 })));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("Forgot password: refused before anything is scheduled", async () => {
    await expect(requestPasswordReset(undefined, form({ email: EMAIL, "cf-turnstile-response": "tok" }))).rejects.toMatchObject({ code: "captcha_failed" });
    expect(scheduled).toHaveLength(0);
  });

  it("sign-in: refused before the limiter or Auth is asked", async () => {
    await expect(signIn(undefined, form({ email: EMAIL, password: "x".repeat(12) }))).rejects.toMatchObject({ code: "captcha_failed" });
    expect(reserveLoginAttempt).not.toHaveBeenCalled();
  });

  it("Cloudflare unreachable: the request goes on as without the check", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))));
    expect(await requestPasswordReset(undefined, form({ email: EMAIL, "cf-turnstile-response": "tok" }))).toBe(FORGOT_SENT);
    expect(scheduled).toHaveLength(1);
    expect(logs.join("\n")).toContain("captcha_unreachable");
  });
});

describe("continueFromLink with a self-service link", () => {
  it("begun: the account is locked now, so step 1 waits δ on the countdown page (an ordinary link from here)", async () => {
    begin.mockResolvedValue("ok");
    const to = await redirectOf(continueFromLink(form({ token_hash: TOKEN, type: "reset" })));
    expect(begin).toHaveBeenCalledWith(TOKEN);
    expect(prepare).not.toHaveBeenCalled();
    const url = new URL(to, "https://tms.example");
    expect(url.pathname).toBe("/auth/callback");
    expect(Object.fromEntries(url.searchParams)).toEqual({ token_hash: TOKEN, type: "invite", step: "prepare", wait: "20" });
  });

  it("expired: back to sign-in with the self-service message", async () => {
    begin.mockResolvedValue("expired");
    expect(await redirectOf(continueFromLink(form({ token_hash: TOKEN, type: "reset" })))).toBe("/login?error=reset_invalid");
    expect(prepare).not.toHaveBeenCalled();
  });

  it("already begun (a reload): treated as the ordinary link it has become", async () => {
    begin.mockResolvedValue("invalid");
    prepare.mockResolvedValue({ status: "ok", preparedAt: new Date().toISOString() });
    const to = await redirectOf(continueFromLink(form({ token_hash: TOKEN, type: "reset" })));
    expect(prepare).toHaveBeenCalledWith(TOKEN);
    expect(to).toContain("step=finish");
  });

  it("unknown: invalid, with the self-service message", async () => {
    begin.mockResolvedValue("invalid");
    prepare.mockResolvedValue({ status: "invalid", preparedAt: null });
    expect(await redirectOf(continueFromLink(form({ token_hash: TOKEN, type: "reset" })))).toBe("/login?error=reset_invalid");
  });

  it("the database fails: a neutral error, nothing else tried", async () => {
    begin.mockRejectedValue(new Error("down"));
    expect(await redirectOf(continueFromLink(form({ token_hash: TOKEN, type: "reset" })))).toBe("/login?error=reset_failed");
    expect(prepare).not.toHaveBeenCalled();
  });

  it("any other type, or a malformed token, is refused before anything runs", async () => {
    expect(await redirectOf(continueFromLink(form({ token_hash: TOKEN, type: "recovery" })))).toBe("/login?error=link_invalid");
    expect(await redirectOf(continueFromLink(form({ token_hash: "short", type: "reset" })))).toBe("/login?error=link_invalid");
    expect(begin).not.toHaveBeenCalled();
  });
});
