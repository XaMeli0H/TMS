import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const refresh = vi.fn();
const saveTablePrefs = vi.fn();
const saveTableSettings = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/actions/table-prefs", () => ({
  saveTablePrefs: (...a: unknown[]) => saveTablePrefs(...a),
  saveTableSettings: (...a: unknown[]) => saveTableSettings(...a),
}));

import { CardSections } from "./card-sections";

const section = (title: string, body: string) => (
  <section>
    <h3>{title}</h3>
    <p>{body}</p>
    <button type="button">Upload {title}</button>
  </section>
);
const blocks = [
  { key: "details", title: "Details", node: section("Details", "details body") },
  { key: "drivers", title: "Drivers", node: section("Drivers", "drivers body") },
  { key: "maintenance", title: "Maintenance", node: section("Maintenance", "maintenance body") },
  { key: "notes", title: "Notes", node: null },
];
const prefs = (order: string[], hidden: string[] = []) => ({ order, hidden, widths: {} });

beforeEach(() => {
  refresh.mockReset();
  saveTablePrefs.mockReset().mockResolvedValue({ ok: true });
  saveTableSettings.mockReset().mockResolvedValue({ ok: true });
  // jsdom has no layout: give every row a box so the keyboard sensor can find the next row.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const key = this.closest("[data-section-row]")?.getAttribute("data-section-row");
    const top = ["details", "drivers", "maintenance", "notes"].indexOf(key ?? "") * 40;
    return { x: 0, y: top, top, left: 0, right: 200, bottom: top + 40, width: 200, height: 40, toJSON: () => ({}) } as DOMRect;
  });
});
afterEach(() => vi.restoreAllMocks());

const tick = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
const bodies = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);

describe("CardSections: normal mode", () => {
  it("renders in the saved order and leaves a hidden or empty block out", () => {
    render(<CardSections cardKey="card-truck" blocks={blocks} prefs={prefs(["maintenance", "details"], ["drivers"])} collapsed={[]} />);
    expect(bodies()).toEqual(["Maintenance", "Details"]);
    expect(screen.queryByText("drivers body")).toBeNull();
  });

  it("renders only the heading row of a collapsed block", () => {
    render(<CardSections cardKey="card-truck" blocks={blocks} prefs={null} collapsed={["details"]} />);
    expect(screen.queryByText("details body")).toBeNull();
    expect(screen.getByRole("button", { name: "Expand Details" })).toHaveAttribute("aria-expanded", "false");
  });

  it("Collapse saves the key and hides the body; Expand brings it back", async () => {
    render(<CardSections cardKey="card-truck" blocks={blocks} prefs={null} collapsed={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Collapse Details" }));
    expect(screen.queryByText("details body")).toBeNull();
    expect(saveTableSettings).toHaveBeenCalledWith("card-truck", { collapsed: ["details"] });
    fireEvent.click(screen.getByRole("button", { name: "Expand Details" }));
    expect(screen.getByText("details body")).toBeInTheDocument();
    expect(saveTableSettings).toHaveBeenLastCalledWith("card-truck", { collapsed: [] });
  });

  it("a click on the block's own heading toggles, a click on its own button does not", () => {
    render(<CardSections cardKey="card-truck" blocks={blocks} prefs={null} collapsed={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Upload Drivers" }));
    expect(saveTableSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("heading", { name: "Drivers" }));
    expect(saveTableSettings).toHaveBeenCalledWith("card-truck", { collapsed: ["drivers"] });
    expect(screen.queryByText("drivers body")).toBeNull();
  });

  it("keeps the collapse when saving it fails, without an alert", async () => {
    saveTableSettings.mockRejectedValue(new Error("x"));
    render(<CardSections cardKey="card-truck" blocks={blocks} prefs={null} collapsed={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Collapse Details" }));
    await tick();
    expect(screen.queryByText("details body")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("CardSections: layout mode", () => {
  it("Customize, Hide Maintenance, Done saves the order and the hidden key", async () => {
    render(<CardSections cardKey="card-truck" blocks={blocks} prefs={null} collapsed={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Customize" }));
    expect(screen.getByText("(empty here)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hide Maintenance" }));
    expect(screen.getByRole("button", { name: "Show Maintenance" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(saveTablePrefs).toHaveBeenCalledWith("card-truck", { order: ["details", "drivers", "maintenance", "notes"], hidden: ["maintenance"], widths: {} }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Customize" })).toBeInTheDocument());
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByText("maintenance body")).toBeNull();
  });

  it("a keyboard move (Space, ArrowDown, Space) reorders, and Done saves it", async () => {
    render(<CardSections cardKey="card-truck" blocks={blocks} prefs={null} collapsed={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Customize" }));
    const handle = screen.getByRole("button", { name: "Drag Details" });
    act(() => handle.focus());
    fireEvent.keyDown(handle, { code: "Space", key: " " });
    await tick();
    fireEvent.keyDown(document, { code: "ArrowDown", key: "ArrowDown" });
    await tick();
    fireEvent.keyDown(document, { code: "Space", key: " " });
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(saveTablePrefs).toHaveBeenCalledWith("card-truck", { order: ["drivers", "details", "maintenance", "notes"], hidden: [], widths: {} }));
  });

  it("shows the alert and stays in the mode when the save fails", async () => {
    saveTablePrefs.mockResolvedValue({ ok: false });
    render(<CardSections cardKey="card-truck" blocks={blocks} prefs={null} collapsed={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Customize" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save the layout");
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
  });

  it("Reset saves empty lists and returns to the default order", async () => {
    render(<CardSections cardKey="card-truck" blocks={blocks} prefs={prefs(["maintenance"], ["details"])} collapsed={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Customize" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(saveTablePrefs).toHaveBeenCalledWith("card-truck", { order: [], hidden: [], widths: {} }));
    await waitFor(() => expect(bodies()).toEqual(["Details", "Drivers", "Maintenance"]));
  });
});
