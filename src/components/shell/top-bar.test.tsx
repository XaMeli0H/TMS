import { render, screen } from "@testing-library/react";
import type { SessionContext } from "@/lib/auth/session";

let session: SessionContext | null = null;
vi.mock("@/lib/auth/session", () => ({ getSessionContext: async () => session }));
vi.mock("@/lib/actions/shell", () => ({ setTimezone: vi.fn() }));
vi.mock("next/navigation", () => ({ unstable_rethrow: vi.fn() }));

import { TopBar } from "./top-bar";

beforeEach(() => {
  session = null;
});

// B4: no search box until search exists; the main action keeps its place at the right.
describe("TopBar", () => {
  it("shows the title and the action, and no search control or its key hint", async () => {
    render(await TopBar({ title: "Trucks", action: <a href="/trucks?new=1">New truck</a> }));
    expect(screen.getByRole("heading", { level: 1, name: "Trucks" })).toBeInTheDocument();
    expect(screen.queryByText(/Search or jump to/)).not.toBeInTheDocument();
    expect(screen.queryByText("⌘K")).not.toBeInTheDocument();
    expect(screen.queryByTitle("Search is not available yet")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New truck" }).parentElement).toHaveClass("ml-auto");
  });

  it("shows the zone control with the reader's zone, after the action", async () => {
    session = {
      isPlatformAdmin: false,
      organization: { id: "o1" },
      member: { id: "m1" },
      memberships: [],
      profile: { timezone: "America/New_York" },
      timezone: "America/Chicago",
      displayTimezone: "America/New_York",
    } as unknown as SessionContext;
    render(await TopBar({ title: "Loads", action: <a href="/loads?new=1">New load</a> }));
    const zone = screen.getByLabelText("Time zone", { selector: "summary" });
    expect(zone).toHaveTextContent("ET");
    expect(screen.getByRole("link", { name: "New load" }).parentElement).toContainElement(zone);
  });

  it("the zone control shows without an action too, the room's zone when no personal one is set", async () => {
    session = { isPlatformAdmin: false, organization: { id: "o1" }, member: { id: "m1" }, memberships: [], profile: { timezone: null }, timezone: "America/Denver", displayTimezone: "America/Denver" } as unknown as SessionContext;
    render(await TopBar({ title: "Settings" }));
    expect(screen.getByLabelText("Time zone", { selector: "summary" })).toHaveTextContent("MT");
  });
});
