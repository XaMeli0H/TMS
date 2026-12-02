import { act, fireEvent, render, screen } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";

vi.mock("@/lib/actions/accounting", () => ({ saveAccountingSettings: vi.fn(async () => ({})) }));

import { saveAccountingSettings } from "@/lib/actions/accounting";
import { AccountingSettingsForm } from "./accounting-settings-form";

const ROOM = "99999999-9999-4999-8999-999999999999";
const STORED = { carrier_details: "Demo Carrier LLC\nColumbus, OH", remit_to: "PO Box 100", invoice_footer: null, default_payment_terms_days: 30, factor_name: "Demo Factor", factor_fee_percent: 2.5, updated_at: "2026-11-15T10:00:00.123Z" };

function show(p: { settings?: typeof STORED | null; readOnly?: boolean } = {}) {
  return render(
    <RoomScope roomId={ROOM}>
      <AccountingSettingsForm settings={p.settings === undefined ? STORED : p.settings} readOnly={p.readOnly ?? false} />
    </RoomScope>,
  );
}

describe("Settings → Accounting", () => {
  it("shows the stored values and posts them with the row's version", async () => {
    show();
    expect(screen.getByLabelText("Carrier details")).toHaveValue("Demo Carrier LLC\nColumbus, OH");
    expect(screen.getByLabelText("Remit to")).toHaveValue("PO Box 100");
    expect(screen.getByLabelText("Invoice footer")).toHaveValue("");
    expect(screen.getByLabelText("Default payment terms (days)")).toHaveValue("30");
    expect(screen.getByLabelText("Factoring company")).toHaveValue("Demo Factor");
    expect(screen.getByLabelText("Usual factoring fee (%)")).toHaveValue("2.5");
    fireEvent.change(screen.getByLabelText("Invoice footer"), { target: { value: "Thank you." } });
    await act(async () => {
      fireEvent.submit(screen.getByRole("form", { name: "Accounting settings" }));
    });
    const posted = Object.fromEntries(vi.mocked(saveAccountingSettings).mock.calls.at(-1)![1] as FormData);
    expect(posted).toMatchObject({ carrier_details: "Demo Carrier LLC\nColumbus, OH", remit_to: "PO Box 100", invoice_footer: "Thank you.", default_payment_terms_days: "30", factor_name: "Demo Factor", factor_fee_percent: "2.5", updated_at: STORED.updated_at, room_id: ROOM });
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
  });

  it("before the first save: 30 days and an empty version", async () => {
    show({ settings: null });
    expect(screen.getByLabelText("Default payment terms (days)")).toHaveValue("30");
    await act(async () => {
      fireEvent.submit(screen.getByRole("form", { name: "Accounting settings" }));
    });
    expect(Object.fromEntries(vi.mocked(saveAccountingSettings).mock.calls.at(-1)![1] as FormData)).toMatchObject({ updated_at: "" });
  });

  it("a field error lands under its field and keeps what was typed", async () => {
    vi.mocked(saveAccountingSettings).mockResolvedValueOnce({ fieldErrors: { default_payment_terms_days: "out_of_range" }, values: { default_payment_terms_days: "400", carrier_details: "X" } });
    show();
    await act(async () => {
      fireEvent.submit(screen.getByRole("form", { name: "Accounting settings" }));
    });
    expect(screen.getByLabelText("Default payment terms (days)")).toHaveValue("400");
    expect(screen.getByLabelText("Default payment terms (days)")).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("read-only without admin edit", () => {
    show({ readOnly: true });
    expect(screen.getByLabelText("Carrier details")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByText("You can view these settings. Ask an admin to change them.")).toBeInTheDocument();
  });
});
