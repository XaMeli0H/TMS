"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import type { ComboOption } from "@/components/ui/combobox";
import { assertModule } from "@/lib/auth/guards";
import { roomChanged } from "@/lib/auth/room";
import type { OrgSessionContext } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import { FOLDERS, folderModule, isFolderKey, moveChangesReaders } from "@/lib/company-files/folders";
import { CATEGORY_NAME_MAX, formText, parseFileDetails, parseLink } from "@/lib/company-files/form";
import { companyFilePath, isCompanyFilePath } from "@/lib/company-files/paths";
import { fileCompanyFile, readStoredCompanyFile, removeUnfiledCompanyFile, signCompanyFileUpload, sweepUnfiledCompanyFiles } from "@/lib/documents/company-files";
import { documentErrorCode } from "@/lib/documents/db-errors";
import { judgeStoredObject, MAX_NAME_LENGTH, planFile } from "@/lib/documents/upload-plan";
import { todayIn } from "@/lib/format/datetime";
import { likeContains, quotePostgrest } from "@/lib/grid/search";
import { normalizePickerQuery, PICKER_LIMIT, PICKER_MIN_CHARS } from "@/lib/loads/pickers";
import { isIsoInstant } from "@/lib/loads/status-machine";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import type { CompanyFileLinkType, CompanyFolderKey, CompanyFolderModule } from "@/types/database";
import { ActionError } from "./action-error";
import type { StartUploadState } from "./documents";

// Actions of the Files section (migration 0048). A folder belongs to Safety or
// to Accounting, so each action exists once per module: its guard asks for that
// module's edit, and a folder, category or file of the other module is refused
// or not found. The database checks the same right again. The upload is two
// calls around the browser's own PUT, as in room-files.ts.

type Module = CompanyFolderModule;
type DbError = { code?: string; message: string };

const PAGE = "/files";

/** The module's folders. */
const keysOf = (module: Module): CompanyFolderKey[] => FOLDERS.filter((f) => f.module === module).map((f) => f.key);

/** The posted folder when it belongs to the action's module. */
function folderOf(form: FormData, module: Module): CompanyFolderKey | null {
  const key = form.get("folder");
  return isFolderKey(key) && folderModule(key) === module ? key : null;
}

/** The posted category: null for none, undefined when malformed. */
function categoryOf(form: FormData): string | null | undefined {
  const id = formText(form, "category");
  if (id === "") return null;
  return isUuid(id) ? id.toLowerCase() : undefined;
}

/** A database failure as the form's error: its stable code, or save_failed (logged). */
function dbError(error: DbError, what: string): string {
  const code = documentErrorCode(error);
  if (code === null) console.error(`[company-files] ${what} failed:`, error.code, error.message);
  return code ?? "save_failed";
}

/** The change is done: the page shows it even when the history could not be written. */
async function finish(what: string, record: () => Promise<void>, values?: Record<string, string>): Promise<FormState> {
  revalidatePath(PAGE);
  try {
    await record();
  } catch (e) {
    console.error(`[company-files] ${what}: done but not audited:`, e instanceof Error ? e.message : e);
    return values ? { error: "audit_failed", values } : { error: "audit_failed" };
  }
  return {};
}

async function auditFile(module: Module, organizationId: string, fileId: string, action: string, payload: Record<string, unknown>): Promise<void> {
  await recordAuditEvent({ organizationId, entityType: module === "safety" ? "company_file_safety" : "company_file_accounting", entityId: fileId, action, payload });
}

async function auditFolder(module: Module, organizationId: string, entityId: string, action: string, payload: Record<string, unknown>): Promise<void> {
  await recordAuditEvent({ organizationId, entityType: module === "safety" ? "company_folder_safety" : "company_folder_accounting", entityId, action, payload });
}

// ── Upload ──

async function startUpload(s: OrgSessionContext, form: FormData, module: Module): Promise<StartUploadState> {
  const organizationId = s.organization.id;
  if (!folderOf(form, module) || categoryOf(form) === undefined) return { error: "invalid_input" };
  const plan = planFile({ name: form.get("name"), size: form.get("size") });
  if (!plan.ok) return { fieldErrors: { [plan.field]: plan.code } };
  const details = parseFileDetails(form, todayIn(s.timezone));
  if (!details.ok) return { fieldErrors: details.fieldErrors };

  await sweepUnfiledCompanyFiles(organizationId);
  const path = companyFilePath(organizationId, randomUUID(), plan.ext);
  const signed = await signCompanyFileUpload(organizationId, path);
  if (!signed) return { error: "save_failed" };
  return { ticket: { path, signedUrl: signed.signedUrl, contentType: plan.mime } };
}

async function confirmUpload(s: OrgSessionContext, form: FormData, module: Module): Promise<FormState> {
  const organizationId = s.organization.id;
  const path = formText(form, "path");
  const folder = folderOf(form, module);
  const category = categoryOf(form);
  if (!folder || category === undefined || !isCompanyFilePath(organizationId, path)) return { error: "invalid_input" };
  await sweepUnfiledCompanyFiles(organizationId);

  const stored = await readStoredCompanyFile(organizationId, path);
  if (!stored) return { error: "document_file_missing" };
  const refuse = async (state: FormState): Promise<FormState> => {
    await removeUnfiledCompanyFile(organizationId, path);
    return state;
  };
  const plan = planFile({ name: form.get("name"), size: stored.size });
  if (!plan.ok) return refuse({ fieldErrors: { [plan.field]: plan.code } });
  const details = parseFileDetails(form, todayIn(s.timezone));
  if (!details.ok) return refuse({ fieldErrors: details.fieldErrors });
  const judged = judgeStoredObject({ name: plan.name, path, size: stored.size, contentType: stored.contentType, head: stored.head });
  if (!judged.ok) return refuse({ fieldErrors: { file: judged.code } });

  const filed = await fileCompanyFile(organizationId, s.userId, { folder, category, name: plan.name, ...details.value, path, size: stored.size, mime: judged.mime });
  if ("error" in filed) {
    const code = dbError(filed.error, "file");
    // A path a file row already names (conflict) keeps its object.
    return code === "conflict" ? { error: code } : refuse({ error: code });
  }
  return finish(`file ${filed.id}`, () => auditFile(module, organizationId, filed.id, "create", { name: plan.name, folder }));
}

// ── One file ──

type Found = { id: string; updatedAt: string; name: string; folder: CompanyFolderKey };

/** The live file the form names, in the session's room and this module's folders. */
async function fileOf(s: OrgSessionContext, form: FormData, module: Module): Promise<Found | { error: string }> {
  const id = form.get("id");
  const updatedAt = form.get("updated_at");
  if (!isUuid(id) || !isIsoInstant(updatedAt)) return { error: "invalid_input" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("company_file_list")
    .select("id, name, folder_key")
    .eq("organization_id", s.organization.id)
    .eq("id", id.toLowerCase())
    .in("folder_key", keysOf(module))
    .is("archived_at", null)
    .maybeSingle();
  if (error) {
    console.error("[company-files] file read failed:", error.code, error.message);
    return { error: "save_failed" };
  }
  if (!data) return { error: "not_found" };
  const row = data as { id: string; name: string; folder_key: CompanyFolderKey };
  return { id: row.id, updatedAt, name: row.name, folder: row.folder_key };
}

async function updateFile(s: OrgSessionContext, form: FormData, module: Module): Promise<FormState> {
  const organizationId = s.organization.id;
  const values = formValues(form);
  const file = await fileOf(s, form, module);
  if ("error" in file) return { error: file.error, values };
  const name = formText(form, "name");
  const details = parseFileDetails(form, todayIn(s.timezone));
  const link = parseLink(form);
  const fieldErrors = {
    ...(name === "" ? { name: "required" } : name.length > MAX_NAME_LENGTH ? { name: "file_name_too_long" } : {}),
    ...(details.ok ? {} : details.fieldErrors),
    ...(link.ok ? {} : link.fieldErrors),
  };
  if (!details.ok || !link.ok || Object.keys(fieldErrors).length > 0) return { fieldErrors, values };
  const supabase = await createClient();
  const { error } = await supabase.rpc("company_file_update", {
    p_org: organizationId,
    p_file: file.id,
    p_expected_updated_at: file.updatedAt,
    p_name: name,
    p_note: details.value.note,
    p_document_date: details.value.documentDate,
    p_expires_on: details.value.expiresOn,
    p_link_type: link.type,
    p_link_id: link.id,
  });
  if (error) {
    const code = dbError(error, "update");
    return code === "invalid_choice" ? { fieldErrors: { link_id: code }, values } : { error: code, values };
  }
  return finish(`file ${file.id}`, () => auditFile(module, organizationId, file.id, "update", { name }), values);
}

/** Moves a file to any folder the person may edit (the database checks the target); across Safety and Accounting only with `confirm`. */
async function moveFile(s: OrgSessionContext, form: FormData, module: Module): Promise<FormState> {
  const organizationId = s.organization.id;
  const values = formValues(form);
  const file = await fileOf(s, form, module);
  if ("error" in file) return { error: file.error, values };
  const folder = form.get("folder");
  const category = categoryOf(form);
  if (!isFolderKey(folder)) return { fieldErrors: { folder: "invalid_choice" }, values };
  if (category === undefined) return { fieldErrors: { category: "invalid_choice" }, values };
  const supabase = await createClient();
  const { error } = await supabase.rpc("company_file_move", {
    p_org: organizationId,
    p_file: file.id,
    p_expected_updated_at: file.updatedAt,
    p_folder: folder,
    p_category: category,
    p_confirm: form.get("confirm") === "1",
  });
  if (error) return { error: dbError(error, "move"), values };
  const payload = { name: file.name, from: file.folder, to: folder };
  return finish(
    `file ${file.id}`,
    async () => {
      // Both groups' readers see where the file went or came from.
      await auditFile(module, organizationId, file.id, "move", payload);
      if (moveChangesReaders(file.folder, folder)) await auditFile(folderModule(folder), organizationId, file.id, "move", payload);
    },
    values,
  );
}

async function archiveFile(s: OrgSessionContext, form: FormData, module: Module): Promise<FormState> {
  const organizationId = s.organization.id;
  const values = formValues(form);
  const file = await fileOf(s, form, module);
  if ("error" in file) return { error: file.error, values };
  const supabase = await createClient();
  const { error } = await supabase.rpc("company_file_archive", { p_org: organizationId, p_file: file.id, p_expected_updated_at: file.updatedAt });
  if (error) return { error: dbError(error, "archive"), values };
  return finish(`file ${file.id}`, () => auditFile(module, organizationId, file.id, "archive", { name: file.name, folder: file.folder }), values);
}

// ── Folders and categories ──

async function saveCategory(s: OrgSessionContext, form: FormData, module: Module): Promise<FormState> {
  const organizationId = s.organization.id;
  const values = formValues(form);
  const folder = folderOf(form, module);
  const id = form.get("id");
  const updatedAt = form.get("updated_at");
  const isNew = id === null || id === "";
  if (!folder || (!isNew && (!isUuid(id) || !isIsoInstant(updatedAt)))) return { error: "invalid_input", values };
  const name = formText(form, "name");
  if (name === "") return { fieldErrors: { name: "required" }, values };
  if (name.length > CATEGORY_NAME_MAX) return { fieldErrors: { name: "category_name_too_long" }, values };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("company_category_save", {
    p_org: organizationId,
    p_folder: folder,
    p_category: isNew ? null : (id as string).toLowerCase(),
    p_expected_updated_at: isNew ? null : (updatedAt as string),
    p_name: name,
  });
  if (error) {
    const code = dbError(error, "category");
    return code === "name_taken" ? { fieldErrors: { name: code }, values } : { error: code, values };
  }
  const category = data as string;
  return finish(`category ${category}`, () => auditFolder(module, organizationId, category, isNew ? "create" : "update", { folder, name }), values);
}

type FoundCategory = { id: string; name: string; folder: CompanyFolderKey };

/** The live category the form names, in the session's room and this module's folders. */
async function categoryRow(s: OrgSessionContext, form: FormData, module: Module): Promise<FoundCategory | { error: string }> {
  const id = form.get("id");
  if (!isUuid(id)) return { error: "invalid_input" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("company_file_categories")
    .select("id, name, folder_key")
    .eq("organization_id", s.organization.id)
    .eq("id", id.toLowerCase())
    .in("folder_key", keysOf(module))
    .is("archived_at", null)
    .maybeSingle();
  if (error) {
    console.error("[company-files] category read failed:", error.code, error.message);
    return { error: "save_failed" };
  }
  if (!data) return { error: "not_found" };
  const row = data as { id: string; name: string; folder_key: CompanyFolderKey };
  return { id: row.id, name: row.name, folder: row.folder_key };
}

async function archiveCategory(s: OrgSessionContext, form: FormData, module: Module): Promise<FormState> {
  const organizationId = s.organization.id;
  const updatedAt = form.get("updated_at");
  if (!isIsoInstant(updatedAt)) return { error: "invalid_input" };
  const category = await categoryRow(s, form, module);
  if ("error" in category) return { error: category.error };
  const supabase = await createClient();
  const { error } = await supabase.rpc("company_category_archive", { p_org: organizationId, p_category: category.id, p_expected_updated_at: updatedAt });
  if (error) return { error: dbError(error, "category archive") };
  return finish(`category ${category.id}`, () => auditFolder(module, organizationId, category.id, "archive", { folder: category.folder, name: category.name }));
}

const directionOf = (form: FormData): "up" | "down" | null => {
  const d = form.get("direction");
  return d === "up" || d === "down" ? d : null;
};

async function moveCategory(s: OrgSessionContext, form: FormData, module: Module): Promise<FormState> {
  const organizationId = s.organization.id;
  const direction = directionOf(form);
  if (!direction) return { error: "invalid_input" };
  const category = await categoryRow(s, form, module);
  if ("error" in category) return { error: category.error };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("company_category_move", { p_org: organizationId, p_category: category.id, p_direction: direction });
  if (error) return { error: dbError(error, "category move") };
  if (data !== true) return {};
  return finish(`category ${category.id}`, () => auditFolder(module, organizationId, category.id, "reorder", { folder: category.folder, name: category.name, direction }));
}

async function moveFolder(s: OrgSessionContext, form: FormData, module: Module): Promise<FormState> {
  const organizationId = s.organization.id;
  const folder = folderOf(form, module);
  const direction = directionOf(form);
  if (!folder || !direction) return { error: "invalid_input" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("company_folder_move", { p_org: organizationId, p_folder: folder, p_direction: direction });
  if (error) return { error: dbError(error, "folder move") };
  if (data !== true) return {};
  return finish(`folder ${folder}`, () => auditFolder(module, organizationId, organizationId, "reorder", { folder, direction }));
}

// ── Search of the record a file is linked to ──

const LINK_MODULE = { driver: "drivers", truck: "trucks", trailer: "trailers", load: "loads" } as const;

/** Live records of one type for the link picker. Asks for the view right of that type; read-only, never audited. */
export async function searchFileLinks(type: CompanyFileLinkType, q: string): Promise<ComboOption[]> {
  const s = await assertModule(LINK_MODULE[type] ?? "loads", "view");
  if (!Object.hasOwn(LINK_MODULE, type)) throw new ActionError("invalid");
  const query = normalizePickerQuery(q);
  if (query.length < PICKER_MIN_CHARS) return [];
  const supabase = await createClient();
  const organizationId = s.organization.id;
  const like = likeContains(query);
  const failed = (error: DbError): never => {
    console.error("[company-files] link search failed:", error.code, error.message);
    throw new ActionError("search_failed");
  };
  if (type === "driver") {
    // Each word must be in the first or the last name ("Dana Whit").
    let read = supabase.from("drivers").select("id, first_name, last_name").eq("organization_id", organizationId).is("archived_at", null);
    for (const word of query.split(/\s+/).slice(0, 4)) {
      const value = quotePostgrest(likeContains(word));
      read = read.or(`first_name.ilike.${value},last_name.ilike.${value}`);
    }
    const { data, error } = await read.order("last_name").order("id").limit(PICKER_LIMIT);
    if (error) failed(error);
    return ((data ?? []) as { id: string; first_name: string; last_name: string }[]).map((d) => ({ value: d.id, label: `${d.first_name} ${d.last_name}` }));
  }
  if (type === "load") {
    const { data, error } = await supabase.from("loads").select("id, load_number").eq("organization_id", organizationId).is("archived_at", null).ilike("load_number", like).order("created_at", { ascending: false }).order("id").limit(PICKER_LIMIT);
    if (error) failed(error);
    return ((data ?? []) as { id: string; load_number: string }[]).map((l) => ({ value: l.id, label: l.load_number }));
  }
  const { data, error } =
    type === "truck"
      ? await supabase.from("trucks").select("id, unit_number").eq("organization_id", organizationId).is("archived_at", null).ilike("unit_number", like).order("unit_number").order("id").limit(PICKER_LIMIT)
      : await supabase.from("trailers").select("id, unit_number").eq("organization_id", organizationId).is("archived_at", null).ilike("unit_number", like).order("unit_number").order("id").limit(PICKER_LIMIT);
  if (error) failed(error);
  return ((data ?? []) as { id: string; unit_number: string }[]).map((t) => ({ value: t.id, label: t.unit_number }));
}

// ── The actions: one per module ──

export async function startSafetyUpload(form: FormData): Promise<StartUploadState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return startUpload(s, form, "safety");
}

export async function confirmSafetyUpload(form: FormData): Promise<FormState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return confirmUpload(s, form, "safety");
}

export async function updateSafetyFile(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return updateFile(s, form, "safety");
}

export async function moveSafetyFile(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return moveFile(s, form, "safety");
}

export async function archiveSafetyFile(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return archiveFile(s, form, "safety");
}

export async function saveSafetyCategory(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return saveCategory(s, form, "safety");
}

export async function archiveSafetyCategory(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return archiveCategory(s, form, "safety");
}

export async function moveSafetyCategory(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return moveCategory(s, form, "safety");
}

export async function moveSafetyFolder(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return moveFolder(s, form, "safety");
}

export async function startAccountingUpload(form: FormData): Promise<StartUploadState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return startUpload(s, form, "accounting");
}

export async function confirmAccountingUpload(form: FormData): Promise<FormState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return confirmUpload(s, form, "accounting");
}

export async function updateAccountingFile(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return updateFile(s, form, "accounting");
}

export async function moveAccountingFile(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return moveFile(s, form, "accounting");
}

export async function archiveAccountingFile(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return archiveFile(s, form, "accounting");
}

export async function saveAccountingCategory(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return saveCategory(s, form, "accounting");
}

export async function archiveAccountingCategory(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return archiveCategory(s, form, "accounting");
}

export async function moveAccountingCategory(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return moveCategory(s, form, "accounting");
}

export async function moveAccountingFolder(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return moveFolder(s, form, "accounting");
}
