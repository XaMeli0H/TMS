import { fireEvent, render, screen, within } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import type { AccountingReadyRow, InvoiceListRow } from "@/types/database";

vi.mock("@/lib/actions/accounting", () => ({ createInvoice: vi.fn(), markInvoicePaid: vi.fn(), voidInvoice: vi.fn(), factorInvoice: vi.fn(), unfactorInvoice: vi.fn(), markInvoicesInQboFile: vi.fn(async () => ({})) }));

import { AccountingScreen, totalsText, type AccountingData } from "./accounting-screen";

const ROOM = "99999999-9999-4999-8999-999999999999";
const TZ = "America/Chicago";
const TODAY = "2026-11-15";
const COUNTS = { ready: 2, papers: 1, billed: 3, paid: 4, void: 1 };
const NO_TOTALS = { count: 0, total_cents: 0, overdue_count: 0, overdue_cents: 0 };

const ready = (over: Partial<AccountingReadyRow> = {}): AccountingReadyRow => ({
  id: "11111111-1111-4111-8111-111111111111",
  organization_id: ROOM,
  load_number: "2611-00012",
  customer_id: "c1",
  customer_name: "TQL",
  customer_payment_terms_days: 30,
  customer_ref: "3145102",
  billing_status: "ready_to_bill",
  delivered_at: "2026-11-13T20:00:00Z",
  updated_at: "2026-11-14T10:00:00Z",
  total_cents: 412_500,
  pod_state: "none",
  voided_count: 1,
  first_pickup_city: "Columbus",
  first_pickup_state: "OH",
  last_delivery_city: "Portland",
  last_delivery_state: "OR",
  documents_missing: ["pod"],
  ...over,
});

const invoice = (over: Partial<InvoiceListRow> = {}): InvoiceListRow =>
  ({
    id: "22222222-2222-4222-8222-222222222222",
    organization_id: ROOM,
    load_id: "11111111-1111-4111-8111-111111111111",
    sequence: 1,
    invoice_number: "INV-2611-00012",
    status: "issued",
    customer_id: "c1",
    customer_name: "Uber Freight",
    customer_ref: "UF-2207731",
    load_number: "2611-00012",
    issued_on: "2026-10-01",
    due_on: "2026-10-31",
    total_cents: 200_000,
    payment_terms_days: 30,
    paid_on: null,
    paid_cents: null,
    payment_method: null,
    payment_reference: null,
    voided_at: null,
    void_reason: null,
    load_updated_at: "2026-11-14T10:00:00Z",
    load_billing_status: "billed",
    ...over,
  }) as InvoiceListRow;

function show(data: AccountingData, opts: { q?: string; edit?: boolean; loads?: boolean; totals?: typeof NO_TOTALS; qbo?: "new"; factored?: "yes" | "no" } = {}) {
  return render(
    <RoomScope roomId={ROOM}>
      <AccountingScreen
        state={{ tab: data.tab, q: opts.q ?? "", page: data.page, qbo: opts.qbo ?? null, factored: opts.factored ?? null }}
        counts={COUNTS}
        totals={opts.totals ?? NO_TOTALS}
        data={data}
        can={{ edit: opts.edit ?? true, loads: opts.loads ?? true }}
        today={TODAY}
        tz={TZ}
      />
    </RoomScope>,
  );
}

const page = { total: 1, page: 1, pageSize: 50 };

describe("AccountingScreen", () => {
  it("Papers complete lists loads like Ready to bill, keeps its tab in a search, and has no export", () => {
    const { container } = show({ tab: "papers", rows: [ready({ documents_missing: [], pod_state: "accepted" })], ...page });
    expect(screen.getByRole("link", { name: /^Papers complete/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("2611-00012")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Create invoice/ })).toBeInTheDocument();
    expect(container.querySelector('input[name="tab"]')).toHaveValue("papers");
    expect(screen.queryByRole("link", { name: "Export" })).toBeNull();
    expect(totalsText("papers", { ...NO_TOTALS, count: 1, total_cents: 100 })).toBe("1 load · $1.00 to invoice");
  });

  it("Papers complete says so when empty", () => {
    show({ tab: "papers", rows: [], total: 0, page: 1, pageSize: 50 });
    expect(screen.getByText("No loads with all papers")).toBeInTheDocument();
  });

  it("has the five tabs with their counts, Ready to bill first, and Expenses last", () => {
    show({ tab: "ready", rows: [ready()], ...page });
    const tabs = within(screen.getByRole("navigation", { name: "Views" })).getAllByRole("link");
    expect(tabs.map((t) => t.textContent)).toEqual(["Ready to bill2", "Papers complete1", "Billed3", "Paid4", "Void1", "Expenses"]);
    expect(tabs[2]).toHaveAttribute("href", "/accounting?tab=billed");
    expect(tabs[0]).toHaveAttribute("aria-current", "page");
  });

  it("Ready to bill: the load, customer, route, POD and amount; Create invoice for editors; no export", () => {
    show({ tab: "ready", rows: [ready()], ...page });
    const row = screen.getAllByRole("row")[1];
    expect(row).toHaveTextContent("2611-00012");
    expect(row).toHaveTextContent("1 void invoice");
    expect(row).toHaveTextContent("Columbus, OH to Portland, OR");
    expect(row).toHaveTextContent("Nov 13, 2026");
    expect(row).toHaveTextContent("No POD");
    expect(row).toHaveTextContent("$4,125.00");
    expect(within(row).getByRole("link", { name: "2611-00012" })).toHaveAttribute("href", "/loads?tab=all&id=11111111-1111-4111-8111-111111111111");
    expect(within(row).getByRole("button", { name: "Create invoice" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Export" })).toBeNull();
  });

  it("company rules: each load's rate confirmation, BOL and POD, a missing one in the warning tone", () => {
    show({ tab: "ready", rows: [ready({ documents_missing: ["rate_confirmation", "bol", "pod"] }), ready({ id: "33333333-3333-4333-8333-333333333333", load_number: "2611-00013", pod_state: "accepted", documents_missing: [] })], ...page });
    const missing = screen.getByRole("list", { name: "Documents of 2611-00012" });
    expect(within(missing).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["No rate confirmation", "No BOL", "No POD"]);
    for (const li of within(missing).getAllByRole("listitem")) expect(li).toHaveClass("text-warn");
    const full = screen.getByRole("list", { name: "Documents of 2611-00013" });
    expect(within(full).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Rate confirmation ✓", "BOL ✓", "POD ✓"]);
    for (const li of within(full).getAllByRole("listitem")) expect(li).toHaveClass("text-text2");
  });

  it("Ready to bill: a load without its papers has Create invoice off, with the papers it needs; one with them has it on", () => {
    show({ tab: "ready", rows: [ready({ documents_missing: ["rate_confirmation", "bol", "pod"] }), ready({ id: "33333333-3333-4333-8333-333333333333", load_number: "2611-00013", pod_state: "accepted", documents_missing: [] })], ...page });
    const [, blocked, ok] = screen.getAllByRole("row");
    expect(within(blocked).getByRole("button", { name: "Create invoice" })).toBeDisabled();
    expect(within(blocked).getByRole("button", { name: "Create invoice" })).toHaveAccessibleDescription("Add the rate confirmation, BOL and POD before invoicing.");
    expect(within(ok).getByRole("button", { name: "Create invoice" })).toBeEnabled();
  });

  it("1024 and 1280 px (QA MON-9): number, customer, amount and actions are never hidden; secondary columns are; the actions stick to the right", () => {
    for (const data of [{ tab: "ready", rows: [ready()], ...page }, { tab: "billed", rows: [invoice()], ...page }, { tab: "paid", rows: [invoice({ status: "paid" })], ...page }, { tab: "void", rows: [invoice({ status: "void" })], ...page }] as AccountingData[]) {
      const { unmount } = show(data, { edit: true });
      const heads = screen.getAllByRole("columnheader");
      const byName = (name: string) => heads.find((h) => h.textContent === name);
      for (const name of [data.tab === "ready" ? "Load" : "Invoice", "Customer", "Amount"]) expect(byName(name)?.className ?? "missing").not.toMatch(/\bhidden\b/);
      for (const name of ["Route", "Delivered", "Load", "Invoice date", "Days", "Payment", "Reason"]) {
        const h = data.tab === "ready" && name === "Load" ? undefined : byName(name);
        if (h) expect(h.className).toMatch(/\bhidden (xl|2xl):table-cell\b/);
      }
      expect(heads.at(-1)!.className).toContain("sticky");
      expect(within(screen.getAllByRole("row")[1]).getAllByRole("cell").at(-1)!.className).toContain("sticky");
      unmount();
    }
  });

  it("a view-only member sees the rows without actions; without loads view the number is plain", () => {
    show({ tab: "ready", rows: [ready()], ...page }, { edit: false, loads: false });
    expect(screen.queryByRole("button", { name: "Create invoice" })).toBeNull();
    expect(screen.queryByRole("link", { name: "2611-00012" })).toBeNull();
  });

  it("Billed: age in days, the overdue mark, Open, Mark paid and Void; the export keeps the search", () => {
    show({ tab: "billed", rows: [invoice()], ...page }, { q: "Uber", totals: { count: 1, total_cents: 200_000, overdue_count: 1, overdue_cents: 200_000 } });
    const row = screen.getAllByRole("row")[1];
    expect(row).toHaveTextContent("INV-2611-00012");
    expect(row).toHaveTextContent("Ref UF-2207731");
    expect(row).toHaveTextContent("Oct 31, 2026");
    expect(row).toHaveTextContent("Overdue 15 days");
    // 45 days since Oct 1.
    expect(within(row).getAllByRole("cell")[5]).toHaveTextContent(/^45$/);
    expect(within(row).getByRole("link", { name: "Open INV-2611-00012" })).toHaveAttribute("href", "/accounting/invoices/22222222-2222-4222-8222-222222222222");
    expect(within(row).getByRole("button", { name: "Mark paid" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Void" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Export" })).toHaveAttribute("href", "/accounting/export?tab=billed&q=Uber");
    expect(screen.getByText("1 invoice · $2,000.00 open · 1 overdue · $2,000.00")).toBeInTheDocument();
    expect(screen.getByText("Search: Uber")).toBeInTheDocument();
  });

  it("Billed for a view-only member: Open only", () => {
    show({ tab: "billed", rows: [invoice({ due_on: "2026-12-31" })], ...page }, { edit: false });
    const row = screen.getAllByRole("row")[1];
    expect(row).not.toHaveTextContent("Overdue");
    expect(within(row).getByRole("link", { name: "Open INV-2611-00012" })).toBeInTheDocument();
    expect(within(row).queryByRole("button")).toBeNull();
  });

  it("Paid and Void show the payment and the reason; never Mark paid or Void", () => {
    const r = show({ tab: "paid", rows: [invoice({ status: "paid", paid_on: "2026-10-20", paid_cents: 200_000, payment_method: "check", payment_reference: "Check 10412" })], ...page });
    let row = screen.getAllByRole("row")[1];
    expect(row).toHaveTextContent("Oct 20, 2026");
    expect(row).toHaveTextContent("CheckCheck 10412");
    expect(within(row).queryByRole("button")).toBeNull();
    r.unmount();
    show({ tab: "void", rows: [invoice({ status: "void", voided_at: "2026-10-05T15:00:00Z", void_reason: "Wrong rate" })], ...page });
    row = screen.getAllByRole("row")[1];
    expect(row).toHaveTextContent("Oct 5, 2026");
    expect(row).toHaveTextContent("Wrong rate");
    expect(within(row).queryByRole("button")).toBeNull();
  });

  it("an empty tab says what belongs there; an empty search offers to clear it", () => {
    const r = show({ tab: "billed", rows: [], total: 0, page: 1, pageSize: 50 });
    expect(screen.getByText("No open invoices")).toBeInTheDocument();
    r.unmount();
    show({ tab: "paid", rows: [], total: 0, page: 1, pageSize: 50 }, { q: "zzz" });
    expect(screen.getByText("No matches")).toBeInTheDocument();
    for (const clear of screen.getAllByRole("link", { name: "Clear search" })) expect(clear).toHaveAttribute("href", "/accounting?tab=paid");
  });

  it("QuickBooks file: Export for QuickBooks on Billed and Paid only; Billed has the Not exported yet filter", () => {
    const r = show({ tab: "billed", rows: [invoice()], ...page });
    expect(screen.getByRole("button", { name: "Export for QuickBooks" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Include already exported" })).not.toBeChecked();
    expect(screen.getByText(/Each customer must exist in QuickBooks with the same name/)).toBeInTheDocument();
    const filter = within(screen.getByRole("navigation", { name: "QuickBooks filter" }));
    expect(filter.getByRole("link", { name: "All open" })).toHaveAttribute("aria-current", "page");
    expect(filter.getByRole("link", { name: "Not exported yet" })).toHaveAttribute("href", "/accounting?tab=billed&qbo=new");
    r.unmount();
    const p = show({ tab: "paid", rows: [invoice({ status: "paid" })], ...page });
    expect(screen.getByRole("button", { name: "Export for QuickBooks" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "QuickBooks filter" })).toBeNull();
    p.unmount();
    const v = show({ tab: "void", rows: [invoice({ status: "void" })], ...page });
    expect(screen.queryByRole("button", { name: "Export for QuickBooks" })).toBeNull();
    v.unmount();
    show({ tab: "ready", rows: [ready()], ...page });
    expect(screen.queryByRole("button", { name: "Export for QuickBooks" })).toBeNull();
  });

  it("the filter on: no Include already exported; an empty list says everything is exported", () => {
    const r = show({ tab: "billed", rows: [invoice()], ...page }, { qbo: "new" });
    expect(screen.queryByRole("checkbox", { name: "Include already exported" })).toBeNull();
    expect(within(screen.getByRole("navigation", { name: "QuickBooks filter" })).getByRole("link", { name: "Not exported yet" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Export" })).toHaveAttribute("href", "/accounting/export?tab=billed&qbo=new");
    r.unmount();
    show({ tab: "billed", rows: [], total: 0, page: 1, pageSize: 50 }, { qbo: "new" });
    expect(screen.getByText("Everything is exported")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Show all open invoices" })).toHaveAttribute("href", "/accounting?tab=billed");
    expect(screen.queryByRole("button", { name: "Export for QuickBooks" })).toBeNull();
  });

  it("the QuickBooks mark: the date of the file, and Changed after export for an invoice voided or changed since", () => {
    const at = "2026-11-14T18:00:00.123456+00:00";
    const r = show({ tab: "billed", rows: [invoice({ qbo_exported_at: at, updated_at: at }), invoice({ id: "33333333-3333-4333-8333-333333333333", invoice_number: "INV-2611-00013" })], total: 2, page: 1, pageSize: 50 });
    const [first, second] = screen.getAllByRole("row").slice(1);
    expect(first).toHaveTextContent("In QuickBooks file Nov 14, 2026");
    expect(first).not.toHaveTextContent("Changed after export");
    expect(second).not.toHaveTextContent("In QuickBooks file");
    r.unmount();
    show({ tab: "void", rows: [invoice({ status: "void", qbo_exported_at: at, voided_at: "2026-11-15T15:00:00Z", updated_at: "2026-11-15T15:00:00Z", void_reason: "Wrong rate" })], ...page });
    expect(screen.getAllByRole("row")[1]).toHaveTextContent("Changed after export");
  });

  it("the totals line of each tab", () => {
    const t = { count: 2, total_cents: 512_550, overdue_count: 0, overdue_cents: 0 };
    expect(totalsText("ready", t)).toBe("2 loads · $5,125.50 to invoice");
    expect(totalsText("billed", t)).toBe("2 invoices · $5,125.50 open");
    expect(totalsText("paid", { ...t, count: 1 })).toBe("1 invoice · $5,125.50 paid");
    expect(totalsText("void", t)).toBe("2 invoices · $5,125.50");
  });
});

describe("accounting on a phone (docs/mobile.md)", () => {
  it("Ready to bill rows are cards: the load and its amount, the customer and the day, the route, the papers on their own line, Create invoice on the last", () => {
    show({ tab: "ready", rows: [ready()], ...page });
    const tr = screen.getAllByRole("row")[1];
    expect(tr.closest("table")).toHaveAttribute("data-cards");
    const role = (phone: string) => [...tr.querySelectorAll(`td[data-phone="${phone}"]`)].map((td) => td.textContent);
    expect(role("primary")).toEqual(["2611-00012" + "1 void invoice", "$4,125.00"]);
    // The phone's word is drawn by CSS (data-phone-before): the cell's text is the desktop's.
    expect(role("secondary")[1]).toBe("Nov 13, 2026");
    expect(tr.querySelector('[data-phone-before="Delivered"]')).toHaveTextContent("Nov 13, 2026");
    expect(role("tertiary")).toEqual(["Columbus, OH to Portland, OR"]);
    expect(role("line")[0]).toContain("No POD");
    expect(within(tr.querySelector('td[data-phone="actions"]') as HTMLElement).getByRole("button", { name: "Create invoice" })).toBeTruthy();
  });

  it("invoice rows: number and amount first, the due day named, the load and the QuickBooks mark on the third line", () => {
    show({ tab: "billed", rows: [invoice({ qbo_exported_at: "2026-11-14T16:00:00Z", qbo_export_hash: null } as Partial<InvoiceListRow>)], ...page });
    const tr = screen.getAllByRole("row")[1];
    const role = (phone: string) => [...tr.querySelectorAll(`td[data-phone="${phone}"]`)].map((td) => td.textContent);
    expect(role("primary")[0]).toContain("INV-2611-00012");
    expect(role("primary").at(-1)).toBe("$2,000.00");
    expect(role("secondary")[1]).toMatch(/^Due Oct 31, 2026/);
    expect(role("tertiary")[0]).toBe("2611-00012");
    expect(tr.querySelector('[data-phone-before="Load"]')).toHaveTextContent("2611-00012");
    // The QuickBooks mark follows the issue day on the card; the desktop's Issued cell keeps its text.
    const issued = tr.querySelector('[data-phone-before="Issued"]') as HTMLElement;
    expect(issued).toHaveAttribute("data-phone-after", "In QuickBooks file Nov 14, 2026");
    expect(issued).not.toHaveAttribute("data-phone-tone");
    expect(issued.closest("td")?.textContent).not.toContain("QuickBooks");
    expect(within(tr.querySelector('td[data-phone="actions"]') as HTMLElement).getByRole("link", { name: "Open INV-2611-00012" })).toBeTruthy();
  });
});

describe("factoring", () => {
  const FACTORED = { factored_on: "2026-11-10", factor_name: "Demo Factor", factor_fee_cents: 6_000, factor_advance_cents: 194_000 };

  it("a factored invoice carries its mark, date, company and fee; no Void, Remove mark instead", () => {
    show({ tab: "billed", rows: [invoice(FACTORED)], ...page });
    const row = screen.getAllByRole("row")[1];
    expect(within(row).getByText("Factored")).toBeInTheDocument();
    expect(row).toHaveTextContent("Nov 10, 2026 · Demo Factor · fee $60.00");
    expect(row.querySelector("[data-phone-after]")).toHaveAttribute("data-phone-after", "Factored Nov 10, 2026");
    expect(within(row).getByRole("button", { name: "Remove mark" })).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Void" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Mark factored" })).toBeNull();
  });

  it("the open form closes when the mark is set and when it is removed", () => {
    const screenOf = (row: InvoiceListRow) => (
      <RoomScope roomId={ROOM}>
        <AccountingScreen
          state={{ tab: "billed", q: "", page: 1, qbo: null, factored: null }}
          counts={COUNTS}
          totals={NO_TOTALS}
          data={{ tab: "billed", rows: [row], ...page }}
          can={{ edit: true, loads: true }}
          today={TODAY}
          tz={TZ}
        />
      </RoomScope>
    );
    const { rerender } = render(screenOf(invoice()));
    fireEvent.click(screen.getByRole("button", { name: "Mark factored" }));
    expect(screen.getByLabelText("Factoring company")).toBeInTheDocument();
    rerender(screenOf(invoice(FACTORED)));
    expect(screen.queryByLabelText("Factoring company")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove mark" }));
    expect(screen.getByLabelText("Reason")).toBeInTheDocument();
    rerender(screenOf(invoice()));
    expect(screen.queryByLabelText("Reason")).toBeNull();
  });

  it("the filter keeps the tab and shows on Billed and Paid only", () => {
    const { unmount } = show({ tab: "billed", rows: [invoice()], ...page }, { factored: "no" });
    const nav = screen.getByRole("navigation", { name: "Factoring filter" });
    expect(within(nav).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-current")])).toEqual([
      ["All", "/accounting?tab=billed", null],
      ["Factored", "/accounting?tab=billed&factored=yes", null],
      ["Not factored", "/accounting?tab=billed&factored=no", "page"],
    ]);
    unmount();
    show({ tab: "void", rows: [invoice({ status: "void" })], ...page });
    expect(screen.queryByRole("navigation", { name: "Factoring filter" })).toBeNull();
  });

  it("a search keeps the filter; an empty filtered list offers the whole one", () => {
    const { container } = show({ tab: "paid", rows: [], total: 0, page: 1, pageSize: 50 }, { factored: "yes" });
    expect(container.querySelector('input[type="hidden"][name="factored"]')).toHaveValue("yes");
    expect(screen.getByText("No factored invoices")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Show all invoices" })).toHaveAttribute("href", "/accounting?tab=paid");
  });

  it("the chosen invoices make the factoring file's link", () => {
    const B = "44444444-4444-4444-8444-444444444444";
    show({ tab: "billed", rows: [invoice(), invoice({ id: B, invoice_number: "INV-2611-00013" })], ...page, total: 2 });
    expect(screen.queryByRole("link", { name: /Download for factoring/ })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose INV-2611-00012" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose INV-2611-00013" }));
    expect(screen.getByRole("link", { name: "Download for factoring (2)" })).toHaveAttribute("href", `/accounting/factor-export?ids=22222222-2222-4222-8222-222222222222,${B}`);
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose INV-2611-00013" }));
    expect(screen.getByRole("link", { name: "Download for factoring (1)" })).toBeInTheDocument();
  });

  it("nothing to choose on Void and Ready to bill", () => {
    const { unmount } = show({ tab: "void", rows: [invoice({ status: "void" })], ...page });
    expect(screen.queryByRole("checkbox")).toBeNull();
    unmount();
    show({ tab: "ready", rows: [ready()], ...page });
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

describe("a TONU in Ready to bill", () => {
  it("is named, dated from the cancellation and needs only the rate confirmation", () => {
    show({ tab: "ready", rows: [ready({ status: "cancelled", cancelled_at: "2026-11-12T20:00:00Z", delivered_at: null, billing_status: "not_ready", documents_missing: ["rate_confirmation"] })], ...page });
    const row = screen.getAllByRole("row")[1];
    expect(within(row).getByText("TONU")).toBeInTheDocument();
    expect(row).toHaveTextContent("Cancelled Nov 12, 2026");
    expect(within(screen.getByRole("list", { name: "Documents of 2611-00012" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["No rate confirmation"]);
  });
});
