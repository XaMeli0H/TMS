import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomScope } from "@/components/shell/room-scope";
import type { CompanyFileCategory, CompanyFileListRow } from "@/types/database";

vi.mock("@/lib/actions/company-files", () => {
  const m: Record<string, unknown> = { searchFileLinks: vi.fn(async () => []) };
  for (const g of ["Safety", "Accounting"]) {
    for (const n of ["start_Upload", "confirm_Upload", "update_File", "move_File", "archive_File", "save_Category", "archive_Category", "move_Category", "move_Folder"]) {
      m[n.replace("_", g)] = vi.fn(async () => ({}));
    }
  }
  return m;
});
vi.mock("@/components/loads/upload-put", () => ({ putFile: vi.fn(async () => true) }));

import { putFile } from "@/components/loads/upload-put";
import * as actions from "@/lib/actions/company-files";
import { FilesScreen, type FilesScreenProps } from "./files-screen";

const ROOM = "99999999-9999-4999-8999-999999999999";
const CAT = "55555555-5555-4555-8555-555555555555";
const FILE = "66666666-6666-4666-8666-666666666666";
const file = (over: Partial<CompanyFileListRow> = {}): CompanyFileListRow => ({
  id: FILE,
  organization_id: ROOM,
  folder_key: "ifta",
  category_id: CAT,
  category_name: "Quarterly returns",
  name: "ifta-q3.pdf",
  note: "Filed online",
  document_date: "2026-10-31",
  expires_on: "2026-12-02",
  link_type: "truck",
  link_id: "77777777-7777-4777-8777-777777777777",
  link_label: "T-101",
  file_path: `${ROOM}/${FILE}.pdf`,
  size_bytes: 1_468_006,
  mime: "application/pdf",
  uploaded_by: "u1",
  uploaded_by_name: "Dana Whitfield",
  archived_at: null,
  created_at: "2026-11-14T21:54:00Z",
  updated_at: "2026-11-14T21:54:00.123Z",
  ...over,
});
const category = { id: CAT, organization_id: ROOM, folder_key: "ifta", name: "Quarterly returns", position: 0, archived_at: null, created_at: "x", updated_at: "v1" } as CompanyFileCategory;

function show(over: Partial<FilesScreenProps> = {}) {
  const p: FilesScreenProps = {
    view: { folder: "ifta", category: null, q: "", page: 1, order: false },
    folders: ["hours_of_service", "ifta", "accounting"],
    editable: ["hours_of_service", "ifta", "accounting"],
    categories: [category],
    files: { rows: [file()], total: 1, page: 1 },
    usageBytes: 1_468_006,
    linkTypes: ["truck", "load"],
    today: "2026-12-03",
    tz: "America/Chicago",
    ...over,
  };
  return render(
    <RoomScope roomId={ROOM}>
      <FilesScreen {...p} />
    </RoomScope>,
  );
}

const sent = (fn: unknown) => Object.fromEntries((vi.mocked(fn as (p: unknown, f: FormData) => unknown).mock.lastCall as [unknown, FormData])[1].entries());

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("the list", () => {
  it("shows the file's place, dates, link, uploader, size and View", () => {
    show();
    const list = screen.getByRole("region", { name: "IFTA" });
    for (const t of ["ifta-q3.pdf", "Expired", "Quarterly returns", "Filed online"]) expect(within(list).getAllByText(t).length).toBeGreaterThan(0);
    expect(within(list).getByText("Document date Oct 31, 2026 · Expired Dec 2, 2026")).toBeTruthy();
    expect(within(list).getByRole("link", { name: "Truck T-101" }).getAttribute("href")).toBe("/trucks?id=77777777-7777-4777-8777-777777777777");
    expect(within(list).getByRole("link", { name: "View ifta-q3.pdf" }).getAttribute("href")).toBe(`/files/company/${FILE}`);
    expect(screen.getByText(/^Space used: 1\.4 MB$/)).toBeTruthy();
  });
  it("marks a file that expires within 30 days, and says nothing for a later one", () => {
    show({ files: { rows: [file({ expires_on: "2027-01-02" })], total: 1, page: 1 } });
    expect(screen.getByText("Expires soon")).toBeTruthy();
    cleanup();
    show({ files: { rows: [file({ expires_on: "2027-01-03" })], total: 1, page: 1 } });
    expect(screen.queryByText("Expires soon")).toBeNull();
  });
  it("names no linked record the person may not view", () => {
    show({ files: { rows: [file({ link_type: null, link_id: null, link_label: null })], total: 1, page: 1 } });
    expect(screen.queryByRole("link", { name: /Truck/ })).toBeNull();
  });
  it("offers nothing to change to a viewer", () => {
    show({ editable: [] });
    for (const n of [/^Edit/, /^Move/, /^Remove/, /^Upload/, /category/i]) expect(screen.queryByRole("button", { name: n })).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit order" })).toBeNull();
  });
  it("pages keep the folder and the search", () => {
    show({ view: { folder: "ifta", category: null, q: "ifta", page: 2, order: false }, files: { rows: [file()], total: 120, page: 2 } });
    expect(screen.getByText("Page 2 of 3")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Next/ }).getAttribute("href")).toBe("/files?folder=ifta&q=ifta&page=3");
  });
  it("tells an empty folder from an empty search", () => {
    const none = { rows: [], total: 0, page: 1 };
    show({ files: none });
    expect(screen.getByText("No files yet")).toBeTruthy();
    cleanup();
    show({ files: none, view: { folder: null, category: null, q: "zzz", page: 1, order: false } });
    expect(screen.getByText("No files found")).toBeTruthy();
  });
});

describe("upload", () => {
  async function upload() {
    const form = screen.getByRole("form", { name: "Upload a file" });
    const input = form.querySelector("input[type=file]") as HTMLInputElement;
    Object.defineProperty(input, "files", { value: [new File(["x"], "a.pdf", { type: "application/pdf" })], configurable: true });
    await act(async () => fireEvent.submit(form));
  }
  it("signs, sends and confirms with the folder's own actions", async () => {
    vi.mocked(actions.startSafetyUpload).mockResolvedValue({ ticket: { signedUrl: "https://x/u", path: "p.pdf", contentType: "application/pdf" } } as never);
    show();
    await upload();
    await waitFor(() => expect(screen.getByText("Uploaded a.pdf")).toBeTruthy());
    const form = vi.mocked(actions.confirmSafetyUpload).mock.lastCall![0] as FormData;
    expect(Object.fromEntries(form.entries())).toMatchObject({ folder: "ifta", name: "a.pdf", size: "1", path: "p.pdf", room_id: ROOM });
    expect(putFile).toHaveBeenCalledOnce();
    expect(actions.startAccountingUpload).not.toHaveBeenCalled();
  });
  it("keeps the note when the server refuses the file", async () => {
    vi.mocked(actions.startSafetyUpload).mockResolvedValue({ fieldErrors: { file: "invalid_file_type" } } as never);
    show();
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "keep me" } });
    await upload();
    expect((screen.getByLabelText("Note") as HTMLTextAreaElement).value).toBe("keep me");
    expect(putFile).not.toHaveBeenCalled();
  });
});

describe("a file's tools", () => {
  it("Edit posts the details and the file's version", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Edit ifta-q3.pdf" }));
    const form = screen.getByRole("form", { name: "Edit ifta-q3.pdf" });
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "new.pdf" } });
    await act(async () => fireEvent.submit(form));
    expect(sent(actions.updateSafetyFile)).toMatchObject({ id: FILE, updated_at: "2026-11-14T21:54:00.123Z", name: "new.pdf", link_type: "truck", link_id: "77777777-7777-4777-8777-777777777777", expires_on: "2026-12-02", note: "Filed online" });
  });
  it("clearing the link type drops the linked record", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Edit ifta-q3.pdf" }));
    const form = screen.getByRole("form", { name: "Edit ifta-q3.pdf" });
    fireEvent.change(within(form).getByLabelText("Linked to"), { target: { value: "" } });
    await act(async () => fireEvent.submit(form));
    const body = sent(actions.updateSafetyFile);
    expect(body.link_type).toBe("");
    expect(body.link_id ?? "").toBe("");
  });
  it("a move to the other group asks first", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Move ifta-q3.pdf" }));
    const form = screen.getByRole("form", { name: "Move ifta-q3.pdf" });
    expect(within(form).queryByRole("checkbox")).toBeNull();
    fireEvent.change(within(form).getByLabelText("Folder"), { target: { value: "accounting" } });
    fireEvent.click(within(form).getByRole("checkbox"));
    await act(async () => fireEvent.submit(form));
    expect(sent(actions.moveSafetyFile)).toMatchObject({ folder: "accounting", category: "", confirm: "1" });
  });
  it("Remove asks, then archives", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Remove ifta-q3.pdf" }));
    await act(async () => fireEvent.submit(screen.getByRole("form", { name: "Remove ifta-q3.pdf" })));
    expect(sent(actions.archiveSafetyFile)).toMatchObject({ id: FILE, room_id: ROOM });
  });
});

describe("folders and categories", () => {
  it("adds a category to the open folder", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Add a category to IFTA" }));
    fireEvent.change(screen.getByLabelText("Category name"), { target: { value: "Permits" } });
    await act(async () => fireEvent.submit(screen.getByRole("form", { name: "Add a category" })));
    expect(sent(actions.saveSafetyCategory)).toMatchObject({ folder: "ifta", name: "Permits" });
  });
  it("keeps the form open with the name when it is refused", async () => {
    vi.mocked(actions.saveSafetyCategory).mockResolvedValue({ fieldErrors: { name: "name_taken" }, values: { name: "Permits" } });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Add a category to IFTA" }));
    await act(async () => fireEvent.submit(screen.getByRole("form", { name: "Add a category" })));
    expect((screen.getByLabelText("Category name") as HTMLInputElement).value).toBe("Permits");
  });
  it("order mode moves a folder within its own group only", () => {
    show({ view: { folder: null, category: null, q: "", page: 1, order: true } });
    const off = (n: string) => (screen.getByRole("button", { name: n }) as HTMLButtonElement).disabled;
    expect([off("Move Hours of service up"), off("Move IFTA up"), off("Move IFTA down"), off("Move Accounting up"), off("Move Accounting down")]).toEqual([true, false, true, true, true]);
    expect(screen.getByRole("link", { name: "Done" }).getAttribute("href")).toBe("/files");
  });
  it("an arrow sends its direction", async () => {
    show({ view: { folder: null, category: null, q: "", page: 1, order: true } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Move IFTA up" })));
    await waitFor(() => expect(sent(actions.moveSafetyFolder)).toMatchObject({ folder: "ifta", direction: "up" }));
  });
});
