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

beforeAll(() => {
  // jsdom has no <dialog> methods; a browser's showModal moves focus to the first focusable element inside.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
    this.querySelector<HTMLElement>("button, input, [href]")?.focus();
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

import { ActionError } from "@/lib/actions/action-error";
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

  it("the first Archive click only asks; it archives nothing", () => {
    render(<ManageTagsDialog tags={tags} />);
    fireEvent.click(screen.getByRole("button", { name: "Manage tags" }));
    const row = screen.getByRole("group", { name: "Local" });
    fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
    expect(within(row).getByText("Archive Local? It comes off every truck and cannot be restored.")).toBeTruthy();
    expect(archiveTruckTag).not.toHaveBeenCalled();
  });

  it("Cancel returns to the normal row without archiving", () => {
    render(<ManageTagsDialog tags={tags} />);
    fireEvent.click(screen.getByRole("button", { name: "Manage tags" }));
    const row = screen.getByRole("group", { name: "Local" });
    fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
    fireEvent.click(within(row).getByRole("button", { name: "Cancel" }));
    expect(within(row).queryByText(/cannot be restored/)).toBeNull();
    expect(within(row).getByLabelText("Name of Local")).toBeTruthy();
    expect(archiveTruckTag).not.toHaveBeenCalled();
  });

  it("confirming Archive calls archiveTruckTag for that tag once", async () => {
    archiveTruckTag.mockResolvedValue(undefined);
    render(<ManageTagsDialog tags={tags} />);
    fireEvent.click(screen.getByRole("button", { name: "Manage tags" }));
    const row = screen.getByRole("group", { name: "Local" });
    fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
    fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(archiveTruckTag).toHaveBeenCalledWith("room-1", "b"));
    expect(archiveTruckTag).toHaveBeenCalledTimes(1);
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

  // React resets a form after its action: a failed answer carries what was posted, so the fields show it again.
  it("keeps the typed name and colour when a rename is refused", async () => {
    updateTruckTag.mockRejectedValue(new ActionError("tag_name_taken"));
    render(<ManageTagsDialog tags={tags} />);
    fireEvent.click(screen.getByRole("button", { name: "Manage tags" }));
    const row = screen.getByRole("group", { name: "Reefer" });
    fireEvent.change(within(row).getByLabelText("Name of Reefer"), { target: { value: "Local" } });
    fireEvent.click(within(row).getByRole("radio", { name: "Green" }));
    fireEvent.click(within(row).getByRole("button", { name: "Save" }));
    await within(row).findByText("A tag with this name already exists.");
    expect((within(row).getByLabelText("Name of Reefer") as HTMLInputElement).value).toBe("Local");
    expect((within(row).getByRole("radio", { name: "Green" }) as HTMLInputElement).checked).toBe(true);
  });

  it("closes with Close", () => {
    render(<ManageTagsDialog tags={tags} />);
    fireEvent.click(screen.getByRole("button", { name: "Manage tags" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("moves focus into the dialog, closes on Escape and returns focus to Manage tags", () => {
    render(<ManageTagsDialog tags={tags} />);
    const opener = screen.getByRole("button", { name: "Manage tags" });
    opener.focus();
    fireEvent.click(opener);
    const dlg = screen.getByRole("dialog", { name: "Manage tags" });
    expect(dlg.contains(document.activeElement)).toBe(true);
    fireEvent(dlg, new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Manage tags" }));
  });

  describe("the Archive confirm", () => {
    function open(name = "Local") {
      render(<ManageTagsDialog tags={tags} />);
      fireEvent.click(screen.getByRole("button", { name: "Manage tags" }));
      return screen.getByRole("group", { name });
    }

    it("moves focus to the danger Archive button, described by the question", () => {
      const row = open();
      fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
      const confirm = within(row).getByRole("button", { name: "Archive" });
      expect(document.activeElement).toBe(confirm);
      const question = within(row).getByText(/cannot be restored/);
      expect(question.id).not.toBe("");
      expect(confirm.getAttribute("aria-describedby")).toBe(question.id);
    });

    it("Cancel returns focus to that row's Archive button", () => {
      const row = open();
      fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
      fireEvent.click(within(row).getByRole("button", { name: "Cancel" }));
      expect(document.activeElement).toBe(within(row).getByRole("button", { name: "Archive" }));
    });

    it("after a successful archive focus is on the dialog heading", async () => {
      archiveTruckTag.mockResolvedValue(undefined);
      const row = open();
      fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
      fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
      await waitFor(() => expect(refresh).toHaveBeenCalled());
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Manage tags" }));
    });

    it("Escape closes only the confirm; a second Escape closes the dialog", () => {
      const row = open();
      fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
      fireEvent.keyDown(within(row).getByRole("button", { name: "Archive" }), { key: "Escape" });
      expect(within(row).queryByText(/cannot be restored/)).toBeNull();
      expect(screen.getByRole("dialog", { name: "Manage tags" })).toBeTruthy();
      expect(document.activeElement).toBe(within(row).getByRole("button", { name: "Archive" }));
      fireEvent(screen.getByRole("dialog", { name: "Manage tags" }), new Event("cancel", { cancelable: true }));
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("keeps a typed, unsaved name through Archive then Cancel", () => {
      const row = open();
      fireEvent.change(within(row).getByLabelText("Name of Local"), { target: { value: "Regional" } });
      fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
      fireEvent.click(within(row).getByRole("button", { name: "Cancel" }));
      expect((within(row).getByLabelText("Name of Local") as HTMLInputElement).value).toBe("Regional");
    });

    it("shows an archive error even after an earlier rename error", async () => {
      updateTruckTag.mockRejectedValue(new ActionError("tag_name_taken"));
      archiveTruckTag.mockRejectedValue(new ActionError("not_found"));
      const row = open();
      fireEvent.click(within(row).getByRole("button", { name: "Save" }));
      await within(row).findByText("A tag with this name already exists.");
      fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
      fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
      await within(row).findByText("This record no longer exists.");
      expect(within(row).queryByText("A tag with this name already exists.")).toBeNull();
    });
  });
});
