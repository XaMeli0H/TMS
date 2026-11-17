// The invite flow itself (spec 5.3; Task 7 rulings R1–R3, D1–D7). It works on a
// service client handed in by the caller: src/lib/platform/invites.ts is the
// only place that creates one for it, and scripts/qa-invites.ts runs these very
// functions against the local stack. Not server-only for that reason; nothing
// here reads cookies or the session. Callers have passed their guard and pass
// the room id and the actor from the session.
//
// Every link is ours (D2): 32 random bytes, only their sha256 stored on the
// claim, valid 7 days and once. Issuing it locks the account down in one
// transaction (migration 0001c, invite_issue: random password, ban, no
// sessions, tokens, factors or other sign-in routes). The account opens again
// only through Continue (prepareLink, then finishLink no earlier than δ later),
// which signs the holder in and binds that session; only that session may set
// the first password (enroll). The decisions are the pure functions in
// src/lib/team/invite-policy.ts and src/lib/team/link-timing.ts. A link or token
// is never stored in clear, logged or audited.
import type { SupabaseClient } from "@supabase/supabase-js";
import { ActionError } from "@/lib/actions/action-error";
import type { ModuleAccess } from "@/lib/rights/modules";
import { normalizeEmail } from "@/lib/team/invite";
import { inviteDecision, relinkDecision, type AccountState, type ActorKind } from "@/lib/team/invite-policy";
import { LINK_DELTA_S, LINK_MAX_AGE_S } from "@/lib/team/link-timing";
import { bindNewInvitation, createInvitation, issueInvitationLink, type InvitationRow } from "./invitation-core";
import { LINK_TOKEN_RE, linkHash, newLink } from "./link-token";

type Svc = SupabaseClient;

export { LINK_TOKEN_RE, linkHash, newLink } from "./link-token";

/** Who acts: derived from the session by the caller, never from a form. */
export type InviteActor = { kind: ActorKind; userId: string };

/**
 * Who issues a re-link: a session's actor, or the system (`userId: null`) when
 * the person asked for it themselves on /login/forgot and has a pending invite
 * (src/lib/platform/password-reset.ts). The system uses the room admin's
 * rules, the narrowest ones: only that room's own unfinished invite.
 */
export type RelinkActor = InviteActor | { kind: "room_admin"; userId: null };

export type InviteRequest = {
  /** The acting room (session.organization.id, or the room Task 8 just created). */
  organizationId: string;
  email: string;
  /** Profile name of a new account; an existing account keeps its own (the room shows this name until it joins). */
  fullName: string;
  title: string | null;
  /** Already sanitised and grant-checked by the caller. */
  moduleAccess: ModuleAccess;
  isOwner: boolean;
  actor: InviteActor;
  /** The platform-only "Add existing account" box; ignored for a room admin. */
  addExisting: boolean;
  /** The inviter's name, shown on a room invitation's acceptance page. */
  inviterName?: string;
};

/**
 * What the invite did. "invited": an existing account got a room invitation
 * (migration 0026); the audit records it as "created" (inviteAuditPayload),
 * so the room's admins cannot tell it from a new account.
 */
export type InviteKind = "created" | "resumed" | "takeover" | "invited";

export type RoomRef = { id: string; name: string };

export type InviteOutcome = {
  kind: InviteKind;
  /** The membership, or for "invited" the invitation (its id becomes the membership's on Join). */
  memberId: string;
  /** The account; for "invited" the bound account, or "" while the invitation is bound to none. */
  userId: string;
  /** Always set: our one-time link (7 days, single use); for an undelivered invitation, a look-alike that opens nothing. */
  inviteLink: string;
  /** The link may be emailed: false only for an invitation the database decided not to send (the inviter is told the same). */
  delivered: boolean;
  /** An existing account's password, sessions and links were voided (every takeover). */
  voided: boolean;
  /** Takeover: the room whose claim the account had before, if any and not this one. */
  firstInvitedBy: RoomRef | null;
  /** Takeover: the other rooms the account is a member of (left as they are). */
  otherRooms: RoomRef[];
  /**
   * The person was already a member of this room (a platform admin issuing
   * again, or a concurrent request): that membership was kept as it was, and the
   * requested rights, title and owner flag were NOT written.
   */
  existingMember: boolean;
};

/** A re-issued link: "relinked" for this room's own invite, "reset" for any other account (platform only). */
export type RelinkOutcome = { kind: "relinked" | "reset"; inviteLink: string };

type Facts = { account: AccountState; userId: string | null; authEmail: string | null; claimId: string | null };

type StateRow = {
  user_id: string | null;
  auth_email: string | null;
  claim_id: string | null;
  claim_organization_id: string | null;
  claim_user_id: string | null;
  enrolled: boolean;
  email_mismatch: boolean;
  half_finished: boolean;
  is_platform_admin: boolean;
  rooms: string[] | null;
};

const SQL_CODES = ["invite_unavailable", "invite_not_pending", "invite_platform_admin", "invite_account_mismatch", "member_inactive", "invalid_input"];

function fail(where: string, detail: unknown): never {
  console.error(`[invites] ${where}:`, detail);
  throw new ActionError("invite_failed");
}

/**
 * A race lost to another request (the address was claimed, or got an account,
 * between the read and the write). invite() decides once more from fresh
 * facts, which then name an existing account: a room invitation.
 */
class LostRace extends Error {}
function lostRace(): never {
  throw new LostRace("lost race");
}

async function readFacts(svc: Svc, by: { email?: string; userId?: string }): Promise<Facts> {
  const { data, error } = await svc.rpc("invite_account_state", { p_email: by.email ?? null, p_user_id: by.userId ?? null });
  if (error) fail("account state", error.message);
  const r = ((data ?? []) as StateRow[])[0];
  if (!r) fail("account state", "no row");
  return {
    account: {
      authUser: r.user_id !== null,
      claim: r.claim_id ? { organizationId: r.claim_organization_id!, userId: r.claim_user_id } : null,
      enrolled: r.enrolled,
      emailMismatch: r.email_mismatch,
      halfFinished: r.half_finished,
      isPlatformAdmin: r.is_platform_admin,
      rooms: r.rooms ?? [],
    },
    userId: r.user_id,
    authEmail: r.auth_email,
    claimId: r.claim_id,
  };
}

/**
 * D1: locks the account down and gives its claim to `room` with a new link.
 * Returns the link (shown once) and the room of the previous claim.
 */
async function issue(svc: Svc, input: { userId: string; room: string; actor: RelinkActor; purpose: "invite" | "relink" }): Promise<{ url: string; previous: string | null }> {
  const link = newLink();
  const { data, error } = await svc.rpc("invite_issue", {
    p_user_id: input.userId,
    p_org: input.room,
    p_by: input.actor.userId,
    p_actor: input.actor.kind,
    p_purpose: input.purpose,
    p_link_hash: link.hash,
  });
  if (error) {
    const code = SQL_CODES.find((c) => error.message.includes(c));
    if (code) {
      if (code === "invite_account_mismatch") console.error("[invites] an account's email does not match its invite claim; refused", { userId: input.userId });
      throw new ActionError(code);
    }
    fail("issue", error.message);
  }
  return { url: link.url, previous: ((data ?? []) as { previous_organization_id: string | null }[])[0]?.previous_organization_id ?? null };
}

async function membership(svc: Svc, req: InviteRequest, userId: string): Promise<{ id: string; existing: boolean }> {
  const { data, error } = await svc
    .from("organization_members")
    .insert({ organization_id: req.organizationId, user_id: userId, is_owner: req.isOwner, is_active: true, title: req.title, module_access: req.moduleAccess })
    .select("id")
    .single();
  if (!error && data) return { id: (data as { id: string }).id, existing: false };
  if (error?.code !== "23505") fail("insert membership", error?.message ?? "no row");
  // Already a member (a platform admin issuing again, or a concurrent request): keep that row as it is.
  const existing = await svc.from("organization_members").select("id").eq("organization_id", req.organizationId).eq("user_id", userId).single();
  if (existing.error || !existing.data) fail("read membership", existing.error?.message ?? "no row");
  return { id: (existing.data as { id: string }).id, existing: true };
}

/**
 * A platform admin issuing again for an existing membership of this room: only
 * for an active one. A deactivated member is refused before anything is locked
 * (member_inactive, the same answer Reset access gives): activating someone is
 * its own decision, made with Activate on the team screen, not a side effect
 * of an invite. This is the fast path: invite_issue checks the same rule again
 * under its locks, for a membership deactivated after this read.
 */
async function assertActiveIfMember(svc: Svc, room: string, userId: string): Promise<void> {
  const { data, error } = await svc.from("organization_members").select("is_active").eq("organization_id", room).eq("user_id", userId).maybeSingle();
  if (error) fail("read membership", error.message);
  if (data && !(data as { is_active: boolean }).is_active) throw new ActionError("member_inactive");
}

/** Creates the Auth user for a claim of the acting room (no password; the issue binds it). */
async function createUser(svc: Svc, req: InviteRequest, email: string, claimId: string, ownClaim: boolean): Promise<string> {
  const created = await svc.auth.admin.createUser({ email, email_confirm: false, user_metadata: { full_name: req.fullName } });
  if (created.error || !created.data.user) {
    if (created.error?.code === "email_exists") {
      // An account appeared at this address meanwhile, made outside our flow: this request's own claim goes.
      if (ownClaim) await svc.from("invite_claims").delete().eq("id", claimId).is("user_id", null);
      lostRace();
    }
    // The claim stays: the same room can invite this email again to finish.
    fail("create account", created.error?.code ?? created.error?.status ?? "no user");
  }
  return created.data.user.id;
}

async function roomRefs(svc: Svc, ids: string[]): Promise<RoomRef[]> {
  if (ids.length === 0) return [];
  const { data, error } = await svc.from("organizations").select("id, name").in("id", ids).order("name").order("id");
  if (error) fail("room names", error.message);
  return (data ?? []) as RoomRef[];
}

/**
 * Adds a person to `req.organizationId` at once (a platform admin, and a room
 * admin when email is not set up): a platform admin's refusals and the
 * takeover ("Add existing account", which writes the membership at once, as
 * before) are decided first; every other invite is startInvite (the pending
 * row) and then completeInvite (bind it and issue its link). Throws
 * ActionError: already_member, member_inactive, owner_only,
 * invite_platform_admin, invite_pending_elsewhere, invite_account_mismatch,
 * invite_retry, invite_failed.
 */
export async function invite(svc: Svc, req: InviteRequest): Promise<InviteOutcome> {
  if (req.actor.kind === "platform") {
    const early = await decide(svc, req, req.addExisting);
    if (early.decision.kind === "refuse") throw new ActionError(early.decision.code);
    if (early.decision.kind === "already_member") throw new ActionError("already_member");
    if (early.decision.kind === "takeover") return takeover(svc, req, early.facts);
  }
  const rowId = await startInvite(svc, req);
  return completeInvite(svc, req, rowId);
}

/**
 * The pending row of an invite (room_invitation_create), written before
 * anything is looked up about the address: the same write for a new address
 * and an existing account, so the inviter's answer can go out right after it.
 * Nothing in the room grants anything to anyone until the person enrols
 * (invite_enroll) or joins (room_invitation_accept). The only refusals speak
 * about this room's own team: already_member (an address on the team, or
 * already invited here), owner_only, forbidden, invalid_input.
 */
export async function startInvite(svc: Svc, req: InviteRequest): Promise<string> {
  return createInvitation(svc, {
    organizationId: req.organizationId,
    email: normalizeEmail(req.email),
    userId: null,
    by: req.actor.userId,
    fullName: req.fullName,
    title: req.title,
    isOwner: req.isOwner,
    moduleAccess: req.moduleAccess,
    inviterName: req.inviterName ?? "",
  });
}

/**
 * Binds pending row `rowId` and issues its link, as ruled (inviteDecision,
 * without the takeover box): a new email gets a claim, an account and a
 * set-password link (kind "new": its membership is written when the password
 * is set); a half-done invite of the same room is finished; an existing
 * account gets an invitation link (kind "existing"). An address the decision
 * would refuse, or that joined the room meanwhile, leaves the row unbound and
 * gets a look-alike link that opens nothing (delivered false). A lost race is
 * decided once more from fresh facts. Runs after the inviter's answer for a
 * room admin with email set up (src/lib/actions/team.ts).
 */
export async function completeInvite(svc: Svc, req: InviteRequest, rowId: string): Promise<InviteOutcome> {
  try {
    return await completeOnce(svc, req, rowId, false);
  } catch (e) {
    if (!(e instanceof LostRace)) throw e;
  }
  try {
    return await completeOnce(svc, req, rowId, true);
  } catch (e) {
    if (e instanceof LostRace) throw new ActionError("invite_retry");
    throw e;
  }
}

async function decide(svc: Svc, req: InviteRequest, addExisting: boolean) {
  const email = normalizeEmail(req.email);
  const room = req.organizationId;
  const facts = await readFacts(svc, { email });
  // "Already on this team" is decided on the address as typed (review I1): an account found only through a
  // claim whose email Auth no longer has is a member here under another address, and must not be named by it.
  const account = facts.authEmail === email ? facts.account : { ...facts.account, rooms: facts.account.rooms.filter((r) => r !== room) };
  const decision = inviteDecision({ account, room, actor: req.actor.kind, addExisting: req.actor.kind === "platform" && addExisting });
  return { email, facts, decision };
}

/** A platform admin's "Add existing account": the account is locked down and gets a new link; its membership is written at once, as before. */
async function takeover(svc: Svc, req: InviteRequest, facts: Facts): Promise<InviteOutcome> {
  const room = req.organizationId;
  const userId = facts.userId!;
  if (facts.account.rooms.includes(room)) await assertActiveIfMember(svc, room, userId);
  const { url, previous } = await issue(svc, { userId, room, actor: req.actor, purpose: "invite" });
  const m = await membership(svc, req, userId);
  const [first] = previous && previous !== room ? await roomRefs(svc, [previous]) : [];
  return {
    kind: "takeover",
    memberId: m.id,
    userId,
    inviteLink: url,
    delivered: true,
    existingMember: m.existing,
    voided: true,
    firstInvitedBy: first ?? null,
    otherRooms: await roomRefs(svc, facts.account.rooms.filter((r) => r !== room)),
  };
}

async function completeOnce(svc: Svc, req: InviteRequest, rowId: string, again: boolean): Promise<InviteOutcome> {
  const room = req.organizationId;
  const actor = req.actor;
  const { email, facts, decision } = await decide(svc, req, false);
  const base = { memberId: rowId, voided: false, firstInvitedBy: null, otherRooms: [], existingMember: false };

  /** This room's own invite refused under the issue's locks (its account changed meanwhile): decide again from fresh facts. */
  const issueOrRetry = async (input: Parameters<typeof issue>[1]) => {
    try {
      return await issue(svc, input);
    } catch (e) {
      if (actor.kind === "room_admin" && e instanceof ActionError && e.code === "invite_unavailable") {
        if (!again) lostRace();
        throw new ActionError("invite_retry");
      }
      throw e;
    }
  };
  const bindAndIssue = async (userId: string, kind: "created" | "resumed"): Promise<InviteOutcome> => {
    await bindNewInvitation(svc, { organizationId: room, id: rowId, userId });
    const { url } = await issueOrRetry({ userId, room, actor, purpose: "invite" });
    return { ...base, kind, userId, inviteLink: url, delivered: true };
  };

  switch (decision.kind) {
    case "refuse":
    case "already_member":
    case "takeover":
      // Nothing goes to this address; the row stays unbound (the inviter was told the same as always).
      return { ...base, kind: "invited", userId: "", inviteLink: newLink("invite").url, delivered: false };
    case "create": {
      const ins = await svc.from("invite_claims").insert({ email, organization_id: room, created_by: actor.userId }).select("id").single();
      // Someone claimed this email first: it is an existing account (or another room's invite) now.
      if (ins.error?.code === "23505") lostRace();
      if (ins.error || !ins.data) fail("insert claim", ins.error?.message ?? "no row");
      const userId = await createUser(svc, req, email, (ins.data as { id: string }).id, true);
      return bindAndIssue(userId, "created");
    }
    case "resume": {
      const userId = decision.step === "create_user" ? await createUser(svc, req, email, facts.claimId!, false) : facts.userId!;
      return bindAndIssue(userId, "resumed");
    }
    case "invitation": {
      // room_invitation_link binds the account at this very address under its locks, or sends nothing.
      const link = await issueInvitationLink(svc, { organizationId: room, id: rowId });
      const bound = facts.userId && facts.authEmail === email ? facts.userId : "";
      return { ...base, kind: "invited", userId: link.delivered ? bound : "", inviteLink: link.url, delivered: link.delivered };
    }
  }
}

/**
 * A new link for a pending row (the team's "New invite link", the platform's
 * Send again and Show link), by what is behind it: an existing account's
 * invitation link (room_invitation_link); anything else, the invite completed
 * again (completeInvite), which resumes whatever was left: a row never bound,
 * a row bound whose link was never issued (the process died between the two),
 * a new account's next set-password link, and an account that set its
 * password while its row was skipped (it then gets an invitation link). So
 * every half-finished row can be recovered from the team screen (review
 * round 3, M2). The caller touched the row first (touchInvitation).
 */
export async function issueRowLink(svc: Svc, input: { row: InvitationRow; actor: InviteActor; inviterName: string }): Promise<{ url: string; delivered: boolean; emailKind: "join" | "invite" }> {
  const row = input.row;
  if (row.kind === "existing") {
    const issued = await issueInvitationLink(svc, { organizationId: row.organization_id, id: row.id });
    return { ...issued, emailKind: "join" };
  }
  const req: InviteRequest = {
    organizationId: row.organization_id,
    email: row.email,
    fullName: row.full_name,
    title: row.title,
    moduleAccess: row.module_access,
    isOwner: row.is_owner,
    actor: input.actor,
    addExisting: false,
    inviterName: input.inviterName,
  };
  const o = await completeInvite(svc, req, row.id);
  return { url: o.inviteLink, delivered: o.delivered, emailKind: o.kind === "invited" ? "join" : "invite" };
}

/**
 * A fresh set-password link for pending row `rowId` of kind "new" (a new
 * account not enrolled yet): invite_issue with purpose "relink", which finds
 * the row under its locks and refuses a deactivated one (member_inactive).
 */
export async function relinkPendingNew(svc: Svc, input: { organizationId: string; userId: string; actor: RelinkActor }): Promise<RelinkOutcome> {
  return relink(svc, input);
}

/**
 * A fresh link for a member of `organizationId` (relinkDecision, re-checked
 * under the issue's locks). A platform admin: any active member who is not a
 * platform admin ("reset" unless it is this room's own invite). A room admin:
 * only its own not-enrolled invite in no other room. Throws ActionError:
 * not_found, member_inactive, invite_not_pending, invite_platform_admin,
 * invite_account_mismatch, invite_failed.
 */
export async function relink(svc: Svc, input: { organizationId: string; userId: string; actor: RelinkActor }): Promise<RelinkOutcome> {
  const room = input.organizationId;
  const member = await svc.from("organization_members").select("is_active").eq("organization_id", room).eq("user_id", input.userId).maybeSingle();
  if (member.error) fail("read member", member.error.message);
  let active: boolean;
  let pending = false;
  if (member.data) active = (member.data as { is_active: boolean }).is_active;
  else {
    // 0026: a new account invited after the migration has no membership until it enrols, but its pending row.
    const row = await svc.from("room_invitations").select("is_active").eq("organization_id", room).eq("user_id", input.userId).eq("kind", "new").eq("status", "pending").maybeSingle();
    if (row.error) fail("read pending row", row.error.message);
    if (!row.data) throw new ActionError("not_found");
    active = (row.data as { is_active: boolean }).is_active;
    pending = true;
  }
  const facts = await readFacts(svc, { userId: input.userId });
  // The pending row stands in the room where the membership will be: the decision reads it as one.
  const account = pending ? { ...facts.account, rooms: [...facts.account.rooms, room] } : facts.account;
  const verdict = relinkDecision({ account, room, actor: input.actor.kind, memberActive: active });
  if (!verdict.ok) throw new ActionError(verdict.code);
  const { url } = await issue(svc, { userId: input.userId, room, actor: input.actor, purpose: "relink" });
  return { kind: verdict.kind, inviteLink: url };
}

// ── Continue and enrolment ────────────────────────────────────────────────

export type PrepareResult = { status: "ok" | "invalid" | "too_young" | "expired"; preparedAt: string | null };

/** Continue, step 1 (no earlier than δ after the issue): ends any session again, keeps the ban. */
export async function prepareLink(svc: Svc, token: string): Promise<PrepareResult> {
  if (!LINK_TOKEN_RE.test(token)) return { status: "invalid", preparedAt: null };
  const { data, error } = await svc.rpc("invite_prepare", { p_link_hash: linkHash(token), p_min_age_s: LINK_DELTA_S, p_max_age_s: LINK_MAX_AGE_S });
  if (error) fail("prepare", error.message);
  const r = ((data ?? []) as { status: PrepareResult["status"]; prepared_at: string | null }[])[0];
  return { status: r?.status ?? "invalid", preparedAt: r?.prepared_at ?? null };
}

/**
 * When the link of `token` was issued and prepared (null for an unknown
 * token, a spent one or a failed read). A plain read: nothing on the account
 * or the claim changes, so the callback page may ask it on every GET to show
 * the real time left (ACC-8).
 */
export async function linkTimes(svc: Svc, token: string): Promise<{ issuedAt: string; preparedAt: string | null } | null> {
  if (!LINK_TOKEN_RE.test(token)) return null;
  const { data, error } = await svc.from("invite_claims").select("link_issued_at, prepared_at").eq("link_hash", linkHash(token)).maybeSingle();
  if (error) {
    console.error("[invites] link times:", error.message);
    return null;
  }
  const r = data as { link_issued_at: string | null; prepared_at: string | null } | null;
  return r?.link_issued_at ? { issuedAt: r.link_issued_at, preparedAt: r.prepared_at } : null;
}

export type FinishResult =
  | { status: "ok"; userId: string; authTokenHash: string }
  | { status: "invalid" | "expired" | "not_prepared" | "too_young" | "failed" };

/**
 * Continue, step 2 (no earlier than δ after step 1): spends our link, opens the
 * account (fresh random password, no sessions, ban lifted) and mints an Auth
 * magic-link token for it, which the caller verifies at once on the visitor's
 * own client. That Auth token goes nowhere else. "failed" after the database
 * step leaves an account nobody can enter; a new link must be issued.
 */
export async function finishLink(svc: Svc, token: string): Promise<FinishResult> {
  if (!LINK_TOKEN_RE.test(token)) return { status: "invalid" };
  const { data, error } = await svc.rpc("invite_finish", { p_link_hash: linkHash(token), p_min_age_s: LINK_DELTA_S, p_max_age_s: LINK_MAX_AGE_S });
  if (error) fail("finish", error.message);
  const r = ((data ?? []) as { status: string; user_id: string | null; email: string | null }[])[0];
  if (!r || r.status !== "ok") return { status: (r?.status ?? "invalid") as "invalid" };
  const minted = await svc.auth.admin.generateLink({ type: "magiclink", email: r.email! });
  const hashed = minted.data?.properties?.hashed_token;
  if (minted.error || !hashed || minted.data.user?.id !== r.user_id) {
    console.error("[invites] could not open the account after Continue:", minted.error?.code ?? minted.error?.status ?? "user mismatch");
    return { status: "failed" };
  }
  return { status: "ok", userId: r.user_id!, authTokenHash: hashed };
}

/** Binds the session Continue just created; only it may set the first password. */
export async function bindSession(svc: Svc, userId: string, sessionId: string): Promise<boolean> {
  const { data, error } = await svc.rpc("invite_bind_session", { p_user_id: userId, p_session_id: sessionId });
  if (error) fail("bind session", error.message);
  return data === true;
}

/** Before a first password is saved: "free" (no pending claim), "bound" (the session Continue created) or "wrong_session". */
export async function enrollCheck(svc: Svc, userId: string, sessionId: string): Promise<"free" | "bound" | "wrong_session"> {
  const { data, error } = await svc.rpc("invite_enroll_check", { p_user_id: userId, p_session_id: sessionId });
  if (error) fail("enrol check", error.message);
  return data as "free" | "bound" | "wrong_session";
}

/** After the first password was saved on the bound session: enrols the account; every other session and token goes. */
export async function enroll(svc: Svc, userId: string, sessionId: string): Promise<"free" | "enrolled" | "wrong_session"> {
  const { data, error } = await svc.rpc("invite_enroll", { p_user_id: userId, p_session_id: sessionId });
  if (error) fail("enrol", error.message);
  return data as "free" | "enrolled" | "wrong_session";
}

/** What deactivate refuses with: the codes member_deactivate raises (the actions' readable codes). */
const DEACTIVATE_CODES = ["not_found", "stale_record", "forbidden", "owner_only", "last_owner", "cannot_deactivate_self", "invalid_input"];

/**
 * Deactivates member `memberId` of `organizationId` and, in the same
 * transaction, voids that room's unused one-time link for the person
 * (member_deactivate, migration 0001c): the claim keeps its room and stays
 * un-enrolled, but its link, its Continue session and the account's sessions
 * end and the account is locked again, so only a new link (after re-activation)
 * opens it. Locks in the invite flow's order: the user, the claim, then the
 * membership. The caller has passed assertModule("admin", "edit") and its own
 * rules; `actorId` is the session's user; the database re-checks the actor's
 * right, the owner rule, the version (`expectedUpdatedAt`) and the last owner.
 * Throws ActionError with one of DEACTIVATE_CODES, else save_failed.
 */
export async function deactivate(svc: Svc, input: { organizationId: string; memberId: string; expectedUpdatedAt: string; actorId: string }): Promise<{ linkVoided: boolean }> {
  const { data, error } = await svc.rpc("member_deactivate", {
    p_org: input.organizationId,
    p_member_id: input.memberId,
    p_expected_updated_at: input.expectedUpdatedAt,
    p_by: input.actorId,
  });
  if (error) {
    const code = DEACTIVATE_CODES.find((c) => error.message.includes(c));
    if (code) throw new ActionError(code);
    console.error("[invites] deactivate:", error.message);
    throw new ActionError("save_failed");
  }
  return { linkVoided: data === true };
}
