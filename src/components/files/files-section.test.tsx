import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ActionError } from "@/lib/actions/action-error";
import { RoomScope } from "@/components/shell/room-scope";
import type { RoomFileListRow } from "@/types/database";

vi.mock("@/lib/actions/room-files", () => {
  const m: Record<string, unknown> = {};
  for (const n of ["Truck", "Trailer", "Accident", "Company"]) {
    m[`start${n}FileUpload`] = vi.fn();
    m[`confirm${n}FileUpload`] = vi.fn();
    m[`archive${n}File`] = vi.fn(async () => ({}));
  }
  return m;
});
vi.mock("@/components/loads/upload-put", () => ({ putFile: vi.fn(async () => true) }));
const listRoomFiles = vi.fn<(org: string, owner: unknown) => Promise<RoomFileListRow[]>>();
vi.mock("@/lib/documents/room-file-queries", () => ({ listRoomFiles: (o: string, w: unknown) => listRoomFiles(o, w) }));

import * as actions from "@/lib/actions/room-files";
import { FilesSection } from "./files-section";

const ROOM = "99999999-9999-4999-8999-999999999999";
const OWNER = "11111111-1111-4111-8111-111111111111";
const row = (over: Partial<RoomFileListRow> = {}): RoomFileListRow => ({
  id: "66666666-6666-4666-8666-666666666666",
  organization_id: ROOM,
  owner_type: "truck",
  truck_id: OWNER,
  trailer_id: null,
  accident_id: null,
  kind: "registration",
  file_path: `${ROOM}/truck/${OWNER}/x.pdf`,
  original_name: "reg-2026.pdf",
  size_bytes: 1_468_006,
  mime: "application/pdf",
  uploaded_by: "u1",
  archived_at: null,
  created_at: "2026-11-14T21:54:00Z",
  updated_at: "2026-11-14T21:54:00.123Z",
  uploaded_by_name: "Dana Whitfield",
  ...over,
});

async function show(p: { files?: RoomFileListRow[]; canEdit?: boolean; type?: "truck" | "trailer" | "accident" | "company" } = {}) {
  listRoomFiles.mockResolvedValue(p.files ?? [row()]);
  const ui = await FilesSection({ organizationId: ROOM, owner: { type: p.type ?? "truck", id: OWNER }, canEdit: p.canEdit ?? true, tz: "America/Chicago", returnTo: "/trucks?id=x" });
  return render(<RoomScope roomId={ROOM}>{ui}</RoomScope>);
}

/** Chooses a file in the form's file input, as a person does with the picker. */
function choose(container: HTMLElement, name: string) {
  const input = container.querySelector("input[type=file]") as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [new File(["x"], name, { type: "application/pdf" })], configurable: true });
  fireEvent.change(input);
}

/** A promise the test settles itself. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

afterEach(cleanup);

describe("FilesSection", () => {
  beforeEach(() => {
    vi.mocked(actions.startTruckFileUpload).mockReset();
  });
  it("lists rows in the given order with kind, name, byline, size and a View link", async () => {
    await show({ files: [row({ id: "a", original_name: "new.pdf", kind: "insurance" }), row({ id: "b", original_name: "old.pdf" })] });
    const items = screen.getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual([expect.stringContaining("Insurance · new.pdf"), expect.stringContaining("Registration · old.pdf")]);
    expect(items[1].textContent).toContain("Dana Whitfield · Sat 11/14 3:54 PM · 1.4 MB");
    const view = within(items[0]).getByRole("link", { name: "View new.pdf" });
    expect(view.getAttribute("href")).toBe("/files/a");
    expect(view.getAttribute("target")).toBe("_blank");
    expect(listRoomFiles).toHaveBeenCalledWith(ROOM, { type: "truck", id: OWNER });
  });

  it("without edit rights: no Upload, no Remove", async () => {
    await show({ canEdit: false });
    expect(screen.getByRole("link", { name: "View reg-2026.pdf" })).toBeTruthy();
    for (const name of [/^Upload/, /^Remove/]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("names the file in each row's controls, so a screen reader tells the rows apart", async () => {
    await show({ files: [row({ id: "a", original_name: "new.pdf" }), row({ id: "b", original_name: "old.pdf" })] });
    const [first, second] = screen.getAllByRole("listitem");
    expect(within(first).getByRole("link", { name: "View new.pdf" }).textContent).toBe("View");
    expect(within(first).getByRole("button", { name: "Remove new.pdf" }).textContent).toBe("Remove");
    expect(within(second).getByRole("link", { name: "View old.pdf" })).toBeTruthy();
    expect(within(second).getByRole("button", { name: "Remove old.pdf" })).toBeTruthy();
  });

  it("says so when there are no files", async () => {
    await show({ files: [], canEdit: false });
    expect(screen.getByText("No files yet")).toBeTruthy();
  });

  it("the upload form offers only the owner's kinds", async () => {
    await show({ type: "company", files: [] });
    const opts = within(screen.getByLabelText("Kind")).getAllByRole("option").map((o) => o.textContent);
    expect(opts).toEqual(["Choose a kind", "Insurance certificate", "Operating authority", "W-9", "IFTA license", "Other"]);
    cleanup();
    await show({ type: "accident", files: [] });
    expect(within(screen.getByLabelText("Kind")).getAllByRole("option").map((o) => o.textContent)).toContain("Police report");
  });

  it("uploads through the owner's start and confirm actions", async () => {
    vi.mocked(actions.startTruckFileUpload).mockResolvedValue({ ticket: { path: `${ROOM}/truck/${OWNER}/f.pdf`, signedUrl: "http://s/x", contentType: "application/pdf" } });
    vi.mocked(actions.confirmTruckFileUpload).mockResolvedValue({});
    const { container } = await show({ files: [] });
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "insurance" } });
    const input = container.querySelector("input[type=file]") as HTMLInputElement;
    const file = new File(["x"], "ins.pdf", { type: "application/pdf" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Upload" })));
    await waitFor(() => expect(actions.confirmTruckFileUpload).toHaveBeenCalled());
    const start = Object.fromEntries(vi.mocked(actions.startTruckFileUpload).mock.calls[0][0]);
    expect(start).toMatchObject({ owner_id: OWNER, kind: "insurance", name: "ins.pdf", size: "1", room_id: ROOM });
    const confirm = Object.fromEntries(vi.mocked(actions.confirmTruckFileUpload).mock.calls[0][0]);
    expect(confirm.path).toBe(`${ROOM}/truck/${OWNER}/f.pdf`);
  });

  it.each([
    ["a returned refusal", () => vi.mocked(actions.startTruckFileUpload).mockResolvedValue({ error: "room_changed" })],
    ["a thrown guard refusal", () => vi.mocked(actions.startTruckFileUpload).mockImplementation(async () => { throw new ActionError("forbidden"); })],
  ])("%s keeps the chosen kind selected, and the file chosen again posts with it", async (_n, arrange) => {
    arrange();
    const { container } = await show({ files: [] });
    choose(container, "ins.pdf");
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "insurance" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Upload" })));
    await waitFor(() => expect(actions.startTruckFileUpload).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((screen.getByLabelText("Kind") as HTMLSelectElement).value).toBe("insurance"));
    // A browser clears the file input when the form resets: the person chooses the file again.
    choose(container, "ins-again.pdf");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Upload" })));
    await waitFor(() => expect(actions.startTruckFileUpload).toHaveBeenCalledTimes(2));
    const second = vi.mocked(actions.startTruckFileUpload).mock.calls[1][0];
    expect([second.get("kind"), second.get("name")]).toEqual(["insurance", "ins-again.pdf"]);
  });

  it("after an upload the kind stays chosen for the next file", async () => {
    vi.mocked(actions.startTruckFileUpload).mockResolvedValue({ ticket: { path: `${ROOM}/truck/${OWNER}/f.pdf`, signedUrl: "http://s/x", contentType: "application/pdf" } });
    vi.mocked(actions.confirmTruckFileUpload).mockResolvedValue({});
    const { container } = await show({ files: [] });
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "insurance" } });
    choose(container, "ins-1.pdf");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Upload" })));
    expect(await screen.findByText("Uploaded ins-1.pdf")).toBeTruthy();
    expect((screen.getByLabelText("Kind") as HTMLSelectElement).value).toBe("insurance");
    choose(container, "ins-2.pdf");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Upload" })));
    await waitFor(() => expect(actions.startTruckFileUpload).toHaveBeenCalledTimes(2));
    const second = vi.mocked(actions.startTruckFileUpload).mock.calls[1][0];
    expect([second.get("kind"), second.get("name")]).toEqual(["insurance", "ins-2.pdf"]);
  });

  it("the kind is required by the browser: Upload without one posts nothing", async () => {
    vi.mocked(actions.startTruckFileUpload).mockResolvedValue({ fieldErrors: { kind: "required" } });
    const { container } = await show({ files: [] });
    choose(container, "ins.pdf");
    const kind = screen.getByLabelText("Kind") as HTMLSelectElement;
    expect(kind.required).toBe(true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Upload" })));
    expect(kind.validity.valueMissing).toBe(true);
    expect(actions.startTruckFileUpload).not.toHaveBeenCalled();
  });

  it("says Uploading while the upload runs", async () => {
    const started = deferred<Awaited<ReturnType<typeof actions.startTruckFileUpload>>>();
    vi.mocked(actions.startTruckFileUpload).mockReturnValue(started.promise);
    const { container } = await show({ files: [] });
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "insurance" } });
    choose(container, "ins.pdf");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Upload" })));
    expect(await screen.findByRole("status", { name: "Uploading" })).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Saving" })).toBeNull();
    await act(async () => started.resolve({ error: "room_changed" }));
  });

  it("Remove asks first, then calls the owner's archive action", async () => {
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Remove reg-2026.pdf" }));
    expect(screen.getByText("Remove this file?")).toBeTruthy();
    await act(async () => fireEvent.click(within(screen.getByRole("form", { name: "Remove reg-2026.pdf" })).getByRole("button", { name: "Remove" })));
    await waitFor(() => expect(actions.archiveTruckFile).toHaveBeenCalled());
    const sent = Object.fromEntries(vi.mocked(actions.archiveTruckFile).mock.calls[0][1]);
    expect(sent).toMatchObject({ id: "66666666-6666-4666-8666-666666666666", updated_at: "2026-11-14T21:54:00.123Z", room_id: ROOM });
  });

  it("says Removing while the removal runs", async () => {
    const removed = deferred<Awaited<ReturnType<typeof actions.archiveTruckFile>>>();
    vi.mocked(actions.archiveTruckFile).mockReturnValueOnce(removed.promise);
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Remove reg-2026.pdf" }));
    await act(async () => fireEvent.click(within(screen.getByRole("form", { name: "Remove reg-2026.pdf" })).getByRole("button", { name: "Remove" })));
    expect(await screen.findByRole("status", { name: "Removing" })).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Saving" })).toBeNull();
    await act(async () => removed.resolve({}));
  });
});
