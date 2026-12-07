import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const refresh = vi.fn();
const updateTruckTag = vi.fn();
const archiveTruckTag = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/components/shell/room-scope", () => ({ useRoomId: () => "room-1" }));
vi.mock("@/lib/actions/fleet-tags", () => ({
  updateTruckTag: (...a: unknown[]) => updateTruckTag(...a),
  archiveTruckTag: (...a: unknown[]) => archiveTruckTag(...a),
}));

import { ManageTagsDialog } from "./manage-tags-dialog";

const tags = [
  { id: "a", name: "Reefer", color: "blue" as const },
  { id: "b", name: "Local", color: "red" as const },
];

beforeEach(() => {
  refresh.mockReset();
  updateTruckTag.mockReset();
  archiveTruckTag.mockReset();
});

describe("ManageTagsDialog", () => {
  it("says there are no tags yet", () => {
    render(<ManageTagsDialog tags={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Manage tags" }));
    expect(screen.getByText("No tags yet")).toBeTruthy();
  });

  it("Archive calls archiveTruckTag for that tag", async () => {
    archiveTruckTag.mockResolvedValue(undefined);
    render(<ManageTagsDialog tags={tags} />);
    fireEvent.click(screen.getByRole("button", { name: "Manage tags" }));
    const row = screen.getByRole("group", { name: "Local" });
    fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(archiveTruckTag).toHaveBeenCalledWith("room-1", "b"));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("renames and recolours a tag", async () => {
    updateTruckTag.mockResolvedValue(undefined);
    render(<ManageTagsDialog tags={tags} />);
    fireEvent.click(screen.getByRole("button", { name: "Manage tags" }));
    const row = screen.getByRole("group", { name: "Reefer" });
    fireEvent.change(within(row).getByLabelText("Name of Reefer"), { target: { value: "Cold" } });
    fireEvent.click(within(row).getByRole("radio", { name: "Green" }));
    fireEvent.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateTruckTag).toHaveBeenCalledWith("room-1", "a", "Cold", "green"));
  });

  it("closes with Close", () => {
    render(<ManageTagsDialog tags={tags} />);
    fireEvent.click(screen.getByRole("button", { name: "Manage tags" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
