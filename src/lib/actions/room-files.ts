"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { assertModule } from "@/lib/auth/guards";
import { roomChanged } from "@/lib/auth/room";
import type { OrgSessionContext } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import { documentErrorCode } from "@/lib/documents/db-errors";
import { isRoomFileKind } from "@/lib/documents/room-file-kinds";
import { isRoomFilePathFor, roomFilePath, type RoomFileOwner } from "@/lib/documents/room-file-paths";
import { fileRoomFile, readStoredRoomFile, removeUnfiledRoomFile, signRoomFileUpload, sweepUnfiledRoomFiles } from "@/lib/documents/room-files";
import { judgeStoredObject, planFile } from "@/lib/documents/upload-plan";
import { isIsoInstant } from "@/lib/loads/status-machine";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import type { RoomFileKind, RoomFileOwnerType } from "@/types/database";
import type { StartUploadState } from "./documents";

// Office actions on the files of a truck, a trailer, an accident or the
// company itself (migration 0035), twelve thin exports over shared helpers.
// Each export starts with its module's guard (edit) and the room check, works
// in the session's room only, maps the database's stable codes and audits a
// change. The upload is two calls around the browser's own PUT, exactly as
// src/lib/actions/documents.ts does for load documents:
//   1. start: checks the kind and the file's name and size, that the owner is
//      live in the room, and signs a one-time URL for a new object
//      <room>/<owner type>/<owner id>/<uuid>.<ext> with the service key.
//   2. confirm: reads the stored object on the server, judges it by its bytes
//      and files it with room_file_add as the session's user. A refused object
//      is removed (the database decides under the object's lock); one a file
//      row already names never is.
// The company's owner id is the session's room: no owner_id field is read.

/** The audit entity of each owner type (audit_required_rights, migration 0035). */
type Entity = "truck" | "trailer" | "accident" | "organization";

const PAGE: Record<RoomFileOwnerType, string> = { truck: "/trucks", trailer: "/trailers", accident: "/safety/accidents", company: "/settings/company" };

const text = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** A database failure as the form's error: its stable code, or save_failed (logged). */
function dbError(error: { code?: string; message: string }, what: string): string {
  const code = documentErrorCode(error);
  if (code === null) console.error(`[room-files] ${what} failed:`, error.code, error.message);
  return code ?? "save_failed";
}

/** The owner a form names: the session's room for the company, else the posted `owner_id`; null when malformed. */
function ownerOf(s: OrgSessionContext, form: FormData, type: RoomFileOwnerType): RoomFileOwner | null {
  if (type === "company") return { type, id: s.organization.id };
  const id = text(form, "owner_id").toLowerCase();
  return isUuid(id) ? { type, id } : null;
}

/** Whether the owner is a live truck, trailer or accident of the room (the company is the room itself). */
async function ownerIsLive(organizationId: string, owner: RoomFileOwner): Promise<boolean | "failed"> {
  if (owner.type === "company") return true;
  const supabase = await createClient();
  const read =
    owner.type === "truck"
      ? supabase.from("trucks").select("id").eq("organization_id", organizationId).eq("id", owner.id).is("archived_at", null).maybeSingle()
      : owner.type === "trailer"
        ? supabase.from("trailers").select("id").eq("organization_id", organizationId).eq("id", owner.id).is("archived_at", null).maybeSingle()
        : supabase.from("accidents").select("id").eq("organization_id", organizationId).eq("id", owner.id).is("archived_at", null).maybeSingle();
  const { data, error } = await read;
  if (error) {
    console.error("[room-files] owner read failed:", error.code, error.message);
    return "failed";
  }
  return data !== null;
}

/** Step 1 of an upload for the owner the form names. */
async function startUpload(s: OrgSessionContext, form: FormData, type: RoomFileOwnerType): Promise<StartUploadState> {
  const organizationId = s.organization.id;
  const owner = ownerOf(s, form, type);
  if (!owner) return { error: "invalid_input" };
  const kind = form.get("kind");
  if (kind === null || (typeof kind === "string" && kind.trim() === "")) return { fieldErrors: { kind: "required" } };
  if (!isRoomFileKind(type, kind)) return { fieldErrors: { kind: "invalid_choice" } };
  const plan = planFile({ name: form.get("name"), size: form.get("size") });
  if (!plan.ok) return { fieldErrors: { [plan.field]: plan.code } };

  const live = await ownerIsLive(organizationId, owner);
  if (live === "failed") return { error: "save_failed" };
  if (!live) return { error: "not_found" };

  await sweepUnfiledRoomFiles(organizationId, owner);
  const path = roomFilePath(organizationId, owner, randomUUID(), plan.ext);
  const signed = await signRoomFileUpload(organizationId, owner, path);
  if (!signed) return { error: "save_failed" };
  return { ticket: { path, signedUrl: signed.signedUrl, contentType: plan.mime } };
}

/** Step 2 of an upload: judges the stored object and files it. */
async function confirmUpload(s: OrgSessionContext, form: FormData, type: RoomFileOwnerType, entityType: Entity): Promise<FormState> {
  const organizationId = s.organization.id;
  const owner = ownerOf(s, form, type);
  const path = text(form, "path");
  if (!owner || !isRoomFilePathFor(path, organizationId, owner)) return { error: "invalid_input" };
  await sweepUnfiledRoomFiles(organizationId, owner);

  const stored = await readStoredRoomFile(organizationId, owner, path);
  if (!stored) return { error: "document_file_missing" };
  const refuse = async (state: FormState): Promise<FormState> => {
    await removeUnfiledRoomFile(organizationId, owner, path);
    return state;
  };
  const kind = form.get("kind");
  if (!isRoomFileKind(type, kind)) return refuse({ fieldErrors: { kind: kind === null || (typeof kind === "string" && kind.trim() === "") ? "required" : "invalid_choice" } });
  const plan = planFile({ name: form.get("name"), size: stored.size });
  if (!plan.ok) return refuse({ fieldErrors: { [plan.field]: plan.code } });
  const judged = judgeStoredObject({ name: plan.name, path, size: stored.size, contentType: stored.contentType, head: stored.head });
  if (!judged.ok) return refuse({ fieldErrors: { file: judged.code } });

  const filed = await fileRoomFile(organizationId, s.userId, { owner, kind, path, name: plan.name, size: stored.size, mime: judged.mime });
  if ("error" in filed) {
    const code = dbError(filed.error, "file");
    // A path a file row already names (conflict) keeps its object; anything else leaves an unfiled one.
    return code === "conflict" ? { error: code } : refuse({ error: code });
  }
  // The file is filed: the page shows it even when the audit fails, so a retry does not file it twice.
  revalidatePath(PAGE[type]);
  try {
    await recordAuditEvent({ organizationId, entityType, entityId: owner.id, action: "file_added", payload: { file_id: filed.id, kind } });
  } catch (e) {
    console.error(`[room-files] file ${filed.id}: added but not audited:`, e instanceof Error ? e.message : e);
    return { error: "audit_failed" };
  }
  return {};
}

/** The live file a removal names, read in the session's room (of this owner type only). */
async function liveFile(organizationId: string, id: string, type: RoomFileOwnerType): Promise<{ kind: RoomFileKind; ownerId: string } | null | "failed"> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("room_file_list")
    .select("kind, truck_id, trailer_id, accident_id")
    .eq("organization_id", organizationId)
    .eq("owner_type", type)
    .eq("id", id)
    .is("archived_at", null)
    .maybeSingle();
  if (error) {
    console.error("[room-files] file read failed:", error.code, error.message);
    return "failed";
  }
  if (!data) return null;
  const row = data as { kind: RoomFileKind; truck_id: string | null; trailer_id: string | null; accident_id: string | null };
  const ownerId = type === "company" ? organizationId : (type === "truck" ? row.truck_id : type === "trailer" ? row.trailer_id : row.accident_id);
  return ownerId ? { kind: row.kind, ownerId } : null;
}

/** Remove (archive) a file (fields `id`, `updated_at`). The object stays in storage. */
async function archiveFile(s: OrgSessionContext, form: FormData, type: RoomFileOwnerType, entityType: Entity): Promise<FormState> {
  const organizationId = s.organization.id;
  const values = formValues(form);
  const id = form.get("id");
  const updatedAt = form.get("updated_at");
  if (!isUuid(id) || !isIsoInstant(updatedAt)) return { error: "invalid_input", values };
  const fileId = id.toLowerCase();

  const file = await liveFile(organizationId, fileId, type);
  if (file === "failed") return { error: "save_failed", values };
  if (!file) return { error: "not_found", values };

  const supabase = await createClient();
  const { error } = await supabase.rpc("room_file_archive", { p_org: organizationId, p_file_id: fileId, p_expected_updated_at: updatedAt });
  if (error) return { error: dbError(error, "archive"), values };
  // The file is archived: the page drops it even when the audit fails, so Remove is not offered again.
  revalidatePath(PAGE[type]);
  try {
    await recordAuditEvent({ organizationId, entityType, entityId: file.ownerId, action: "file_removed", payload: { file_id: fileId, kind: file.kind } });
  } catch (e) {
    console.error(`[room-files] file ${fileId}: removed but not audited:`, e instanceof Error ? e.message : e);
    return { error: "audit_failed", values };
  }
  return {};
}

// ── The twelve actions ──

export async function startTruckFileUpload(form: FormData): Promise<StartUploadState> {
  const s = await assertModule("trucks", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return startUpload(s, form, "truck");
}
export async function confirmTruckFileUpload(form: FormData): Promise<FormState> {
  const s = await assertModule("trucks", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return confirmUpload(s, form, "truck", "truck");
}
export async function archiveTruckFile(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("trucks", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return archiveFile(s, form, "truck", "truck");
}

export async function startTrailerFileUpload(form: FormData): Promise<StartUploadState> {
  const s = await assertModule("trailers", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return startUpload(s, form, "trailer");
}
export async function confirmTrailerFileUpload(form: FormData): Promise<FormState> {
  const s = await assertModule("trailers", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return confirmUpload(s, form, "trailer", "trailer");
}
export async function archiveTrailerFile(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("trailers", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return archiveFile(s, form, "trailer", "trailer");
}

export async function startAccidentFileUpload(form: FormData): Promise<StartUploadState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return startUpload(s, form, "accident");
}
export async function confirmAccidentFileUpload(form: FormData): Promise<FormState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return confirmUpload(s, form, "accident", "accident");
}
export async function archiveAccidentFile(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return archiveFile(s, form, "accident", "accident");
}

export async function startCompanyFileUpload(form: FormData): Promise<StartUploadState> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return startUpload(s, form, "company");
}
export async function confirmCompanyFileUpload(form: FormData): Promise<FormState> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return confirmUpload(s, form, "company", "organization");
}
export async function archiveCompanyFile(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return archiveFile(s, form, "company", "organization");
}
