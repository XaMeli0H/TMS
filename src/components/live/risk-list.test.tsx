import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { LiveModel } from "@/lib/dispatch/live-model";
import { RiskList } from "./risk-list";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const item = (id: string, text: string, tone: "ok" | "warn" | "bad" | "idle", o: Partial<LiveModel["groups"][number]["items"][number]> = {}) => ({
  loadId: id,
  loadNumber: `2611-${id}`,
  lane: `Lane ${id}`,
  sub: `2611-${id} · Driver · 1041`,
  milesText: "912 mi",
  buffer: { text, tone, uncertain: false },
  progress: 0.62,
  estimate: null,
  truckId: null,
  ...o,
});

const groups: LiveModel["groups"] = [
  { key: "late", label: "Late", items: [item("L1", "Late · no live data", "bad")] },
  { key: "at_risk", label: "At risk", items: [item("L2", "−0h 20m", "warn"), item("L3", "+0h 26m", "warn", { buffer: { text: "+0h 26m", tone: "warn", uncertain: true } })] },
  { key: "on_time", label: "On time", items: [] },
];
const hrefFor = { L1: "/live?id=L1", L2: "/live?id=L2", L3: "/live?id=L3" };

// Integration of fix wave W2: a dated time omits the year only in the current year, so the clock is
// frozen (the 2026 expectations would read "…/26" from 2027 on).
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-16T15:00:00Z") });
});
afterAll(() => {
  vi.useRealTimers();
});

describe("RiskList", () => {
  it("OPS-4: the load number is its own part that never shrinks; the miles truncate with a title", () => {
    const long = { L1: "/live?id=L1" };
    const g: LiveModel["groups"] = [{ key: "late", label: "Late", items: [item("L1", "Late", "bad", { milesText: "At delivery · 1,412 mi to Rancho Cucamonga, CA" })] }];
    const { container } = render(<RiskList groups={g} hrefFor={long} selectedId={null} dataAt={null} tz="America/Chicago" />);
    const num = container.querySelector("[data-live-number]") as HTMLElement;
    expect(num).toHaveTextContent(/^2611-L1$/);
    expect(num).toHaveClass("shrink-0");
    expect(num).not.toHaveClass("truncate");
    const miles = container.querySelector("[data-live-miles]") as HTMLElement;
    expect(miles).toHaveClass("truncate");
    expect(miles).toHaveAttribute("title", "At delivery · 1,412 mi to Rancho Cucamonga, CA");
    expect(container.querySelector("[data-live-sub]")).toHaveTextContent("2611-L1 · Driver · 1041");
  });

  it("links each item to ?id and marks the selected one", () => {
    render(<RiskList groups={groups} hrefFor={hrefFor} selectedId="L2" dataAt={null} tz="America/Chicago" />);
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/live?id=L1", "/live?id=L2", "/live?id=L3"]);
    expect(links[1]).toHaveAttribute("aria-current", "true");
    expect(links[0]).not.toHaveAttribute("aria-current");
    expect(screen.getByText("Active loads")).toBeInTheDocument();
    expect(screen.getByText("Sorted by risk")).toBeInTheDocument();
    // Group heads with counts, the empty On time group included.
    expect(screen.getByText("Late · 1")).toBeInTheDocument();
    expect(screen.getByText("At risk · 2")).toBeInTheDocument();
    expect(screen.getByText("On time · 0")).toBeInTheDocument();
    // The buffer resting on an assumed clock says so.
    expect(links[2]).toHaveTextContent("assumed hours");
    expect(links[1]).not.toHaveTextContent("assumed hours");
  });

  it("moves between items with the arrow keys, stopping at the ends", () => {
    render(<RiskList groups={groups} hrefFor={hrefFor} selectedId={null} dataAt={null} tz="America/Chicago" />);
    const links = screen.getAllByRole("link");
    links[0].focus();
    fireEvent.keyDown(links[0], { key: "ArrowDown" });
    expect(links[1]).toHaveFocus();
    fireEvent.keyDown(links[1], { key: "ArrowDown" });
    fireEvent.keyDown(links[2], { key: "ArrowDown" });
    expect(links[2]).toHaveFocus();
    fireEvent.keyDown(links[2], { key: "ArrowUp" });
    expect(links[1]).toHaveFocus();
    fireEvent.keyDown(links[1], { key: "Home" });
    expect(links[0]).toHaveFocus();
    fireEvent.keyDown(links[0], { key: "End" });
    expect(links[2]).toHaveFocus();
  });

  it("says when there are no active loads, and when the positions are from", () => {
    render(<RiskList groups={[]} hrefFor={{}} selectedId={null} dataAt="2026-11-16T20:02:00Z" tz="America/Chicago" />);
    expect(screen.getByText("No active loads")).toBeInTheDocument();
    expect(screen.getByText("Positions as of Mon 11/16 2:02 PM")).toBeInTheDocument();
  });
});
