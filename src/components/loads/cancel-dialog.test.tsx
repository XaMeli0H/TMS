import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";

vi.mock("@/lib/actions/loads", () => ({ cancelLoad: vi.fn(async () => ({})) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { cancelLoad } from "@/lib/actions/loads";
import { CancelDialog } from "./cancel-dialog";

const ROOM_ID = "11111111-1111-4111-8111-111111111111";
const LOAD_ID = "55555555-5555-4555-8555-555555555555";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(cleanup);

describe("CancelDialog", () => {
  it("says the reason is missing in the words of its label (E-5)", async () => {
    vi.mocked(cancelLoad).mockResolvedValue({ fieldErrors: { note: "note_required" }, values: { note: "" } });
    render(
      <RoomScope roomId={ROOM_ID}>
        <CancelDialog loadId={LOAD_ID} loadNumber="2611-00184" updatedAt="2026-11-11T20:10:00Z" closeHref="/loads" returnTo="/loads?cancel=1" />
      </RoomScope>,
    );
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Cancel load" }).closest("form") as HTMLFormElement);
    });
    expect(screen.getByText("Add a reason.")).toBeInTheDocument();
    expect(screen.queryByText("Add a note.")).toBeNull();
  });
});
