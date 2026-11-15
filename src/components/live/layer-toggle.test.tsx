import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { LayerToggle } from "./layer-toggle";

vi.mock("next/link", () => ({
  default: ({ href, children, scroll, ...rest }: { href: string; children: React.ReactNode; scroll?: boolean }) => {
    void scroll;
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  },
}));

describe("LayerToggle", () => {
  it("offers Loads, Free trucks and All trucks in that order, each a link to its layer", () => {
    render(<LayerToggle layer="all" searchParams={{ layer: "all", truck: "T1" }} />);
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["Loads", "Free trucks", "All trucks"]);
    expect(links[0]).toHaveAttribute("href", "/live");
    expect(links[1].getAttribute("href")).toMatch(/[?&]layer=free/);
    expect(links[2].getAttribute("href")).toMatch(/[?&]layer=all/);
    expect(links[2]).toHaveAttribute("aria-current", "true");
    expect(links[0]).not.toHaveAttribute("aria-current");
  });
});
