import { fireEvent, render, screen, within } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import type { LoadPendingCharge, LoadStatus } from "@/types/database";

vi.mock("@/lib/actions/pending-charges", () => ({ addPendingCharge: vi.fn(), decidePendingCharge: vi.fn() }));

import { PendingCharges } from "./pending-charges";

const LOAD = "22222222-2222-4222-8222-222222222222";
const row = (n: number, o: Partial<LoadPendingCharge> = {}): LoadPendingCharge => ({
  id: `3333333${n}-3333-4333-8333-333333333333`, organization_id: "o", load_id: LOAD, kind: "detention", amount_cents: 15000, description: null, status: "pending",
  created_by: null, decided_at: null, decided_by: null, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", ...o,
});
const show = (p: { charges?: LoadPendingCharge[]; edit?: boolean; status?: LoadStatus }) =>
  render(
    <RoomScope roomId="99999999-9999-4999-8999-999999999999">
      <PendingCharges loadId={LOAD} status={p.status ?? "delivered"} charges={p.charges ?? []} edit={p.edit ?? true} />
    </RoomScope>,
  );

describe("PendingCharges", () => {
  it("lists the rows with their own total", () => {
    show({ charges: [row(1, { description: "3 h" }), row(2, { kind: "lumper", amount_cents: 5000 })] });
    expect(screen.getByRole("heading", { name: "Pending charges" })).toBeInTheDocument();
    expect(screen.getByText("Detention · 3 h")).toBeInTheDocument();
    expect(screen.getByText("Pending total").nextElementSibling).toHaveTextContent("$200.00");
    expect(screen.getByRole("button", { name: "Approve Detention $150.00" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject Lumper $50.00" })).toBeInTheDocument();
  });

  it("no buttons without loads edit; nothing at all when the list is empty too", () => {
    const { rerender } = show({ charges: [row(1)], edit: false });
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<PendingCharges loadId={LOAD} status="delivered" charges={[]} edit={false} />);
    expect(screen.queryByText("Pending charges")).toBeNull();
  });

  it("offers the 11 kinds on a live load, TONU only on a cancelled one, where other rows can only be rejected", () => {
    const first = show({});
    fireEvent.click(screen.getByRole("button", { name: "Add pending charge" }));
    expect(within(screen.getByLabelText("Kind")).getAllByRole("option")).toHaveLength(11);
    first.unmount();
    show({ status: "cancelled", charges: [row(1), row(2, { kind: "tonu" })] });
    expect(screen.queryByRole("button", { name: /Approve Detention/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Reject Detention/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Approve TONU/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add pending charge" }));
    expect(within(screen.getByLabelText("Kind")).getAllByRole("option").map((o) => o.textContent)).toEqual(["TONU"]);
  });
});
