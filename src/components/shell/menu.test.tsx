import { fireEvent, render, screen } from "@testing-library/react";
import { Menu, MENU_ITEM } from "./menu";

function setup() {
  render(
    <Menu label="Room: A" placement="down" trigger="A">
      <button className={MENU_ITEM}>One</button>
      <button className={MENU_ITEM}>Two</button>
      <a className={MENU_ITEM} href="/three">
        Three
      </a>
    </Menu>,
  );
  const summary = screen.getByLabelText("Room: A", { selector: "summary" });
  const details = summary.closest("details")!;
  return { summary, details };
}

describe("Menu", () => {
  it("is positioned in the same render that opens it", () => {
    const { summary, details } = setup();
    expect(details.open).toBe(false);
    fireEvent.click(summary);
    expect(details.open).toBe(true);
    const panel = screen.getByRole("group", { name: "Room: A" });
    expect(panel.style.top).not.toBe("");
    expect(panel.style.left).not.toBe("");
  });

  it("moves with the arrow keys, Home and End, and wraps", () => {
    const { summary } = setup();
    fireEvent.keyDown(summary, { key: "ArrowDown" });
    expect(screen.getByText("One")).toHaveFocus();
    fireEvent.keyDown(screen.getByText("One"), { key: "ArrowDown" });
    expect(screen.getByText("Two")).toHaveFocus();
    fireEvent.keyDown(screen.getByText("Two"), { key: "End" });
    expect(screen.getByText("Three")).toHaveFocus();
    fireEvent.keyDown(screen.getByText("Three"), { key: "ArrowDown" });
    expect(screen.getByText("One")).toHaveFocus();
    fireEvent.keyDown(screen.getByText("One"), { key: "ArrowUp" });
    expect(screen.getByText("Three")).toHaveFocus();
    fireEvent.keyDown(screen.getByText("Three"), { key: "Home" });
    expect(screen.getByText("One")).toHaveFocus();
  });

  it("closes on Esc and returns focus to the trigger; closes after choosing an item", () => {
    const { summary, details } = setup();
    fireEvent.keyDown(summary, { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByText("One"), { key: "Escape" });
    expect(details.open).toBe(false);
    expect(summary).toHaveFocus();
    fireEvent.click(summary);
    fireEvent.click(screen.getByText("Two"));
    expect(details.open).toBe(false);
  });

  it("closes on a pointer press outside", () => {
    const { summary, details } = setup();
    fireEvent.click(summary);
    fireEvent.pointerDown(document.body);
    expect(details.open).toBe(false);
  });
});

describe("Menu keys inside a field", () => {
  it("leaves arrow, Home and End to an input inside the menu", () => {
    render(
      <Menu label="Filter" placement="down" trigger="F">
        <input aria-label="Search rooms" />
        <button className={MENU_ITEM}>One</button>
      </Menu>,
    );
    fireEvent.click(screen.getByLabelText("Filter", { selector: "summary" }));
    const input = screen.getByLabelText("Search rooms");
    input.focus();
    for (const key of ["ArrowDown", "ArrowUp", "Home", "End"]) {
      fireEvent.keyDown(input, { key });
      expect(input).toHaveFocus();
    }
  });
});
