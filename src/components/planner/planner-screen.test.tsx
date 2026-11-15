import "@testing-library/jest-dom/vitest";
import { render, screen, within } from "@testing-library/react";
import { buildBoard } from "@/lib/planner/board";
import { plannerWeek } from "@/lib/planner/week";
import type { PlannerDriverRow, PlannerLoadRow } from "@/types/database";
import { PlannerScreen } from "./planner-screen";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; scroll?: boolean }) => (
    <a href={href} {...{ ...rest, scroll: undefined }}>
      {children}
    </a>
  ),
}));

const TZ = "America/Chicago";
const NOW = new Date("2026-11-18T15:00:00Z");
const WEEK = plannerWeek("2026-11-16", "2026-11-18", TZ);
const at = (day: number, hour: number) => new Date(Date.parse("2026-11-16T06:00:00Z") + (day * 24 + hour) * 3_600_000).toISOString();

const driver = (id: string, name: string, truck: string | null): PlannerDriverRow => ({
  driver_id: id,
  organization_id: "org",
  driver_number: `D-${id}`,
  driver_name: name,
  driver_status: "active",
  truck_id: truck,
  truck_unit: truck,
});
const load = (id: string, o: Partial<PlannerLoadRow>): PlannerLoadRow => ({
  id,
  organization_id: "org",
  load_number: `2611-0000${id}`,
  customer_ref: null,
  status: "assigned",
  driver_id: null,
  customer_name: "TQL",
  first_pickup_city: "Chicago",
  first_pickup_state: "IL",
  first_pickup_at: null,
  first_pickup_end: null,
  first_pickup_tz: TZ,
  last_delivery_city: "Columbus",
  last_delivery_state: "OH",
  last_delivery_at: null,
  last_delivery_end: null,
  trip_start: null,
  trip_end: null,
  ...o,
});

const board = buildBoard({
  drivers: [driver("1", "Angela Ruiz", "1033"), driver("2", "Curtis Pell", null)],
  loads: [
    load("1", { driver_id: "1", trip_start: at(0, 8), trip_end: at(1, 14) }),
    load("2", { driver_id: "1", trip_start: at(1, 9), trip_end: at(2, 11), status: "delivered" }),
    load("3", { driver_id: "1", trip_start: at(6, 10), trip_end: at(7, 12) }),
    load("4", { driver_id: "1" }),
    load("5", { status: "booked", trip_start: at(3, 6), trip_end: at(4, 8), first_pickup_at: at(3, 6) }),
  ],
  boundaries: WEEK.boundaries,
  tz: TZ,
  now: NOW,
});
const hrefFor = Object.fromEntries(["1", "2", "3", "4", "5"].map((id) => [id, `/planner?id=${id}`]));

function show(selectedId: string | null = null) {
  return render(
    <PlannerScreen board={board} week={WEEK} weekHrefs={{ prev: "/planner?week=2026-11-09", current: "/planner", next: "/planner?week=2026-11-23" }} hrefFor={hrefFor} selectedId={selectedId} card={null} />,
  );
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterAll(() => {
  vi.useRealTimers();
});

describe("PlannerScreen", () => {
  it("names the week and its controls; This week is current; today's column is marked", () => {
    show();
    expect(screen.getByRole("heading", { level: 2, name: "Nov 16 – Nov 22, 2026" })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Week" });
    expect(within(nav).getByRole("link", { name: "Previous week" })).toHaveAttribute("href", "/planner?week=2026-11-09");
    expect(within(nav).getByRole("link", { name: "Next week" })).toHaveAttribute("href", "/planner?week=2026-11-23");
    expect(within(nav).getByRole("link", { name: "This week" })).toHaveAttribute("aria-current", "true");
    const days = within(screen.getByRole("list", { name: "Days" })).getAllByRole("listitem");
    expect(days.map((d) => d.textContent)).toEqual(["Mon 11/16", "Tue 11/17", "Wed 11/18 · Today", "Thu 11/19", "Fri 11/20", "Sat 11/21", "Sun 11/22"]);
    expect(days[2]).toHaveAttribute("aria-current", "date");
  });

  it("lists every driver, the free one too, with the truck", () => {
    show();
    const rows = within(screen.getByRole("list", { name: "Drivers" })).getAllByRole("listitem");
    expect(rows.map((r) => r.getAttribute("data-planner-row"))).toEqual(["D-1", "D-2"]);
    expect(rows[0]).toHaveTextContent("Truck 1033");
    expect(rows[1]).toHaveTextContent("No truck · Free this week");
  });

  it("draws bars as links with a full accessible name, on their lanes, the trip's continuation marked", () => {
    show("1");
    const row = document.querySelector('[data-planner-row="D-1"]') as HTMLElement;
    const bars = within(row).getAllByRole("link").filter((a) => a.hasAttribute("data-planner-bar"));
    expect(bars).toHaveLength(3);
    const first = within(row).getByRole("link", { name: "2611-00001, Chicago, IL → Columbus, OH, Mon 11/16 08:00 – Tue 11/17 14:00, Assigned" });
    expect(first).toHaveAttribute("href", "/planner?id=1");
    expect(first).toHaveAttribute("aria-current", "true");
    expect(first).toHaveAttribute("data-lane", "0");
    expect(within(row).getByRole("link", { name: /^2611-00002, .*, Delivered$/ })).toHaveAttribute("data-lane", "1");
    expect(within(row).getByRole("link", { name: /continues into the next week$/ })).toHaveAttribute("data-continues", "after");
    // The load without dates sits under the name.
    expect(within(row).getByText("No dates:")).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: "2611-00004, Chicago, IL → Columbus, OH, no dates, Assigned" })).toHaveAttribute("href", "/planner?id=4");
  });

  it("lists the loads without a driver on the side, each a link to its card", () => {
    show();
    const side = screen.getByRole("region", { name: /^Unassigned/ });
    expect(side).toHaveTextContent("Unassigned· 1");
    const link = within(side).getByRole("link", { name: "2611-00005, Chicago, IL → Columbus, OH, pickup Thu 11/19 06:00, TQL, Booked" });
    expect(link).toHaveAttribute("href", "/planner?id=5");
    expect(link).toHaveTextContent("Pickup Thu 11/19 06:00 · TQL");
  });

  it("says so when every load has a driver, and when the room has no drivers", () => {
    render(
      <PlannerScreen board={{ rows: [], unassigned: [], counts: { drivers: 0, free: 0, unassigned: 0 } }} week={WEEK} weekHrefs={{ prev: "/a", current: "/b", next: "/c" }} hrefFor={{}} selectedId={null} card={null} />,
    );
    expect(screen.getByText("Every load this week has a driver.")).toBeInTheDocument();
    expect(screen.getByText("No drivers yet. Add drivers to plan their week.")).toBeInTheDocument();
  });
});
