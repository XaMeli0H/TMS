import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import { ActionError } from "@/lib/actions/action-error";

vi.mock("@/lib/actions/accounting", () => ({
  createInvoice: vi.fn(async () => ({ invoiceId: "i1" })),
  markInvoicePaid: vi.fn(async () => ({})),
  voidInvoice: vi.fn(async () => ({})),
  factorInvoice: vi.fn(async () => ({})),
  unfactorInvoice: vi.fn(async () => ({})),
}));

import { createInvoice, factorInvoice, markInvoicePaid, unfactorInvoice, voidInvoice } from "@/lib/actions/accounting";
import { CreateInvoiceAction, InvoiceActions } from "./invoice-forms";

const ROOM = "99999999-9999-4999-8999-999999999999";
const LOAD = "11111111-1111-4111-8111-111111111111";
const INVOICE = "22222222-2222-4222-8222-222222222222";
const VERSION = "2026-11-15T10:00:00.123Z";
const INV = { id: INVOICE, invoice_number: "INV-2611-00012", total_cents: 250_050, issued_on: "2026-11-10" };

const posted = (fn: unknown) => {
  const calls = vi.mocked(fn as (p: unknown, f: FormData) => Promise<unknown>).mock.calls;
  return Object.fromEntries(calls.at(-1)![1] as FormData) as Record<string, string>;
};

function create() {
  return render(
    <RoomScope roomId={ROOM}>
      <CreateInvoiceAction load={{ id: LOAD, load_number: "2611-00012", updated_at: VERSION }} today="2026-11-15" />
    </RoomScope>,
  );
}

type Offers = { markPaid: boolean; void: boolean; factor?: boolean; unfactor?: boolean };
function actions(offers: Offers = { markPaid: true, void: true }) {
  return render(
    <RoomScope roomId={ROOM}>
      <InvoiceActions invoice={INV} loadVersion={VERSION} offers={offers} today="2026-11-15" factorDefaults={{ name: "Demo Factor", feePercent: 3 }} />
    </RoomScope>,
  );
}

describe("Create invoice", () => {
  it("a load without its papers shows the button off with the papers it needs, and never posts", () => {
    render(
      <RoomScope roomId={ROOM}>
        <CreateInvoiceAction load={{ id: LOAD, load_number: "2611-00012", updated_at: VERSION }} today="2026-11-15" missing={["bol", "pod"]} />
      </RoomScope>,
    );
    const button = screen.getByRole("button", { name: "Create invoice" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription("Add the BOL and POD before invoicing.");
    fireEvent.click(button);
    expect(screen.queryByRole("form")).toBeNull();
    expect(createInvoice).not.toHaveBeenCalled();
  });

  it("opens a small form: the invoice date is optional (empty means today), and posts the load and its version", async () => {
    create();
    expect(screen.queryByRole("form")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create invoice" }));
    const form = screen.getByRole("form", { name: "Create invoice for 2611-00012" });
    const date = within(form).getByLabelText("Invoice date");
    expect(date).toHaveAttribute("placeholder", "MM/DD/YYYY");
    expect(document.getElementById(`${date.id}-value`)).toHaveAttribute("max", "2026-11-15");
    expect(date).not.toBeRequired();
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(posted(createInvoice)).toMatchObject({ load_id: LOAD, updated_at: VERSION, issued_on: "", room_id: ROOM });
  });

  it("shows a refusal and keeps what was typed", async () => {
    vi.mocked(createInvoice).mockResolvedValueOnce({ fieldErrors: { issued_on: "issue_date_invalid" }, values: { issued_on: "2026-10-01" } });
    create();
    fireEvent.click(screen.getByRole("button", { name: "Create invoice" }));
    const form = screen.getByRole("form", { name: "Create invoice for 2611-00012" });
    fireEvent.change(within(form).getByLabelText("Invoice date"), { target: { value: "2026-10-01" } });
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(screen.getByText("Use an invoice date from the delivery day through today.")).toBeInTheDocument();
    expect(within(screen.getByRole("form")).getByLabelText("Invoice date")).toHaveValue("10/01/2026");
  });

  it("a guard refusal becomes the form's error, never a thrown page", async () => {
    vi.mocked(createInvoice).mockRejectedValueOnce(new ActionError("forbidden"));
    create();
    fireEvent.click(screen.getByRole("button", { name: "Create invoice" }));
    await act(async () => {
      fireEvent.submit(screen.getByRole("form"));
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/permission|not allowed|access/i);
  });
});

describe("Mark paid and Void", () => {
  it("offer only what `offers` allows", () => {
    actions({ markPaid: false, void: true });
    expect(screen.queryByRole("button", { name: "Mark paid" })).toBeNull();
    expect(screen.getByRole("button", { name: "Void" })).toBeInTheDocument();
  });

  it("Mark paid: today's date and the whole total are filled in; method required; posts the invoice and the load's version", async () => {
    actions();
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    const form = screen.getByRole("form", { name: "Mark INV-2611-00012 paid" });
    expect(within(form).getByLabelText("Payment date")).toHaveValue("11/15/2026");
    expect(document.getElementById(`${within(form).getByLabelText("Payment date").id}-value`)).toHaveAttribute("min", "2026-11-10");
    expect(within(form).getByLabelText("Amount ($)")).toHaveValue("2500.50");
    const method = within(form).getByLabelText("Method") as HTMLSelectElement;
    expect([...method.options].map((o) => o.text)).toEqual(["Choose a method", "ACH", "Check", "Wire", "Factoring", "Other"]);
    fireEvent.change(method, { target: { value: "check" } });
    fireEvent.change(within(form).getByLabelText("Reference"), { target: { value: "Check 1042" } });
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(posted(markInvoicePaid)).toMatchObject({ id: INVOICE, updated_at: VERSION, paid_on: "2026-11-15", amount: "2500.50", payment_method: "check", payment_reference: "Check 1042", room_id: ROOM });
  });

  it("Mark paid: a field refusal lands under its field", async () => {
    vi.mocked(markInvoicePaid).mockResolvedValueOnce({ fieldErrors: { amount: "amount_mismatch" }, values: { paid_on: "2026-11-15", amount: "100", payment_method: "ach" } });
    actions();
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    await act(async () => {
      fireEvent.submit(screen.getByRole("form", { name: "Mark INV-2611-00012 paid" }));
    });
    expect(screen.getByText("The payment must equal the invoice total. Partial payments are not supported.")).toBeInTheDocument();
    expect(screen.getByLabelText("Amount ($)")).toHaveValue("100");
  });

  it("Void: a required reason, posted with the invoice", async () => {
    actions();
    fireEvent.click(screen.getByRole("button", { name: "Void" }));
    const form = screen.getByRole("form", { name: "Void INV-2611-00012" });
    const reason = within(form).getByLabelText("Reason");
    expect(reason).toBeRequired();
    expect(reason).toHaveAttribute("maxLength", "500");
    fireEvent.change(reason, { target: { value: "Wrong rate" } });
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(posted(voidInvoice)).toMatchObject({ id: INVOICE, updated_at: VERSION, reason: "Wrong rate", room_id: ROOM });
  });

  it("one form at a time; Cancel closes it", () => {
    actions();
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    fireEvent.click(screen.getByRole("button", { name: "Void" }));
    expect(screen.queryByRole("form", { name: "Mark INV-2611-00012 paid" })).toBeNull();
    fireEvent.click(within(screen.getByRole("form", { name: "Void INV-2611-00012" })).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form")).toBeNull();
  });
});

describe("Mark factored and Remove mark", () => {
  it("Mark factored: today, the settings' company, its fee and the rest as the advance; posts the invoice", async () => {
    actions({ markPaid: true, void: true, factor: true, unfactor: false });
    expect(screen.queryByRole("button", { name: "Remove mark" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mark factored" }));
    const form = screen.getByRole("form", { name: "Mark INV-2611-00012 factored" });
    expect(within(form).getByLabelText("Factored on")).toHaveValue("11/15/2026");
    expect(document.getElementById(`${within(form).getByLabelText("Factored on").id}-value`)).toHaveAttribute("min", "2026-11-10");
    expect(within(form).getByLabelText("Factoring company")).toHaveValue("Demo Factor");
    expect(within(form).getByLabelText("Fee ($)")).toHaveValue("75.02");
    expect(within(form).getByLabelText("Advance ($)")).toHaveValue("2425.48");
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(posted(factorInvoice)).toMatchObject({ id: INVOICE, updated_at: VERSION, factored_on: "2026-11-15", factor_name: "Demo Factor", fee: "75.02", advance: "2425.48", room_id: ROOM });
  });

  it("without a usual fee the fee and the advance start empty", () => {
    render(
      <RoomScope roomId={ROOM}>
        <InvoiceActions invoice={INV} loadVersion={VERSION} offers={{ markPaid: true, void: true, factor: true }} today="2026-11-15" />
      </RoomScope>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Mark factored" }));
    expect(screen.getByLabelText("Factoring company")).toHaveValue("");
    expect(screen.getByLabelText("Fee ($)")).toHaveValue("");
    expect(screen.getByLabelText("Advance ($)")).toHaveValue("");
  });

  it("a refused amount lands under its field and keeps what was typed", async () => {
    vi.mocked(factorInvoice).mockResolvedValueOnce({ fieldErrors: { advance: "factor_amounts_invalid" }, values: { advance: "9999" } });
    actions({ markPaid: true, void: true, factor: true });
    fireEvent.click(screen.getByRole("button", { name: "Mark factored" }));
    await act(async () => {
      fireEvent.submit(screen.getByRole("form"));
    });
    expect(screen.getByLabelText("Advance ($)")).toHaveValue("9999");
    expect(screen.getByLabelText("Advance ($)")).toHaveAttribute("aria-invalid", "true");
  });

  it("Remove mark: a required reason", async () => {
    actions({ markPaid: true, void: false, factor: false, unfactor: true });
    expect(screen.queryByRole("button", { name: "Mark factored" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove mark" }));
    const form = screen.getByRole("form", { name: "Remove the factored mark of INV-2611-00012" });
    expect(within(form).getByLabelText("Reason")).toBeRequired();
    fireEvent.change(within(form).getByLabelText("Reason"), { target: { value: "Bought back" } });
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(posted(unfactorInvoice)).toMatchObject({ id: INVOICE, updated_at: VERSION, reason: "Bought back", room_id: ROOM });
  });
});
