// @vitest-environment node
// invite() over a scripted service client: an address with an existing account
// becomes a room invitation (nothing on the account is written: no claim, no
// issue, no Auth call), a race lost to another request is decided again from
// fresh facts, and a platform admin's box still takes over. The full flow on
// a real database: scripts/qa-invites.ts.
import type { SupabaseClient } from "@supabase/supabase-js";
import { completeInvite, invite, startInvite, type InviteRequest } from "./invite-core";

const A = "00000000-0000-4000-8000-0000000000aa";
const B = "00000000-0000-4000-8000-0000000000bb";
const INV = "00000000-0000-4000-8000-0000000000cc";

type State = { user_id: string | null; auth_email: string | null; claim_id: string | null; claim_organization_id: string | null; claim_user_id: string | null; enrolled: boolean; email_mismatch: boolean; half_finished: boolean; is_platform_admin: boolean; rooms: string[] };
const NONE: State = { user_id: null, auth_email: null, claim_id: null, claim_organization_id: null, claim_user_id: null, enrolled: false, email_mismatch: false, half_finished: false, is_platform_admin: false, rooms: [] };
const EXISTING: State = { ...NONE, user_id: "u-existing", auth_email: "lee@example.com", enrolled: true, rooms: [B] };

function fake(states: State[], extra: { claimInsert?: { code: string }; createError?: string } = {}) {
  const log: string[] = [];
  const svc = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      log.push(`rpc ${fn}`);
      if (fn === "invite_account_state") return { data: [states.length > 1 ? states.shift() : states[0]], error: null };
      if (fn === "room_invitation_create") {
        log.push(`create user=${String(args.p_user_id)} name=${String(args.p_full_name)} inviter=${String(args.p_inviter_name)}`);
        return extra.createError ? { data: null, error: { message: extra.createError } } : { data: INV, error: null };
      }
      if (fn === "room_invitation_link") return { data: "issued", error: null };
      return { data: null, error: { message: `unexpected ${fn}` } };
    },
    from: (t: string) => {
      log.push(`from ${t}`);
      const b = {
        insert: () => b,
        select: () => b,
        single: async () => (t === "invite_claims" && extra.claimInsert ? { data: null, error: extra.claimInsert } : { data: null, error: { message: `unexpected ${t}` } }),
      };
      return b;
    },
    auth: { admin: { createUser: async () => (log.push("auth createUser"), { data: { user: null }, error: { code: "unexpected" } }) } },
  };
  return { svc: svc as unknown as SupabaseClient, log };
}

const req = (extra: Partial<InviteRequest> = {}): InviteRequest => ({
  organizationId: A,
  email: " Lee@Example.com ",
  fullName: "Lee Typed",
  title: null,
  moduleAccess: { loads: "view" },
  isOwner: false,
  actor: { kind: "room_admin", userId: "u-admin" },
  addExisting: false,
  inviterName: "Ann Admin",
  ...extra,
});

beforeAll(() => {
  process.env.NEXT_PUBLIC_SITE_URL = "https://tms.example";
});

describe("invite: an existing account", () => {
  it("a room admin's invite: the pending row first, unbound and before any lookup; then the invitation link; no claim, no lock-down, no Auth call", async () => {
    const { svc, log } = fake([EXISTING]);
    const out = await invite(svc, req());
    expect(out).toMatchObject({ kind: "invited", memberId: INV, userId: "u-existing", delivered: true, voided: false, existingMember: false });
    expect(out.inviteLink).toMatch(/\/auth\/callback\?token_hash=[A-Za-z0-9_-]{43}&type=invite$/);
    expect(log).toEqual(["rpc room_invitation_create", "create user=null name=Lee Typed inviter=Ann Admin", "rpc invite_account_state", "rpc room_invitation_link"]);
  });

  it("startInvite writes the same row for every address: nothing is looked up", async () => {
    for (const st of [NONE, EXISTING]) {
      const { svc, log } = fake([st]);
      expect(await startInvite(svc, req())).toBe(INV);
      expect(log).toEqual(["rpc room_invitation_create", "create user=null name=Lee Typed inviter=Ann Admin"]);
    }
  });

  it("the room admin's hand-posted box changes nothing", async () => {
    const { svc, log } = fake([EXISTING]);
    expect((await invite(svc, req({ addExisting: true }))).kind).toBe("invited");
    expect(log).not.toContain("rpc invite_issue");
  });

  it("an account found only through a claim whose email Auth no longer has is not bound to this address", async () => {
    const { svc } = fake([{ ...EXISTING, auth_email: "someone.else@example.com", email_mismatch: true }]);
    expect((await invite(svc, req())).userId).toBe("");
  });

  it("a race lost to another request's claim is decided again: the address is an account now, so an invitation", async () => {
    const { svc, log } = fake([NONE, EXISTING], { claimInsert: { code: "23505" } });
    const out = await invite(svc, req());
    expect(out.kind).toBe("invited");
    expect(log.filter((l) => l === "rpc invite_account_state")).toHaveLength(2);
    expect(log).not.toContain("auth createUser");
  });

  it("a race lost twice: a neutral retry, never a refusal that names the account", async () => {
    const { svc } = fake([NONE, NONE], { claimInsert: { code: "23505" } });
    await expect(invite(svc, req())).rejects.toMatchObject({ code: "invite_retry" });
  });

  it("a platform admin without the box: an invitation as well (non-destructive); with it, the takeover path", async () => {
    const plain = fake([EXISTING]);
    expect((await invite(plain.svc, req({ actor: { kind: "platform", userId: "p1" } }))).kind).toBe("invited");
    const box = fake([EXISTING]);
    await expect(invite(box.svc, req({ actor: { kind: "platform", userId: "p1" }, addExisting: true }))).rejects.toBeTruthy();
    expect(box.log).toContain("rpc invite_issue");
    expect(box.log).not.toContain("rpc room_invitation_create");
  });

  it("a platform admin's own address: refused by name for the platform, an invitation for a room admin", async () => {
    const pa = { ...EXISTING, is_platform_admin: true, rooms: [] };
    await expect(invite(fake([pa]).svc, req({ actor: { kind: "platform", userId: "p1" } }))).rejects.toMatchObject({ code: "invite_platform_admin" });
    expect((await invite(fake([pa]).svc, req())).kind).toBe("invited");
  });

  it("already on this team: the row's own write refuses (already_member), nothing looked up", async () => {
    const { svc, log } = fake([{ ...EXISTING, rooms: [A, B] }], { createError: "already_member" });
    await expect(invite(svc, req())).rejects.toMatchObject({ code: "already_member" });
    expect(log).toEqual(["rpc room_invitation_create", "create user=null name=Lee Typed inviter=Ann Admin"]);
  });

  it("an account that joined the room between the answer and the completion: nothing sent, the row stays unbound", async () => {
    const { svc, log } = fake([{ ...EXISTING, rooms: [A, B] }]);
    const out = await completeInvite(svc, req(), INV);
    expect(out).toMatchObject({ kind: "invited", memberId: INV, userId: "", delivered: false });
    expect(log).toEqual(["rpc invite_account_state"]);
  });
});
