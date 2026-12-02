import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TRUCK_STATUSES } from "@/lib/trucks/model";

const ID = "77777777-7777-4777-8777-777777777777";
const push = vi.fn();
const refresh = vi.fn();
let search = "tab=active&id=" + ID;
const setRecordStatus = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
  usePathname: () => "/trucks",
  useSearchParams: () => new URLSearchParams(search),
}));
vi.mock("@/lib/actions/record-status", () => ({ setRecordStatus: (...a: unknown[]) => setRecordStatus(...a) }));
vi.mock("@/components/shell/room-scope", () => ({ useRoomId: () => "room-1" }));

import { StatusCell } from "./status-menu";

const props = { entity: "trucks", id: ID, updatedAt: "u1", value: "active", options: TRUCK_STATUSES, defaultTab: "active" } as const;

beforeEach(() => {
  push.mockReset();
  refresh.mockReset();
  setRecordStatus.mockReset();
  search = "tab=active&id=" + ID;
});

describe("StatusCell", () => {
  it("without edit is a plain label, not a button", () => {
    render(<StatusCell {...props} canEdit={false} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Active")).toBeTruthy();
  });

  it("with edit opens a menu and calls the action with the room, the row's version and the choice", async () => {
    setRecordStatus.mockResolvedValue({ ok: true, moved: { to: "active" } });
    render(<StatusCell {...props} canEdit />);
    fireEvent.click(screen.getByRole("button", { name: /Active/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Needs repair" }));
    await waitFor(() => expect(setRecordStatus).toHaveBeenCalledWith("trucks", "room-1", ID, "needs_repair", "u1"));
  });

  it("a row that left the tab pushes the list URL with moved and to, and the open record closed", async () => {
    setRecordStatus.mockResolvedValue({ ok: true, moved: { to: "inactive" } });
    render(<StatusCell {...props} canEdit />);
    fireEvent.click(screen.getByRole("button", { name: /Active/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Inactive" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/trucks?tab=active&moved=${ID}&to=inactive`));
    expect(refresh).not.toHaveBeenCalled();
  });

  it("a row still on the tab only refreshes", async () => {
    search = "tab=all";
    setRecordStatus.mockResolvedValue({ ok: true, moved: { to: "inactive" } });
    render(<StatusCell {...props} canEdit />);
    fireEvent.click(screen.getByRole("button", { name: /Active/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Inactive" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(push).not.toHaveBeenCalled();
  });

  it("a refusal is shown as a message", async () => {
    setRecordStatus.mockResolvedValue({ ok: false, error: "stale_record" });
    render(<StatusCell {...props} canEdit />);
    fireEvent.click(screen.getByRole("button", { name: /Active/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Inactive" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Someone else changed this record");
  });
});
