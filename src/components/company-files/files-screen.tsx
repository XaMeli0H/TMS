import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { folderLabel, folderModule } from "@/lib/company-files/folders";
import { COMPANY_FILES_PAGE_SIZE } from "@/lib/company-files/list";
import { filesHref, type FilesView } from "@/lib/company-files/url";
import { formatFileSize } from "@/lib/documents/upload-plan";
import type { CompanyFileCategory, CompanyFileLinkType, CompanyFileListRow, CompanyFolderKey } from "@/types/database";
import { CompanyFileRow } from "./file-row";
import { CompanyFileTools, CompanyFileUpload, type CategoryChoice } from "./file-forms";
import { CategoryAdd, CategoryTools, OrderButtons } from "./folder-forms";

const PAGER_LINK = "inline-flex items-center gap-1 rounded-small px-1 text-text2 hover:text-text max-md:min-h-11";
const PAGER_OFF = "inline-flex items-center gap-1 px-1 opacity-50 max-md:min-h-11";
const ITEM = "block min-w-0 flex-1 break-words rounded-small px-2 py-1 text-text2 hover:bg-hover hover:text-text max-md:min-h-11 max-md:py-2.5";

export type FilesScreenProps = {
  view: FilesView;
  /** The folders this person sees, in the room's order, and the ones they may change. */
  folders: readonly CompanyFolderKey[];
  editable: readonly CompanyFolderKey[];
  categories: readonly CompanyFileCategory[];
  files: { rows: CompanyFileListRow[]; total: number; page: number };
  usageBytes: number | null;
  linkTypes: readonly CompanyFileLinkType[];
  today: string;
  tz: string;
};

/** The Files section: folders and categories on the left, the chosen folder's files (or every visible file) on the right. */
export function FilesScreen(p: FilesScreenProps) {
  const { view, folders, editable, categories, files } = p;
  const choices: CategoryChoice[] = categories.map((c) => ({ id: c.id, name: c.name, folder: c.folder_key }));
  const canEdit = view.folder !== null && editable.includes(view.folder);
  const current = categories.find((c) => c.id === view.category) ?? null;
  const pageCount = Math.max(1, Math.ceil(files.total / COMPANY_FILES_PAGE_SIZE));
  const editableOrdered = folders.filter((k) => editable.includes(k));
  const at = (page: number) => filesHref({ ...view, page });

  return (
    <div className="flex min-h-0 flex-1 max-md:flex-col max-md:overflow-y-auto">
      <nav aria-label="Folders" className="flex w-[260px] flex-none flex-col gap-0.5 overflow-y-auto border-r border-line p-3 max-md:w-auto max-md:overflow-visible max-md:border-r-0 max-md:border-b">
        {/* Wrapped in a row like every folder: ITEM's flex-1 is meant to fill the row's width, and
            as a direct child of this column it would stretch the link over the whole height. */}
        <div className="flex items-center">
          <Link href={filesHref({ ...view, folder: null, category: null, page: 1 })} aria-current={view.folder === null ? "page" : undefined} className={cx(ITEM, view.folder === null && "bg-hover font-semibold text-text")}>
            All files
          </Link>
        </div>
        {folders.map((key) => {
          const group = folders.filter((k) => folderModule(k) === folderModule(key));
          const cats = categories.filter((c) => c.folder_key === key);
          const ordering = view.order && editable.includes(key);
          return (
            <div key={key}>
              <div className="flex items-center">
                <Link href={filesHref({ ...view, folder: key, category: null, page: 1 })} aria-current={view.folder === key && !current ? "page" : undefined} className={cx(ITEM, view.folder === key && !current && "bg-hover font-semibold text-text")}>
                  {folderLabel(key)}
                </Link>
                {ordering ? <OrderButtons folder={key} first={group[0] === key} last={group.at(-1) === key} /> : null}
              </div>
              {view.folder === key || ordering
                ? cats.map((c, i) => (
                    <div key={c.id} className="flex items-center pl-3">
                      <Link href={filesHref({ ...view, folder: key, category: c.id, page: 1 })} aria-current={current?.id === c.id ? "page" : undefined} className={cx(ITEM, current?.id === c.id && "bg-hover font-semibold text-text")}>
                        {c.name}
                      </Link>
                      {ordering ? <OrderButtons folder={key} category={{ id: c.id, name: c.name }} first={i === 0} last={i === cats.length - 1} /> : null}
                    </div>
                  ))
                : null}
              {view.folder === key && editable.includes(key) && !view.order ? (
                <div className="px-3 py-1">
                  <CategoryAdd key={key} folder={key} />
                </div>
              ) : null}
            </div>
          );
        })}
        {editable.length > 0 ? (
          <Link href={filesHref({ ...view, order: !view.order })} className={buttonClass("secondary", "sm", "mt-2 self-start")}>
            {view.order ? "Done" : "Edit order"}
          </Link>
        ) : null}
        {p.usageBytes !== null ? <p className="num m-0 mt-2 px-2 text-secondary text-muted">Space used: {p.usageBytes === 0 ? "0 KB" : formatFileSize(p.usageBytes)}</p> : null}
      </nav>

      <section aria-label={current?.name ?? (view.folder ? folderLabel(view.folder) : "All files")} className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-[18px] py-2.5 max-md:px-4">
          <h2 className="m-0 min-w-0 flex-1 break-words text-sm font-semibold">
            {view.folder ? folderLabel(view.folder) : "All files"}
            {current ? ` · ${current.name}` : ""}
          </h2>
          <form action="/files" role="search" className="flex gap-1.5 max-md:basis-full">
            {view.folder ? <input type="hidden" name="folder" value={view.folder} /> : null}
            {view.category ? <input type="hidden" name="category" value={view.category} /> : null}
            <Input key={view.q} name="q" type="search" defaultValue={view.q} maxLength={60} aria-label="Search files" placeholder="Name, category or linked record" />
            <button type="submit" className={buttonClass("secondary", "sm")}>
              Search
            </button>
          </form>
          {current && canEdit ? <CategoryTools key={`${current.id}:${current.updated_at}`} category={current} /> : null}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto max-md:overflow-visible">
          {files.total === 0 ? (
            view.q ? (
              <EmptyState title="No files found" body="Try another name, category or linked record." />
            ) : (
              <EmptyState title="No files yet" body={canEdit ? "Upload the first file below." : undefined} />
            )
          ) : (
            <ul className="m-0 flex list-none flex-col p-0">
              {files.rows.map((f) => (
                <li key={f.id} className="border-b border-line px-[18px] py-3 max-md:px-4">
                  <CompanyFileRow
                    file={f}
                    today={p.today}
                    tz={p.tz}
                    showFolder={view.folder === null}
                    tools={editable.includes(f.folder_key) ? <CompanyFileTools key={`${f.id}:${f.updated_at}`} file={f} folders={editableOrdered} categories={choices} linkTypes={p.linkTypes} /> : null}
                  />
                </li>
              ))}
            </ul>
          )}
          {canEdit && view.folder ? <CompanyFileUpload key={`${view.folder}:${view.category ?? ""}`} folder={view.folder} category={view.category} categories={choices} /> : null}
        </div>
        <div className="num flex items-center gap-5 border-t border-line px-[18px] py-2 text-muted max-md:px-4">
          <span>{files.total === 1 ? "1 file" : `${files.total} files`}</span>
          {pageCount > 1 ? (
            <nav aria-label="Pages" className="ml-auto flex items-center gap-3">
              <span>
                Page {files.page} of {pageCount}
              </span>
              {files.page > 1 ? (
                <Link href={at(files.page - 1)} rel="prev" className={PAGER_LINK}>
                  <Icon name="chevron-left" />
                  Previous
                </Link>
              ) : (
                <span aria-disabled="true" className={PAGER_OFF}>
                  <Icon name="chevron-left" />
                  Previous
                </span>
              )}
              {files.page < pageCount ? (
                <Link href={at(files.page + 1)} rel="next" className={PAGER_LINK}>
                  Next
                  <Icon name="chevron-right" />
                </Link>
              ) : (
                <span aria-disabled="true" className={PAGER_OFF}>
                  Next
                  <Icon name="chevron-right" />
                </span>
              )}
            </nav>
          ) : null}
        </div>
      </section>
    </div>
  );
}
