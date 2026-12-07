import { render, screen } from "@testing-library/react";
import { BellLink, badgeText } from "./bell";

describe("BellLink", () => {
  it("count 0 hides the badge", () => {
    render(<BellLink count={0} />);
    expect(screen.getByRole("link", { name: "Notifications" })).toHaveAttribute("href", "/notifications");
    expect(screen.queryByTestId("bell-badge")).toBeNull();
  });
  it("100 shows 99+", () => {
    render(<BellLink count={100} />);
    expect(screen.getByTestId("bell-badge")).toHaveTextContent("99+");
    expect(screen.getByRole("link", { name: "Notifications, 100 unread" })).toBeInTheDocument();
  });
  it("badgeText", () => {
    expect([badgeText(0), badgeText(7), badgeText(99), badgeText(100)]).toEqual([null, "7", "99", "99+"]);
  });
});
