"use server";

import { revalidatePath } from "next/cache";
import { assertModule } from "@/lib/auth/guards";
import { roomChanged } from "@/lib/auth/room";
import { safeNextPath } from "@/lib/auth/safe-next";
import { recordAuditEvent } from "@/lib/audit/log";
import { documentErrorCode } from "@/lib/documents/db-errors";
import { generateUploadToken, hashUploadToken } from "@/lib/documents/token";
import type { FormState } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import type { UploadLinkIssued } from "@/types/database";

// The driver upload link on the load card (Phase 4, task 5): issue and
// revoke, loads edit, in the session's room, audited as entity
// "load_upload_link" (audit_required_rights, migration 0001).
//
// The token: 32 random bytes made here, hashed here; only the hash goes to the
// database (upload_link_issue). The token itself exists only in this action's
// answer to the person who issued it, who sees the URL once and copies it. It
// is never stored, logged, audited, put in a redirect or a revalidated page:
// the audit row carries the link's id, its load and its expiry.

const ENTITY = "load_upload_link";

/** Refreshes /loads, and /live when the form was posted from it (`returnTo`, user input: only its path, through safeNextPath). */
const revalidate = (returnTo: unknown) => {
  revalidatePath("/loads");
  const from = new URL(safeNextPath(returnTo, "/loads"), "https://tms.internal").pathname;
  if (from === "/live") revalidatePath("/live");
};

const text = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim().toLowerCase() : "";
};

/** A database failure as the form's error: its stable code, or save_failed (logged without arguments: never the hash). */
function dbError(error: { code?: string; message: string }, what: string): string {
  const code = documentErrorCode(error);
  if (code === null) console.error(`[upload-links] ${what} failed:`, error.code, error.message);
  return code ?? "save_failed";
}

async function audited(organizationId: string, linkId: string, action: "issue" | "revoke", payload: Record<string, unknown>): Promise<string | null> {
  try {
    await recordAuditEvent({ organizationId, entityType: ENTITY, entityId: linkId, action, payload });
    return null;
  } catch (e) {
    console.error(`[upload-links] link ${linkId}: ${action} done but not audited:`, e instanceof Error ? e.message : e);
    return "audit_failed";
  }
}

/** The new link as its issuer sees it once: the token (the page builds the URL), its expiry, and whether it replaced a link. */
export type IssuedLink = { token: string; expiresAt: string; replaced: boolean };
export type IssueLinkState = FormState & { link?: IssuedLink };

/**
 * Issues the driver upload link of load `load_id` (and the room). A new link
 * revokes the load's previous one (upload_link_issue); `replaced` says whether
 * there was one. Refusals: not_found, load_cancelled, billing_started.
 */
export async function issueUploadLink(_prev: IssueLinkState, form: FormData): Promise<IssueLinkState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const loadId = text(form, "load_id");
  if (!isUuid(loadId)) return { error: "invalid_input" };
  const organizationId = s.organization.id;
  const supabase = await createClient();

  // The live link this one replaces, for the confirmation and the audit (upload_link_issue revokes it).
  const live = await supabase
    .from("load_upload_links")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("load_id", loadId)
    .is("revoked_at", null)
    .order("created_at", { ascending: false })
    .limit(1);
  if (live.error) return { error: dbError(live.error, "live link read") };
  const replacedId = (live.data as { id: string }[] | null)?.[0]?.id ?? null;

  const token = generateUploadToken();
  const { data, error } = await supabase.rpc("upload_link_issue", { p_org: organizationId, p_load_id: loadId, p_token_hash: hashUploadToken(token) });
  if (error) return { error: dbError(error, "issue") };
  const issued = ((data ?? []) as UploadLinkIssued[])[0];
  if (!issued) return { error: "save_failed" };

  const failed = await audited(organizationId, issued.link_id, "issue", { load_id: loadId, expires_at: issued.expires_at, replaced_link_id: replacedId });
  revalidate(form.get("returnTo"));
  // An unaudited link is not handed out: it works for nobody, and the next issue revokes it.
  if (failed) return { error: failed };
  return { link: { token, expiresAt: issued.expires_at, replaced: replacedId !== null } };
}

/** Revokes the driver upload link `link_id` of the room (the card's Revoke). */
export async function revokeUploadLink(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const linkId = text(form, "link_id");
  if (!isUuid(linkId)) return { error: "invalid_input" };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("upload_link_revoke", { p_org: organizationId, p_link_id: linkId });
  if (error) return { error: dbError(error, "revoke") };
  const failed = await audited(organizationId, linkId, "revoke", { load_id: data as string });
  revalidate(form.get("returnTo"));
  return failed ? { error: failed } : {};
}
