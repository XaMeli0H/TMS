import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import type { QueueRow } from "@/lib/documents/queue";

vi.mock("@/lib/actions/documents", () => ({
  startDocumentUpload: vi.fn(),
  confirmDocumentUpload: vi.fn(),
  reviewDocument: vi.fn(async () => ({})),
  archiveDocument: vi.fn(async () => ({})),
}));
vi.mock("@/lib/actions/upload-links", () => ({ issueUploadLink: vi.fn(), revokeUploadLink: vi.fn() }));

import { DocumentQueue } from "./document-queue";

const ROOM = "99999999-9999-4999-8999-999999999999";
const LOAD = "11111111-1111-4111-8111-111111111111";

const row = (over: Partial<QueueRow> = {}): QueueRow => ({
  id: "66666666-6666-4666-8666-666666666666",
  organization_id: ROOM,
  load_id: LOAD,
  kind: "pod",
  file_path: `${ROOM}/${LOAD}/77777777-7777-4777-8777-777777777777.pdf`,
  original_name: "pod-signed.pdf",
  size_bytes: 2048,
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
  load: { id: LOAD, load_number: "L-2611-0042", status: "delivered", billing_status: "not_ready" },
  ...over,
});

function show(p: { rows?: QueueRow[]; total?: number; page?: number; pageCount?: number; review?: boolean } = {}) {
  const rows = p.rows ?? [row()];
  return render(
    <RoomScope roomId={ROOM}>
      <DocumentQueue rows={rows} total={p.total ?? rows.length} page={p.page ?? 1} pageCount={p.pageCount ?? 1} can={{ review: p.review ?? true }} tz="America/Chicago" pathname="/loads/documents" />
    </RoomScope>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("DocumentQueue", () => {
  it("shows each upload with its load (linking to the card), kind, file, source, who and when", () => {
    show();
    const [, body] = screen.getAllByRole("row");
    const load = within(body).getByRole("link", { name: "L-2611-0042" });
    expect(load.getAttribute("href")).toBe(`/loads?id=${LOAD}`);
    expect(body.textContent).toContain("POD");
    expect(body.textContent).toContain("pod-signed.pdf");
    expect(body.textContent).toContain("Office · Dana Whitfield");
    expect(body.textContent).toContain("Sat 11/14 3:54 PM");
    const view = within(body).getByRole("link", { name: "View" });
    expect(view.getAttribute("href")).toBe("/loads/documents/66666666-6666-4666-8666-666666666666/file");
    expect(view.getAttribute("rel")).toContain("noreferrer");
  });

  it("a driver's upload names no person", () => {
    show({ rows: [row({ source: "driver_link", uploaded_by: null, uploaded_by_name: null, kind: "bol" })] });
    const [, body] = screen.getAllByRole("row");
    expect(body.textContent).toContain("Driver link");
    expect(body.textContent).not.toContain("Former member");
  });

  it("Accept and Reject for accounting editors, never Remove; View only for viewers", () => {
    show();
    const [, body] = screen.getAllByRole("row");
    expect(within(body).getByRole("button", { name: "Accept" })).toBeTruthy();
    expect(within(body).getByRole("button", { name: "Reject" })).toBeTruthy();
    expect(within(body).queryByRole("button", { name: "Remove" })).toBeNull();
    cleanup();
    show({ review: false });
    const [, body2] = screen.getAllByRole("row");
    expect(within(body2).queryByRole("button")).toBeNull();
    expect(within(body2).getByRole("link", { name: "View" })).toBeTruthy();
  });

  it("a billed load's upload can no longer be reviewed and is grouped with the reason; an archived load's row has no link", () => {
    show({ rows: [row({ load: { id: LOAD, load_number: "L-1", status: "delivered", billing_status: "billed" } }), row({ id: "77777777-7777-4777-8777-000000000000", load: null })] });
    const [, archived, group, billed] = screen.getAllByRole("row");
    // QA ops: not a row with only View and no word why.
    expect(group).toHaveTextContent("Cannot be reviewed: the load is billed");
    expect(group).toHaveTextContent("Remove a file on its load card if it is not needed.");
    expect(billed).toHaveTextContent("L-1");
    expect(within(billed).queryByRole("button")).toBeNull();
    expect(archived.textContent).toContain("Archived load");
    expect(within(archived).queryByRole("button")).toBeNull();
  });

  it("posts reviews with the room and comes back to the same page", () => {
    show({ page: 2, pageCount: 3, total: 120 });
    const [, body] = screen.getAllByRole("row");
    const accept = within(body).getByRole("button", { name: "Accept" }).closest("form")!;
    expect((accept.querySelector('input[name="room_id"]') as HTMLInputElement).value).toBe(ROOM);
    expect((accept.querySelector('input[name="returnTo"]') as HTMLInputElement).value).toBe("/loads/documents?page=2");
    expect((accept.querySelector('input[name="decision"]') as HTMLInputElement).value).toBe("accepted");
  });

  it("pages with Previous and Next", () => {
    show({ page: 2, pageCount: 3, total: 120 });
    const nav = screen.getByRole("navigation", { name: "Pages" });
    expect(nav.textContent).toContain("Page 2 of 3");
    expect(within(nav).getByRole("link", { name: "Previous" }).getAttribute("href")).toBe("/loads/documents");
    expect(within(nav).getByRole("link", { name: "Next" }).getAttribute("href")).toBe("/loads/documents?page=3");
    expect(screen.getByText("120 uploads")).toBeTruthy();
  });

  it("an empty queue says so", () => {
    show({ rows: [], total: 0 });
    expect(screen.getByText("No unconfirmed uploads")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("the inline Reject form closes on Escape and gives the focus back to its Reject button", () => {
    show();
    const [, body] = screen.getAllByRole("row");
    const reject = within(body).getByRole("button", { name: "Reject" });
    fireEvent.click(reject);
    const form = screen.getByRole("form", { name: "Reject pod-signed.pdf" });
    const note = within(form).getByLabelText("Reason");
    note.focus();
    fireEvent.keyDown(note, { key: "Escape" });
    expect(screen.queryByRole("form", { name: "Reject pod-signed.pdf" })).toBeNull();
    expect(document.activeElement).toBe(reject);
    expect(reject).toHaveAttribute("aria-expanded", "false");
  });
});
