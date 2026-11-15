import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ClampedText } from "./clamped-text";

// Fix wave 1115, item 6: long text in a side card is clamped to six lines with a toggle.
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function heights(scroll: number, client: number) {
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(scroll);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(client);
}

describe("ClampedText", () => {
  it("short text: no toggle, no clamp needed", () => {
    heights(40, 40);
    render(<ClampedText text="Rear bumper scraped." />);
    expect(screen.getByText("Rear bumper scraped.")).toHaveClass("line-clamp-6");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("cut text: Show more opens it, Show less closes it again", () => {
    heights(400, 120);
    render(<ClampedText text={"x ".repeat(1500)} className="text-text2" />);
    const p = screen.getByText(/^x x/);
    expect(p).toHaveClass("line-clamp-6", "text-text2", "whitespace-pre-wrap");
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(p).not.toHaveClass("line-clamp-6");
    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(p).toHaveClass("line-clamp-6");
  });
});
