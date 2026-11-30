// A throw while rendering the Trailers section shows the section's own sentence (the trailer list, not the
// vehicle list) and never replaces the page.
import { render, screen } from "@testing-library/react";
import { TrailersBoundary } from "./trailers-boundary";

function Broken(): never {
  throw new Error("render failed: secret-detail");
}

describe("TrailersBoundary", () => {
  it("shows the section's own sentence in place of a section that throws while rendering", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      render(
        <div>
          <p>Trucks</p>
          <TrailersBoundary>
            <Broken />
          </TrailersBoundary>
        </div>,
      );
    } finally {
      spy.mockRestore();
    }
    expect(screen.getByText("Could not load the trailer list. Reload the page to try again.")).toBeTruthy();
    expect(screen.getByText("Trucks")).toBeTruthy();
    expect(document.body.innerHTML).not.toContain("secret-detail");
    expect(document.body.textContent).not.toContain("vehicle");
  });

  it("renders its children when nothing throws", () => {
    render(
      <TrailersBoundary>
        <p>Samsara trailers: 2 · linked to TMS trailers: 2</p>
      </TrailersBoundary>,
    );
    expect(screen.getByText("Samsara trailers: 2 · linked to TMS trailers: 2")).toBeTruthy();
  });
});
