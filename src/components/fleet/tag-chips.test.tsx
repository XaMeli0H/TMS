import { render, screen } from "@testing-library/react";
import { TagChips } from "./tag-chips";

describe("TagChips", () => {
  it("renders every tag name in order, each with a token-coloured dot", () => {
    const { container } = render(<TagChips tags={[{ id: "a", name: "Reefer", color: "blue" }, { id: "b", name: "Local", color: "red" }]} />);
    expect(screen.getAllByText(/Reefer|Local/).map((e) => e.textContent)).toEqual(["Reefer", "Local"]);
    const dots = [...container.querySelectorAll("[aria-hidden]")];
    expect(dots[0].className).toContain("bg-d-blue");
    expect(dots[1].className).toContain("bg-d-bad");
  });
  it("renders nothing without tags", () => {
    const { container } = render(<TagChips tags={[]} />);
    expect(container.textContent).toBe("");
  });
});
