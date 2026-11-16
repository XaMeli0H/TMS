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
    expect(links.map((a) => a.getAttribute("aria-label") ?? a.textContent)).toEqual(["Loads", "Free trucks", "All trucks"]);
    expect(links[0]).toHaveAttribute("href", "/live");
    expect(links[1].getAttribute("href")).toMatch(/[?&]layer=free/);
    expect(links[2].getAttribute("href")).toMatch(/[?&]layer=all/);
    expect(links[2]).toHaveAttribute("aria-current", "true");
    expect(links[0]).not.toHaveAttribute("aria-current");
  });

  it("OPS-5: one line that stops short of the attribution; short labels on a narrow map keep their full names", () => {
    render(<LayerToggle layer="loads" searchParams={{}} />);
    const nav = screen.getByRole("navigation", { name: "Map layers" });
    expect(nav).toHaveClass("right-[46px]");
    expect(nav.firstElementChild).toHaveClass("whitespace-nowrap", "overflow-x-auto");
    expect(screen.getByRole("link", { name: "Free trucks" })).toHaveTextContent("Free trucksFree");
    expect(screen.getByRole("link", { name: "All trucks" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Loads" })).toHaveAttribute("aria-current", "true");
  });
});
