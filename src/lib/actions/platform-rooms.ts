"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { requirePlatform } from "@/lib/auth/guards";
import { homePath } from "@/lib/auth/home";
import { emailLink } from "@/lib/email/link-email";
import { errorMessage } from "@/lib/errors/messages";
import { recordPlatformAuditEvent, recordPlatformOnlyAuditEvent } from "@/lib/platform/audit";
import { inviteToRoom } from "@/lib/platform/invites";
import { recordLinkDelivery, warnIfEmailUnsetWithManyRooms } from "@/lib/platform/room-invitations";
import { parseRoomForm, roomNameKey, roomNameTaken, SWITCHABLE_MODULES, validateRoomInput, type ValidRoom } from "@/lib/platform/rooms";
import type { ModuleKey } from "@/lib/rights/modules";
import { cleanName, isUuid, roomVerdict } from "@/lib/shell/choices";
import { writeActiveRoomCookie } from "@/lib/shell/cookie-options";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizeEmail, validateInvite } from "@/lib/team/invite";
import { linkForBrowser, type EmailOutcome } from "@/lib/team/email-note";
import { emailConfigured } from "@/lib/email/send";
import { deliveryState, silentEmailOutcome } from "@/lib/team/invitation-policy";
import { invitationNotice, inviteAuditPayload, takeoverAuditPayload, takeoverNotice } from "@/lib/team/invite-notice";
import type { Organization } from "@/types/database";

// The platform admin's rooms (spec 5.3): create a room (and invite its owner),
// edit its name, time zone and modules, archive or restore it, enter it. Every
// action starts with requirePlatform(). Rooms are written with the service
// client (no client may insert a room, and enabled_modules and archived_at are
// closed to room admins); ids from the browser are validated as uuids first.
// Audit rows go to the touched room through recordPlatformAuditEvent (an
// archived room is outside the client insert policy), with the changed fields
// as before/after; never a link, a token or an email. The owner's link is also
// emailed to the owner's address; that never undoes or fails the invite, and
// when email is set up the link is not returned to the browser at all.

export type RoomField = "name" | "timezone" | "ownerEmail" | "ownerName";

export type CreateRoomResult = {
  /** The room was not created: why, and which field. */
  error?: string;
  field?: RoomField;
  /** Set once the room exists; everything below is about what followed. */
  roomId?: string;
  roomName?: string;
  /** The owner's one-time link, shown once and only when email is not set up; never stored, logged or audited. */
  inviteLink?: string;
  /** The owner's membership, once invited: "Send again" and "Show link" act on it (src/lib/actions/platform-links.ts). */
  ownerMemberId?: string;
  /** For an existing account: what happened to it and where else it lives. */
  notice?: string;
  /** The room exists but its owner could not be invited: the reason. */
  ownerError?: string;
  /** The room (or the invite) exists but its history row could not be written. */
  auditError?: string;
} & Partial<EmailOutcome>;

export type UpdateRoomResult = {
  error?: string;
  field?: RoomField;
  saved?: boolean;
  /** Saved, but its history row could not be written. */
  auditError?: string;
};

/** Archive or restore: an empty object, or the change was saved but not recorded. */
export type ArchiveRoomResult = { auditError?: string };

const ROOMS_PATH = "/platform/rooms";

function field(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
}

function codeOf(e: unknown, fallback: string): string {
  if (e instanceof ActionError) return e.code;
  console.error("[platform-rooms] unexpected failure:", e instanceof Error ? e.message : String(e));
  return fallback;
}

/**
 * Writes the history row of a change that is already saved. A failure is not
 * thrown (the change stands, and a thrown error would say it did not): it
 * comes back as the platform admin's sentence, "saved but not recorded".
 */
async function auditSaved(e: Parameters<typeof recordPlatformAuditEvent>[0]): Promise<string | undefined> {
  try {
    await recordPlatformAuditEvent(e);
    return undefined;
  } catch (err) {
    if (!(err instanceof ActionError)) console.error("[platform-rooms] audit failed:", err instanceof Error ? err.message : String(err));
    return errorMessage("platform_audit_failed");
  }
}

/** The stored list in the form the validation returns it (catalogue order, no admin, no duplicates). */
function normalModules(stored: readonly string[]): ModuleKey[] {
  return SWITCHABLE_MODULES.filter((k) => stored.includes(k));
}

type Svc = ReturnType<typeof createAdminClient>;
const ROOM_PAGE = 1000;

/**
 * Whether `name` is the name of another live room (decision 9: roomNameTaken),
 * read page by page in id order; "failed" when the rooms cannot be read. Two
 * platform requests racing to the same new name are not serialised: there is
 * no database guard, as one would also fire for an owner's own rename.
 */
async function nameTakenByLiveRoom(svc: Svc, name: string, selfId?: string): Promise<boolean | "failed"> {
  for (let from = 0; ; from += ROOM_PAGE) {
    const { data, error } = await svc.from("organizations").select("id, name").is("archived_at", null).order("id").range(from, from + ROOM_PAGE - 1);
    if (error) {
      console.error("[platform-rooms] name check failed:", error.message);
      return "failed";
    }
    const rows = (data ?? []) as { id: string; name: string }[];
    if (roomNameTaken(name, rows, selfId)) return true;
    if (rows.length < ROOM_PAGE) return false;
  }
}

/** The sidebar's room list and the grid change with every room write. */
function refresh(): void {
  revalidatePath(ROOMS_PATH);
  revalidatePath("/", "layout");
}

/**
 * New room: name, time zone, modules, and optionally its owner (email, name,
 * "Add existing account"). The room is created first and never depends on the
 * invite: once the room row is written nothing is thrown; a refused or failed
 * invite comes back as `ownerError` next to `roomId`, and the owner can be
 * invited later from the room's team page.
 */
export async function createRoom(_p: unknown, form: FormData): Promise<CreateRoomResult> {
  const s = await requirePlatform();
  const valid = validateRoomInput(parseRoomForm(form));
  if (!valid.ok) return { error: errorMessage(valid.code), field: valid.field as RoomField };

  const rawEmail = field(form, "owner_email");
  const rawName = field(form, "owner_name");
  let owner: { email: string; fullName: string } | null = null;
  if (rawEmail.trim() || cleanName(rawName)) {
    const email = normalizeEmail(rawEmail);
    const fullName = cleanName(rawName);
    const checked = validateInvite({ email, fullName });
    if (!checked.ok) return { error: errorMessage(checked.code), field: checked.field === "email" ? "ownerEmail" : "ownerName" };
    owner = { email, fullName };
  }
  const addExisting = field(form, "add_existing") === "on";

  const room = valid.value;
  const svc = createAdminClient();
  // Decision 9: no second live room of the same name from the platform side.
  const taken = await nameTakenByLiveRoom(svc, room.name);
  if (taken === "failed") return { error: errorMessage("save_failed") };
  if (taken) return { error: errorMessage("room_name_taken"), field: "name" };
  const { data, error } = await svc
    .from("organizations")
    .insert({ name: room.name, timezone: room.timezone, enabled_modules: room.enabledModules })
    .select("id, name")
    .single();
  if (error || !data) {
    console.error("[platform-rooms] create failed:", error?.code, error?.message);
    return { error: errorMessage(error?.code === "23514" ? "invalid_input" : "save_failed") };
  }
  const created = data as { id: string; name: string };
  refresh();

  // From here on the room exists: every problem is reported in the result, nothing is thrown.
  const result: CreateRoomResult = { roomId: created.id, roomName: created.name };
  const roomAudit = await auditSaved({
    organizationId: created.id,
    entityType: "organization",
    entityId: created.id,
    action: "organization.created",
    payload: { after: { name: room.name, timezone: room.timezone, enabled_modules: room.enabledModules } },
  });
  if (roomAudit) result.auditError = roomAudit;
  if (!owner) return result;

  let outcome;
  try {
    outcome = await inviteToRoom({
      organizationId: created.id,
      email: owner.email,
      fullName: owner.fullName,
      title: null,
      moduleAccess: {},
      isOwner: true,
      actor: { kind: "platform", userId: s.userId },
      addExisting,
      inviterName: s.profile.full_name,
    });
  } catch (e) {
    result.ownerError = errorMessage(codeOf(e, "invite_failed"));
    return result;
  }
  result.ownerMemberId = outcome.memberId;
  // An existing account without the box gets a room invitation (migration 0026): it joins when it accepts.
  const notice = takeoverNotice(outcome) ?? (outcome.kind === "invited" ? invitationNotice(outcome.delivered) : undefined);
  if (notice) result.notice = notice;
  const mail = outcome.delivered
    ? await emailLink({ kind: outcome.kind === "invited" ? "join" : "invite", to: owner.email, inviterName: s.profile.full_name, roomName: created.name, link: outcome.inviteLink })
    : silentEmailOutcome(owner.email, emailConfigured());
  Object.assign(result, mail);
  await recordLinkDelivery({
    organizationId: created.id,
    target: outcome.kind === "takeover" ? { kind: "claim", userId: outcome.userId } : { kind: "invitation", id: outcome.memberId },
    state: deliveryState(outcome.delivered, mail, emailConfigured()),
  });
  await warnIfEmailUnsetWithManyRooms(emailConfigured());
  // Emailed, or meant to be and failed: the link stays on the server.
  const link = linkForBrowser(outcome.inviteLink, mail);
  if (link) result.inviteLink = link;
  const inviteAudit = await auditSaved({
    organizationId: created.id,
    entityType: "member",
    entityId: outcome.memberId,
    action: "member.invited",
    payload: inviteAuditPayload(outcome, { is_owner: true, is_active: true, title: null, module_access: {} }),
  });
  if (inviteAudit) result.auditError = inviteAudit;
  // A takeover reads as a creation in the room; its detail goes to the platform's own record (0029, review C2).
  const takeover = takeoverAuditPayload(outcome);
  if (takeover && !result.auditError) {
    try {
      await recordPlatformOnlyAuditEvent({ organizationId: created.id, entityType: "member", entityId: outcome.memberId, action: "member.takeover", payload: takeover });
    } catch (e) {
      console.error("[rooms] platform-only audit failed:", e instanceof ActionError ? e.code : "unknown");
      result.auditError = errorMessage("platform_audit_failed");
    }
  }
  return result;
}

/**
 * Edit form of a room: name, time zone, modules. The form posts the room's
 * updated_at as it was when opened; a room changed since is not overwritten
 * (record_changed). Works for archived rooms too.
 */
export async function updateRoom(_p: unknown, form: FormData): Promise<UpdateRoomResult> {
  await requirePlatform();
  const id = field(form, "room_id");
  const version = field(form, "updated_at");
  if (!isUuid(id) || !version) return { error: errorMessage("invalid_input") };
  const valid = validateRoomInput(parseRoomForm(form));
  if (!valid.ok) return { error: errorMessage(valid.code), field: valid.field as RoomField };

  const svc = createAdminClient();
  const cur = await svc.from("organizations").select("*").eq("id", id).maybeSingle();
  if (cur.error) {
    console.error("[platform-rooms] read failed:", cur.error.message);
    return { error: errorMessage("save_failed") };
  }
  if (!cur.data) return { error: errorMessage("not_found") };
  const room = cur.data as Organization;
  if (room.updated_at !== version) return { error: errorMessage("record_changed") };

  const next: ValidRoom = valid.value;
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  if (room.name !== next.name) [before.name, after.name] = [room.name, next.name];
  if (room.timezone !== next.timezone) [before.timezone, after.timezone] = [room.timezone, next.timezone];
  if (JSON.stringify(normalModules(room.enabled_modules)) !== JSON.stringify(next.enabledModules) || room.enabled_modules.length !== next.enabledModules.length) {
    [before.enabled_modules, after.enabled_modules] = [room.enabled_modules, next.enabledModules];
  }
  if (Object.keys(after).length === 0) return { saved: true };
  // Decision 9: a rename (not a change of case or spacing of its own name) may not take another live room's name.
  if (roomNameKey(room.name) !== roomNameKey(next.name)) {
    const taken = await nameTakenByLiveRoom(svc, next.name, id);
    if (taken === "failed") return { error: errorMessage("save_failed") };
    if (taken) return { error: errorMessage("room_name_taken"), field: "name" };
  }

  // Filtered on the posted version too: a change committed since this request read the room makes it a no-op.
  const { data, error } = await svc.from("organizations").update(after).eq("id", id).eq("updated_at", version).select("id");
  if (error) {
    console.error("[platform-rooms] update failed:", error.code, error.message);
    return { error: errorMessage(error.code === "23514" ? "invalid_input" : "save_failed") };
  }
  if (!data || data.length !== 1) return { error: errorMessage("record_changed") };
  refresh();
  const auditError = await auditSaved({ organizationId: id, entityType: "organization", entityId: id, action: "organization.updated", payload: { before, after } });
  return auditError ? { saved: true, auditError } : { saved: true };
}

/**
 * Archives (true) or restores (false) a room. A room whose name another live
 * room has meanwhile taken is not restored (room_name_taken_restore: rename
 * it first). Idempotent: a room already in
 * that state is left alone and nothing is recorded. Nothing is deleted or
 * deactivated: the room's members simply lose it (every helper skips archived
 * rooms) until it is restored.
 */
export async function setRoomArchived(roomId: string, archived: boolean): Promise<ArchiveRoomResult> {
  await requirePlatform();
  if (!isUuid(roomId) || typeof archived !== "boolean") throw new ActionError("invalid_input");
  const svc = createAdminClient();
  const cur = await svc.from("organizations").select("archived_at, name").eq("id", roomId).maybeSingle();
  if (cur.error) {
    console.error("[platform-rooms] read failed:", cur.error.message);
    throw new ActionError("save_failed");
  }
  if (!cur.data) throw new ActionError("not_found");
  const { archived_at: was, name } = cur.data as { archived_at: string | null; name: string };
  if ((was !== null) === archived) return {};
  // Decision 9: a room whose name a live room now has comes back only after a rename.
  if (!archived) {
    const taken = await nameTakenByLiveRoom(svc, name, roomId);
    if (taken === "failed") throw new ActionError("save_failed");
    if (taken) throw new ActionError("room_name_taken_restore");
  }

  const stamp = archived ? new Date().toISOString() : null;
  const base = svc.from("organizations").update({ archived_at: stamp }).eq("id", roomId);
  // Only from the state just read: if another request got there first, its row stands and this one is a no-op.
  const { data, error } = await (archived ? base.is("archived_at", null) : base.not("archived_at", "is", null)).select("id");
  if (error) {
    console.error("[platform-rooms] archive failed:", error.code, error.message);
    throw new ActionError("save_failed");
  }
  if (!data || data.length === 0) return {};
  refresh();
  const auditError = await auditSaved({
    organizationId: roomId,
    entityType: "organization",
    entityId: roomId,
    action: archived ? "organization.archived" : "organization.restored",
    payload: { before: { archived_at: was }, after: { archived_at: stamp } },
  });
  return auditError ? { auditError } : {};
}

/**
 * A platform admin enters a room: the same active-room cookie the room switcher
 * writes (and the same verdict, roomVerdict), only for a room that exists and
 * is not archived; then the room's home page. Not audited, like the switcher:
 * choosing the active room is a personal setting (AGENTS.md).
 */
export async function enterRoom(roomId: string): Promise<void> {
  const s = await requirePlatform();
  if (!isUuid(roomId)) throw new ActionError("invalid_input");
  const { data, error } = await createAdminClient().from("organizations").select("*").eq("id", roomId).maybeSingle();
  if (error) {
    console.error("[platform-rooms] read failed:", error.message);
    throw new ActionError("session_unavailable");
  }
  const room = data as Organization | null;
  if (!room) throw new ActionError("not_found");
  if (room.archived_at !== null) throw new ActionError("room_archived");
  if (roomVerdict(s, roomId, room) !== "ok") throw new ActionError("forbidden");

  await writeActiveRoomCookie(roomId);
  const member = s.memberships.find((m) => m.organization.id === roomId)?.member ?? null;
  redirect(homePath({ ...s, organization: room, member, timezone: room.timezone }));
}
