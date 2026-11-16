// The invoice export: guarded first, bound to the session's room, the tab and search of the URL.
const order: string[] = [];
const exportRead = vi.fn<(...a: unknown[]) => Promise<unknown[]>>(async () => [
  {
    invoice_number: "INV-2611-00012",
    customer_name: "TQL",
    load_number: "2611-00012",
    customer_ref: "3145102",
    issued_on: "2026-11-10",
    due_on: "2026-12-10",
    total_cents: 125_000,
    status: "issued",
    paid_on: null,
    paid_cents: null,
    payment_method: null,
    payment_reference: null,
  },
]);
vi.mock("@/lib/auth/guards", () => ({
  requireModule: vi.fn(async (...a: unknown[]) => (order.push(`guard:${a.join(",")}`), { organization: { id: "org-1" }, timezone: "America/Chicago" })),
}));
vi.mock("@/lib/accounting/queries", () => ({ getInvoicesForExport: (...a: unknown[]) => (order.push("read"), exportRead(...a)) }));

import { GET } from "./route";

describe("GET /accounting/export", () => {
  beforeEach(() => {
    order.length = 0;
    exportRead.mockClear();
  });

  it("checks accounting view first, then exports the tab with its search for the session's room", async () => {
    const res = await GET(new Request("http://localhost/accounting/export?tab=billed&q=TQL&room=other"));
    expect(order).toEqual(["guard:accounting,view", "read"]);
    expect(exportRead).toHaveBeenCalledWith("org-1", "billed", { q: "TQL" });
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="invoices-billed-\d{4}-\d{2}-\d{2}\.csv"$/);
    const text = await res.text();
    expect(text).toContain("Invoice,Customer,Load,Customer ref,Invoice date,Due date,Amount,Status");
    expect(text).toContain("INV-2611-00012,TQL,2611-00012,3145102,2026-11-10,2026-12-10,1250.00,Issued");
  });

  it("the Billed tab's Not exported yet filter narrows the export too", async () => {
    await GET(new Request("http://localhost/accounting/export?tab=billed&qbo=new"));
    expect(exportRead).toHaveBeenCalledWith("org-1", "billed", { q: "", notExported: true });
  });

  it("Ready to bill has no export", async () => {
    const res = await GET(new Request("http://localhost/accounting/export"));
    expect(res.status).toBe(404);
    expect(exportRead).not.toHaveBeenCalled();
  });
});
