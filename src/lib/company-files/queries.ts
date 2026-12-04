import "server-only";
import { searchOr } from "@/lib/grid/search";
import { readPage } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { CompanyFileCategory, CompanyFileLinkType, CompanyFileListRow, CompanyFolderKey } from "@/types/database";
import { COMPANY_FILES_PAGE_SIZE } from "./list";

// Reads of the Files section (migration 0048), as the user: the database hides
// the folders the person may not see. Every read is also bound to the active
// room and to the folders the page shows. A failed read throws: an empty list
// must never stand for an error.

const SEARCH_COLUMNS = ["name", "category_name", "link_label"] as const;

/** Files of one record shown on its card at most. */
export const RECORD_FILES_MAX = 100;

/** One page of live files, newest first, in `folders`. */
export async function listCompanyFiles(
  organizationId: string,
  folders: readonly CompanyFolderKey[],
  filter: { category: string | null; q: string; page: number },
): Promise<{ rows: CompanyFileListRow[]; total: number; page: number }> {
  if (folders.length === 0) return { rows: [], total: 0, page: 1 };
  const supabase = await createClient();
  const or = searchOr(filter.q, SEARCH_COLUMNS);
  const res = await readPage<CompanyFileListRow>(filter.page, COMPANY_FILES_PAGE_SIZE, (from, to) => {
    let read = supabase
      .from("company_file_list")
      .select("*", { count: "exact" })
      .eq("organization_id", organizationId)
      .in("folder_key", [...folders])
      .is("archived_at", null);
    if (filter.category !== null) read = read.eq("category_id", filter.category);
    if (or !== null) read = read.or(or);
    return read.order("created_at", { ascending: false }).order("id").range(from, to);
  });
  if (res.error) throw new Error(`company files read failed: ${res.error.message}`);
  return { rows: res.rows, total: res.total, page: res.page };
}

/** The live categories of `folders`, in the room's order. */
export async function listCompanyCategories(organizationId: string, folders: readonly CompanyFolderKey[]): Promise<CompanyFileCategory[]> {
  if (folders.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("company_file_categories")
    .select("*")
    .eq("organization_id", organizationId)
    .in("folder_key", [...folders])
    .is("archived_at", null)
    .order("position")
    .order("id");
  if (error) throw new Error(`company file categories read failed: ${error.message}`);
  return (data ?? []) as CompanyFileCategory[];
}

/** The room's own folder order; folders never moved have no row. */
export async function listCompanyFolderOrder(organizationId: string): Promise<{ folder_key: string; position: number }[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("company_folders").select("folder_key, position").eq("organization_id", organizationId).order("position").order("folder_key");
  if (error) throw new Error(`company folders read failed: ${error.message}`);
  return (data ?? []) as { folder_key: string; position: number }[];
}

/** The live files linked to one record, newest first, in the folders the caller may see. */
export async function listRecordCompanyFiles(
  organizationId: string,
  folders: readonly CompanyFolderKey[],
  link: { type: CompanyFileLinkType; id: string },
): Promise<CompanyFileListRow[]> {
  if (folders.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("company_file_list")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("link_type", link.type)
    .eq("link_id", link.id)
    .in("folder_key", [...folders])
    .is("archived_at", null)
    .order("created_at", { ascending: false })
    .order("id")
    .limit(RECORD_FILES_MAX);
  if (error) throw new Error(`record company files read failed: ${error.message}`);
  return (data ?? []) as CompanyFileListRow[];
}

/** Bytes the room's company files use; null when it cannot be read (the page then leaves the line out). */
export async function companyFilesUsage(organizationId: string): Promise<number | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("company_files_usage", { p_org: organizationId });
  if (error) {
    console.error("[company-files] usage read failed:", error.message);
    return null;
  }
  return typeof data === "number" ? data : null;
}
