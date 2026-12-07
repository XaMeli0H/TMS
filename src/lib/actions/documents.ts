"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { roomChanged } from "@/lib/auth/room";
import { safeNextPath } from "@/lib/auth/safe-next";
import { recordAuditEvent } from "@/lib/audit/log";
import { documentErrorCode } from "@/lib/documents/db-errors";
import { documentPath, isDocumentPathFor } from "@/lib/documents/paths";
import { fileDocument, readStoredObject, removeUnfiledObject, signDocumentUpload, sweepUnfiledObjects } from "@/lib/documents/storage";
import { judgeStoredObject, planUpload } from "@/lib/documents/upload-plan";
import { isIsoDate } from "@/lib/grid/url-state";
import { isIsoInstant } from "@/lib/loads/status-machine";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { notifyAfterAction } from "@/lib/notifications/server";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import type { LoadDocumentKind, LoadDocumentReviewStatus } from "@/types/database";

// Office actions on a load's documents (Phase 4, task 3). Each starts with its
// guard and the room check, works in the session's room only, maps the
// database's stable codes (src/lib/documents/db-errors.ts) and audits a
// change (entity "load_document", audit_required_rights in migration 0001).
//
// An upload is two calls around the browser's own PUT to storage:
//   1. startDocumentUpload: loads edit; checks the kind, name, size and the
//      name's type (planUpload) and signs a one-time upload URL for a new
//      object <room>/<load>/<uuid>.<ext> with the service key (clients cannot
//      write the bucket: Phase 4 review, ruling 1). Nothing is written yet.
//   2. confirmDocumentUpload: loads edit; reads the stored object on the
//      server (size, recorded type, first bytes), judges it
//      (judgeStoredObject) and only then files it with document_add (service
//      role, the session's user as the actor) and audits. A refused object is
//      removed; an object a document already names never is (the database
//      decides under the object's lock: document_object_release, ruling 2).
// Both sweep the load's folder first: unfiled objects older than two hours
// are removed (sweepUnfiledObjects, Phase 4 review ruling 1).
// Failures are readable states, never throws, except the guards' refusals and
// reviewDocument without accounting edit (ActionError("forbidden")).

const ENTITY = "load_document";
const MAX_NOTE = 500;

/**
 * Refreshes /loads and the Unconfirmed uploads queue (/loads/documents), and
 * /live when the form was posted from it (`returnTo`, user input: only its
 * path, through safeNextPath).
 */
const revalidate = (returnTo: unknown) => {
  revalidatePath("/loads");
  revalidatePath("/loads/documents");
  const from = new URL(safeNextPath(returnTo, "/loads"), "https://tms.internal").pathname;
  if (from === "/live") revalidatePath("/live");
};

const text = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** A permit's `expires_on` (0049): "" clears it, else a real YYYY-MM-DD; false when malformed. */
function expiryField(form: FormData): string | null | false {
  const v = text(form, "expires_on");
  if (v === "") return null;
  return isIsoDate(v) ? v : false;
}

/** A database failure as the form's error: its stable code, or save_failed (logged). */
function dbError(error: { code?: string; message: string }, what: string): string {
  const code = documentErrorCode(error);
  if (code === null) console.error(`[documents] ${what} failed:`, error.code, error.message);
  return code ?? "save_failed";
}

/** The audit row of a change that has already happened; on failure the change stands and the answer is audit_failed. */
async function audited(organizationId: string, documentId: string, action: string, payload: Record<string, unknown>): Promise<string | null> {
  try {
    await recordAuditEvent({ organizationId, entityType: ENTITY, entityId: documentId, action, payload });
    return null;
  } catch (e) {
    console.error(`[documents] document ${documentId}: ${action} done but not audited:`, e instanceof Error ? e.message : e);
    return "audit_failed";
  }
}

/** What the browser needs for its PUT: the signed URL, the object name to confirm, and the type to send (storage records it). */
export type UploadTicket = { path: string; signedUrl: string; contentType: string };
export type StartUploadState = FormState & { ticket?: UploadTicket };

/**
 * Step 1 of an office upload. Fields: `load_id`, `kind`, `name` (the file's
 * name), `size` (its bytes), and the room. Field errors land on `kind` or
 * `file`; a load not in the room is not_found.
 */
export async function startDocumentUpload(form: FormData): Promise<StartUploadState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const loadId = text(form, "load_id").toLowerCase();
  if (!isUuid(loadId)) return { error: "invalid_input" };
  const plan = planUpload({ kind: form.get("kind"), name: form.get("name"), size: form.get("size") });
  if (!plan.ok) return { fieldErrors: { [plan.field]: plan.code } };
  if (plan.kind === "permit" && expiryField(form) === false) return { fieldErrors: { expires_on: "invalid_date" } };
  const organizationId = s.organization.id;

  const supabase = await createClient();
  const { data, error } = await supabase.from("load_list").select("id").eq("organization_id", organizationId).eq("id", loadId).maybeSingle();
  if (error) {
    console.error("[documents] load read failed:", error.code, error.message);
    return { error: "save_failed" };
  }
  if (!data) return { error: "not_found" };

  await sweepUnfiledObjects(organizationId, loadId);
  const path = documentPath(organizationId, loadId, randomUUID(), plan.ext);
  const signed = await signDocumentUpload(organizationId, loadId, path);
  if (!signed) return { error: "save_failed" };
  return { ticket: { path, signedUrl: signed.signedUrl, contentType: plan.mime } };
}

/**
 * Step 2 of an office upload: files the object at `path` (from step 1) as a
 * document of `kind` named `name` on load `load_id`. Pending, source office,
 * uploaded by the session's user. Field errors land on `kind` or `file`.
 */
export async function confirmDocumentUpload(form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const organizationId = s.organization.id;
  const loadId = text(form, "load_id").toLowerCase();
  const path = text(form, "path");
  if (!isUuid(loadId) || !isDocumentPathFor(path, organizationId, loadId)) return { error: "invalid_input" };
  await sweepUnfiledObjects(organizationId, loadId);

  const stored = await readStoredObject(organizationId, loadId, path);
  if (!stored) return { error: "document_file_missing" };
  const refuse = async (state: FormState): Promise<FormState> => {
    await removeUnfiledObject(organizationId, loadId, path);
    return state;
  };
  const plan = planUpload({ kind: form.get("kind"), name: form.get("name"), size: stored.size });
  if (!plan.ok) return refuse({ fieldErrors: { [plan.field]: plan.code } });
  const judged = judgeStoredObject({ name: plan.name, path, size: stored.size, contentType: stored.contentType, head: stored.head });
  if (!judged.ok) return refuse({ fieldErrors: { file: judged.code } });

  const filed = await fileDocument(organizationId, s.userId, { loadId, kind: plan.kind, path, name: plan.name, size: stored.size, mime: judged.mime });
  if ("error" in filed) {
    const code = dbError(filed.error, "file");
    // A path a document already names (conflict) keeps its object; anything else leaves an unfiled one.
    return code === "conflict" ? { error: code } : refuse({ error: code });
  }
  // A permit's expiry (0049) is set right after filing; a failure leaves the permit filed without a date (set it on the card).
  const expiresOn = plan.kind === "permit" ? expiryField(form) || null : null;
  let expiryError: string | null = null;
  if (expiresOn) {
    const supabase = await createClient();
    const { error } = await supabase.rpc("load_document_set_expiry", { p_org: organizationId, p_document_id: filed.id, p_expires_on: expiresOn });
    // The permit is filed: a readable "upload done, date not saved", never a failed upload (it would be uploaded twice).
    if (error) {
      dbError(error, "set expiry");
      expiryError = "permit_expiry_not_saved";
    }
  }
  const failed = await audited(organizationId, filed.id, "create", {
    load_id: loadId,
    kind: plan.kind,
    source: "office",
    ...(expiresOn && !expiryError ? { expires_on: expiresOn } : {}),
  });
  await notifyAfterAction(organizationId, ["papers_complete"], { type: "load", id: loadId });
  revalidate(form.get("returnTo"));
  const problem = expiryError ?? failed;
  return problem ? { error: problem } : {};
}

/**
 * Sets or clears the expiry of a live permit (fields `id`, `expires_on`:
 * YYYY-MM-DD or empty to clear). Loads edit; the database refuses any other
 * kind. Audited on the load ('load', 'update'), as 0049 states.
 */
export async function setDocumentExpiry(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const id = form.get("id");
  if (!isUuid(id)) return { error: "invalid_input", values };
  const expiresOn = expiryField(form);
  if (expiresOn === false) return { fieldErrors: { expires_on: "invalid_date" }, values };
  const organizationId = s.organization.id;
  const documentId = id.toLowerCase();

  const doc = await liveDocument(organizationId, documentId);
  if (doc === "failed") return { error: "save_failed", values };
  if (!doc) return { error: "not_found", values };
  if (doc.kind !== "permit") return { error: "invalid_input", values };

  const supabase = await createClient();
  const { error } = await supabase.rpc("load_document_set_expiry", { p_org: organizationId, p_document_id: documentId, p_expires_on: expiresOn });
  if (error) return { error: dbError(error, "set expiry"), values };
  let failed: string | null = null;
  try {
    await recordAuditEvent({ organizationId, entityType: "load", entityId: doc.load_id, action: "update", payload: { document_id: documentId, permit_expires_on: expiresOn } });
  } catch (e) {
    console.error(`[documents] document ${documentId}: expiry set but not audited:`, e instanceof Error ? e.message : e);
    failed = "audit_failed";
  }
  revalidate(form.get("returnTo"));
  return failed ? { error: failed, values } : {};
}

/** The document a review or removal names, read in the session's room (live only). */
async function liveDocument(organizationId: string, id: string): Promise<{ load_id: string; kind: LoadDocumentKind } | null | "failed"> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("load_document_list")
    .select("load_id, kind")
    .eq("organization_id", organizationId)
    .eq("id", id)
    .is("archived_at", null)
    .maybeSingle();
  if (error) {
    console.error("[documents] document read failed:", error.code, error.message);
    return "failed";
  }
  return (data as { load_id: string; kind: LoadDocumentKind } | null) ?? null;
}

/** `id` and `updated_at` of the document a form acts on, or null when either is missing or malformed. */
function target(form: FormData): { id: string; updatedAt: string } | null {
  const id = form.get("id");
  const updatedAt = form.get("updated_at");
  if (!isUuid(id) || !isIsoInstant(updatedAt)) return null;
  return { id: id.toLowerCase(), updatedAt };
}

/**
 * Accept or reject a document (fields `id`, `updated_at`, `decision`
 * accepted|rejected, `note`: the reason, required to reject, at most 500
 * characters). Needs loads view and accounting edit (as document_review).
 */
export async function reviewDocument(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "view");
  if (roomChanged(s, form)) return { error: "room_changed" };
  if (!hasModuleAccess(s, "accounting", "edit")) throw new ActionError("forbidden");
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const decision = text(form, "decision");
  if (decision !== "accepted" && decision !== "rejected") return { error: "invalid_input", values };
  const note = decision === "rejected" ? text(form, "note") : "";
  if (decision === "rejected" && note === "") return { fieldErrors: { note: "reason_required" }, values };
  if (note.length > MAX_NOTE) return { fieldErrors: { note: "review_note_too_long" }, values };
  const organizationId = s.organization.id;

  const doc = await liveDocument(organizationId, t.id);
  if (doc === "failed") return { error: "save_failed", values };
  if (!doc) return { error: "not_found", values };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("document_review", {
    p_org: organizationId,
    p_document_id: t.id,
    p_expected_updated_at: t.updatedAt,
    p_decision: decision,
    p_note: decision === "rejected" ? note : null,
  });
  if (error) {
    const code = dbError(error, "review");
    if (code === "reason_required" || code === "review_note_too_long") return { fieldErrors: { note: code }, values };
    return { error: code, values };
  }
  const failed = await audited(organizationId, t.id, decision === "accepted" ? "accept" : "reject", {
    load_id: doc.load_id,
    kind: doc.kind,
    from: data as LoadDocumentReviewStatus,
    to: decision,
    note: decision === "rejected" ? note : null,
  });
  await notifyAfterAction(organizationId, ["papers_complete"], { type: "load", id: doc.load_id });
  revalidate(form.get("returnTo"));
  return failed ? { error: failed, values } : {};
}

/** Remove (archive) a document (fields `id`, `updated_at`). The object stays in storage. */
export async function archiveDocument(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const organizationId = s.organization.id;

  const doc = await liveDocument(organizationId, t.id);
  if (doc === "failed") return { error: "save_failed", values };
  if (!doc) return { error: "not_found", values };

  const supabase = await createClient();
  const { error } = await supabase.rpc("document_archive", { p_org: organizationId, p_document_id: t.id, p_expected_updated_at: t.updatedAt });
  if (error) return { error: dbError(error, "archive"), values };
  const failed = await audited(organizationId, t.id, "archive", { load_id: doc.load_id, kind: doc.kind });
  revalidate(form.get("returnTo"));
  return failed ? { error: failed, values } : {};
}
