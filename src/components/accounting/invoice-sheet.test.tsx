import { render, screen, within } from "@testing-library/react";
import type { InvoiceLine, InvoiceListRow } from "@/types/database";
import { InvoiceSheet, mcLine } from "./invoice-sheet";

const ROOM = "99999999-9999-4999-8999-999999999999";
const invoice = (over: Partial<InvoiceListRow> = {}): InvoiceListRow =>
  ({
    id: "22222222-2222-4222-8222-222222222222",
    organization_id: ROOM,
    load_id: "11111111-1111-4111-8111-111111111111",
    sequence: 2,
    invoice_number: "INV-2611-00012-2",
    status: "issued",
    customer_id: "c1",
    customer_name: "Uber Freight",
    customer_address_line1: "433 W Van Buren St",
    customer_city: "Chicago",
    customer_state: "IL",
    customer_zip: "60607",
    customer_mc_number: "MC-123456",
    customer_billing_email: "ap@example.test",
    customer_ref: "UF-2207731",
    load_number: "2611-00012",
    pickup_city: "Columbus",
    pickup_state: "OH",
    pickup_on: "2026-11-03",
    delivery_city: "Portland",
    delivery_state: "OR",
    delivery_on: "2026-11-06",
    issued_on: "2026-11-10",
    due_on: "2026-12-10",
    payment_terms_days: 30,
    total_cents: 691_250,
    carrier_name: "Demo Carrier",
    carrier_details: "Demo Carrier LLC\n100 Example Rd\nColumbus, OH 43215\nMC 000000",
    remit_to: "Demo Carrier LLC\nPO Box 100\nColumbus, OH 43216",
    invoice_footer: "Thank you for your business.",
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

const line = (sequence: number, kind: InvoiceLine["kind"], amount_cents: number, description: string | null = null): InvoiceLine => ({
  id: `l${sequence}`,
  organization_id: ROOM,
  invoice_id: "22222222-2222-4222-8222-222222222222",
  sequence,
  kind,
  description,
  amount_cents,
  created_at: "",
  updated_at: "",
});
const LINES = [line(1, "linehaul", 650_000), line(2, "fuel_surcharge", 41_250, "<b>DOE</b> average")];
function show(over: Partial<InvoiceListRow> = {}) {
  return render(<InvoiceSheet invoice={invoice(over)} lines={LINES} tz="America/Chicago" backHref="/accounting?tab=billed" />);
}

describe("the printable invoice", () => {
  it("has the carrier, Remit to, Bill to, the number, dates, route, reference, lines, total and footer, all as text", () => {
    const { container } = show();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Invoice INV-2611-00012-2");
    const from = screen.getByRole("region", { name: "From" });
    expect(from).toHaveTextContent("Demo Carrier LLC");
    expect(from).toHaveTextContent("MC 000000");
    expect(screen.getByRole("region", { name: "Remit to" })).toHaveTextContent("PO Box 100");
    const bill = screen.getByRole("region", { name: "Bill to" });
    expect(bill).toHaveTextContent("Uber Freight");
    expect(bill).toHaveTextContent("433 W Van Buren St");
    expect(bill).toHaveTextContent("Chicago, IL 60607");
    expect(bill).toHaveTextContent("MC-123456");
    const meta = screen.getByRole("region", { name: "Invoice details" });
    // Fix wave 1115, item 7: the invoice number never wraps.
    expect(within(meta).getByText("INV-2611-00012-2")).toHaveClass("whitespace-nowrap");
    for (const t of ["Nov 10, 2026", "Dec 10, 2026", "Net 30", "2611-00012", "UF-2207731"]) expect(meta).toHaveTextContent(t);
    const route = screen.getByRole("region", { name: "Route" });
    expect(route).toHaveTextContent("Columbus, OH · Nov 3, 2026");
    expect(route).toHaveTextContent("Portland, OR · Nov 6, 2026");
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows.map((r) => r.textContent)).toEqual(["DescriptionAmount", "Linehaul$6,500.00", "Fuel surcharge · <b>DOE</b> average$412.50", "Total$6,912.50"]);
    // A description is text, never markup.
    expect(container.querySelector("b")).toBeNull();
    expect(screen.getByText("Thank you for your business.")).toBeInTheDocument();
    expect(screen.queryByText(/^Paid$|^Void$/)).toBeNull();
  });

  it("a Print button and a way back, both hidden in print", () => {
    show();
    const print = screen.getByRole("button", { name: "Print" });
    expect(print.closest(".print\\:hidden")).not.toBeNull();
    expect(screen.getByRole("link", { name: "Back to accounting" })).toHaveAttribute("href", "/accounting?tab=billed");
  });

  it("a paid invoice carries a clear PAID mark with the payment", () => {
    show({ status: "paid", paid_on: "2026-11-20", paid_cents: 691_250, payment_method: "ach", payment_reference: "ACH 2611000012" });
    const mark = screen.getByRole("status");
    expect(mark).toHaveTextContent("Paid");
    expect(mark).toHaveTextContent("Nov 20, 2026 · ACH · ACH 2611000012");
  });

  it("a void invoice carries a clear VOID mark with the reason", () => {
    show({ status: "void", voided_at: "2026-11-12T16:00:00Z", void_reason: "Wrong rate" });
    const mark = screen.getByRole("status");
    expect(mark).toHaveTextContent("Void");
    expect(mark).toHaveTextContent("Nov 12, 2026 · Wrong rate");
  });

  it("issued without settings: the room's name at issue stands in for the carrier, and the screen says where to add details", () => {
    show({ carrier_details: null, remit_to: null, invoice_footer: null });
    expect(screen.getByRole("region", { name: "From" })).toHaveTextContent("Demo Carrier");
    expect(screen.queryByRole("region", { name: "Remit to" })).toBeNull();
    expect(screen.queryByText("Thank you for your business.")).toBeNull();
    expect(screen.getByText("Issued without company details or Remit to. Add them in Settings, Accounting, for new invoices.")).toBeInTheDocument();
  });

  it("prints only the invoice's own snapshot of the room's lines (the settings as they are now are not an input)", () => {
    show({ carrier_name: "Old Name LLC", carrier_details: null, remit_to: "Old Factor LLC\nPO Box 7", invoice_footer: "Old notice" });
    expect(screen.getByRole("region", { name: "From" })).toHaveTextContent("Old Name LLC");
    expect(screen.getByRole("region", { name: "Remit to" })).toHaveTextContent("Old Factor LLC");
    expect(screen.getByRole("region", { name: "Remit to" })).not.toHaveTextContent("Demo Carrier LLC");
    expect(screen.getByText("Old notice")).toBeInTheDocument();
    expect(screen.queryByText("Thank you for your business.")).toBeNull();
  });
});

describe("mcLine (fix wave 1115, item 7: the number under Bill to is the customer's MC, labelled)", () => {
  it("labels bare digits, keeps a value that names itself", () => {
    expect(mcLine("91000322")).toBe("MC 91000322");
    expect(mcLine("MC-123456")).toBe("MC-123456");
  });
});
