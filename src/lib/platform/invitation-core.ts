// Room invitations of existing accounts (owner's decision, 2026-11-17;
// migration 0026). Works on a service client handed in by the caller:
// src/lib/platform/room-invitations.ts and invites.ts create one for it, and
// scripts/qa-invites.ts runs these very functions against the local stack. Not
// server-only for that reason; nothing here reads cookies or the session.
//
// An invitation grants nothing until the person, signed in as the invited
// account, presses Join (room_invitation_accept). Nothing about the account
// changes at any step. Its link has the shape of every other one-time link
// (link-token.ts), lives for the invite lifetime (LINK_MAX_AGE_S), works once,
// and only its sha256 is stored. When the database decides not to send
// (room_invitation_link: 'suppressed'), the caller still gets a link of the
// same shape whose hash is stored nowhere, and answers the inviter exactly as
// if it had been sent. A link or token is never stored in clear, logged or audited.
import type { SupabaseClient } from "@supabase/supabase-js";
import { ActionError } from "@/lib/actions/action-error";
import type { ModuleAccess } from "@/lib/rights/modules";
import { INVITATION_DAILY_CAP, INVITATION_OPEN_CAP, type DeliveryState } from "@/lib/team/invitation-policy";
import { LINK_MAX_AGE_S } from "@/lib/team/link-timing";
import { LINK_TOKEN_RE, linkHash, newLink } from "./link-token";

type Svc = SupabaseClient;

/** A room invitation as the team screen and actions read it: never its link hash. */
export type InvitationRow = {
  id: string;
  organization_id: string;
  user_id: string | null;
  /** "new": an account the invite created (its link is the claim's, 0001c); "existing": one that already existed; null until bound. */
  kind: "new" | "existing" | null;
  email: string;
  full_name: string;
  title: string | null;
  is_owner: boolean;
  is_active: boolean;
  module_access: ModuleAccess;
  created_at: string;
  updated_at: string;
};

const ROW_COLUMNS = "id, organization_id, user_id, kind, email, full_name, title, is_owner, is_active, module_access, created_at, updated_at";
const PAGE = 1000;

/**
 * The database does not have 0026 yet (the app was deployed first, or the
 * migration failed): PostgREST's "function / table not found" and Postgres'
 * "undefined" codes, and only when the error names one of 0026's own objects
 * (its table, its functions, the delivery columns it added to invite_claims).
 * Any other error, an unrelated undefined column included, is an error (0029,
 * review C5): a check that reads 0026 must never pass on a broken query. The
 * paths real people use then carry on as before 0026 (review round 3, M3): no
 * invitation behind a link, no pending rows on the team screen. Logged once
 * per process, as a code.
 */
export function missingSchema(error: { code?: string; message?: string; details?: string | null; hint?: string | null } | null | undefined): boolean {
  const code = error?.code ?? "";
  const text = [error?.message, error?.details, error?.hint].filter((x): x is string => typeof x === "string").join(" ");
  const named = code === "42703" ? SCHEMA_0026_COLUMNS.test(text) : ["PGRST202", "PGRST205", "42P01", "42883"].includes(code) && SCHEMA_0026_OBJECTS.test(text);
  if (!named) return false;
  if (!warnedMissing) {
    warnedMissing = true;
    console.warn("[invitations] schema_0026_missing");
  }
  return true;
}
/** 0026's table and functions, as PostgREST and Postgres name them in a not-found error. */
const SCHEMA_0026_OBJECTS = /\b(room_invitations|room_invitation_(?:create|link|by_link|accept|decline|update|touch|bind_new)|room_live_owner_count|invite_link_grant_holds)\b/;
/** The columns 0026 added to an older table (invite_claims): an undefined-column error is 0026's only for these. */
const SCHEMA_0026_COLUMNS = /\bdelivery_(?:state|at)\b/;
let warnedMissing = false;

function fail(where: string, detail: unknown): never {
  console.error(`[invitations] ${where}:`, detail);
  throw new ActionError("invite_failed");
}

/** The codes the 0026 functions raise by name. */
const SQL_CODES = ["already_member", "forbidden", "not_found", "stale_record", "owner_only", "last_owner", "invalid_input", "invite_daily_cap", "link_daily_cap"];

function sqlCode(message: string): string | undefined {
  return SQL_CODES.find((c) => message.includes(c));
}

export type NewInvitation = {
  organizationId: string;
  email: string;
  /** The account at the address when the server knows one; the database binds one later otherwise. */
  userId: string | null;
  by: string;
  fullName: string;
  title: string | null;
  isOwner: boolean;
  moduleAccess: ModuleAccess;
  inviterName: string;
};

/** Records the invitation (room_invitation_create). Throws ActionError: already_member, forbidden, invalid_input, owner_only, invite_daily_cap (0029), invite_failed. */
export async function createInvitation(svc: Svc, n: NewInvitation): Promise<string> {
  const { data, error } = await svc.rpc("room_invitation_create", {
    p_org: n.organizationId,
    p_email: n.email,
    p_user_id: n.userId,
    p_by: n.by,
    p_full_name: n.fullName,
    p_title: n.title,
    p_is_owner: n.isOwner,
    p_module_access: n.moduleAccess,
    p_inviter_name: n.inviterName,
  });
  if (error) {
    const code = sqlCode(error.message);
    if (code === "already_member" || code === "forbidden" || code === "invalid_input" || code === "owner_only" || code === "invite_daily_cap") throw new ActionError(code);
    fail("create", error.message);
  }
  if (typeof data !== "string") fail("create", "no id");
  return data;
}

/**
 * Binds pending row `id` to the account the invite flow created or resumed for
 * its address (room_invitation_bind_new): kind "new". Throws ActionError:
 * not_found, invite_failed.
 */
export async function bindNewInvitation(svc: Svc, input: { organizationId: string; id: string; userId: string }): Promise<void> {
  const { error } = await svc.rpc("room_invitation_bind_new", { p_org: input.organizationId, p_id: input.id, p_user_id: input.userId });
  if (!error) return;
  if (sqlCode(error.message) === "not_found") throw new ActionError("not_found");
  fail("bind", error.message);
}

/**
 * A new link for invitation `id` of `organizationId` (room_invitation_link):
 * `delivered` true when its hash was stored (email it), false when nothing may
 * be sent (the link is then a look-alike that opens nothing). Throws
 * ActionError: member_inactive (a deactivated row, as for a member), not_found,
 * invite_failed.
 */
export async function issueInvitationLink(svc: Svc, input: { organizationId: string; id: string }): Promise<{ url: string; delivered: boolean }> {
  const link = newLink("invite");
  const { data, error } = await svc.rpc("room_invitation_link", {
    p_org: input.organizationId,
    p_id: input.id,
    p_link_hash: link.hash,
    p_max_age_s: LINK_MAX_AGE_S,
    p_open_cap: INVITATION_OPEN_CAP,
    p_daily_cap: INVITATION_DAILY_CAP,
  });
  if (error) fail("link", error.message);
  if (data === "inactive") throw new ActionError("member_inactive");
  if (data === "not_found") throw new ActionError("not_found");
  if (data !== "issued" && data !== "suppressed") fail("link", `unexpected ${String(data)}`);
  // A code only: never the address, the link or its hash.
  if (data === "suppressed") console.info("[invitations] link not sent: suppressed");
  return { url: link.url, delivered: data === "issued" };
}

/** One invitation of `organizationId` by id (safe columns), or null. */
export async function getInvitation(svc: Svc, organizationId: string, id: string): Promise<InvitationRow | null> {
  const { data, error } = await svc.from("room_invitations").select(ROW_COLUMNS).eq("organization_id", organizationId).eq("id", id).neq("status", "accepted").maybeSingle();
  if (error && missingSchema(error)) return null;
  if (error) fail("read", error.message);
  return (data as InvitationRow | null) ?? null;
}

/** Every un-accepted invitation of `organizationId`, oldest first (paged, explicit order). */
export async function listInvitations(svc: Svc, organizationId: string): Promise<InvitationRow[]> {
  const out: InvitationRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await svc
      .from("room_invitations")
      .select(ROW_COLUMNS)
      .eq("organization_id", organizationId)
      .neq("status", "accepted")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error && missingSchema(error)) return [];
    if (error) fail("list", error.message);
    const rows = (data ?? []) as InvitationRow[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

/** Live owners of the room, un-accepted owner invitations included (room_live_owner_count). */
export async function liveOwnerCount(svc: Svc, organizationId: string): Promise<number> {
  const { data, error } = await svc.rpc("room_live_owner_count", { p_org: organizationId, p_except_member: null, p_except_invitation: null });
  if (error && missingSchema(error)) {
    // Before 0026: the active owner members, as the rules counted them then.
    const r = await svc.from("organization_members").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("is_owner", true).eq("is_active", true);
    if (r.error || r.count === null) throw new ActionError("save_failed");
    return r.count;
  }
  if (error || typeof data !== "number") {
    console.error("[invitations] owner count failed:", error?.message ?? "no number");
    throw new ActionError("save_failed");
  }
  return data;
}

/**
 * The room's real owners: active owner members, no pending invitation of any
 * kind (0029, guard_last_owner). A member's change is judged by this count; a
 * pending owner row's own change by liveOwnerCount.
 */
export async function realOwnerCount(svc: Svc, organizationId: string): Promise<number> {
  const r = await svc.from("organization_members").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("is_owner", true).eq("is_active", true);
  if (r.error || r.count === null) {
    console.error("[invitations] real owner count failed:", r.error?.message ?? "no count");
    throw new ActionError("save_failed");
  }
  return r.count;
}

/**
 * Writes the full new state of an invitation (room_invitation_update), only if
 * it still carries `expectedUpdatedAt`. The caller passed its guard and the
 * team rules. Throws ActionError: invalid_input, forbidden, not_found,
 * stale_record, owner_only, last_owner, save_failed.
 */
export async function updateInvitation(
  svc: Svc,
  input: { organizationId: string; id: string; expectedUpdatedAt: string; actorId: string; next: { is_owner: boolean; is_active: boolean; title: string | null; module_access: ModuleAccess } },
): Promise<{ linkVoided: boolean }> {
  const { data, error } = await svc.rpc("room_invitation_update", {
    p_org: input.organizationId,
    p_id: input.id,
    p_expected_updated_at: input.expectedUpdatedAt,
    p_by: input.actorId,
    p_is_owner: input.next.is_owner,
    p_is_active: input.next.is_active,
    p_title: input.next.title,
    p_module_access: input.next.module_access,
  });
  if (error) {
    const code = sqlCode(error.message);
    if (code) throw new ActionError(code);
    console.error("[invitations] update:", error.message);
    throw new ActionError("save_failed");
  }
  const r = ((data ?? []) as { link_voided: boolean }[])[0];
  return { linkVoided: r?.link_voided === true };
}

// ── the person's side ─────────────────────────────────────────────────────

export type InvitationLinkState = "open" | "used" | "void" | "expired";

export type InvitationByLink = { invitationId: string; userId: string | null; roomName: string; inviterName: string; state: InvitationLinkState };

/** The invitation behind a link, read without changing anything; null when the token is not an invitation's. */
export async function invitationByLink(svc: Svc, token: string): Promise<InvitationByLink | null> {
  if (!LINK_TOKEN_RE.test(token)) return null;
  const { data, error } = await svc.rpc("room_invitation_by_link", { p_link_hash: linkHash(token), p_max_age_s: LINK_MAX_AGE_S });
  // Before 0026 no link is an invitation's: every link goes on as an ordinary one (old links keep working).
  if (error && missingSchema(error)) return null;
  if (error) fail("by link", error.message);
  const r = ((data ?? []) as { invitation_id: string; user_id: string | null; room_name: string; inviter_name: string; state: InvitationLinkState }[])[0];
  return r ? { invitationId: r.invitation_id, userId: r.user_id, roomName: r.room_name, inviterName: r.inviter_name, state: r.state } : null;
}

export type JoinResult = { status: "joined"; organizationId: string; memberId: string } | { status: "wrong_account" | "invalid" | "expired" | "not_ready" | "revoked" };

/** Join, for the account of a verified session (`userId`): writes the membership and its audit row in the room. */
export async function acceptInvitation(svc: Svc, token: string, userId: string): Promise<JoinResult> {
  if (!LINK_TOKEN_RE.test(token)) return { status: "invalid" };
  const { data, error } = await svc.rpc("room_invitation_accept", { p_link_hash: linkHash(token), p_user_id: userId, p_max_age_s: LINK_MAX_AGE_S });
  if (error) fail("accept", error.message);
  const r = ((data ?? []) as { status: string; organization_id: string | null; member_id: string | null }[])[0];
  if (r?.status === "joined" && r.organization_id && r.member_id) return { status: "joined", organizationId: r.organization_id, memberId: r.member_id };
  const s = r?.status;
  return { status: s === "wrong_account" || s === "expired" || s === "not_ready" || s === "revoked" ? s : "invalid" };
}

/** Decline, for the account of a verified session. Writes nothing the room can read. */
export async function declineInvitation(svc: Svc, token: string, userId: string): Promise<"declined" | "wrong_account" | "invalid" | "expired"> {
  if (!LINK_TOKEN_RE.test(token)) return "invalid";
  const { data, error } = await svc.rpc("room_invitation_decline", { p_link_hash: linkHash(token), p_user_id: userId, p_max_age_s: LINK_MAX_AGE_S });
  if (error) fail("decline", error.message);
  return data === "declined" || data === "wrong_account" || data === "expired" ? data : "invalid";
}

// ── what became of the email (platform admins only) ────────────────────────

export type DeliveryTarget = { kind: "invitation"; id: string } | { kind: "claim"; userId: string };

/**
 * Stores what really became of a link's email, for platform admins: on the
 * invitation, or on a new account's claim. A room admin is always told the
 * email went out (inviterMailView). Never throws: a failed write is logged.
 */
export async function recordDelivery(svc: Svc, input: { organizationId: string; target: DeliveryTarget; state: DeliveryState; error?: string }): Promise<void> {
  const patch: Record<string, unknown> = { delivery_state: input.state, delivery_at: new Date().toISOString() };
  // Why it failed, as a code (platform admins only); a claim has no column for it.
  if (input.target.kind === "invitation") patch.delivery_error = input.state === "failed" && input.error && /^[a-z_]{1,64}$/.test(input.error) ? input.error : null;
  const { error } =
    input.target.kind === "invitation"
      ? await svc.from("room_invitations").update(patch).eq("organization_id", input.organizationId).eq("id", input.target.id)
      : await svc.from("invite_claims").update(patch).eq("organization_id", input.organizationId).eq("user_id", input.target.userId);
  if (error) console.error("[invitations] delivery record failed:", error.message);
}

export type Delivery = { state: DeliveryState; at: string; error?: string | null };

/** The stored delivery outcomes of a room's pending invitations (by id) and new accounts' claims (by user id). */
export async function roomDeliveries(svc: Svc, organizationId: string): Promise<{ invitations: Map<string, Delivery>; claims: Map<string, Delivery> }> {
  const out = { invitations: new Map<string, Delivery>(), claims: new Map<string, Delivery>() };
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await svc
      .from("room_invitations")
      .select("id, delivery_state, delivery_at, delivery_error")
      .eq("organization_id", organizationId)
      .not("delivery_state", "is", null)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error && missingSchema(error)) return out;
    if (error) fail("deliveries", error.message);
    const rows = (data ?? []) as { id: string; delivery_state: DeliveryState; delivery_at: string; delivery_error: string | null }[];
    for (const r of rows) out.invitations.set(r.id, { state: r.delivery_state, at: r.delivery_at, error: r.delivery_error });
    if (rows.length < PAGE) break;
  }
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await svc
      .from("invite_claims")
      .select("user_id, delivery_state, delivery_at")
      .eq("organization_id", organizationId)
      .not("delivery_state", "is", null)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error && missingSchema(error)) return out;
    if (error) fail("deliveries", error.message);
    const rows = (data ?? []) as { user_id: string | null; delivery_state: DeliveryState; delivery_at: string }[];
    for (const r of rows) if (r.user_id) out.claims.set(r.user_id, { state: r.delivery_state, at: r.delivery_at });
    if (rows.length < PAGE) break;
  }
  return out;
}

/**
 * Every link request of a pending row starts here, before anything else is
 * known: the room asked now (the last-owner rule counts an owner row for 7
 * days from this), and `by` now stands behind its grant (room_invitation_touch).
 * A room admin gets three requests a day per row, the invite counted (0029):
 * counted from the room's own requests only, so the same for every kind of row.
 * Throws ActionError: not_found (no active pending row), link_daily_cap, invite_failed.
 */
export async function touchInvitation(svc: Svc, input: { organizationId: string; id: string; by: string }): Promise<void> {
  const { error } = await svc.rpc("room_invitation_touch", { p_org: input.organizationId, p_id: input.id, p_by: input.by });
  if (!error) return;
  const code = sqlCode(error.message);
  if (code === "not_found" || code === "link_daily_cap") throw new ActionError(code);
  fail("touch", error.message);
}

/** Before Continue opens a new account's link: false when the grant of its pending row no longer holds. True before 0026. */
export async function linkGrantHolds(svc: Svc, token: string): Promise<boolean> {
  if (!LINK_TOKEN_RE.test(token)) return true;
  const { data, error } = await svc.rpc("invite_link_grant_holds", { p_link_hash: linkHash(token) });
  if (error && missingSchema(error)) return true;
  if (error) fail("grant check", error.message);
  return data !== false;
}
