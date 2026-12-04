"use server";

import { revalidatePath } from "next/cache";
import { assertModule } from "@/lib/auth/guards";
import { roomChanged } from "@/lib/auth/room";
import { recordAuditEvent } from "@/lib/audit/log";
import { documentErrorCode } from "@/lib/documents/db-errors";
import { COMMENT_MAX_LENGTH } from "@/lib/loads/comments";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";

// Load comments (0048). The rules live in load_comment_add, _edit and _remove;
// these actions guard, read the form, call the function with the session's
// room, map its codes and audit. The text itself is never written to the audit log.

/** The typed text, trimmed, with a form's CRLF as one line end. */
function commentBody(form: FormData): { body: string; error: string | null } {
  const raw = form.get("body");
  const body = typeof raw === "string" ? raw.replace(/\r\n?/g, "\n").trim() : "";
  return { body, error: body === "" ? "required" : body.length > COMMENT_MAX_LENGTH ? "comment_too_long" : null };
}

/** A refusal as a form error code; an unknown one is logged. */
function refusal(error: { code?: string; message: string }, what: string): string {
  const code = documentErrorCode(error);
  if (code === null) console.error(`[loads] ${what} failed:`, error.code, error.message);
  return code ?? "save_failed";
}

/** One audit row; false when it failed (logged): the change stands. */
async function audit(organizationId: string, loadId: string, action: string, commentId: string): Promise<boolean> {
  try {
    await recordAuditEvent({ organizationId, entityType: "load", entityId: loadId, action, payload: { comment_id: commentId } });
    return true;
  } catch (e) {
    console.error(`[loads] load ${loadId}: ${action} saved but not audited:`, e instanceof Error ? e.message : e);
    return false;
  }
}

function done(recorded: boolean): FormState {
  for (const path of ["/loads", "/planner", "/live"]) revalidatePath(path);
  // No values: the comment is saved, and posting the text again would add it twice.
  return recorded ? {} : { error: "audit_failed", values: {} };
}

/** Writes a comment (fields load_id, body). */
export async function addLoadComment(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed", values: formValues(form) };
  const values = formValues(form);
  const loadId = form.get("load_id");
  if (!isUuid(loadId)) return { error: "not_found", values };
  const { body, error: bad } = commentBody(form);
  if (bad) return { fieldErrors: { body: bad }, values };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("load_comment_add", { p_org: s.organization.id, p_load: loadId, p_body: body });
  if (error) return { error: refusal(error, "comment add"), values };
  return done(await audit(s.organization.id, loadId, "comment_add", String(data)));
}

/** Changes the author's own comment (fields id, updated_at, body). */
export async function editLoadComment(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed", values: formValues(form) };
  const values = formValues(form);
  const id = form.get("id");
  if (!isUuid(id)) return { error: "not_found", values };
  const { body, error: bad } = commentBody(form);
  if (bad) return { fieldErrors: { body: bad }, values };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("load_comment_edit", { p_org: s.organization.id, p_comment: id, p_expected_updated_at: values.updated_at || null, p_body: body });
  if (error) return { error: refusal(error, "comment edit"), values };
  return done(await audit(s.organization.id, String(data), "comment_edit", id));
}

/** Removes a comment (field id); "Comment removed" stays in its place. */
export async function removeLoadComment(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const id = form.get("id");
  if (!isUuid(id)) return { error: "not_found" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("load_comment_remove", { p_org: s.organization.id, p_comment: id });
  if (error) return { error: refusal(error, "comment remove") };
  return done(await audit(s.organization.id, String(data), "comment_remove", id));
}
