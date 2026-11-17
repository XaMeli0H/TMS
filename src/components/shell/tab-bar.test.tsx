import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { NavGroup } from "@/lib/shell/nav";
import { TabBar } from "./tab-bar";

let pathname = "/loads";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
afterEach(cleanup);

const GROUPS: NavGroup[] = [
  {
    key: "operations",
    label: "Operations",
    items: [
      { key: "loads", label: "Loads", href: "/loads", icon: "box" },
      { key: "documents", label: "Unconfirmed uploads", href: "/loads/documents", icon: "doc" },
      { key: "dispatch", label: "Live map", href: "/live", icon: "pin" },
    ],
  },
  { key: "fleet", label: "Fleet", items: [{ key: "trucks", label: "Trucks", href: "/trucks", icon: "truck" }] },
  { key: "settings", label: "Settings", items: [{ key: "settings", label: "Settings", href: "/settings/profile", icon: "settings" }] },
];

describe("TabBar (docs/mobile.md)", () => {
  it("is a nav named Main with the permitted tabs, then Menu, each with its label", () => {
    render(<TabBar groups={GROUPS} />);
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getAllByRole("link").map((a) => a.textContent)).toEqual(["Loads", "Live map", "Trucks", "Menu"]);
    expect(within(nav).getByRole("link", { name: "Menu" })).toHaveAttribute("href", "/menu");
    // Hidden from 768px up, clear of the home indicator.
    expect(nav.className).toContain("md:hidden");
    expect(nav.className).toContain("pb-safe");
  });

  it("marks the current page's tab with aria-current", () => {
    pathname = "/live";
    render(<TabBar groups={GROUPS} />);
    expect(screen.getByRole("link", { name: "Live map" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Loads" })).not.toHaveAttribute("aria-current");
  });

  it("marks Menu (not as the current page) on a page that has no tab, and as the page on /menu", () => {
    pathname = "/loads/documents";
    const { unmount } = render(<TabBar groups={GROUPS} />);
    const menu = screen.getByRole("link", { name: "Menu" });
    expect(menu).toHaveAttribute("data-active", "true");
    expect(menu).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "Loads" })).not.toHaveAttribute("data-active");
    unmount();
    pathname = "/menu";
    render(<TabBar groups={GROUPS} />);
    expect(screen.getByRole("link", { name: "Menu" })).toHaveAttribute("aria-current", "page");
  });
});
