import { act, fireEvent, render, screen } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import { ActionError } from "@/lib/actions/action-error";

vi.mock("@/lib/actions/safety", () => ({ setAccidentStatus: vi.fn(async () => ({ error: "stale_record", values: { status: "in_repair" } })) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));

import { setAccidentStatus } from "@/lib/actions/safety";
import { AccidentStatusForm } from "./accident-status-form";

const ROOM = "99999999-9999-4999-8999-999999999999";
const ID = "33333333-3333-4333-8333-333333333333";

function form() {
  return render(
    <RoomScope roomId={ROOM}>
      <AccidentStatusForm id={ID} updatedAt="2026-11-15T10:00:00.1Z" status="waiting_insurance" returnTo="/safety/accidents?id=a" />
    </RoomScope>,
  );
}

describe("AccidentStatusForm", () => {
  it("offers the four open statuses with the current one selected", () => {
    form();
    const select = screen.getByLabelText("Status") as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["open", "waiting_police_report", "waiting_insurance", "in_repair"]);
    expect(select.value).toBe("waiting_insurance");
  });

  it("posts the status, the version and the room; a stale card says so and keeps the chosen status", async () => {
    form();
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "in_repair" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Change status" }));
    });
    const posted = vi.mocked(setAccidentStatus).mock.calls.at(-1)![1] as FormData;
    expect(Object.fromEntries(posted)).toMatchObject({ id: ID, updated_at: "2026-11-15T10:00:00.1Z", status: "in_repair", room_id: ROOM, returnTo: "/safety/accidents?id=a" });
    expect(await screen.findByText("Someone else changed this record. Reload it and try again.")).toBeTruthy();
    expect(screen.getByLabelText("Status")).toHaveValue("in_repair");
  });

  it("a lost right is said in the form", async () => {
    vi.mocked(setAccidentStatus).mockRejectedValueOnce(new ActionError("forbidden"));
    form();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Change status" }));
    });
    expect(await screen.findByText("You don't have access to this.")).toBeTruthy();
  });
});
