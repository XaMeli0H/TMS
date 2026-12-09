import { act, fireEvent, render, screen } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";

vi.mock("@/lib/actions/accounting", () => ({ markInvoicesInQboFile: vi.fn(async () => ({ marked: 1, round: 1 })) }));

import { markInvoicesInQboFile } from "@/lib/actions/accounting";
import { QboExport } from "./qbo-export";

const ROOM = "99999999-9999-4999-8999-999999999999";
const fetchMock = vi.fn();
const clicks: string[] = [];

function csv(headers: Record<string, string>) {
  return new Response("﻿InvoiceNo\r\n", { status: 200, headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="quickbooks-invoices-billed-2026-11-16-1-of-2.csv"', ...headers } });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.mocked(markInvoicesInQboFile).mockClear();
  clicks.length = 0;
  vi.stubGlobal("fetch", fetchMock);
  URL.createObjectURL = vi.fn(() => "blob:qbo");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicks.push(this.download);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function show(canEdit: boolean, qbo: "new" | null = null) {
  return render(
    <RoomScope roomId={ROOM}>
      <QboExport state={{ tab: "billed", q: "TQL", page: 2, qbo }} canEdit={canEdit} />
    </RoomScope>,
  );
}

const press = async (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

describe("Export for QuickBooks", () => {
  it("an editor downloads the file, its invoices are marked, and Next file asks again for file 1 of what is left", async () => {
    fetchMock.mockResolvedValueOnce(csv({ "X-Qbo-Part": "1", "X-Qbo-Parts": "2", "X-Qbo-Invoices-After": "40", "X-Qbo-Invoice-Ids": "a,b" }));
    show(true);
    await press("Export for QuickBooks");
    expect(fetchMock).toHaveBeenCalledWith("/accounting/qbo-export?tab=billed&q=TQL", { cache: "no-store" });
    expect(clicks).toEqual(["quickbooks-invoices-billed-2026-11-16-1-of-2.csv"]);
    const form = vi.mocked(markInvoicesInQboFile).mock.calls.at(-1)![1] as FormData;
    expect(form.getAll("invoice_id")).toEqual(["a", "b"]);
    expect(form.get("room_id")).toBe(ROOM);
    expect(screen.getByText("File 1 of 2 downloaded · 40 invoices left")).toBeInTheDocument();
    fetchMock.mockResolvedValueOnce(csv({ "X-Qbo-Part": "1", "X-Qbo-Parts": "1", "X-Qbo-Invoices-After": "0", "X-Qbo-Invoice-Ids": "c" }));
    await press("Next file");
    expect(fetchMock).toHaveBeenLastCalledWith("/accounting/qbo-export?tab=billed&q=TQL", { cache: "no-store" });
    expect(screen.getByText("File downloaded")).toBeInTheDocument();
  });

  it("while the invoices of a file are being marked, it does not say downloaded yet and offers no Next file yet (leaving then would lose the marks)", async () => {
    let finish: (v: { marked: number; round: number }) => void = () => {};
    vi.mocked(markInvoicesInQboFile).mockImplementationOnce(() => new Promise((r) => (finish = r)));
    fetchMock.mockResolvedValueOnce(csv({ "X-Qbo-Part": "1", "X-Qbo-Parts": "2", "X-Qbo-Invoices-After": "40", "X-Qbo-Invoice-Ids": "a,b" }));
    show(true);
    await press("Export for QuickBooks");
    expect(screen.getByRole("status")).toHaveTextContent("Marking the invoices as exported");
    expect(screen.queryByText(/downloaded/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next file" })).not.toBeInTheDocument();
    await act(async () => finish({ marked: 2, round: 1 }));
    expect(screen.getByText("File 1 of 2 downloaded · 40 invoices left")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next file" })).toBeEnabled();
  });

  it("a view-only member downloads without marking; with Include already exported, Next file is the next part", async () => {
    fetchMock.mockResolvedValueOnce(csv({ "X-Qbo-Part": "1", "X-Qbo-Parts": "3", "X-Qbo-Invoices-After": "150", "X-Qbo-Invoice-Ids": "a" }));
    show(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "Include already exported" }));
    await press("Export for QuickBooks");
    expect(fetchMock).toHaveBeenCalledWith("/accounting/qbo-export?tab=billed&q=TQL&include=exported", { cache: "no-store" });
    expect(markInvoicesInQboFile).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(csv({ "X-Qbo-Part": "2", "X-Qbo-Parts": "3", "X-Qbo-Invoices-After": "50", "X-Qbo-Invoice-Ids": "b" }));
    await press("Next file");
    expect(fetchMock).toHaveBeenLastCalledWith("/accounting/qbo-export?tab=billed&q=TQL&include=exported&part=2", { cache: "no-store" });
    expect(screen.getByText("File 2 of 3 downloaded · 50 invoices left")).toBeInTheDocument();
  });

  it("names the invoices left out, and says when there is nothing to export", async () => {
    fetchMock.mockResolvedValueOnce(csv({ "X-Qbo-Part": "1", "X-Qbo-Parts": "1", "X-Qbo-Invoices-After": "0", "X-Qbo-Invoice-Ids": "a", "X-Qbo-Left-Out": "INV-2611-00012345678-2:number_too_long" }));
    const r = show(false);
    await press("Export for QuickBooks");
    expect(screen.getByText("Left out: INV-2611-00012345678-2, the invoice number is longer than 21 characters.")).toBeInTheDocument();
    r.unmount();
    fetchMock.mockResolvedValueOnce(new Response("Nothing to export", { status: 404, headers: { "X-Qbo-Parts": "0", "X-Qbo-Left-Out": "" } }));
    show(true, "new");
    await press("Export for QuickBooks");
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing to export. Every invoice here is already in a QuickBooks file.");
    expect(clicks).toHaveLength(1);
  });

  it("a response that is not the file (a sign-in page after a redirect) is an error, never a download", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<html>", { status: 200, headers: { "Content-Type": "text/html" } }));
    show(true);
    await press("Export for QuickBooks");
    expect(screen.getByRole("alert")).toHaveTextContent("Could not download the file. Reload the page and try again.");
    expect(clicks).toEqual([]);
    expect(markInvoicesInQboFile).not.toHaveBeenCalled();
  });
});
