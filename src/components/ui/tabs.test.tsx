import { render, screen } from "@testing-library/react";
import { Tabs } from "./tabs";

describe("Tabs (QA ops, OPS-9)", () => {
  it("keeps every label on one line: the strip scrolls sideways, a tab never shrinks", () => {
    render(
      <Tabs
        active="active"
        items={[
          { key: "active", label: "Active", href: "/loads", count: 15 },
          { key: "billing", label: "Needs billing", href: "/loads?tab=billing", count: 7 },
        ]}
      />,
    );
    const nav = screen.getByRole("navigation", { name: "Sections" });
    expect(nav).toHaveClass("overflow-x-auto", "whitespace-nowrap");
    expect(screen.getByRole("link", { name: /^Needs billing/ })).toHaveClass("shrink-0");
  });
});
