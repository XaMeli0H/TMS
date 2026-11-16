import { render, screen } from "@testing-library/react";
import { ReleaseButton } from "./release-button";

vi.mock("@/lib/actions/equipment", () => ({ releaseEquipment: vi.fn(async () => undefined) }));

// FL-15: Release on a truck card ends the assignment; the panel re-renders
// without the button. Focus then lands on the section's heading, not on the
// top of the page.
describe("ReleaseButton focus", () => {
  const card = (held: boolean) => (
    <main>
      <h1>Trucks</h1>
      <aside>
        <h2>Truck 1031</h2>
        <section>
          <h3>Driver</h3>
          <ul>
            <li>{held ? <ReleaseButton assignmentId="a1" label="Release truck from Ana Ruiz" /> : "—"}</li>
          </ul>
        </section>
      </aside>
    </main>
  );

  it("goes to the section's heading when the released button disappears", () => {
    const { rerender } = render(card(true));
    screen.getByRole("button", { name: "Release truck from Ana Ruiz" }).focus();
    rerender(card(false));
    expect(screen.getByRole("heading", { name: "Driver" })).toHaveFocus();
  });

  it("leaves focus alone when it is somewhere else", () => {
    const { rerender } = render(
      <>
        {card(true)}
        <input aria-label="Search" />
      </>,
    );
    screen.getByLabelText("Search").focus();
    rerender(
      <>
        {card(false)}
        <input aria-label="Search" />
      </>,
    );
    expect(screen.getByLabelText("Search")).toHaveFocus();
  });
});
