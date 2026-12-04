// The address of the Files page. Pure.
import { sanitizeSearch } from "@/lib/grid/search";
import { isUuid } from "@/lib/shell/choices";
import type { CompanyFolderKey } from "@/types/database";
import { isFolderKey } from "./folders";

export type FilesView = { folder: CompanyFolderKey | null; category: string | null; q: string; page: number; order: boolean };

/** Anything unknown, or a folder outside `visible`, reads as not given. */
export function parseFilesView(sp: Record<string, string | string[] | undefined>, visible: readonly CompanyFolderKey[]): FilesView {
  const folder = isFolderKey(sp.folder) && visible.includes(sp.folder) ? sp.folder : null;
  const page = typeof sp.page === "string" && /^[1-9]\d{0,6}$/.test(sp.page) ? Number(sp.page) : 1;
  return {
    folder,
    category: folder !== null && isUuid(sp.category) ? sp.category.toLowerCase() : null,
    q: typeof sp.q === "string" ? sanitizeSearch(sp.q) : "",
    page,
    order: sp.order === "1",
  };
}

export function filesHref(v: FilesView): string {
  const q = new URLSearchParams();
  if (v.folder) q.set("folder", v.folder);
  if (v.category) q.set("category", v.category);
  if (v.q) q.set("q", v.q);
  if (v.page > 1) q.set("page", String(v.page));
  if (v.order) q.set("order", "1");
  const s = q.toString();
  return s ? `/files?${s}` : "/files";
}
