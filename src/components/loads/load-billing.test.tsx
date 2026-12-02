import { render, screen, within } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import type { BillingStatus, LoadInvoiceSummary, LoadStatus } from "@/types/database";

vi.mock("@/lib/actions/accounting", () => ({ createInvoice: vi.fn(), markInvoicePaid: vi.fn(), voidInvoice: vi.fn(), factorInvoice: vi.fn(), unfactorInvoice: vi.fn() }));

import { LoadBilling } from "./load-billing";

const ROOM = "99999999-9999-4999-8999-999999999999";
const LOAD = "11111111-1111-4111-8111-111111111111";

const inv = (sequence: number, status: LoadInvoiceSummary["status"], over: Partial<LoadInvoiceSummary> = {}): LoadInvoiceSummary => ({
  id: `2222222${sequence}-2222-4222-8222-222222222222`,
  organization_id: ROOM,
  load_id: LOAD,
  sequence,
  invoice_number: `INV-2611-00012${sequence > 1 ? `-${sequence}` : ""}`,
  status,
  issued_on: "2026-11-10",
  due_on: "2026-12-10",
  paid_on: status === "paid" ? "2026-11-14" : null,
  created_at: "2026-11-10T15:00:00Z",
  ...over,
});

function show(p: { status?: LoadStatus; billing: BillingStatus; invoices?: LoadInvoiceSummary[]; bill?: boolean; view?: boolean; missing?: ("rate_confirmation" | "bol" | "pod")[] }) {
  return render(
    <RoomScope roomId={ROOM}>
      <LoadBilling
        load={{ id: LOAD, load_number: "2611-00012", updated_at: "2026-11-15T10:00:00Z", status: p.status ?? "delivered", billing_status: p.billing, total_cents: 250_000 }}
        invoices={p.invoices ?? []}
        can={{ bill: p.bill ?? true, accountingView: p.view ?? p.bill ?? true }}
        today="2026-11-15"
        statusHref={`/loads?id=${LOAD}&status=1`}
        papersMissing={p.missing}
      />
    </RoomScope>,
  );
}

const section = () => screen.getByRole("region", { name: "Billing" });

describe("the card's Billing section", () => {
  it("is not there before delivery", () => {
    show({ status: "loaded", billing: "not_ready" });
    expect(screen.queryByRole("region", { name: "Billing" })).toBeNull();
  });

  it("not ready to bill: accounting is pointed to the status dialog; nobody else gets a control", () => {
    const r = show({ billing: "missing_paperwork" });
    expect(within(section()).getByText("Move this load to Ready to bill to create its invoice.")).toBeInTheDocument();
    expect(within(section()).getByRole("link", { name: "Move to Ready to bill" })).toHaveAttribute("href", `/loads?id=${LOAD}&status=1`);
    r.unmount();
    show({ billing: "missing_paperwork", bill: false });
    expect(within(section()).getByText("No invoice yet.")).toBeInTheDocument();
    expect(within(section()).queryByRole("link")).toBeNull();
  });

  it("company rules: the papers an invoice still needs are said beside Create invoice", () => {
    const r = show({ billing: "ready_to_bill", missing: ["bol", "pod"] });
    expect(within(section()).getByText("Add the BOL and POD before invoicing.")).toHaveClass("text-warn");
    expect(within(section()).getByRole("button", { name: "Create invoice" })).toBeInTheDocument();
    r.unmount();
    show({ billing: "ready_to_bill", missing: [] });
    expect(within(section()).queryByText(/before invoicing/)).toBeNull();
  });

  it("ready to bill: Create invoice for accounting editors", () => {
    const r = show({ billing: "ready_to_bill" });
    expect(within(section()).getByRole("button", { name: "Create invoice" })).toBeInTheDocument();
    r.unmount();
    show({ billing: "ready_to_bill", bill: false, view: true });
    expect(within(section()).queryByRole("button")).toBeNull();
    expect(within(section()).getByText("Ready to bill. Accounting creates the invoice.")).toBeInTheDocument();
  });

  it("billed: the number links to the printable invoice for accounting viewers, with state and due date; Mark paid and Void for editors", () => {
    const r = show({ billing: "billed", invoices: [inv(2, "issued"), inv(1, "void")] });
    const s = section();
    expect(within(s).getByRole("link", { name: "INV-2611-00012-2" })).toHaveAttribute("href", `/accounting/invoices/${inv(2, "issued").id}`);
    expect(s).toHaveTextContent("Issued");
    expect(s).toHaveTextContent("Due Dec 10, 2026");
    expect(within(s).getByRole("button", { name: "Mark paid" })).toBeInTheDocument();
    expect(within(s).getByRole("button", { name: "Void" })).toBeInTheDocument();
    // The voided invoice is listed, plain.
    expect(s).toHaveTextContent("INV-2611-00012 · Void");
    r.unmount();

    // Loads view without accounting view: the number as text, nothing to press.
    show({ billing: "billed", invoices: [inv(1, "issued")], bill: false, view: false });
    expect(within(section()).queryByRole("link")).toBeNull();
    expect(section()).toHaveTextContent("INV-2611-00012");
    expect(within(section()).queryByRole("button")).toBeNull();
  });

  it("an overdue invoice says so", () => {
    show({ billing: "billed", invoices: [inv(1, "issued", { due_on: "2026-11-12" })], bill: false });
    expect(section()).toHaveTextContent("Overdue 3 days");
  });

  it("paid: the payment date, nothing to press", () => {
    show({ billing: "paid", invoices: [inv(1, "paid")] });
    expect(section()).toHaveTextContent("Paid Nov 14, 2026");
    expect(within(section()).queryByRole("button")).toBeNull();
  });
});
