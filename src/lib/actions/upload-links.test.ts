// The driver upload link actions against a mocked Supabase: loads edit, the
// session's room, only the token's hash reaches the database, the token is
// answered once and never audited or logged; issue and revoke are audited.
import { createHash } from "node:crypto";

const ROOM = "11111111-1111-4111-8111-111111111111";
const LOAD = "55555555-5555-4555-8555-555555555555";
const LINK = "88888888-8888-4888-8888-888888888888";
const OLD = "99999999-9999-4999-8999-999999999999";
const EXPIRES = "2026-11-29T15:00:00.000+00:00";

type Result = { data: unknown; error: { code?: string; message: string } | null };
let tableResult: Result = { data: [], error: null };
let rpcResults: Record<string, Result> = {};
const rpc = vi.fn();
const eqCalls: [string, unknown][] = [];
const audit = vi.fn();
const revalidatePath = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
let assertError: Error | null = null;
const guard = vi.fn();
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (...a: unknown[]) => {
    guard(...a);
    if (assertError) throw assertError;
    return { userId: "u1", isPlatformAdmin: false, organization: { id: ROOM, enabled_modules: ["loads"] }, member: { id: "m1" }, timezone: "America/Chicago" };
  },
}));
let auditError: Error | null = null;
vi.mock("@/lib/audit/log", () => ({
  recordAuditEvent: async (e: unknown) => {
    audit(e);
    if (auditError) throw auditError;
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "is", "order", "limit"]) b[m] = () => b;
      b.eq = (k: string, v: unknown) => (eqCalls.push([k, v]), b);
      b.then = (ok: (r: Result) => unknown) => Promise.resolve(tableResult).then(ok);
      return b;
    },
    rpc: async (name: string, args: unknown) => {
      rpc(name, args);
      return rpcResults[name] ?? { data: null, error: null };
    },
  }),
}));

import { issueUploadLink, revokeUploadLink } from "./upload-links";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ room_id: ROOM, returnTo: `/loads?id=${LOAD}`, ...fields })) f.set(k, v);
  return f;
};

beforeEach(() => {
  tableResult = { data: [], error: null };
  rpcResults = { upload_link_issue: { data: [{ link_id: LINK, expires_at: EXPIRES }], error: null }, upload_link_revoke: { data: LOAD, error: null } };
  assertError = null;
  auditError = null;
  for (const f of [rpc, audit, revalidatePath, guard]) f.mockReset();
  eqCalls.length = 0;
});

describe("issueUploadLink", () => {
  it("guards at loads edit and refuses a form of another room before any read", async () => {
    expect(await issueUploadLink({}, form({ load_id: LOAD, room_id: "22222222-2222-4222-8222-222222222222" }))).toEqual({ error: "room_changed" });
    expect(guard).toHaveBeenCalledWith("loads", "edit");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sends only the token's hash, answers the token once, audits without it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await issueUploadLink({}, form({ load_id: LOAD }));
    expect(r.error).toBeUndefined();
    const token = r.link!.token;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(r.link).toEqual({ token, expiresAt: EXPIRES, replaced: false });
    const [name, args] = rpc.mock.calls[0] as [string, Record<string, unknown>];
    expect(name).toBe("upload_link_issue");
    expect(args).toEqual({ p_org: ROOM, p_load_id: LOAD, p_token_hash: createHash("sha256").update(token).digest("hex") });
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "load_upload_link", entityId: LINK, action: "issue", payload: { load_id: LOAD, expires_at: EXPIRES, replaced_link_id: null } });
    expect(JSON.stringify(audit.mock.calls)).not.toContain(token);
    expect(JSON.stringify(log.mock.calls)).not.toContain(token);
    expect(eqCalls).toContainEqual(["organization_id", ROOM]);
    expect(revalidatePath).toHaveBeenCalledWith("/loads");
    log.mockRestore();
  });

  it("each issue is a new token", async () => {
    const a = await issueUploadLink({}, form({ load_id: LOAD }));
    const b = await issueUploadLink({}, form({ load_id: LOAD }));
    expect(a.link!.token).not.toBe(b.link!.token);
  });

  it("says when it replaced a live link, and audits which", async () => {
    tableResult = { data: [{ id: OLD }], error: null };
    const r = await issueUploadLink({}, form({ load_id: LOAD }));
    expect(r.link?.replaced).toBe(true);
    expect(audit.mock.calls[0][0].payload.replaced_link_id).toBe(OLD);
  });

  it("maps the database's refusals", async () => {
    rpcResults.upload_link_issue = { data: null, error: { code: "P0001", message: "load_cancelled" } };
    expect(await issueUploadLink({}, form({ load_id: LOAD }))).toEqual({ error: "load_cancelled" });
    rpcResults.upload_link_issue = { data: null, error: { code: "42501", message: "forbidden" } };
    expect(await issueUploadLink({}, form({ load_id: LOAD }))).toEqual({ error: "forbidden" });
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses a malformed load id", async () => {
    expect(await issueUploadLink({}, form({ load_id: "x" }))).toEqual({ error: "invalid_input" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("an unaudited link is not handed out", async () => {
    auditError = new Error("audit down");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await issueUploadLink({}, form({ load_id: LOAD }));
    expect(r).toEqual({ error: "audit_failed" });
    log.mockRestore();
  });

  it("refreshes /live when posted from it", async () => {
    await issueUploadLink({}, form({ load_id: LOAD, returnTo: `/live?load=${LOAD}` }));
    expect(revalidatePath).toHaveBeenCalledWith("/live");
  });
});

describe("revokeUploadLink", () => {
  it("revokes in the session's room and audits with the load", async () => {
    expect(await revokeUploadLink({}, form({ link_id: LINK }))).toEqual({});
    expect(guard).toHaveBeenCalledWith("loads", "edit");
    expect(rpc).toHaveBeenCalledWith("upload_link_revoke", { p_org: ROOM, p_link_id: LINK });
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "load_upload_link", entityId: LINK, action: "revoke", payload: { load_id: LOAD } });
  });

  it("refuses another room's form, a malformed id, and maps not_found", async () => {
    expect(await revokeUploadLink({}, form({ link_id: LINK, room_id: "x" }))).toEqual({ error: "room_changed" });
    expect(await revokeUploadLink({}, form({ link_id: "nope" }))).toEqual({ error: "invalid_input" });
    rpcResults.upload_link_revoke = { data: null, error: { code: "P0001", message: "not_found" } };
    expect(await revokeUploadLink({}, form({ link_id: LINK }))).toEqual({ error: "not_found" });
    expect(audit).not.toHaveBeenCalled();
  });
});
