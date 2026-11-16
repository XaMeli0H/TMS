import { act, fireEvent, render, screen } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import { ActionError } from "@/lib/actions/action-error";

vi.mock("@/lib/actions/safety", () => ({ closeAccident: vi.fn(async () => ({ error: "stale_record" })) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));

import { closeAccident } from "@/lib/actions/safety";
import { CloseAccidentDialog } from "./close-accident-dialog";

const ROOM = "99999999-9999-4999-8999-999999999999";
const ID = "33333333-3333-4333-8333-333333333333";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

function dialog() {
  return render(
    <RoomScope roomId={ROOM}>
      <CloseAccidentDialog id={ID} updatedAt="2026-11-15T10:00:00.1Z" title="Close accident on Sat 11/14 08:15" closeHref="/safety/accidents?id=a" returnTo="/safety/accidents?id=a&tab=closed" />
    </RoomScope>,
  );
}

describe("CloseAccidentDialog", () => {
  it("posts the accident, its version, the note and the room; a stale card says so and keeps the note", async () => {
    dialog();
    fireEvent.change(screen.getByLabelText("Closing note"), { target: { value: "Claim paid." } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Close accident" }));
    });
    const form = vi.mocked(closeAccident).mock.calls.at(-1)![1] as FormData;
    expect(Object.fromEntries(form)).toMatchObject({ id: ID, updated_at: "2026-11-15T10:00:00.1Z", closing_note: "Claim paid.", room_id: ROOM, returnTo: "/safety/accidents?id=a&tab=closed" });
    expect(await screen.findByText("Someone else changed this record. Reload it and try again.")).toBeTruthy();
    expect(screen.getByLabelText("Closing note")).toHaveValue("Claim paid.");
  });

  it("a lost right keeps the dialog open with the note", async () => {
    vi.mocked(closeAccident).mockRejectedValueOnce(new ActionError("forbidden"));
    dialog();
    fireEvent.change(screen.getByLabelText("Closing note"), { target: { value: "x" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Close accident" }));
    });
    expect(await screen.findByText("You don't have access to this.")).toBeTruthy();
    expect(screen.getByLabelText("Closing note")).toHaveValue("x");
  });

  it("a blank note is refused under the field (ACC-4)", async () => {
    vi.mocked(closeAccident).mockResolvedValueOnce({ fieldErrors: { closing_note: "closing_note_required" }, values: { closing_note: "" } });
    dialog();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Close accident" }));
    });
    expect(await screen.findByText("Add a closing note.")).toBeTruthy();
    expect(screen.getByLabelText("Closing note")).toBeRequired();
  });
});
