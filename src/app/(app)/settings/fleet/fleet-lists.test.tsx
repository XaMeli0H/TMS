import { fireEvent, render, screen, within } from "@testing-library/react";
import { FleetLists } from "./fleet-lists";

vi.mock("@/lib/actions/fleet-options", () => ({
  saveFleetOption: vi.fn(async () => ({})),
  setFleetOptionArchived: vi.fn(async () => ({})),
  saveFleetListLayout: vi.fn(async () => ({})),
}));
vi.mock("@/components/shell/room-scope", () => ({ RoomIdField: () => null }));

const OPT = "0b3d3c1e-6e2a-4f4b-9c1d-2a1b3c4d5e6f";
const options = [{ id: OPT, kind: "trailer_type" as const, label: "Conestoga", archived_at: null, updated_at: "2026-11-30T12:00:00Z" }];
const layouts = { trailer_type: [{ entry: `option:${OPT}`, position: 10, hidden: false }], ownership: [] };

describe("FleetLists: order and hidden built-in names (0045)", () => {
  it("shows 'Shown in forms' on built-in names only, in the room's order", () => {
    render(<FleetLists options={options} layouts={layouts} readOnly={false} />);
    const section = screen.getByRole("region", { name: "Trailer types" });
    expect(within(section).getAllByLabelText("Shown in forms")).toHaveLength(5);
    expect((within(section).getAllByLabelText("Name")[0] as HTMLInputElement).value).toBe("Conestoga");
    expect(within(section).getAllByRole("listitem")[0]).toHaveTextContent("Rename");
  });

  it("Move down reorders, and Save order sends every entry in that order", () => {
    const { container } = render(<FleetLists options={options} layouts={layouts} readOnly={false} />);
    const save = screen.getAllByRole("button", { name: "Save order" })[0];
    expect(save).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: "Move down Conestoga" }));
    expect(save).not.toHaveAttribute("aria-disabled");
    const form = container.querySelector('form[aria-label^="Save order of trailer"]') as HTMLFormElement;
    const entries = [...form.querySelectorAll('input[name="entry"]')].map((i) => (i as HTMLInputElement).value);
    expect(entries.slice(0, 2)).toEqual(["dry_van", `option:${OPT}`]);
  });

  it("an unticked built-in name is posted as hidden", () => {
    const { container } = render(<FleetLists options={options} layouts={layouts} readOnly={false} />);
    fireEvent.click(within(screen.getByRole("region", { name: "Trailer types" })).getAllByLabelText("Shown in forms")[1]);
    const form = container.querySelector('form[aria-label^="Save order of trailer"]') as HTMLFormElement;
    expect([...form.querySelectorAll('input[name="hidden"]')].map((i) => (i as HTMLInputElement).value)).toEqual(["reefer"]);
  });

  it("is read-only without admin: edit", () => {
    render(<FleetLists options={options} layouts={layouts} readOnly />);
    expect(screen.queryByRole("button", { name: "Save order" })).toBeNull();
    expect(screen.queryByLabelText("Shown in forms")).toBeNull();
  });
});
