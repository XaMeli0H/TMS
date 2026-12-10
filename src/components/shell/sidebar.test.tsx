import { act, fireEvent, render, screen } from "@testing-library/react";
import type { NavGroup } from "@/lib/shell/nav";

vi.mock("@/lib/actions/shell", () => ({ setNavMode: vi.fn(), setTheme: vi.fn() }));
vi.mock("@/lib/actions/auth", () => ({ signOut: vi.fn() }));
vi.mock("next/navigation", () => ({ unstable_rethrow: vi.fn(), usePathname: () => "/loads" }));

import { setNavMode, setTheme } from "@/lib/actions/shell";
import { Sidebar } from "./sidebar";

const groups: NavGroup[] = [{ key: "ops", label: "Operations", items: [
  { key: "loads", label: "Loads", href: "/loads", icon: "box" },
  { key: "trucks", label: "Trucks", href: "/trucks", icon: "box" },
] }];

function setup(navMode: "full" | "rail" = "full") {
  return render(<Sidebar groups={groups} navMode={navMode} user={{ name: "Ann", email: "a@example.com" }} room={null} rooms={[]} />);
}

function systemPrefers(dark: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: dark,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

afterEach(() => {
  document.documentElement.removeAttribute("data-theme");
  // @ts-expect-error jsdom has no matchMedia; remove the test's stub
  delete window.matchMedia;
  vi.clearAllMocks();
});

describe("Sidebar current item", () => {
  it("gives the current item only the main text colour, the others only the secondary one", () => {
    setup("full");
    const current = screen.getByRole("link", { name: "Loads" });
    const other = screen.getByRole("link", { name: "Trucks" });
    expect(current).toHaveAttribute("aria-current", "page");
    expect(current.className.split(/\s+/)).toContain("text-text");
    expect(current.className.split(/\s+/)).not.toContain("text-text2");
    expect(other.className.split(/\s+/)).toContain("text-text2");
    expect(other.className.split(/\s+/)).not.toContain("text-text");
  });
});

describe("Sidebar menu toggle", () => {
  it("offers Collapse menu in full mode and saves rail", async () => {
    setup("full");
    const button = screen.getByRole("button", { name: "Collapse menu" });
    expect(button).toHaveAttribute("title", "Collapse menu");
    expect(button).toHaveAttribute("aria-expanded", "true");
    await act(async () => fireEvent.click(button));
    expect(setNavMode).toHaveBeenCalledWith("rail");
  });

  it("offers Expand menu in rail mode, keeps item names, and saves full", async () => {
    setup("rail");
    const button = screen.getByRole("button", { name: "Expand menu" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("link", { name: "Loads" })).toHaveAttribute("title", "Loads");
    await act(async () => fireEvent.click(button));
    expect(setNavMode).toHaveBeenCalledWith("full");
  });

  it("toggles with Ctrl+B and Cmd+B, but not while typing in a field", async () => {
    render(
      <>
        <input aria-label="Search" />
        <Sidebar groups={groups} navMode="full" user={{ name: "Ann", email: "a@example.com" }} room={null} rooms={[]} />
      </>,
    );
    await act(async () => fireEvent.keyDown(window, { key: "b", ctrlKey: true }));
    expect(setNavMode).toHaveBeenCalledWith("rail");
    await act(async () => fireEvent.keyDown(window, { key: "B", metaKey: true }));
    expect(setNavMode).toHaveBeenCalledTimes(2);
    await act(async () => fireEvent.keyDown(screen.getByLabelText("Search"), { key: "b", ctrlKey: true }));
    expect(setNavMode).toHaveBeenCalledTimes(2);
    await act(async () => fireEvent.keyDown(window, { key: "b" }));
    expect(setNavMode).toHaveBeenCalledTimes(2);
  });
});

describe("Sidebar theme button", () => {
  it("offers the dark theme on a light page and saves dark", async () => {
    document.documentElement.setAttribute("data-theme", "light");
    setup();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Switch to dark theme" })));
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    expect(setTheme).toHaveBeenCalledWith("dark");
    expect(screen.getByRole("button", { name: "Switch to light theme" })).toBeInTheDocument();
  });

  it("offers the light theme on a dark page and saves light", async () => {
    document.documentElement.setAttribute("data-theme", "dark");
    setup();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Switch to light theme" })));
    expect(setTheme).toHaveBeenCalledWith("light");
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
  });

  it("on system with a dark preference shows the light switch and saves light", async () => {
    systemPrefers(true);
    setup();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Switch to light theme" })));
    expect(setTheme).toHaveBeenCalledWith("light");
  });

  it("reverts the page and shows the error when saving fails", async () => {
    vi.mocked(setTheme).mockRejectedValueOnce(Object.assign(new Error("x"), { digest: "forbidden" }));
    document.documentElement.setAttribute("data-theme", "light");
    setup();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Switch to dark theme" })));
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
    expect(screen.getByRole("alert")).toHaveTextContent("You don't have access to this.");
  });

  it("restores system (no attribute) when saving fails", async () => {
    vi.mocked(setTheme).mockRejectedValueOnce(Object.assign(new Error("x"), { digest: "forbidden" }));
    systemPrefers(false);
    setup();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Switch to dark theme" })));
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });
});
