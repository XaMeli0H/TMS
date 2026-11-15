import { render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/auth", () => ({ signOut: vi.fn() }));

import { metadata } from "@/app/(app)/no-room/page";
import { NoRoom } from "./no-room";

vi.mock("@/lib/auth/guards", () => ({ requireSession: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

// m1: true for a person never invited, deactivated, or whose company was archived, without saying which.
describe("NoRoom", () => {
  it("says the account has no active company and whom to ask", () => {
    render(<NoRoom email="dina@example.com" isPlatformAdmin={false} />);
    expect(screen.getByRole("heading", { level: 1, name: "No company available" })).toBeInTheDocument();
    expect(screen.getByText(/has no active company/).textContent).toBe("Your account dina@example.com has no active company. Ask your company’s admin for access.");
    expect(screen.queryByText(/invite you/)).not.toBeInTheDocument();
  });

  it("the page title matches", () => {
    expect(metadata.title).toBe("No company available · TMS");
  });
});
