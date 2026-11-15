import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import type { RepairStatus } from "@/types/database";

vi.mock("@/lib/actions/maintenance", () => ({
  advanceRepairOrder: vi.fn(async () => ({})),
  stepBackRepairOrder: vi.fn(async () => ({ fieldErrors: { note: "note_required" }, values: { note: "" } })),
  cancelRepairOrder: vi.fn(async () => ({})),
}));

import { advanceRepairOrder, stepBackRepairOrder } from "@/lib/actions/maintenance";
import { RepairActions } from "./repair-actions";

const ROOM = "99999999-9999-4999-8999-999999999999";
const RO = "33333333-3333-4333-8333-333333333333";
const VERSION = "2026-11-15T10:00:00.123Z";

const posted = (fn: unknown) => {
  const calls = vi.mocked(fn as (p: unknown, f: FormData) => Promise<unknown>).mock.calls;
  return Object.fromEntries(calls.at(-1)![1] as FormData) as Record<string, string>;
};

function actions(status: RepairStatus, costs: { parts_cents: number | null; labor_cents: number | null } = { parts_cents: null, labor_cents: null }) {
  return render(
    <RoomScope roomId={ROOM}>
      <RepairActions r={{ id: RO, ro_number: "RO-2611-0007", status, updated_at: VERSION, reported_on: "2026-11-10", ...costs }} today="2026-11-15" />
    </RoomScope>,
  );
}
const buttons = () => screen.queryAllByRole("button").map((b) => b.textContent);

describe("RepairActions", () => {
  it("offers what the state allows: the next step, a step back, a cancel", () => {
    expect((actions("reported"), buttons())).toEqual(["Schedule", "Cancel repair"]);
  });
  it.each([
    ["scheduled", ["Start service", "Step back", "Cancel repair"]],
    ["in_service", ["Complete", "Step back", "Cancel repair"]],
    ["completed", ["Step back"]],
    ["cancelled", []],
  ] as const)("%s: %j", (status, want) => {
    actions(status);
    expect(buttons()).toEqual(want);
  });

  it("Schedule posts the repair order, its version and the room at once", async () => {
    actions("reported");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Schedule" })));
    expect(posted(advanceRepairOrder)).toEqual({ id: RO, updated_at: VERSION, room_id: ROOM });
  });

  it("Complete opens a form with today and the stored costs in dollars, and posts them", async () => {
    actions("in_service", { parts_cents: 12_050, labor_cents: null });
    fireEvent.click(screen.getByRole("button", { name: "Complete" }));
    const form = screen.getByRole("form", { name: "Complete RO-2611-0007" });
    expect(within(form).getByLabelText("Completed on")).toHaveValue("2026-11-15");
    expect(within(form).getByLabelText("Parts ($)")).toHaveValue("120.50");
    expect(within(form).getByLabelText("Labor ($)")).toHaveValue("");
    fireEvent.change(within(form).getByLabelText("Labor ($)"), { target: { value: "80" } });
    await act(async () => fireEvent.click(within(form).getByRole("button", { name: "Complete repair" })));
    expect(posted(advanceRepairOrder)).toMatchObject({ id: RO, completed_on: "2026-11-15", parts: "120.50", labor: "80" });
  });

  it("Step back asks for a note and shows the refusal under it", async () => {
    actions("completed");
    fireEvent.click(screen.getByRole("button", { name: "Step back" }));
    const form = screen.getByRole("form", { name: "Step back RO-2611-0007" });
    expect(within(form).getByText("Back to In service.")).toBeInTheDocument();
    await act(async () => fireEvent.click(within(form).getByRole("button", { name: "Step back" })));
    expect(stepBackRepairOrder).toHaveBeenCalled();
    expect(within(screen.getByRole("form", { name: "Step back RO-2611-0007" })).getByText("Add a note.")).toBeInTheDocument();
  });
});
