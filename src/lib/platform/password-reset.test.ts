// @vitest-environment node
// Forgot password, server side, against a mocked service client: the limiter
// decides first and a refused request sends nothing; only an eligible account
// gets a link, at its own address; an established account gets a self-service
// link stored only as a hash on its request row (nothing on the account); an
// account waiting on its first invite gets that invite again through the
// invite flow with the system actor. Logs carry no address, link or hash.
import { emailKey } from "./login-limit";

const ROOM = "00000000-0000-4000-8000-0000000000aa";
const REQ = "00000000-0000-4000-8000-0000000000cc";
const EMAIL = "dana.price@example.com";

type Row = Record<string, unknown>;
const state = {
  reserve: { request_id: REQ as string | null, refused: null as "email" | "ip" | null },
  reserveError: null as { code: string } | null,
  account: [] as Row[],
  members: [] as Row[],
  rooms: [] as Row[],
  begin: "ok" as string,
  updateRows: [{ id: REQ }] as Row[],
};
const calls = { rpc: [] as [string, Row][], updates: [] as { table: string; patch: Row; filters: [string, unknown][] }[] };

function builder(table: string) {
  const filters: [string, unknown][] = [];
  let patch: Row | null = null;
  let single = false;
  const result = () => {
    if (patch) {
      calls.updates.push({ table, patch, filters: [...filters] });
      return { data: state.updateRows, error: null };
    }
    if (table === "organization_members") return { data: state.members, error: null };
    if (table === "organizations") return single ? { data: state.rooms[0] ?? null, error: null } : { data: state.rooms, error: null };
    return { data: [], error: null };
  };
  const b = {
    select: () => b,
    eq: (k: string, v: unknown) => (filters.push([k, v]), b),
    is: (k: string, v: unknown) => (filters.push([k, v]), b),
    in: (k: string, v: unknown) => (filters.push([k, v]), b),
    order: () => b,
    update: (p: Row) => ((patch = p), b),
    maybeSingle: async () => ((single = true), result()),
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad),
  };
  return b;
}

const svc = {
  rpc: (name: string, args: Row) => {
    calls.rpc.push([name, args]);
    if (name === "password_reset_reserve") return { single: async () => ({ data: state.reserveError ? null : state.reserve, error: state.reserveError }) };
    if (name === "invite_account_state") return Promise.resolve({ data: state.account, error: null });
    if (name === "password_reset_begin") return Promise.resolve({ data: state.begin, error: null });
    throw new Error(`unexpected rpc ${name}`);
  },
  from: (t: string) => builder(t),
};

const relink = vi.fn();
const sendEmail = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => svc }));
vi.mock("@/lib/email/send", () => ({ sendEmail: (...a: unknown[]) => sendEmail(...a), emailConfigured: () => true }));
vi.mock("./invite-core", async (orig) => ({ ...(await orig<typeof import("./invite-core")>()), relink: (...a: unknown[]) => relink(...a) }));

import { beginSelfReset, handlePasswordResetRequest } from "./password-reset";

const established: Row = {
  user_id: "u1",
  auth_email: EMAIL,
  claim_id: null,
  claim_organization_id: null,
  claim_user_id: null,
  enrolled: true,
  email_mismatch: false,
  is_platform_admin: false,
};

let logs: string[] = [];
beforeEach(() => {
  process.env.NEXT_PUBLIC_SITE_URL = "https://tms.example";
  Object.assign(state, {
    reserve: { request_id: REQ, refused: null },
    reserveError: null,
    account: [established],
    members: [{ organization_id: ROOM }],
    rooms: [{ id: ROOM, name: "Demo Freight" }],
    begin: "ok",
    updateRows: [{ id: REQ }],
  });
  calls.rpc = [];
  calls.updates = [];
  relink.mockReset().mockResolvedValue({ kind: "relinked", inviteLink: "https://tms.example/auth/callback?token_hash=INVITE&type=invite" });
  sendEmail.mockReset().mockResolvedValue({ sent: true });
  logs = [];
  for (const m of ["error", "warn", "log", "info"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
});
afterEach(() => vi.restoreAllMocks());

const sentTo = () => (sendEmail.mock.calls[0]?.[0] as { to: string; subject: string; text: string } | undefined);

describe("handlePasswordResetRequest", () => {
  it("reserves under the address's hash and the IP, with the forgot-password limits", async () => {
    await handlePasswordResetRequest({ email: " Dana.Price@Example.com ", ip: "203.0.113.7" }, new Date("2026-11-16T12:00:00Z"));
    const [name, args] = calls.rpc[0];
    expect(name).toBe("password_reset_reserve");
    expect(args).toEqual({ p_email_hash: emailKey(EMAIL), p_ip: "203.0.113.7", p_since: "2026-11-16T11:00:00.000Z", p_email_limit: 3, p_ip_limit: 10 });
    // The limiter's table never sees the address itself.
    expect(JSON.stringify(args)).not.toContain("dana");
  });

  it.each([
    ["email", "limited_email"],
    ["ip", "limited_ip"],
  ] as const)("over the %s limit: nothing is looked up or sent", async (limit, code) => {
    state.reserve = { request_id: null, refused: limit };
    await expect(handlePasswordResetRequest({ email: EMAIL, ip: "203.0.113.7" })).resolves.toBe(code);
    expect(calls.rpc.map((c) => c[0])).toEqual(["password_reset_reserve"]);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("the limiter is down: throws, nothing sent (the action logs it and answers the same)", async () => {
    state.reserveError = { code: "XX000" };
    await expect(handlePasswordResetRequest({ email: EMAIL, ip: "203.0.113.7" })).rejects.toThrow();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("an established account: a self-service link stored as a hash on the request row, emailed to its own address", async () => {
    const now = new Date("2026-11-16T12:00:00Z");
    await expect(handlePasswordResetRequest({ email: EMAIL, ip: "203.0.113.7" }, now)).resolves.toBe("sent_reset");
    expect(calls.updates).toHaveLength(1);
    const u = calls.updates[0];
    expect(u.table).toBe("password_reset_requests");
    expect(u.filters).toEqual([["id", REQ]]);
    expect(u.patch).toMatchObject({ user_id: "u1", link_issued_at: now.toISOString() });
    expect(String(u.patch.link_hash)).toMatch(/^[0-9a-f]{64}$/);
    // Nothing else was written: no account, claim or membership.
    expect(calls.rpc.map((c) => c[0])).toEqual(["password_reset_reserve", "invite_account_state"]);
    expect(relink).not.toHaveBeenCalled();
    const msg = sentTo()!;
    expect(msg.to).toBe(EMAIL);
    expect(msg.subject).toBe("Set a new password for TMS");
    expect(msg.text.split("\n")[0]).toBe("You asked to set a new password for TMS.");
    const url = new URL(/https:\/\/\S+/.exec(msg.text)![0]);
    expect(url.pathname).toBe("/auth/callback");
    expect(url.searchParams.get("type")).toBe("reset");
    const token = url.searchParams.get("token_hash")!;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The row holds the token's hash, never the token.
    const { createHash } = await import("node:crypto");
    expect(u.patch.link_hash).toBe(createHash("sha256").update(token).digest("hex"));
    for (const secret of [EMAIL, token, String(u.patch.link_hash)]) expect(logs.join("\n")).not.toContain(secret);
  });

  it.each([
    ["no account", { ...established, user_id: null, auth_email: null }, "no_account"],
    ["another address in Auth", { ...established, auth_email: "dana.new@example.com" }, "no_account"],
    ["a platform admin", { ...established, is_platform_admin: true }, "platform_admin"],
    ["a mismatched claim", { ...established, email_mismatch: true }, "mismatch"],
  ])("%s: nothing written, nothing sent", async (_label, row, code) => {
    state.account = [row];
    await expect(handlePasswordResetRequest({ email: EMAIL, ip: "203.0.113.7" })).resolves.toBe(code);
    expect(calls.updates).toHaveLength(0);
    expect(relink).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("no active membership in a live room: nothing", async () => {
    state.rooms = [];
    await expect(handlePasswordResetRequest({ email: EMAIL, ip: "203.0.113.7" })).resolves.toBe("no_room");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("waiting on its first invite: that room's invite again, through the invite flow with the system actor", async () => {
    state.account = [{ ...established, claim_id: "c1", claim_organization_id: ROOM, claim_user_id: "u1", enrolled: false }];
    await expect(handlePasswordResetRequest({ email: EMAIL, ip: "203.0.113.7" })).resolves.toBe("sent_invite");
    expect(relink).toHaveBeenCalledWith(svc, { organizationId: ROOM, userId: "u1", actor: { kind: "room_admin", userId: null } });
    expect(calls.updates).toHaveLength(0);
    const msg = sentTo()!;
    expect(msg.to).toBe(EMAIL);
    expect(msg.subject).toBe("A TMS administrator invited you to Demo Freight in TMS");
    expect(msg.text).toContain("type=invite");
  });

  it("the invite flow refuses under its locks: nothing sent", async () => {
    state.account = [{ ...established, claim_id: "c1", claim_organization_id: ROOM, claim_user_id: "u1", enrolled: false }];
    const { ActionError } = await import("@/lib/actions/action-error");
    relink.mockRejectedValue(new ActionError("invite_not_pending"));
    await expect(handlePasswordResetRequest({ email: EMAIL, ip: "203.0.113.7" })).resolves.toBe("issue_failed");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("the request row could not be updated: nothing sent", async () => {
    state.updateRows = [];
    await expect(handlePasswordResetRequest({ email: EMAIL, ip: "203.0.113.7" })).resolves.toBe("issue_failed");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("sending fails: a code, no throw", async () => {
    sendEmail.mockResolvedValue({ sent: false, reason: "unavailable" });
    await expect(handlePasswordResetRequest({ email: EMAIL, ip: "203.0.113.7" })).resolves.toBe("send_failed");
  });
});

describe("beginSelfReset", () => {
  const TOKEN = "A".repeat(43);

  it("passes only the token's hash and the 1-hour limit", async () => {
    await expect(beginSelfReset(TOKEN)).resolves.toBe("ok");
    const { createHash } = await import("node:crypto");
    expect(calls.rpc[0]).toEqual(["password_reset_begin", { p_link_hash: createHash("sha256").update(TOKEN).digest("hex"), p_max_age_s: 3600 }]);
  });

  it("maps the database's answers; anything unexpected is invalid", async () => {
    state.begin = "expired";
    await expect(beginSelfReset(TOKEN)).resolves.toBe("expired");
    state.begin = "something";
    await expect(beginSelfReset(TOKEN)).resolves.toBe("invalid");
  });

  it("a malformed token never reaches the database", async () => {
    await expect(beginSelfReset("short")).resolves.toBe("invalid");
    expect(calls.rpc).toHaveLength(0);
  });
});
