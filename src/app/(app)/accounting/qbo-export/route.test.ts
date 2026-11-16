// The QuickBooks file: guarded first (accounting view, like the CSV export), bound to the session's room,
// the tab, search and filter of the URL; split into files of QuickBooks' size; marks nothing itself.
const order: string[] = [];
const invoice = (i: number, over: Record<string, unknown> = {}) => ({
  id: `id-${i}`,
  invoice_number: `INV-2611-${String(i).padStart(5, "0")}`,
  status: "issued",
  customer_name: "TQL",
  customer_ref: "3145102",
  load_number: `2611-${String(i).padStart(5, "0")}`,
  issued_on: "2026-11-10",
  due_on: "2026-12-10",
  payment_terms_days: 30,
  delivery_on: "2026-11-09",
  ...over,
});
let invoices: Record<string, unknown>[] = [invoice(12)];
const invoiceRead = vi.fn<(...a: unknown[]) => Promise<unknown[]>>(async () => invoices);
const linesRead = vi.fn(async (_org: string, ids: string[]) => new Map(ids.map((id) => [id, [{ invoice_id: id, sequence: 1, kind: "linehaul", description: null, amount_cents: 125_000 }]])));
const settingsRead = vi.fn(async () => ({ qbo_item_names: { linehaul: "Freight" } }));
vi.mock("@/lib/auth/guards", () => ({
  requireModule: vi.fn(async (...a: unknown[]) => (order.push(`guard:${a.join(",")}`), { organization: { id: "org-1" }, timezone: "America/Chicago" })),
}));
vi.mock("@/lib/accounting/queries", () => ({
  getQboExportInvoices: (...a: unknown[]) => (order.push("read"), invoiceRead(...a)),
  getQboExportLines: (org: string, ids: string[]) => linesRead(org, ids),
  getAccountingSettings: () => settingsRead(),
}));

import { GET } from "./route";

describe("GET /accounting/qbo-export", () => {
  beforeEach(() => {
    order.length = 0;
    invoices = [invoice(12)];
    invoiceRead.mockClear();
    linesRead.mockClear();
  });

  it("checks accounting view first, then reads the tab's not-yet-exported invoices with its search for the session's room", async () => {
    const res = await GET(new Request("http://localhost/accounting/qbo-export?tab=billed&q=TQL&room=other"));
    expect(order).toEqual(["guard:accounting,view", "read"]);
    expect(invoiceRead).toHaveBeenCalledWith("org-1", "billed", { q: "TQL", notExported: true });
    expect(linesRead).toHaveBeenCalledWith("org-1", ["id-12"]);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="quickbooks-invoices-billed-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(res.headers.get("x-qbo-parts")).toBe("1");
    expect(res.headers.get("x-qbo-invoice-ids")).toBe("id-12");
    const text = await res.text();
    expect(text).toContain("InvoiceNo,Customer,InvoiceDate,DueDate,Terms,Memo,Item(Product/Service),ItemDescription,ItemQuantity,ItemRate,ItemAmount,ServiceDate\r\n");
    expect(text).toContain("INV-2611-00012,TQL,11/10/2026,12/10/2026,Net 30,Load 2611-00012; Ref 3145102,Freight,Linehaul,1,1250.00,1250.00,11/09/2026\r\n");
  });

  it("Include already exported reads every invoice; the Paid tab exports too", async () => {
    await GET(new Request("http://localhost/accounting/qbo-export?tab=paid&include=exported"));
    expect(invoiceRead).toHaveBeenCalledWith("org-1", "paid", { q: "", notExported: false });
  });

  it("a selection over 100 invoices is split; part picks the file and the headers say what is left", async () => {
    invoices = Array.from({ length: 230 }, (_, i) => invoice(i));
    const first = await GET(new Request("http://localhost/accounting/qbo-export?tab=billed"));
    expect(first.headers.get("x-qbo-part")).toBe("1");
    expect(first.headers.get("x-qbo-parts")).toBe("3");
    expect(first.headers.get("x-qbo-invoices-after")).toBe("130");
    expect(first.headers.get("x-qbo-invoice-ids")!.split(",")).toHaveLength(100);
    expect(first.headers.get("content-disposition")).toMatch(/-1-of-3\.csv"$/);
    const third = await GET(new Request("http://localhost/accounting/qbo-export?tab=billed&part=3"));
    expect(third.headers.get("x-qbo-invoices-after")).toBe("0");
    expect(third.headers.get("x-qbo-invoice-ids")!.split(",")).toHaveLength(30);
    expect((await third.text()).split("\r\n").filter(Boolean)).toHaveLength(31);
    const past = await GET(new Request("http://localhost/accounting/qbo-export?tab=billed&part=4"));
    expect(past.status).toBe(404);
  });

  it("an invoice that cannot go is left out and named; nothing to export is 404", async () => {
    invoices = [invoice(1), invoice(2, { invoice_number: "INV-2611-00012345678-2" })];
    const res = await GET(new Request("http://localhost/accounting/qbo-export?tab=billed"));
    expect(res.headers.get("x-qbo-left-out")).toBe("INV-2611-00012345678-2:number_too_long");
    expect(res.headers.get("x-qbo-invoice-ids")).toBe("id-1");
    invoices = [];
    const none = await GET(new Request("http://localhost/accounting/qbo-export?tab=billed"));
    expect(none.status).toBe(404);
    expect(await none.text()).toBe("Nothing to export");
  });

  it("Ready to bill and Void have no QuickBooks file", async () => {
    for (const tab of ["ready", "void"]) {
      const res = await GET(new Request(`http://localhost/accounting/qbo-export?tab=${tab}`));
      expect(res.status).toBe(404);
    }
    expect(invoiceRead).not.toHaveBeenCalled();
  });
});
