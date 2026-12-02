"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { recordAuditEvent } from "@/lib/audit/log";
import { recordPlatformOnlyAuditEvent } from "@/lib/platform/audit";
import { assertModule } from "@/lib/auth/guards";
import { assertRoom, roomChanged } from "@/lib/auth/room";
import type { OrgSessionContext } from "@/lib/auth/session";
import { emailLink } from "@/lib/email/link-email";
import { emailConfigured } from "@/lib/email/send";
import { errorMessage } from "@/lib/errors/messages";
import {
  completeRoomInvite,
  deactivateMember,
  inviteToRoom,
  issueLinkForMember,
  issueLinkForRow,
  startRoomInvite,
  type InviteOutcome,
} from "@/lib/platform/invites";
import {
  changeRoomInvitation,
  liveRoomCount,
  recordLinkDelivery,
  roomInvitation,
  roomLiveOwners,
  roomRealOwners,
  touchRoomInvitation,
  warnIfEmailUnsetWithManyRooms,
  type DeliveryTarget,
  type InvitationRow,
} from "@/lib/platform/room-invitations";
import { afterResponse } from "@/lib/server/after-response";
import { teamDirectory } from "@/lib/platform/team-directory";
import { sanitizeModuleAccess } from "@/lib/rights/access";
import type { ModuleAccess } from "@/lib/rights/modules";
import { cleanName, isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import { parseCommission } from "@/lib/team/commission";
import type { FormState } from "@/lib/masterdata/form";
import { normalizeEmail, validateInvite } from "@/lib/team/invite";
import { emailOutcome, linkForBrowser, type EmailOutcome } from "@/lib/team/email-note";
import { atLeast, changeFloorMs, deliveryState, inviteSuccess, linksNeedEmail, linksWithoutEmailAllowed, responseFloorMs, silentEmailOutcome } from "@/lib/team/invitation-policy";
import { invitationNotice, inviteAuditPayload, linkAuditPayload, memberActiveAuditPayload, takeoverAuditPayload, takeoverNotice } from "@/lib/team/invite-notice";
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
// accounts, and an address that already has an account gets a room invitation
// (migration 0026) that changes nothing on it until the person accepts. The
// actor kind comes from the session, never from the form.
// What a room admin sees must not tell those two apart (owner's decision,
// 2026-11-17): the same result, audit payload and timing (atLeast), and on the
// team screen the invitation is a row like any invited member; every action
// below takes either kind of row by its id (loadTarget) and treats it alike.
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

/**
 * Emails one link and stores what really happened for platform admins
 * (recordLinkDelivery). A room admin is told, when email is set up, that it
 * went out, whatever happened, and the send itself runs after the response
 * (afterResponse): neither a failure nor a send the server held back
 * (`delivered` false) may separate one kind of address from another. A
 * platform admin waits for the send and is told the truth. Email not set up:
 * nothing is sent and the caller shows the link.
 */
async function deliverLink(
  s: OrgSessionContext,
  input: { to: string; delivered: boolean; target: DeliveryTarget | null; send: () => Promise<EmailOutcome> },
): Promise<EmailOutcome> {
  const ready = emailConfigured();
  if (!ready) return { emailSent: false };
  const work = async (): Promise<EmailOutcome> => {
    const actual = input.delivered ? await input.send() : silentEmailOutcome(input.to, true);
    if (input.target) await recordLinkDelivery({ organizationId: s.organization.id, target: input.target, state: deliveryState(input.delivered, actual, ready) });
    return actual;
  };
  if (s.isPlatformAdmin) return work();
  await afterResponse(async () => {
    try {
      await work();
    } catch (e) {
      console.error("[team] link email failed:", e instanceof Error ? e.name : "unknown");
    }
  });
  return silentEmailOutcome(input.to, true);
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

/** A member of the caller's active room by id, through RLS; null when the id is not a member. */
async function findMember(supabase: Supabase, organizationId: string, id: string): Promise<OrganizationMember | null> {
  const { data, error } = await supabase.from("organization_members").select("*").eq("id", id).eq("organization_id", organizationId).maybeSingle();
  if (error) {
    console.error("[team] member lookup failed:", error.message);
    throw new ActionError("save_failed");
  }
  return (data as OrganizationMember | null) ?? null;
}

/** A team row: a membership, or a room invitation that has not been accepted (shaped like a membership). */
type Target = { source: "member"; row: OrganizationMember; email: string } | { source: "invitation"; row: OrganizationMember; email: string; invitation: InvitationRow };

function invitationAsMember(i: InvitationRow): OrganizationMember {
  return {
    id: i.id,
    organization_id: i.organization_id,
    user_id: i.user_id ?? i.id,
    is_owner: i.is_owner,
    is_active: i.is_active,
    title: i.title,
    module_access: i.module_access,
    created_at: i.created_at,
    updated_at: i.updated_at,
  } as OrganizationMember;
}

/** A row of the caller's active room by id: a member first, else an un-accepted invitation of the room. */
async function loadTarget(supabase: Supabase, organizationId: string, id: string): Promise<Target> {
  const member = await findMember(supabase, organizationId, id);
  if (member) return { source: "member", row: member, email: "" };
  let invitation: InvitationRow | null;
  try {
    invitation = await roomInvitation(organizationId, id);
  } catch {
    throw new ActionError("save_failed");
  }
  if (!invitation) throw new ActionError("not_found");
  return { source: "invitation", row: invitationAsMember(invitation), email: invitation.email, invitation };
}

/**
 * The owners the last-owner rule counts for a change of this row (0029): for a
 * member, the real owners (active owner members: guard_last_owner); for a
 * pending row itself, those and the owner invitations not yet accepted
 * (room_invitation_update), so a room whose only owner is still invited keeps
 * that invitation. Neither count depends on what kind of account a pending
 * row is for.
 */
async function activeOwners(organizationId: string, t: Target): Promise<number> {
  return t.source === "member" ? roomRealOwners(organizationId) : roomLiveOwners(organizationId);
}

/**
 * A room admin is shown links only while email is set up or this is the only
 * live room (0029, review C1): otherwise invites and new links go by email, or
 * through a platform admin. Throws ActionError("email_not_set_up").
 */
async function assertLinksAllowed(s: OrgSessionContext): Promise<void> {
  if (s.isPlatformAdmin || emailConfigured() || linksWithoutEmailAllowed()) return;
  if (linksNeedEmail({ platform: false, emailReady: false, allowWithoutEmail: false, liveRooms: await liveRoomCount() })) throw new ActionError("email_not_set_up");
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
  try {
    await assertLinksAllowed(s);
  } catch (e) {
    if (e instanceof ActionError) return { error: errorMessage(e.code) };
    throw e;
  }

  const actor = { kind: actorKind(s), userId: s.userId };
  // Read only for a platform admin; a room admin who posts it by hand changes nothing.
  const addExisting = actor.kind === "platform" && field(form, "add_existing") === "on";

  await warnIfEmailUnsetWithManyRooms(emailConfigured());
  const req = { organizationId: s.organization.id, email, fullName, title: title.value, moduleAccess: access, isOwner, actor, addExisting, inviterName: s.profile.full_name };
  const after = { is_owner: isOwner, is_active: true, title: title.value, module_access: access };

  // A room admin with email set up: only the pending row is written before the answer, the same write for
  // every address; who is behind it, the account, the link and the email come after the answer (review L1).
  if (actor.kind === "room_admin" && emailConfigured()) {
    return atLeast(responseFloorMs(), async (): Promise<InviteResult> => {
      let rowId: string;
      try {
        rowId = await startRoomInvite(req);
      } catch (e) {
        if (e instanceof ActionError) return { error: errorMessage(e.code), field: e.code === "already_member" ? "email" : undefined };
        throw e;
      }
      revalidatePath(TEAM_PATH);
      await recordAuditEvent({ organizationId: s.organization.id, entityType: "member", entityId: rowId, action: "member.invited", payload: inviteAuditPayload({ kind: "created", voided: false, existingMember: false }, after) });
      await afterResponse(async () => {
        try {
          const o = await completeRoomInvite(req, rowId);
          await sendAndRecord(s, o, email);
        } catch (e) {
          console.error("[team] invite after the answer failed:", e instanceof ActionError ? e.code : e instanceof Error ? e.name : "unknown");
          await recordLinkDelivery({ organizationId: s.organization.id, target: { kind: "invitation", id: rowId }, state: "failed", error: failureCode(e) });
        }
      });
      return inviteSuccess({ memberId: rowId, link: undefined, mail: silentEmailOutcome(email, true) });
    });
  }

  // A platform admin (who is told refusals and the truth), or email not set up (the link must be shown): all at once.
  return atLeast(responseFloorMs(), async (): Promise<InviteResult> => {
    let outcome: InviteOutcome;
    try {
      outcome = await inviteToRoom(req);
    } catch (e) {
      if (e instanceof ActionError) return { error: errorMessage(e.code), field: e.code === "already_member" ? "email" : undefined };
      throw e;
    }

    revalidatePath(TEAM_PATH);
    // The account was found or made by this address, so the link goes to it. An invitation the database
    // decided not to send is answered as if it had been: nothing goes out.
    const o = outcome;
    const mail = await deliverLink(s, {
      to: email,
      delivered: o.delivered,
      target: o.kind === "takeover" ? { kind: "claim", userId: o.userId } : { kind: "invitation", id: o.memberId },
      send: () => emailLink({ kind: o.kind === "invited" ? "join" : "invite", to: email, inviterName: s.profile.full_name, roomName: s.organization.name, link: o.inviteLink }),
    });
    await recordAuditEvent({
      organizationId: s.organization.id,
      entityType: "member",
      entityId: outcome.memberId,
      action: "member.invited",
      // Other rooms are named only in the notice to the platform admin: their ids are not written where this room's admins read.
      payload: inviteAuditPayload(outcome, after),
    });
    // A takeover reads as a creation in the room; its detail goes to the platform's own record (0029, review C2).
    const takeover = takeoverAuditPayload(outcome);
    if (takeover) await recordPlatformOnlyAuditEvent({ organizationId: s.organization.id, entityType: "member", entityId: outcome.memberId, action: "member.takeover", payload: takeover });
    // A note for a platform admin only (a takeover, or an invitation instead of one); a room admin gets none.
    const notice = takeoverNotice(outcome) ?? (actor.kind === "platform" && outcome.kind === "invited" ? invitationNotice(outcome.delivered) : undefined);
    return inviteSuccess({ memberId: outcome.memberId, link: linkForBrowser(outcome.inviteLink, mail), mail, notice });
  });
}

/** After the answer: emails a completed invite's link (or nothing, when it was held back) and stores what happened for platform admins. */
async function sendAndRecord(s: OrgSessionContext, o: InviteOutcome, to: string): Promise<void> {
  const actual = o.delivered
    ? await emailLink({ kind: o.kind === "invited" ? "join" : "invite", to, inviterName: s.profile.full_name, roomName: s.organization.name, link: o.inviteLink })
    : silentEmailOutcome(to, true);
  await recordLinkDelivery({ organizationId: s.organization.id, target: { kind: "invitation", id: o.memberId }, state: deliveryState(o.delivered, actual, true) });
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
  return atLeast(changeFloorMs(), async (): Promise<UpdateMemberResult> => {
    try {
      const t = await loadTarget(supabase, s.organization.id, id);
      const target = t.row;
      if (target.updated_at !== version) return { error: errorMessage("record_changed") };
      // Absent or malformed: keep the current flag (a disabled control posts nothing).
      const isOwner = ownerRaw === "true" ? true : ownerRaw === "false" ? false : target.is_owner;
      // A module switched off for the room keeps what the member holds (its row is disabled).
      const next = { is_owner: isOwner, is_active: target.is_active, module_access: keepOffModules(access, sanitizeModuleAccess(target.module_access), s.organization.enabled_modules) };
      const verdict = canChangeMember(actorOf(s), target, next, await activeOwners(s.organization.id, t));
      if (!verdict.ok) return { error: errorMessage(verdict.code) };

      const change = diff(target, { ...next, title: title.value });
      if (!change) return { saved: true };
      if (t.source === "member") await writeMember(supabase, target, change.after, version, "record_changed");
      else await writeInvitation(s, target, { ...next, title: title.value }, version, "record_changed");
      revalidatePath(TEAM_PATH);
      await recordAuditEvent({ organizationId: s.organization.id, entityType: "member", entityId: target.id, action: "member.updated", payload: change });
    } catch (e) {
      if (e instanceof ActionError) return { error: errorMessage(e.code) };
      throw e;
    }
    return { saved: true };
  });
}

/** An invitation's full new state, only if it still carries `version`; the database's refusals come back as codes. */
async function writeInvitation(
  s: OrgSessionContext,
  target: OrganizationMember,
  next: { is_owner: boolean; is_active: boolean; title: string | null; module_access: ModuleAccess },
  version: string,
  staleCode = "stale_record",
): Promise<{ linkVoided: boolean }> {
  try {
    return await changeRoomInvitation({ organizationId: s.organization.id, id: target.id, expectedUpdatedAt: version, actorId: s.userId, next });
  } catch (e) {
    if (e instanceof ActionError && e.code === "stale_record") throw new ActionError(staleCode);
    throw e;
  }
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
  await atLeast(changeFloorMs(), async () => {
    const t = await loadTarget(supabase, s.organization.id, memberId);
    const target = t.row;
    if (target.is_active === active) return;

    const next = { is_owner: target.is_owner, is_active: active, module_access: target.module_access };
    const verdict = canChangeMember(actorOf(s), target, next, await activeOwners(s.organization.id, t));
    if (!verdict.ok) throw new ActionError(verdict.code);

    let linkVoided = false;
    if (t.source === "invitation") ({ linkVoided } = await writeInvitation(s, target, { ...next, title: target.title, module_access: sanitizeModuleAccess(target.module_access) }, target.updated_at));
    else if (active) await writeMember(supabase, target, { is_active: active }, target.updated_at);
    else ({ linkVoided } = await deactivateMember({ organizationId: s.organization.id, memberId: target.id, expectedUpdatedAt: target.updated_at, actorId: s.userId }));
    revalidatePath(TEAM_PATH);
    await recordAuditEvent({
      organizationId: s.organization.id,
      entityType: "member",
      entityId: target.id,
      action: active ? "member.activated" : "member.deactivated",
      payload: memberActiveAuditPayload(target.is_active, active, linkVoided),
    });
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
  await assertLinksAllowed(s);
  const supabase = await createClient();
  return atLeast(responseFloorMs(), async (): Promise<NewLinkResult> => {
    const t = await loadTarget(supabase, s.organization.id, memberId);
    const target = t.row;
    const verdict = canIssueLink(actorOf(s), target);
    if (!verdict.ok) throw new ActionError(verdict.code);

    let kind: "relinked" | "reset";
    let mail: EmailOutcome;
    let url: string;
    if (t.source === "invitation") {
      const row = t.invitation;
      kind = "relinked";
      // The room asked for a link: stamped first, the same for every row (the last-owner rule, review round 3, L3).
      await touchRoomInvitation({ organizationId: s.organization.id, id: row.id, by: s.userId });
      if (actorKind(s) === "room_admin" && emailConfigured()) {
        // As the invite itself: the answer first, whatever is behind the row; the link and the email after it.
        revalidatePath(TEAM_PATH);
        await recordAuditEvent({ organizationId: s.organization.id, entityType: "member", entityId: target.id, action: "member.link_issued", payload: linkAuditPayload(kind) });
        await afterResponse(async () => {
          try {
            const issued = await issueForRow(s, row);
            const actual = issued.delivered
              ? await emailLink({ kind: issued.emailKind, to: row.email, inviterName: s.profile.full_name, roomName: s.organization.name, link: issued.url })
              : silentEmailOutcome(row.email, true);
            await recordLinkDelivery({ organizationId: s.organization.id, target: { kind: "invitation", id: row.id }, state: deliveryState(issued.delivered, actual, true) });
          } catch (e) {
            console.error("[team] new link after the answer failed:", e instanceof ActionError ? e.code : e instanceof Error ? e.name : "unknown");
            await recordLinkDelivery({ organizationId: s.organization.id, target: { kind: "invitation", id: row.id }, state: "failed", error: failureCode(e) });
          }
        });
        return silentEmailOutcome(row.email, true);
      }
      const issued = await issueForRow(s, row);
      url = issued.url;
      revalidatePath(TEAM_PATH);
      mail = await deliverLink(s, {
        to: t.email,
        delivered: issued.delivered,
        target: { kind: "invitation", id: target.id },
        send: () => emailLink({ kind: issued.emailKind, to: t.email, inviterName: s.profile.full_name, roomName: s.organization.name, link: issued.url }),
      });
    } else {
      const result = await issueLinkForMember({ organizationId: s.organization.id, userId: target.user_id, actor: { kind: actorKind(s), userId: s.userId } });
      kind = result.kind;
      url = result.inviteLink;
      revalidatePath(TEAM_PATH);
      mail = await emailNewLink(s, target.user_id, result);
    }
    await recordAuditEvent({
      organizationId: s.organization.id,
      entityType: "member",
      entityId: target.id,
      action: "member.link_issued",
      payload: linkAuditPayload(kind),
    });
    const link = linkForBrowser(url, mail);
    return { ...(link ? { inviteLink: link } : {}), ...mail };
  });
}

/** A new link for a pending row, by what is behind it (issueRowLink in the invite flow; it resumes any half-finished row). */
async function issueForRow(s: OrgSessionContext, row: InvitationRow): Promise<{ url: string; delivered: boolean; emailKind: "join" | "invite" }> {
  return issueLinkForRow({ row, actor: { kind: actorKind(s), userId: s.userId }, inviterName: s.profile.full_name });
}

/** A failure's code for the platform admins' record: an ActionError's code, else a generic one. */
function failureCode(e: unknown): string {
  return e instanceof ActionError ? e.code : "invite_failed";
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
  // Email is set up, so the link must not fall back to the browser: a failed send (told to a platform admin only).
  const address = to;
  return deliverLink(s, {
    to: address ?? "",
    delivered: true,
    target: { kind: "claim", userId },
    send: async () =>
      address
        ? emailLink({ kind: result.kind === "reset" ? "reset" : "invite", to: address, inviterName: s.profile.full_name, roomName: s.organization.name, link: result.inviteLink })
        : emailOutcome({ sent: false, reason: "unavailable" }, ""),
  });
}

/**
 * A new commission percent of a member from a day on (fields `member_id`,
 * `percent`, `valid_from`). Terms are never edited (0047); the function refuses
 * a second percent from the same day and a member of another room.
 */
export async function addCommission(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const text = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : "";
  };
  const values = { percent: text("percent"), valid_from: text("valid_from") };
  const memberId = text("member_id");
  if (!isUuid(memberId)) return { error: "invalid_input", values };
  const parsed = parseCommission(form);
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };

  const supabase = await createClient();
  const { error } = await supabase.rpc("commission_terms_add", { p_org: s.organization.id, p_member_id: memberId, p_percent: parsed.value.percent, p_valid_from: parsed.value.valid_from });
  if (error) {
    if (error.code === "42501") return { error: "forbidden", values };
    if (error.message === "commission_exists") return { fieldErrors: { valid_from: "commission_exists" }, values };
    if (error.message === "not_found" || error.message === "invalid_input") return { error: error.message, values };
    console.error("[team] commission failed", { code: error.code, error: error.message });
    return { error: "save_failed", values };
  }
  revalidatePath(TEAM_PATH);
  try {
    await recordAuditEvent({ organizationId: s.organization.id, entityType: "member", entityId: memberId, action: "member.updated", payload: { after: { commission_percent: parsed.value.percent, commission_from: parsed.value.valid_from } } });
  } catch {
    return { error: "audit_failed", values };
  }
  return {};
}
