import { render, screen } from "@testing-library/react";

vi.mock("@/lib/auth/session", () => ({ getSessionContext: async () => null }));

import { TopBar } from "./top-bar";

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
});
