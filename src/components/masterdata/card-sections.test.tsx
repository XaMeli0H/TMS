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

  it("keeps the panel's gap between the sections of one block", () => {
    const equipment = { key: "equipment", title: "Equipment", node: <>{section("Equipment", "equipment body")}{section("Equipment history", "history body")}</> };
    render(<CardSections cardKey="card-driver" blocks={[equipment]} prefs={null} collapsed={[]} />);
    const wrapper = screen.getByText("equipment body").closest("section")!.parentElement!;
    expect(wrapper).toContainElement(screen.getByText("history body"));
    expect(wrapper).toHaveClass("flex", "flex-col", "gap-[13px]");
  });

  it("hides a block whose section renders nothing, its chevron with it", () => {
    const Nothing = () => null;
    render(<CardSections cardKey="card-truck" blocks={[{ key: "expenses", title: "Expenses", node: <Nothing /> }, ...blocks]} prefs={null} collapsed={[]} />);
    // No heading inside: the CSS rule hides the wrapper (jsdom loads no CSS, so the rule itself is what is checked).
    const wrapper = screen.getByRole("button", { name: "Collapse Expenses" }).parentElement!;
    expect(wrapper.querySelector("h3")).toBeNull();
    expect(wrapper).toHaveClass("[&:not(:has(h3))]:hidden");
  });

  it("gives the chevron a 44px phone target and the block's heading row room for it", () => {
    render(<CardSections cardKey="card-truck" blocks={blocks} prefs={null} collapsed={[]} />);
    const chevron = screen.getByRole("button", { name: "Collapse Details" });
    expect(chevron).toHaveClass("max-md:size-11");
    expect(chevron.parentElement).toHaveClass("max-md:[&_section>h3]:min-h-11", "max-md:[&_section>h3]:content-center", "max-md:[&_section>h3]:pr-11");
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

  it("gives the drag handle and the eye button a 44px phone target", () => {
    render(<CardSections cardKey="card-truck" blocks={blocks} prefs={null} collapsed={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Customize" }));
    expect(screen.getByRole("button", { name: "Drag Details" })).toHaveClass("max-md:size-11");
    expect(screen.getByRole("button", { name: "Hide Details" })).toHaveClass("max-md:size-11");
  });

  it("Done and Reset are disabled during a keyboard drag and enabled after the drop", async () => {
    render(<CardSections cardKey="card-truck" blocks={blocks} prefs={null} collapsed={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Customize" }));
    const handle = screen.getByRole("button", { name: "Drag Details" });
    act(() => handle.focus());
    fireEvent.keyDown(handle, { code: "Space", key: " " });
    await tick();
    expect(screen.getByRole("button", { name: "Done" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reset" })).toBeDisabled();
    fireEvent.keyDown(document, { code: "Space", key: " " });
    await tick();
    expect(screen.getByRole("button", { name: "Done" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reset" })).toBeEnabled();
  });

  it("announces a keyboard pick-up by the section title, not its key", async () => {
    render(<CardSections cardKey="card-truck" blocks={blocks} prefs={null} collapsed={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Customize" }));
    const handle = screen.getByRole("button", { name: "Drag Details" });
    act(() => handle.focus());
    fireEvent.keyDown(handle, { code: "Space", key: " " });
    await tick();
    // "Picked up Details." or, a moment later, "Details is in its own place."; both name the section.
    await waitFor(() => expect(document.body.querySelector('[role="status"]')?.textContent).toMatch(/Details/));
    fireEvent.keyDown(document, { code: "Escape", key: "Escape" });
  });

  describe("Escape and the card's panel", () => {
    // The detail panel closes on Escape from a document listener added at mount, before dnd-kit adds its own
    // at drag start; it leaves an Escape alone when it is defaultPrevented.
    const closed = vi.fn();
    const panelKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) closed();
    };
    beforeEach(() => {
      closed.mockReset();
      document.addEventListener("keydown", panelKey);
    });
    afterEach(() => document.removeEventListener("keydown", panelKey));

    it("during a keyboard drag only cancels the drag: the card stays open and the order is kept", async () => {
      render(<CardSections cardKey="card-truck" blocks={blocks} prefs={null} collapsed={[]} />);
      fireEvent.click(screen.getByRole("button", { name: "Customize" }));
      const handle = screen.getByRole("button", { name: "Drag Details" });
      act(() => handle.focus());
      fireEvent.keyDown(handle, { code: "Space", key: " " });
      await tick();
      fireEvent.keyDown(document, { code: "ArrowDown", key: "ArrowDown" });
      await tick();
      fireEvent.keyDown(document, { code: "Escape", key: "Escape" });
      await tick();
      expect(closed).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      await waitFor(() => expect(saveTablePrefs).toHaveBeenCalledWith("card-truck", { order: ["details", "drivers", "maintenance", "notes"], hidden: [], widths: {} }));
    });

    it("with no drag still reaches the panel, in layout mode too", async () => {
      render(<CardSections cardKey="card-truck" blocks={blocks} prefs={null} collapsed={[]} />);
      fireEvent.click(screen.getByRole("button", { name: "Customize" }));
      fireEvent.keyDown(document, { code: "Escape", key: "Escape" });
      expect(closed).toHaveBeenCalledTimes(1);
    });

    it("after a cancelled drag reaches the panel again", async () => {
      render(<CardSections cardKey="card-truck" blocks={blocks} prefs={null} collapsed={[]} />);
      fireEvent.click(screen.getByRole("button", { name: "Customize" }));
      act(() => screen.getByRole("button", { name: "Drag Details" }).focus());
      fireEvent.keyDown(screen.getByRole("button", { name: "Drag Details" }), { code: "Space", key: " " });
      await tick();
      fireEvent.keyDown(document, { code: "Escape", key: "Escape" });
      await tick();
      expect(closed).not.toHaveBeenCalled();
      fireEvent.keyDown(document, { code: "Escape", key: "Escape" });
      expect(closed).toHaveBeenCalledTimes(1);
    });

    it("after a dropped drag reaches the panel again", async () => {
      render(<CardSections cardKey="card-truck" blocks={blocks} prefs={null} collapsed={[]} />);
      fireEvent.click(screen.getByRole("button", { name: "Customize" }));
      act(() => screen.getByRole("button", { name: "Drag Details" }).focus());
      fireEvent.keyDown(screen.getByRole("button", { name: "Drag Details" }), { code: "Space", key: " " });
      await tick();
      fireEvent.keyDown(document, { code: "Space", key: " " });
      await tick();
      fireEvent.keyDown(document, { code: "Escape", key: "Escape" });
      expect(closed).toHaveBeenCalledTimes(1);
    });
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
