import { render, screen } from "@testing-library/react";
import { LoadNotFound } from "./load-not-found";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/loads",
  useSearchParams: () => new URLSearchParams("id=x"),
}));

describe("LoadNotFound (fix wave E-3)", () => {
  it("says the load was not found, the same for every id, with a Close that clears the id", () => {
    render(<LoadNotFound pathname="/loads" searchParams={{ tab: "all", id: "not-a-uuid", status: "1" }} />);
    const panel = screen.getByRole("complementary", { name: "Load not found" });
    expect(panel).toHaveTextContent("This load was not found. It may have been removed, or it belongs to another company.");
    expect(screen.getByRole("link", { name: "Close" })).toHaveAttribute("href", "/loads?tab=all");
  });
});
