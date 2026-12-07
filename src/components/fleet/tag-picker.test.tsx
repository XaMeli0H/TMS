import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ActionError } from "@/lib/actions/action-error";

const refresh = vi.fn();
const setTruckTags = vi.fn();
const createTruckTag = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/components/shell/room-scope", () => ({ useRoomId: () => "room-1" }));
vi.mock("@/lib/actions/fleet-tags", () => ({
  setTruckTags: (...a: unknown[]) => setTruckTags(...a),
  createTruckTag: (...a: unknown[]) => createTruckTag(...a),
}));

import { TagPicker } from "./tag-picker";

const tags = [
  { id: "a", name: "Reefer", color: "blue" as const },
  { id: "b", name: "Local", color: "red" as const },
];

function open(selected = ["a", "b"]) {
  render(<TagPicker truckId="t1" unit="1041" tags={tags} selected={selected} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit tags of 1041" }));
}

beforeEach(() => {
  refresh.mockReset();
  setTruckTags.mockReset();
  createTruckTag.mockReset();
});

describe("TagPicker", () => {
  it("shows the truck's tags checked and saves the remaining ones", async () => {
    setTruckTags.mockResolvedValue(undefined);
    open();
    expect((screen.getByRole("checkbox", { name: "Reefer" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "Local" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Local" }));
    fireEvent.click(screen.getByRole("button", { name: "Save tags" }));
    await waitFor(() => expect(setTruckTags).toHaveBeenCalledWith("room-1", "t1", ["a"]));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("a new tag with an empty name shows a field error and makes no call", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));
    expect(await screen.findByText("Enter a tag name")).toBeTruthy();
    expect(createTruckTag).not.toHaveBeenCalled();
  });

  it("offers the nine colours as radio buttons named by colour", () => {
    open();
    const names = screen.getAllByRole("radio").map((r) => r.getAttribute("aria-label"));
    expect(names).toEqual(["Blue", "Teal", "Green", "Yellow", "Orange", "Red", "Pink", "Violet", "Gray"]);
  });

  it("creates a tag with the chosen colour", async () => {
    createTruckTag.mockResolvedValue({ id: "n" });
    open();
    fireEvent.change(screen.getByLabelText("Tag name"), { target: { value: "  Hazmat " } });
    fireEvent.click(screen.getByRole("radio", { name: "Pink" }));
    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));
    await waitFor(() => expect(createTruckTag).toHaveBeenCalledWith("room-1", "Hazmat", "pink"));
  });

  it("tag_name_taken shows its sentence in the form", async () => {
    createTruckTag.mockRejectedValue(new ActionError("tag_name_taken"));
    open();
    fireEvent.change(screen.getByLabelText("Tag name"), { target: { value: "Reefer" } });
    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));
    expect(await screen.findByText("A tag with this name already exists")).toBeTruthy();
  });

  it("a refused guard stays in the form", async () => {
    setTruckTags.mockRejectedValue(new ActionError("forbidden"));
    open();
    fireEvent.click(screen.getByRole("button", { name: "Save tags" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});
