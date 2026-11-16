"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { recordAuditEvent } from "@/lib/audit/log";
import { assertModule } from "@/lib/auth/guards";
import { assertRoom, roomChanged } from "@/lib/auth/room";
import type { OrgSessionContext } from "@/lib/auth/session";
import { emailLink } from "@/lib/email/link-email";
import { emailConfigured } from "@/lib/email/send";
import { errorMessage } from "@/lib/errors/messages";
import { deactivateMember, inviteToRoom, issueLinkForMember } from "@/lib/platform/invites";
import { teamDirectory } from "@/lib/platform/team-directory";
import { sanitizeModuleAccess } from "@/lib/rights/access";
import type { ModuleAccess } from "@/lib/rights/modules";
import { cleanName, isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import { normalizeEmail, validateInvite } from "@/lib/team/invite";
import { emailOutcome, linkForBrowser, type EmailOutcome } from "@/lib/team/email-note";
import { inviteAuditPayload, takeoverNotice } from "@/lib/team/invite-notice";
import type { ActorKind } from "@/lib/team/invite-policy";
import { canChangeMember, canInvite, canIssueLink, cleanTitle, keepOffModules, PLATFORM_ACTOR, type MemberRights } from "@/lib/team/rules";
import type { OrganizationMember } from "@/types/database";

// Team settings of the active room (spec 5.3): invite, change rights, title and
// ownership, deactivate, issue a fresh one-time link. Every action is for room
// admins (owner or admin:edit, or a platform admin) and starts with
// assertModule("admin", "edit"). The room is always the session's active room;
// a member id from the browser is looked up inside that room only. The rules in
// src/lib/team/rules.ts decide before anything is written; the database guards
// stay the backstop and their refusals come back as readable codes.
// Who may be invited and who may get a link is decided by the invite flow
// (src/lib/platform/invite-core.ts, rulings R1–R5): a room admin creates new
// accounts only; the actor kind comes from the session, never from the form.
// Audit payloads hold the outcome and the changed rights columns only: never a
// link, token or password. A link that was issued is also emailed to the person
// (src/lib/email/link-email.ts); sending never undoes or fails the invite, and
// the audit records only whether it went out (email_sent). When email is set
// up, the link is never returned to the browser (linkForBrowser): the result
// says where it went, or that sending failed (the dialog then offers "Send
// again", which calls regenerateInviteLink).

export type InviteResult = {
  error?: string;
  field?: "email" | "fullName" | "title";
  /** Shown once to the admin, only when email is not set up; never stored, logged or audited. */
  inviteLink?: string;
  /** The member the invite wrote or kept: "Send again" re-issues for it. */
  memberId?: string;
  /** A line about what happened: an attached account (no link) or a takeover (the earlier link died). */
  notice?: string;
} & Partial<EmailOutcome>;

/** A fresh link (returned only when email is not set up; never stored, logged or audited) and whether it was emailed. */
export type NewLinkResult = { inviteLink?: string } & EmailOutcome;

export type UpdateMemberResult = { error?: string; field?: "title"; saved?: boolean };

const TEAM_PATH = "/settings/team";

type Supabase = Awaited<ReturnType<typeof createClient>>;

function field(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
}

/** Platform admin or room admin: from the session only. */
function actorKind(s: OrgSessionContext): ActorKind {
  return s.isPlatformAdmin ? "platform" : "room_admin";
}

/** The rights the rules judge the caller by: a platform admin has full rights (as in RLS), keeping his own member id if he has one here. */
function actorOf(s: OrgSessionContext): MemberRights {
  if (s.isPlatformAdmin) return { ...PLATFORM_ACTOR, id: s.member?.id ?? PLATFORM_ACTOR.id };
  if (!s.member) throw new ActionError("forbidden");
  return s.member;
}

/** The rights matrix posts one JSON object; anything but known keys with "view" or "edit" is dropped. Null when it is not JSON. */
function parseAccess(form: FormData): ModuleAccess | null {
  try {
    return sanitizeModuleAccess(JSON.parse(field(form, "module_access") || "{}"));
  } catch {
    return null;
  }
}

/** A member of the caller's active room by id, through RLS. */
async function loadMember(supabase: Supabase, organizationId: string, id: string): Promise<OrganizationMember> {
  const { data, error } = await supabase.from("organization_members").select("*").eq("id", id).eq("organization_id", organizationId).maybeSingle();
  if (error) {
    console.error("[team] member lookup failed:", error.message);
    throw new ActionError("save_failed");
  }
  if (!data) throw new ActionError("not_found");
  return data as OrganizationMember;
}

async function activeOwners(supabase: Supabase, organizationId: string): Promise<number> {
  const { count, error } = await supabase
    .from("organization_members")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("is_owner", true)
    .eq("is_active", true);
  if (error || count === null) {
    console.error("[team] owner count failed:", error?.message);
    throw new ActionError("save_failed");
  }
  return count;
}

/** A database refusal as an ActionError code: the guard triggers raise last_owner and owner_only by name. */
function dbCode(error: { code?: string; message: string }): string {
  console.error("[team] update refused:", error.code, error.message);
  if (error.message.includes("last_owner")) return "last_owner";
  if (error.message.includes("owner_only")) return "owner_only";
  if (error.code === "42501") return "forbidden";
  if (error.code === "23514") return "invalid_input";
  return "save_failed";
}

type RightsColumns = Pick<OrganizationMember, "is_owner" | "is_active" | "title" | "module_access">;

/** Changed columns only, as `{ before, after }` for the audit and the update. */
function diff(before: RightsColumns, after: RightsColumns): { before: Partial<RightsColumns>; after: Partial<RightsColumns> } | null {
  const b: Partial<RightsColumns> = {};
  const a: Partial<RightsColumns> = {};
  if (before.is_owner !== after.is_owner) [b.is_owner, a.is_owner] = [before.is_owner, after.is_owner];
  if (before.is_active !== after.is_active) [b.is_active, a.is_active] = [before.is_active, after.is_active];
  if (before.title !== after.title) [b.title, a.title] = [before.title, after.title];
  if (JSON.stringify(sanitizeModuleAccess(before.module_access)) !== JSON.stringify(after.module_access)) {
    [b.module_access, a.module_access] = [before.module_access, after.module_access];
  }
  return Object.keys(a).length > 0 ? { before: b, after: a } : null;
}

/**
 * Writes the changed columns only if the row still carries `version` (its
 * updated_at): the one the rules judged, or the one the form was opened on.
 * Otherwise nothing is written and the caller gets `staleCode`.
 */
async function writeMember(supabase: Supabase, target: OrganizationMember, patch: Partial<RightsColumns>, version: string, staleCode = "stale_record"): Promise<void> {
  const { data, error } = await supabase
    .from("organization_members")
    .update(patch)
    .eq("id", target.id)
    .eq("organization_id", target.organization_id)
    .eq("updated_at", version)
    .select("id");
  if (error) throw new ActionError(dbCode(error));
  if (!data || data.length !== 1) throw new ActionError(staleCode);
}

/**
 * Invite form: email, full name, title, rights, the Owner flag (is_owner, for
 * an owner or a platform admin to set), and for a platform admin the "Add
 * existing account" box (add_existing). Returns the one-time link once.
 */
export async function inviteMember(_p: unknown, form: FormData): Promise<InviteResult> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: errorMessage("room_changed") };
  const email = normalizeEmail(field(form, "email"));
  const fullName = cleanName(field(form, "full_name"));
  const valid = validateInvite({ email, fullName });
  if (!valid.ok) return { error: errorMessage(valid.code), field: valid.field };
  const title = cleanTitle(field(form, "title"));
  if (!title.ok) return { error: errorMessage(title.code), field: "title" };
  const posted = parseAccess(form);
  if (!posted) return { error: errorMessage("invalid_input") };
  // A module switched off for the room gets no level (its row is disabled and presets skip it).
  const access = keepOffModules(posted, {}, s.organization.enabled_modules);
  // The Owner box (B2): offered to owners and platform admins only; a flag posted by anyone else is refused, not dropped.
  const isOwner = field(form, "is_owner") === "true";
  const allowed = canInvite(actorOf(s), { is_owner: isOwner, module_access: access });
  if (!allowed.ok) return { error: errorMessage(allowed.code) };

  const actor = { kind: actorKind(s), userId: s.userId };
  // Read only for a platform admin; a room admin who posts it by hand changes nothing.
  const addExisting = actor.kind === "platform" && field(form, "add_existing") === "on";

  let outcome;
  try {
    outcome = await inviteToRoom({ organizationId: s.organization.id, email, fullName, title: title.value, moduleAccess: access, isOwner, actor, addExisting });
  } catch (e) {
    if (e instanceof ActionError) return { error: errorMessage(e.code), field: e.code === "already_member" ? "email" : undefined };
    throw e;
  }

  revalidatePath(TEAM_PATH);
  // The account was found or made by this address, so the link goes to it.
  const mail = await emailLink({ kind: "invite", to: email, inviterName: s.profile.full_name, roomName: s.organization.name, link: outcome.inviteLink });
  await recordAuditEvent({
    organizationId: s.organization.id,
    entityType: "member",
    entityId: outcome.memberId,
    action: "member.invited",
    // Other rooms are named only in the notice to the platform admin: their ids are not written where this room's admins read.
    payload: inviteAuditPayload(outcome, { is_owner: isOwner, is_active: true, title: title.value, module_access: access }, mail.emailSent),
  });
  const notice = takeoverNotice(outcome);
  const link = linkForBrowser(outcome.inviteLink, mail);
  return { ...(link ? { inviteLink: link } : {}), memberId: outcome.memberId, ...(notice ? { notice } : {}), ...mail };
}

/**
 * Member form: title, rights and the owner flag of one member of the active
 * room. The form posts the row's updated_at as it was when opened; a row changed
 * since then is not overwritten (record_changed).
 */
export async function updateMember(_p: unknown, form: FormData): Promise<UpdateMemberResult> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: errorMessage("room_changed") };
  const id = field(form, "member_id");
  if (!isUuid(id)) return { error: errorMessage("invalid_input") };
  const title = cleanTitle(field(form, "title"));
  if (!title.ok) return { error: errorMessage(title.code), field: "title" };
  const access = parseAccess(form);
  if (!access) return { error: errorMessage("invalid_input") };
  const ownerRaw = field(form, "is_owner");
  const version = field(form, "updated_at");
  if (!version) return { error: errorMessage("invalid_input") };

  const supabase = await createClient();
  try {
    const target = await loadMember(supabase, s.organization.id, id);
    if (target.updated_at !== version) return { error: errorMessage("record_changed") };
    // Absent or malformed: keep the current flag (a disabled control posts nothing).
    const isOwner = ownerRaw === "true" ? true : ownerRaw === "false" ? false : target.is_owner;
    // A module switched off for the room keeps what the member holds (its row is disabled).
    const next = { is_owner: isOwner, is_active: target.is_active, module_access: keepOffModules(access, sanitizeModuleAccess(target.module_access), s.organization.enabled_modules) };
    const verdict = canChangeMember(actorOf(s), target, next, await activeOwners(supabase, s.organization.id));
    if (!verdict.ok) return { error: errorMessage(verdict.code) };

    const change = diff(target, { ...next, title: title.value });
    if (!change) return { saved: true };
    await writeMember(supabase, target, change.after, version, "record_changed");
    revalidatePath(TEAM_PATH);
    await recordAuditEvent({ organizationId: s.organization.id, entityType: "member", entityId: target.id, action: "member.updated", payload: change });
  } catch (e) {
    if (e instanceof ActionError) return { error: errorMessage(e.code) };
    throw e;
  }
  return { saved: true };
}

/**
 * Deactivates or re-activates a member of the active room. A deactivated member
 * loses access on their next request, and an unused one-time link of this room
 * for them dies in the same transaction (deactivateMember: the invite flow's
 * lock order; the database re-checks the actor, the owner rule, the version
 * and the last owner). Re-activation does not revive that link: the room
 * issues a new one.
 */
export async function setMemberActive(roomId: string, memberId: string, active: boolean): Promise<void> {
  const s = await assertModule("admin", "edit");
  assertRoom(s, roomId);
  if (!isUuid(memberId) || typeof active !== "boolean") throw new ActionError("invalid_input");
  const supabase = await createClient();
  const target = await loadMember(supabase, s.organization.id, memberId);
  if (target.is_active === active) return;

  const next = { is_owner: target.is_owner, is_active: active, module_access: target.module_access };
  const verdict = canChangeMember(actorOf(s), target, next, await activeOwners(supabase, s.organization.id));
  if (!verdict.ok) throw new ActionError(verdict.code);

  let linkVoided = false;
  if (active) await writeMember(supabase, target, { is_active: active }, target.updated_at);
  else ({ linkVoided } = await deactivateMember({ organizationId: s.organization.id, memberId: target.id, expectedUpdatedAt: target.updated_at, actorId: s.userId }));
  revalidatePath(TEAM_PATH);
  await recordAuditEvent({
    organizationId: s.organization.id,
    entityType: "member",
    entityId: target.id,
    action: active ? "member.activated" : "member.deactivated",
    payload: { before: { is_active: target.is_active }, after: { is_active: active }, ...(linkVoided ? { invite_link_voided: true } : {}) },
  });
}

/**
 * A fresh one-time link for a member. A room admin: only for an account this
 * room invited that has no password yet. A platform admin: for any active
 * member who is not a platform admin, voiding the password first ("Reset
 * access"). The previous link and every session of the account end.
 */
export async function regenerateInviteLink(roomId: string, memberId: string): Promise<NewLinkResult> {
  const s = await assertModule("admin", "edit");
  assertRoom(s, roomId);
  if (!isUuid(memberId)) throw new ActionError("invalid_input");
  const supabase = await createClient();
  const target = await loadMember(supabase, s.organization.id, memberId);
  const verdict = canIssueLink(actorOf(s), target);
  if (!verdict.ok) throw new ActionError(verdict.code);

  const result = await issueLinkForMember({ organizationId: s.organization.id, userId: target.user_id, actor: { kind: actorKind(s), userId: s.userId } });
  revalidatePath(TEAM_PATH);
  const mail = await emailNewLink(s, target.user_id, result);
  await recordAuditEvent({
    organizationId: s.organization.id,
    entityType: "member",
    entityId: target.id,
    action: "member.link_issued",
    payload: { outcome: result.kind, user_id: target.user_id, credentials_voided: true, email_sent: mail.emailSent },
  });
  const link = linkForBrowser(result.inviteLink, mail);
  return { ...(link ? { inviteLink: link } : {}), ...mail };
}

/**
 * Emails a re-issued link to the member's address (read from Auth for this
 * room's member only): this room's own unfinished invite gets the invite
 * email again, any other account the access-reset email. An address that
 * cannot be read counts as a failed send; the link stands either way.
 */
async function emailNewLink(s: OrgSessionContext, userId: string, result: { kind: "relinked" | "reset"; inviteLink: string }): Promise<EmailOutcome> {
  if (!emailConfigured()) return { emailSent: false };
  let to: string | undefined;
  try {
    to = (await teamDirectory(s.organization.id, [userId])).get(userId)?.email;
  } catch (e) {
    console.error("[team] member address lookup failed:", e instanceof Error ? e.message : "unknown");
  }
  // Email is set up, so the link must not fall back to the browser: a failed send.
  if (!to) return emailOutcome({ sent: false, reason: "unavailable" }, "");
  return emailLink({ kind: result.kind === "reset" ? "reset" : "invite", to, inviterName: s.profile.full_name, roomName: s.organization.name, link: result.inviteLink });
}
