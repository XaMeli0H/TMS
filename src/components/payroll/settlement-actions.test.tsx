import { act, fireEvent, render, screen } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import type { SettlementStatus } from "@/types/database";

vi.mock("@/lib/actions/payroll", () => ({
  addSettlementItem: vi.fn(async () => ({})),
  approveSettlement: vi.fn(async () => ({ error: "week_not_ended" })),
  markSettlementPaid: vi.fn(async () => ({ fieldErrors: { paid_on: "settlement_paid_date_invalid" }, values: { paid_on: "2026-11-16", payment_method: "check", payment_reference: "" } })),
  markSettlementSent: vi.fn(async () => ({})),
  recalculateSettlement: vi.fn(async () => ({})),
  removeSettlementItem: vi.fn(async () => ({})),
  voidSettlement: vi.fn(async () => ({})),
}));

import { approveSettlement, markSettlementPaid } from "@/lib/actions/payroll";
import { SettlementActions } from "./settlement-actions";

const ROOM = "99999999-9999-4999-8999-999999999999";
const ST = "33333333-3333-4333-8333-333333333333";
const VERSION = "2026-11-18T10:00:00.123Z";

const posted = (fn: unknown) => {
  const calls = vi.mocked(fn as (p: unknown, f: FormData) => Promise<unknown>).mock.calls;
  return Object.fromEntries(calls.at(-1)![1] as FormData) as Record<string, string>;
};

function actions(status: SettlementStatus, sent: string | null = null) {
  return render(
    <RoomScope roomId={ROOM}>
      <SettlementActions s={{ id: ST, settlement_number: "ST-2611-0004", status, updated_at: VERSION, week_end: "2026-11-16", pay_on: "2026-11-20", sent_at: sent }} today="2026-11-18" loads={[]} />
    </RoomScope>,
  );
}
const buttons = () => screen.queryAllByRole("button").map((b) => b.textContent);

describe("SettlementActions", () => {
  it.each([
    ["draft", null, ["Approve", "Recalculate", "Add amount", "Void"]],
    ["approved", null, ["Mark paid", "Mark sent", "Void"]],
    ["approved", "2026-11-18T12:00:00Z", ["Mark paid", "Void"]],
    ["paid", null, ["Mark sent", "Void"]],
    ["paid", "2026-11-18T12:00:00Z", ["Void"]],
    ["void", null, []],
  ] as const)("offers what a %s settlement (sent %s) allows", (status, sent, want) => {
    actions(status, sent);
    expect(buttons()).toEqual(want);
  });

  it("posts the settlement, its version and the room; the refusal shows in the card", async () => {
    actions("draft");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Approve" })));
    expect(posted(approveSettlement)).toMatchObject({ id: ST, updated_at: VERSION, room_id: ROOM });
    expect(await screen.findByRole("alert")).toHaveTextContent("The week has not ended yet.");
  });

  it("keeps the payment form's fields after a refused day, with the payroll sentence under it", async () => {
    actions("approved");
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    expect(screen.getByLabelText("Paid on")).toHaveValue("11/18/2026");
    fireEvent.change(screen.getByLabelText("Paid on"), { target: { value: "11/16/2026" } });
    fireEvent.change(screen.getByLabelText("Method"), { target: { value: "check" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save payment" })));
    expect(posted(markSettlementPaid)).toMatchObject({ paid_on: "2026-11-16", payment_method: "check" });
    expect(await screen.findByText("Use a payment date after the week ends, through today.")).toBeInTheDocument();
    expect(screen.getByLabelText("Paid on")).toHaveValue("11/16/2026");
    expect(screen.getByLabelText("Method")).toHaveValue("check");
  });
});
