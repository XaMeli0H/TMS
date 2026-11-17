// @vitest-environment node
// invitation-core over a recorded service client: the database's answers
// become the documented results, the link has one shape whether its hash was
// stored or not, and only a token's sha256 ever reaches the database.
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { INVITATION_DAILY_CAP, INVITATION_OPEN_CAP } from "@/lib/team/invitation-policy";
import { LINK_MAX_AGE_S } from "@/lib/team/link-timing";
import { acceptInvitation, createInvitation, declineInvitation, invitationByLink, issueInvitationLink, linkGrantHolds, listInvitations, liveOwnerCount, missingSchema, updateInvitation } from "./invitation-core";

const ROOM = "00000000-0000-4000-8000-0000000000aa";
const ID = "00000000-0000-4000-8000-0000000000cc";
const TOKEN = "C".repeat(43);
const sha = (t: string) => createHash("sha256").update(t).digest("hex");

function client(answer: { data?: unknown; error?: { message: string } | null }) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const svc = { rpc: async (fn: string, args: Record<string, unknown>) => (calls.push({ fn, args }), { data: answer.data ?? null, error: answer.error ?? null }) };
  return { svc: svc as unknown as SupabaseClient, calls };
}

beforeAll(() => {
  process.env.NEXT_PUBLIC_SITE_URL = "https://tms.example/";
});

describe("issueInvitationLink", () => {
  const URL_RE = /^https:\/\/tms\.example\/auth\/callback\?token_hash=[A-Za-z0-9_-]{43}&type=invite$/;

  it("issued: delivered, with the caps and the invite lifetime; only the hash goes to the database", async () => {
    const { svc, calls } = client({ data: "issued" });
    const r = await issueInvitationLink(svc, { organizationId: ROOM, id: ID });
    expect(r.delivered).toBe(true);
    expect(r.url).toMatch(URL_RE);
    const token = new URL(r.url).searchParams.get("token_hash")!;
    expect(calls).toEqual([
      { fn: "room_invitation_link", args: { p_org: ROOM, p_id: ID, p_link_hash: sha(token), p_max_age_s: LINK_MAX_AGE_S, p_open_cap: INVITATION_OPEN_CAP, p_daily_cap: INVITATION_DAILY_CAP } },
    ]);
    expect(JSON.stringify(calls)).not.toContain(token);
  });

  it("suppressed: not delivered, and a link of exactly the same shape", async () => {
    const { svc } = client({ data: "suppressed" });
    const r = await issueInvitationLink(svc, { organizationId: ROOM, id: ID });
    expect(r).toEqual({ url: expect.stringMatching(URL_RE), delivered: false });
  });

  it("a deactivated row is member_inactive, a missing one not_found, a failure invite_failed", async () => {
    await expect(issueInvitationLink(client({ data: "inactive" }).svc, { organizationId: ROOM, id: ID })).rejects.toMatchObject({ code: "member_inactive" });
    await expect(issueInvitationLink(client({ data: "not_found" }).svc, { organizationId: ROOM, id: ID })).rejects.toMatchObject({ code: "not_found" });
    await expect(issueInvitationLink(client({ error: { message: "boom" } }).svc, { organizationId: ROOM, id: ID })).rejects.toMatchObject({ code: "invite_failed" });
  });
});

describe("createInvitation and updateInvitation", () => {
  const n = { organizationId: ROOM, email: "lee@example.com", userId: null, by: "u-admin", fullName: "Lee Typed", title: null, isOwner: false, moduleAccess: { loads: "view" as const }, inviterName: "Ann Admin" };

  it("returns the id; the database's refusals by name", async () => {
    expect(await createInvitation(client({ data: ID }).svc, n)).toBe(ID);
    for (const code of ["already_member", "forbidden", "invalid_input"]) {
      await expect(createInvitation(client({ error: { message: `${code}` } }).svc, n)).rejects.toMatchObject({ code });
    }
    await expect(createInvitation(client({ error: { message: "other" } }).svc, n)).rejects.toMatchObject({ code: "invite_failed" });
  });

  it("an update passes the full state; refusals by name, else save_failed", async () => {
    const { svc, calls } = client({ data: [{ link_voided: true, updated_at: "x" }] });
    const next = { is_owner: false, is_active: false, title: null, module_access: {} };
    expect(await updateInvitation(svc, { organizationId: ROOM, id: ID, expectedUpdatedAt: "v1", actorId: "u-admin", next })).toEqual({ linkVoided: true });
    expect(calls[0].args).toEqual({ p_org: ROOM, p_id: ID, p_expected_updated_at: "v1", p_by: "u-admin", p_is_owner: false, p_is_active: false, p_title: null, p_module_access: {} });
    for (const code of ["stale_record", "owner_only", "last_owner", "not_found", "forbidden"]) {
      await expect(updateInvitation(client({ error: { message: code } }).svc, { organizationId: ROOM, id: ID, expectedUpdatedAt: "v1", actorId: "u", next })).rejects.toMatchObject({ code });
    }
    await expect(updateInvitation(client({ error: { message: "?" } }).svc, { organizationId: ROOM, id: ID, expectedUpdatedAt: "v1", actorId: "u", next })).rejects.toMatchObject({ code: "save_failed" });
  });

  it("the live owner count is the database's number", async () => {
    expect(await liveOwnerCount(client({ data: 2 }).svc, ROOM)).toBe(2);
    await expect(liveOwnerCount(client({ error: { message: "x" } }).svc, ROOM)).rejects.toMatchObject({ code: "save_failed" });
  });
});

describe("the person's side", () => {
  it("the page's read: by the token's hash only; null when it is no invitation's or malformed", async () => {
    const { svc, calls } = client({ data: [{ invitation_id: ID, user_id: "u1", room_name: "North Freight", inviter_name: "Ann", state: "open" }] });
    expect(await invitationByLink(svc, TOKEN)).toEqual({ invitationId: ID, userId: "u1", roomName: "North Freight", inviterName: "Ann", state: "open" });
    expect(calls[0]).toEqual({ fn: "room_invitation_by_link", args: { p_link_hash: sha(TOKEN), p_max_age_s: LINK_MAX_AGE_S } });
    expect(await invitationByLink(client({ data: [] }).svc, TOKEN)).toBeNull();
    const bad = client({ data: [] });
    expect(await invitationByLink(bad.svc, "short")).toBeNull();
    expect(bad.calls).toEqual([]);
  });

  it("Join: joined with the room and member; every other answer as named; anything odd is invalid", async () => {
    const ok = client({ data: [{ status: "joined", organization_id: ROOM, member_id: ID }] });
    expect(await acceptInvitation(ok.svc, TOKEN, "u1")).toEqual({ status: "joined", organizationId: ROOM, memberId: ID });
    expect(ok.calls[0]).toEqual({ fn: "room_invitation_accept", args: { p_link_hash: sha(TOKEN), p_user_id: "u1", p_max_age_s: LINK_MAX_AGE_S } });
    for (const status of ["wrong_account", "expired", "not_ready", "invalid"] as const) {
      expect(await acceptInvitation(client({ data: [{ status, organization_id: null, member_id: null }] }).svc, TOKEN, "u1")).toEqual({ status });
    }
    expect(await acceptInvitation(client({ data: [{ status: "surprise" }] }).svc, TOKEN, "u1")).toEqual({ status: "invalid" });
    expect(await acceptInvitation(client({ data: [] }).svc, "short", "u1")).toEqual({ status: "invalid" });
  });

  it("Decline: the database's answer, anything odd invalid", async () => {
    expect(await declineInvitation(client({ data: "declined" }).svc, TOKEN, "u1")).toBe("declined");
    expect(await declineInvitation(client({ data: "wrong_account" }).svc, TOKEN, "u1")).toBe("wrong_account");
    expect(await declineInvitation(client({ data: "?" }).svc, TOKEN, "u1")).toBe("invalid");
  });
});

describe("M3: the app tolerates a database without 0026 (deployed before the migration)", () => {
  const missingFn = { code: "PGRST202", message: "Could not find the function public.room_invitation_by_link" };
  it("a link is not an invitation's: legacy links go on as ordinary ones", async () => {
    const svc = { rpc: async () => ({ data: null, error: missingFn }) } as unknown as SupabaseClient;
    expect(await invitationByLink(svc, TOKEN)).toBeNull();
  });

  it("Continue's grant check holds", async () => {
    const svc = { rpc: async () => ({ data: null, error: missingFn }) } as unknown as SupabaseClient;
    expect(await linkGrantHolds(svc, TOKEN)).toBe(true);
  });

  it("the team screen lists no pending rows, and the owner count falls back to the owner members", async () => {
    const chain = (result: unknown) => {
      const b: Record<string, unknown> = {};
      for (const k of ["select", "eq", "neq", "order", "range", "not"]) b[k] = () => b;
      b.range = async () => result;
      b.then = (ok: (v: unknown) => unknown) => Promise.resolve(result).then(ok);
      return b;
    };
    const svc = {
      from: (t: string) => (t === "room_invitations" ? chain({ data: null, error: { code: "PGRST205", message: "Could not find the table 'public.room_invitations' in the schema cache" } }) : chain({ count: 2, error: null })),
      rpc: async () => ({ data: null, error: missingFn }),
    } as unknown as SupabaseClient;
    expect(await listInvitations(svc, ROOM)).toEqual([]);
    expect(await liveOwnerCount(svc, ROOM)).toBe(2);
  });

  it("any other database error still fails", async () => {
    const svc = { rpc: async () => ({ data: null, error: { code: "57014", message: "canceling statement" } }) } as unknown as SupabaseClient;
    await expect(invitationByLink(svc, TOKEN)).rejects.toMatchObject({ code: "invite_failed" });
  });

  it("0029 (C5): only 0026's own objects count as missing; an unrelated undefined column or function is an error", () => {
    expect(missingSchema({ code: "42703", message: "column invite_claims.delivery_state does not exist" })).toBe(true);
    expect(missingSchema({ code: "42P01", message: 'relation "public.room_invitations" does not exist' })).toBe(true);
    expect(missingSchema({ code: "42883", message: "function public.invite_link_grant_holds(text) does not exist" })).toBe(true);
    expect(missingSchema({ code: "PGRST202", message: "Could not find the function public.room_invitation_touch(p_by, p_id, p_org) in the schema cache" })).toBe(true);
    expect(missingSchema({ code: "42703", message: "column organization_members.nickname does not exist" })).toBe(false);
    expect(missingSchema({ code: "42703", message: "column room_invitations.nickname does not exist" })).toBe(false);
    expect(missingSchema({ code: "42883", message: "function public.something_else(uuid) does not exist" })).toBe(false);
    expect(missingSchema({ code: "PGRST205", message: "Could not find the table 'public.other_table' in the schema cache" })).toBe(false);
    expect(missingSchema({ code: "PGRST202" })).toBe(false);
    expect(missingSchema(null)).toBe(false);
  });

  it("0029 (C5): the grant check does not fail open on an unrelated error", async () => {
    for (const error of [{ code: "42703", message: "column c.nickname does not exist" }, { code: "42883", message: "function pg_catalog.foo() does not exist" }, { code: "57014", message: "canceling statement" }]) {
      const svc = { rpc: async () => ({ data: null, error }) } as unknown as SupabaseClient;
      await expect(linkGrantHolds(svc, TOKEN)).rejects.toMatchObject({ code: "invite_failed" });
    }
  });
});
