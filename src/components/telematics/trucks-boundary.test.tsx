// Fix round 2, ruling 3: a throw while rendering the Trucks section (not only
// while fetching) shows the section's error text and never replaces the page.
import { render, screen } from "@testing-library/react";
import { errorMessage } from "@/lib/errors/messages";
import { TrucksBoundary } from "./trucks-boundary";

function Broken(): never {
  throw new Error("render failed: secret-detail");
}

describe("TrucksBoundary", () => {
  it("shows the section's error text in place of a section that throws while rendering", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      render(
        <div>
          <p>Connection</p>
          <TrucksBoundary>
            <Broken />
          </TrucksBoundary>
        </div>,
      );
    } finally {
      spy.mockRestore();
    }
    expect(screen.getByText(errorMessage("telematics_trucks_internal"))).toBeTruthy();
    expect(screen.getByText("Could not load the vehicle list. Reload the page to try again.")).toBeTruthy();
    expect(screen.getByText("Connection")).toBeTruthy();
    expect(document.body.innerHTML).not.toContain("secret-detail");
  });

  it("gives the section a fresh try when the page re-renders it under a new key (polish A, item 2)", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let view: ReturnType<typeof render>;
    try {
      view = render(
        <TrucksBoundary key="v1">
          <Broken />
        </TrucksBoundary>,
      );
    } finally {
      spy.mockRestore();
    }
    expect(screen.getByText(errorMessage("telematics_trucks_internal"))).toBeTruthy();
    view.rerender(
      <TrucksBoundary key="v2">
        <p>3 of 3 trucks matched</p>
      </TrucksBoundary>,
    );
    expect(screen.getByText("3 of 3 trucks matched")).toBeTruthy();
  });

  it("renders its children when nothing throws", () => {
    render(
      <TrucksBoundary>
        <p>3 of 3 trucks matched</p>
      </TrucksBoundary>,
    );
    expect(screen.getByText("3 of 3 trucks matched")).toBeTruthy();
  });
});
