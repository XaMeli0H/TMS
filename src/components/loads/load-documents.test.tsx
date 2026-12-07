import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import { ActionError } from "@/lib/actions/action-error";
import type { BillingStatus, LoadDocumentView, LoadStatus, LoadUploadLink } from "@/types/database";

vi.mock("@/lib/actions/documents", () => ({
  startDocumentUpload: vi.fn(),
  confirmDocumentUpload: vi.fn(),
  reviewDocument: vi.fn(async () => ({})),
  archiveDocument: vi.fn(async () => ({})),
  setDocumentExpiry: vi.fn(async () => ({})),
}));
let progressSteps: number[] = [];
let putOk = true;
const putCalls: { url: string; type: string; name: string }[] = [];
vi.mock("@/lib/actions/upload-links", () => ({
  issueUploadLink: vi.fn(async () => ({})),
  revokeUploadLink: vi.fn(async () => ({})),
}));
vi.mock("./upload-put", () => ({
  putFile: vi.fn(async (url: string, file: File, type: string, onProgress: (p: number) => void) => {
    putCalls.push({ url, type, name: file.name });
    for (const p of progressSteps) onProgress(p);
    return putOk;
  }),
}));

import { archiveDocument, confirmDocumentUpload, reviewDocument, setDocumentExpiry, startDocumentUpload } from "@/lib/actions/documents";
import { issueUploadLink, revokeUploadLink } from "@/lib/actions/upload-links";
import { LoadDocuments } from "./load-documents";

const ROOM = "99999999-9999-4999-8999-999999999999";
const LOAD = "11111111-1111-4111-8111-111111111111";
const TZ = "America/Chicago";

const doc = (over: Partial<LoadDocumentView> = {}): LoadDocumentView => ({
  id: "66666666-6666-4666-8666-666666666666",
  organization_id: ROOM,
  load_id: LOAD,
  kind: "pod",
  file_path: `${ROOM}/${LOAD}/77777777-7777-4777-8777-777777777777.pdf`,
  original_name: "pod-signed.pdf",
  size_bytes: 1_468_006,
  mime: "application/pdf",
  source: "office",
  upload_link_id: null,
  review_status: "pending",
  review_note: null,
  reviewed_by: null,
  reviewed_at: null,
  uploaded_by: "u1",
  expires_on: null,
  archived_at: null,
  created_at: "2026-11-14T21:54:00Z",
  updated_at: "2026-11-14T21:54:00.123Z",
  uploaded_by_name: "Dana Whitfield",
  reviewed_by_name: null,
  load_archived_at: null,
  ...over,
});

function show(p: { documents?: LoadDocumentView[]; status?: LoadStatus; billing?: BillingStatus; edit?: boolean; review?: boolean; link?: LoadUploadLink | null } = {}) {
  return render(
    <RoomScope roomId={ROOM}>
      <LoadDocuments
        load={{ id: LOAD, status: p.status ?? "delivered", billing_status: p.billing ?? "not_ready", archived_at: null }}
        documents={p.documents ?? [doc()]}
        uploadLink={p.link ?? null}
        can={{ edit: p.edit ?? true, review: p.review ?? true }}
        tz={TZ}
        returnTo={`/loads?id=${LOAD}`}
      />
    </RoomScope>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
  progressSteps = [];
  putOk = true;
  putCalls.length = 0;
  vi.mocked(startDocumentUpload).mockReset().mockResolvedValue({ ticket: { path: `${ROOM}/${LOAD}/f.pdf`, signedUrl: "http://storage.test/sign?token=t", contentType: "application/pdf" } });
  vi.mocked(confirmDocumentUpload).mockReset().mockResolvedValue({});
  vi.mocked(reviewDocument).mockReset().mockResolvedValue({});
  vi.mocked(archiveDocument).mockReset().mockResolvedValue({});
  vi.mocked(setDocumentExpiry).mockReset().mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("LoadDocuments: the list", () => {
  it("shows kind, name, source, who and when, size and the review status, with View opening a new tab", () => {
    show();
    const item = screen.getByRole("listitem");
    expect(item.textContent).toContain("POD · pod-signed.pdf");
    expect(item.textContent).toContain("Office · Dana Whitfield · Sat 11/14 3:54 PM · 1.4 MB");
    expect(item.textContent).toContain("Pending");
    const view = within(item).getByRole("link", { name: "View" });
    expect(view.getAttribute("href")).toBe("/loads/documents/66666666-6666-4666-8666-666666666666/file");
    expect(view.getAttribute("target")).toBe("_blank");
    expect(view.getAttribute("rel")).toContain("noopener");
  });

  it("a driver link upload names no person; a rejection shows its reason", () => {
    show({ documents: [doc({ source: "driver_link", uploaded_by: null, uploaded_by_name: null, upload_link_id: "l1", review_status: "rejected", review_note: "Unsigned", kind: "bol" })] });
    const item = screen.getByRole("listitem");
    expect(item.textContent).toContain("Driver link · Sat 11/14 3:54 PM");
    expect(item.textContent).not.toContain("Former member");
    expect(item.textContent).toContain("Rejected");
    expect(item.textContent).toContain("Reason: Unsigned");
  });

  it("says when there are no documents", () => {
    show({ documents: [], status: "booked" });
    expect(screen.getByText("No documents yet.")).toBeTruthy();
  });

  it("a delivered load without an accepted POD says so; with one, or not delivered, it does not", () => {
    show();
    expect(screen.getByText("No accepted POD yet")).toBeTruthy();
    cleanup();
    show({ documents: [doc({ review_status: "accepted", reviewed_at: "2026-11-15T00:00:00Z" })] });
    expect(screen.queryByText("No accepted POD yet")).toBeNull();
    cleanup();
    show({ status: "assigned" });
    expect(screen.queryByText("No accepted POD yet")).toBeNull();
  });
});

describe("LoadDocuments: actions by rights", () => {
  it("a viewer sees View only: no Accept, Reject, Remove or Upload", () => {
    show({ edit: false, review: false });
    expect(screen.getByRole("link", { name: "View" })).toBeTruthy();
    for (const name of ["Accept", "Reject", "Remove", "Upload"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("a loads editor without accounting gets Remove and Upload; accounting without loads edit gets Accept and Reject", () => {
    show({ review: false });
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload" })).toBeTruthy();
    cleanup();
    show({ edit: false });
    expect(screen.getByRole("button", { name: "Accept" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
  });

  it("on a billed load an accepted document offers no review change and no Remove", () => {
    show({ billing: "billed", documents: [doc({ review_status: "accepted", reviewed_at: "2026-11-15T00:00:00Z" })] });
    for (const name of ["Accept", "Reject", "Remove"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("Accept posts the document, its version, the decision and the room", async () => {
    show();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Accept" })));
    const form = vi.mocked(reviewDocument).mock.calls[0][1];
    expect(Object.fromEntries(form)).toMatchObject({ id: doc().id, updated_at: doc().updated_at, decision: "accepted", room_id: ROOM, returnTo: `/loads?id=${LOAD}` });
  });

  it("Reject opens a reason form; the action's field error shows under the reason", async () => {
    vi.mocked(reviewDocument).mockResolvedValue({ fieldErrors: { note: "reason_required" }, values: { note: "" } });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    const form = screen.getByRole("form", { name: "Reject pod-signed.pdf" });
    await act(async () => fireEvent.click(within(form).getByRole("button", { name: "Reject" })));
    expect(Object.fromEntries(vi.mocked(reviewDocument).mock.calls[0][1])).toMatchObject({ decision: "rejected", note: "" });
    expect(screen.getByText("Add a reason.")).toBeTruthy();
  });

  it("Remove asks first, then posts; a refusal is shown in the form", async () => {
    vi.mocked(archiveDocument).mockResolvedValue({ error: "billing_started" });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    const form = screen.getByRole("form", { name: "Remove pod-signed.pdf" });
    expect(form.textContent).toContain("Remove this file from the load?");
    await act(async () => fireEvent.click(within(form).getByRole("button", { name: "Remove" })));
    expect(Object.fromEntries(vi.mocked(archiveDocument).mock.calls[0][1])).toMatchObject({ id: doc().id, updated_at: doc().updated_at, room_id: ROOM });
    expect(screen.getByRole("alert").textContent).toContain("Billing has started for this load");
  });

  it("a guard refusal thrown by the action becomes the form's error, not the error page", async () => {
    vi.mocked(reviewDocument).mockRejectedValue(new ActionError("forbidden"));
    show();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Accept" })));
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});

describe("LoadDocuments: upload", () => {
  const pick = (name = "pod.pdf", type = "application/pdf", size = 2048) => {
    const file = new File([new Uint8Array(size)], name, { type });
    fireEvent.change(screen.getByLabelText("File"), { target: { files: [file] } });
    return file;
  };
  const choose = (kind: string) => fireEvent.change(screen.getByLabelText("Kind"), { target: { value: kind } });
  const submit = () => act(async () => fireEvent.click(screen.getByRole("button", { name: "Upload" })));

  it("sends only the name and size to the server, PUTs the file to the signed URL, then confirms the path", async () => {
    show();
    choose("pod");
    pick("IMG_0001.pdf");
    await submit();
    const meta = Object.fromEntries(vi.mocked(startDocumentUpload).mock.calls[0][0]);
    expect(meta).toEqual({ room_id: ROOM, load_id: LOAD, kind: "pod", returnTo: `/loads?id=${LOAD}`, name: "IMG_0001.pdf", size: "2048" });
    expect(putCalls).toEqual([{ url: "http://storage.test/sign?token=t", type: "application/pdf", name: "IMG_0001.pdf" }]);
    const confirm = Object.fromEntries(vi.mocked(confirmDocumentUpload).mock.calls[0][0]);
    expect(confirm).toMatchObject({ load_id: LOAD, kind: "pod", name: "IMG_0001.pdf", path: `${ROOM}/${LOAD}/f.pdf`, room_id: ROOM });
    expect(confirm.file).toBeUndefined();
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Uploaded IMG_0001.pdf"));
  });

  it("shows the progress while the file goes up", async () => {
    let release: (ok: boolean) => void = () => {};
    const { putFile } = await import("./upload-put");
    vi.mocked(putFile).mockImplementationOnce((_u, _f, _t, onProgress) => {
      onProgress(40);
      return new Promise((r) => (release = r));
    });
    show();
    choose("bol");
    pick();
    await submit();
    const bar = await screen.findByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("40");
    expect(screen.getByText("Uploading 40%")).toBeTruthy();
    await act(async () => release(true));
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  });

  it("a field error from the server shows under the file; nothing is uploaded", async () => {
    vi.mocked(startDocumentUpload).mockResolvedValue({ fieldErrors: { file: "file_type_not_allowed" } });
    show();
    choose("pod");
    pick("notes.docx", "application/msword");
    await submit();
    expect(screen.getByText("Upload a PDF, JPEG, PNG, HEIC or TIFF file.")).toBeTruthy();
    expect(putCalls).toEqual([]);
    expect(confirmDocumentUpload).not.toHaveBeenCalled();
  });

  it("a failed PUT says so and does not confirm", async () => {
    putOk = false;
    show();
    choose("pod");
    pick();
    await submit();
    expect(screen.getByRole("alert").textContent).toContain("The upload failed");
    expect(confirmDocumentUpload).not.toHaveBeenCalled();
  });

  it("the server's verdict on the stored bytes is shown", async () => {
    vi.mocked(confirmDocumentUpload).mockResolvedValue({ fieldErrors: { file: "file_type_mismatch" } });
    show();
    choose("pod");
    pick();
    await submit();
    expect(screen.getByText(/contents do not match its name/)).toBeTruthy();
  });

  it("without a file it asks for one before calling the server", async () => {
    show();
    choose("pod");
    await submit();
    expect(screen.getByText("Required.")).toBeTruthy();
    expect(startDocumentUpload).not.toHaveBeenCalled();
  });

  it("a guard refusal of the first call becomes the form's error", async () => {
    vi.mocked(startDocumentUpload).mockRejectedValue(new ActionError("forbidden"));
    show();
    choose("pod");
    pick();
    await submit();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(putCalls).toEqual([]);
  });
});

describe("LoadDocuments: the driver upload link (Phase 4, task 5)", () => {
  const LINK = "88888888-8888-4888-8888-888888888888";
  const TOKEN = "Abcdefghijklmnopqrstuvwxyz0123456789_-ABCDE";
  const link = (over: Partial<LoadUploadLink> = {}): LoadUploadLink => ({
    id: LINK,
    organization_id: ROOM,
    load_id: LOAD,
    expires_at: "2026-11-28T21:54:00Z",
    revoked_at: null,
    uploads_count: 3,
    created_by: "u1",
    archived_at: null,
    created_at: "2026-11-14T21:54:00Z",
    updated_at: "2026-11-14T21:54:00Z",
    ...over,
  });
  const group = () => screen.getByRole("group", { name: "Driver upload link" });

  beforeEach(() => {
    vi.mocked(issueUploadLink).mockReset().mockResolvedValue({ link: { token: TOKEN, expiresAt: "2026-11-30T18:00:00Z", replaced: true } });
    vi.mocked(revokeUploadLink).mockReset().mockResolvedValue({});
  });

  it("shows an active link's expiry and file count, with Copy and Revoke for loads editors", () => {
    show({ link: link() });
    expect(group().textContent).toContain("Driver upload link active until Sat 11/28 3:54 PM · 3 files");
    expect(within(group()).getByRole("button", { name: "Copy driver upload link" })).toBeTruthy();
    expect(within(group()).getByRole("button", { name: "Revoke" })).toBeTruthy();
  });

  it("a viewer sees the line but no controls; without a link a viewer sees nothing", () => {
    show({ link: link(), edit: false });
    expect(group().textContent).toContain("active until");
    expect(within(group()).queryByRole("button")).toBeNull();
    cleanup();
    show({ link: null, edit: false });
    expect(screen.queryByRole("group", { name: "Driver upload link" })).toBeNull();
  });

  it("says when a link expired, filled up or closed with the load; a closed load offers no new link", () => {
    show({ link: link({ expires_at: "2026-11-16T17:00:00Z" }) });
    expect(group().textContent).toContain("Driver upload link expired Mon 11/16 11:00 AM · 3 files");
    cleanup();
    show({ link: link({ uploads_count: 30 }) });
    expect(group().textContent).toContain("Driver upload link full · 30 files");
    cleanup();
    show({ link: link(), status: "cancelled" });
    expect(group().textContent).toContain("closed with the load");
    expect(within(group()).queryByRole("button", { name: "Copy driver upload link" })).toBeNull();
    expect(within(group()).getByRole("button", { name: "Revoke" })).toBeTruthy();
  });

  it("with a live link, a new one is made only after saying the current one stops working; the address is shown once", async () => {
    vi.useRealTimers();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    show({ link: link() });
    fireEvent.click(within(group()).getByRole("button", { name: "Copy driver upload link" }));
    expect(group().textContent).toContain("A new link replaces the current one. The current link stops working.");
    expect(issueUploadLink).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(within(group()).getByRole("button", { name: "Make a new link" }));
    });
    await waitFor(() => expect(issueUploadLink).toHaveBeenCalled());
    const posted = vi.mocked(issueUploadLink).mock.calls[0][1] as FormData;
    expect(posted.get("load_id")).toBe(LOAD);
    expect(posted.get("room_id")).toBe(ROOM);
    const field = await screen.findByDisplayValue(`${window.location.origin}/u/${TOKEN}`);
    expect(field.hasAttribute("readonly")).toBe(true);
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/u/${TOKEN}`);
    expect(group().textContent).toContain("Link copied");
    expect(group().textContent).toContain("The previous link no longer works.");
  });

  it("without a link, Copy issues straight away", async () => {
    vi.useRealTimers();
    vi.mocked(issueUploadLink).mockResolvedValue({ link: { token: TOKEN, expiresAt: "2026-11-30T18:00:00Z", replaced: false } });
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) }, configurable: true });
    show({ link: null });
    expect(group().textContent).toContain("No driver upload link");
    await act(async () => {
      fireEvent.click(within(group()).getByRole("button", { name: "Copy driver upload link" }));
    });
    await screen.findByDisplayValue(`${window.location.origin}/u/${TOKEN}`);
    expect(group().textContent).toContain("Copy this link");
    expect(group().textContent).not.toContain("The previous link no longer works.");
  });

  it("Revoke asks first, then posts the link and the room", async () => {
    vi.useRealTimers();
    show({ link: link() });
    fireEvent.click(within(group()).getByRole("button", { name: "Revoke" }));
    const form = screen.getByRole("form", { name: "Revoke the driver upload link" });
    expect(form.textContent).toContain("The driver can no longer upload with it.");
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Revoke" }));
    });
    await waitFor(() => expect(revokeUploadLink).toHaveBeenCalled());
    const posted = vi.mocked(revokeUploadLink).mock.calls[0][1] as FormData;
    expect(posted.get("link_id")).toBe(LINK);
    expect(posted.get("room_id")).toBe(ROOM);
  });

  it("a refusal shows as the form's error", async () => {
    vi.useRealTimers();
    vi.mocked(issueUploadLink).mockResolvedValue({ error: "billing_started" });
    show({ link: null });
    await act(async () => {
      fireEvent.click(within(group()).getByRole("button", { name: "Copy driver upload link" }));
    });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByDisplayValue(/\/u\//)).toBeNull();
  });
});

describe("LoadDocuments: permit expiry (0049)", () => {
  const permit = (over: Partial<LoadDocumentView> = {}) => doc({ kind: "permit", original_name: "permit-tx.pdf", ...over });

  it("a permit row says when it expires; other kinds say nothing about it", () => {
    show({ documents: [permit({ expires_on: "2027-03-31" }), doc({ id: "88888888-8888-4888-8888-888888888888" })] });
    const [p, pod] = screen.getAllByRole("listitem");
    expect(p.textContent).toContain("Expires 03/31/2027");
    expect(pod.textContent).not.toContain("Expires");
    expect(within(pod).queryByRole("button", { name: /expiry/i })).toBeNull();
  });

  it("an editor sets the date on the row; the form posts the document, the date and the room", async () => {
    show({ documents: [permit()] });
    const item = screen.getByRole("listitem");
    expect(item.textContent).toContain("No expiry date");
    fireEvent.click(within(item).getByRole("button", { name: "Set expiry" }));
    fireEvent.change(screen.getByLabelText("Expires"), { target: { value: "01/15/2027" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save expiry" })));
    const sent = Object.fromEntries(vi.mocked(setDocumentExpiry).mock.calls[0][1] as FormData);
    expect(sent).toMatchObject({ id: permit().id, expires_on: "2027-01-15", room_id: ROOM });
  });

  it("a viewer sees the date but cannot change it", () => {
    show({ documents: [permit({ expires_on: "2027-03-31" })], edit: false, review: false });
    expect(screen.getByRole("listitem").textContent).toContain("Expires 03/31/2027");
    expect(screen.queryByRole("button", { name: /expiry/i })).toBeNull();
  });

  it("upload: the date field shows only for a permit and goes to both calls", async () => {
    show({ documents: [] });
    expect(screen.queryByLabelText("Expires")).toBeNull();
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "permit" } });
    fireEvent.change(screen.getByLabelText("Expires"), { target: { value: "03/31/2027" } });
    fireEvent.change(screen.getByLabelText("File"), { target: { files: [new File([new Uint8Array(10)], "permit.pdf", { type: "application/pdf" })] } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Upload" })));
    expect(Object.fromEntries(vi.mocked(startDocumentUpload).mock.calls[0][0])).toMatchObject({ kind: "permit", expires_on: "2027-03-31" });
    expect(Object.fromEntries(vi.mocked(confirmDocumentUpload).mock.calls[0][0])).toMatchObject({ kind: "permit", expires_on: "2027-03-31" });
  });

  it("a refused upload keeps the typed date; a permit filed without its date counts as uploaded and says so", async () => {
    show({ documents: [] });
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "permit" } });
    fireEvent.change(screen.getByLabelText("Expires"), { target: { value: "03/31/2027" } });
    const file = () => fireEvent.change(screen.getByLabelText("File"), { target: { files: [new File([new Uint8Array(10)], "permit.pdf", { type: "application/pdf" })] } });
    file();
    vi.mocked(startDocumentUpload).mockResolvedValueOnce({ fieldErrors: { file: "file_too_large" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Upload" })));
    expect((screen.getByLabelText("Expires") as HTMLInputElement).value).toBe("03/31/2027");
    vi.mocked(confirmDocumentUpload).mockResolvedValueOnce({ error: "permit_expiry_not_saved" });
    file();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Upload" })));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Uploaded permit.pdf"));
    expect(screen.getByRole("alert").textContent).toContain("expiry was not saved");
  });
});
