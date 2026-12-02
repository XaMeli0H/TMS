import { render, screen } from "@testing-library/react";
import { MovedNote } from "./moved-note";

describe("MovedNote", () => {
  it("names the record, links it on its new tab and offers Dismiss", () => {
    render(<MovedNote label="Truck 038" toLabel="Inactive" href="/trucks?tab=inactive&id=t1" closeHref="/trucks?tab=active" />);
    const note = screen.getByRole("status");
    expect(note.textContent).toBe("Truck 038 moved to InactiveDismiss");
    expect(screen.getByRole("link", { name: "Truck 038" }).getAttribute("href")).toBe("/trucks?tab=inactive&id=t1");
    expect(screen.getByRole("link", { name: "Dismiss" }).getAttribute("href")).toBe("/trucks?tab=active");
  });
});
