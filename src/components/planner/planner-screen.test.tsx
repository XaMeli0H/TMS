import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { readAssigning } from "@/lib/planner/assigning";
import { buildBoard } from "@/lib/planner/board";
import { plannerWeek } from "@/lib/planner/week";
import type { PlannerDriverRow, PlannerLoadRow } from "@/types/database";
import { PlannerScreen, type PlannerAssign, type PlannerPhone } from "./planner-screen";

const replace = vi.fn();
const saveHomeTime = vi.fn(async () => ({}));
const archiveHomeTime = vi.fn(async () => ({ ok: true }));
vi.mock("@/lib/actions/home-time", () => ({ saveHomeTime: (...a: unknown[]) => saveHomeTime(...(a as [])), archiveHomeTime: (...a: unknown[]) => archiveHomeTime(...(a as [])) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace }) }));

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
  driver_cdl_expires_on: null,
  driver_medical_card_expires_on: null,
});
const load = (id: string, o: Partial<PlannerLoadRow>): PlannerLoadRow => ({
  id,
  organization_id: "org",
    co_driver_id: null,
    co_driver_name: null,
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

const LOADS = [
  load("1", { driver_id: "1", trip_start: at(0, 8), trip_end: at(1, 14) }),
  load("2", { driver_id: "1", trip_start: at(1, 9), trip_end: at(2, 11), status: "delivered" }),
  load("3", { driver_id: "1", trip_start: at(6, 10), trip_end: at(7, 12) }),
  load("4", { driver_id: "1" }),
  load("5", { status: "booked", trip_start: at(3, 6), trip_end: at(4, 8), first_pickup_at: at(3, 6) }),
];
const DRIVERS = [driver("1", "Angela Ruiz", "1033"), driver("2", "Curtis Pell", null)];
const board = buildBoard({ drivers: DRIVERS, loads: LOADS, boundaries: WEEK.boundaries, tz: TZ, now: NOW });
// For the assigning state: Curtis is on the road over load 5's Thursday.
const BUSY_LOADS = [...LOADS, load("6", { driver_id: "2", trip_start: at(3, 10), trip_end: at(3, 20) })];
const busyBoard = buildBoard({ drivers: DRIVERS, loads: BUSY_LOADS, boundaries: WEEK.boundaries, tz: TZ, now: NOW });
const hrefFor = Object.fromEntries(["1", "2", "3", "4", "5", "6"].map((id) => [id, `/planner?id=${id}`]));

function show(selectedId: string | null = null, assign: PlannerAssign | null = null, b = board) {
  return render(
    <PlannerScreen
      board={b}
      week={WEEK}
      weekHrefs={{ prev: "/planner?week=2026-11-09", current: "/planner", next: "/planner?week=2026-11-23" }}
      hrefFor={hrefFor}
      selectedId={selectedId}
      card={null}
      assign={assign}
    />,
  );
}

const START = { "5": "/planner?assigning=5" };
function placing(escape = true): PlannerAssign {
  const state = readAssigning({ value: "5", canEdit: true, board: busyBoard, loads: BUSY_LOADS }).assigning!;
  return { startHrefFor: START, current: { state, cancelHref: "/planner", hereHrefFor: { "1": "/planner?id=5&assign=1&assign_driver=1", "2": "/planner?id=5&assign=1&assign_driver=2" }, escape } };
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

  it("fix wave 1115, item 10: (colleague point 6) a legend of the ten driver statuses; day lines in the line token", () => {
    show();
    const legend = within(screen.getByRole("list", { name: "Bar colors" })).getAllByRole("listitem");
    expect(legend.map((l) => l.textContent)).toEqual(["Available", "Booked", "Dispatched", "At pickup", "Loaded", "In transit", "At delivery", "Delivered", "Out of service", "Home time"]);
    const days = within(screen.getByRole("list", { name: "Days" })).getAllByRole("listitem");
    for (const d of days) expect(d).toHaveClass("border-line");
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
    const first = within(row).getByRole("link", { name: "2611-00001, Chicago, IL → Columbus, OH, Mon 11/16 8:00 AM – Tue 11/17 2:00 PM, Assigned" });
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
    const link = within(side).getByRole("link", { name: "2611-00005, Chicago, IL → Columbus, OH, pickup Thu 11/19 6:00 AM, TQL, Booked" });
    expect(link).toHaveAttribute("href", "/planner?id=5");
    expect(link).toHaveTextContent("Pickup Thu 11/19 6:00 AM · TQL");
  });

  it("shows the whole number on a wide bar and its tail on a short one; the name stays whole", () => {
    show();
    const row = document.querySelector('[data-planner-row="D-1"]') as HTMLElement;
    const wide = within(row).getByRole("link", { name: /^2611-00001, / });
    expect(wide).toHaveAttribute("data-face", "full");
    expect(wide).toHaveTextContent("2611-00001Chicago, IL → Columbus, OH");
    // Sunday 10:00 to the week's end: a bit over half a day, with the continuation hint.
    const short = within(row).getByRole("link", { name: /^2611-00003, .*continues into the next week$/ });
    expect(short).toHaveAttribute("data-face", "tail");
    expect(short).toHaveAttribute("data-continues", "after");
    expect(short).toHaveTextContent(/^00003›$/);
    expect(short).toHaveAttribute("title", short.getAttribute("aria-label"));
    expect(short.style.minWidth).toBe("24px");
  });

  it("has no assigning controls for a member who may only view loads", () => {
    show();
    expect(screen.queryByRole("link", { name: /^Assign / })).toBeNull();
    expect(screen.queryByText("Assign here")).toBeNull();
    expect(document.querySelector("[data-planner-assigning]")).toBeNull();
    expect(screen.getByText("Assign drivers on the load card")).toBeInTheDocument();
  });

  it("gives each unassigned load an Assign link for an editor", () => {
    show(null, { startHrefFor: START, current: null });
    const side = screen.getByRole("region", { name: /^Unassigned/ });
    expect(within(side).getByRole("link", { name: "Assign 2611-00005 to a driver" })).toHaveAttribute("href", "/planner?assigning=5");
    // Still a link to the card beside it.
    expect(within(side).getByRole("link", { name: /^2611-00005, / })).toHaveAttribute("href", "/planner?id=5");
    expect(screen.queryByText("Assign here")).toBeNull();
  });

  it("while placing a load: the banner with Cancel, the load marked, Assign here on every row, Busy where the driver has a load over the trip", () => {
    show(null, placing(), busyBoard);
    expect(screen.getByRole("status")).toHaveTextContent("Choose a driver for 2611-00005 · Chicago, IL → Columbus, OH · Pickup Thu 11/19 6:00 AM");
    expect(screen.getByRole("link", { name: "Cancel assigning 2611-00005" })).toHaveAttribute("href", "/planner");
    const side = screen.getByRole("region", { name: /^Unassigned/ });
    expect(side.querySelector('[data-assigning="true"]')).toHaveTextContent("Assigning");
    expect(within(side).queryByRole("link", { name: "Assign 2611-00005 to a driver" })).toBeNull();
    expect(within(side).getByRole("link", { name: /^2611-00005, / })).toHaveClass("bg-sel");

    const free = screen.getByRole("link", { name: "Assign 2611-00005 to Angela Ruiz" });
    expect(free).toHaveAttribute("href", "/planner?id=5&assign=1&assign_driver=1");
    expect(free).toHaveTextContent(/^Assign here$/);
    const busy = screen.getByRole("link", { name: "Assign 2611-00005 to Curtis Pell, busy at that time" });
    expect(busy).toHaveAttribute("href", "/planner?id=5&assign=1&assign_driver=2");
    expect(busy).toHaveTextContent("Assign hereBusy");
    expect(document.querySelectorAll("[data-planner-assign-here]")).toHaveLength(2);
  });

  it("company rules: a driver the server would refuse gets no Assign here, the reason instead", () => {
    const suspended = buildBoard({ drivers: [DRIVERS[0], { ...DRIVERS[1], driver_status: "suspended" }], loads: BUSY_LOADS, boundaries: WEEK.boundaries, tz: TZ, now: NOW });
    show(null, placing(), suspended);
    expect(screen.getByRole("link", { name: "Assign 2611-00005 to Angela Ruiz" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /to Curtis Pell/ })).toBeNull();
    expect(screen.getByText("Can't assign: not active")).toHaveClass("text-bad");
    expect(document.querySelectorAll("[data-planner-assign-here]")).toHaveLength(1);
  });

  it("a driver whose own truck or trailer is blocked: the reason instead of Assign here (OPS-1)", () => {
    const p = placing();
    show(null, { ...p, current: p.current && { ...p.current, unitBlockedFor: { "2": "Can't assign: truck 1031 inspection expired" } } }, busyBoard);
    expect(screen.getByRole("link", { name: "Assign 2611-00005 to Angela Ruiz" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /to Curtis Pell/ })).toBeNull();
    expect(screen.getByText("Can't assign: truck 1031 inspection expired")).toHaveClass("text-bad");
    expect(document.querySelectorAll("[data-planner-assign-here]")).toHaveLength(1);
  });

  it("a driver whose truck is in repair keeps Assign here, with the repair warning beside it (decision 481)", () => {
    const repair = buildBoard({ drivers: DRIVERS, loads: [], states: [{ driver_id: "2", truck_id: "t2", truck_status: null, truck_in_repair: true, current_load_id: null, current_load_status: null, last_delivered_at: null, home_starts_on: null, home_ends_on: null, location_label: null, located_at: null }], boundaries: WEEK.boundaries, tz: TZ, now: NOW });
    show(null, placing(), repair);
    // placing() marks Curtis busy over the trip: both pills, the repair one after Busy.
    const link = screen.getByRole("link", { name: "Assign 2611-00005 to Curtis Pell, busy at that time, truck in repair" });
    expect(link).toHaveTextContent("Assign hereBusyIn repair");
    expect(screen.getByRole("link", { name: "Assign 2611-00005 to Angela Ruiz" })).toHaveTextContent(/^Assign here$/);
  });

  it("an assigning id that names no load of the week: a notice with Close instead of silence (OPS-8)", () => {
    show(null, { startHrefFor: START, current: null, missingHref: "/planner?week=2026-11-16" });
    const box = document.querySelector("[data-planner-assigning-missing]") as HTMLElement;
    expect(box).toHaveTextContent("This load is not on this week's board. It may be on another week, or it was not found.");
    expect(screen.getByRole("link", { name: "Close" })).toHaveAttribute("href", "/planner?week=2026-11-16");
    expect(document.querySelector("[data-planner-assigning]")).toBeNull();
  });

  it("Escape cancels the placing, unless a dialog has it", () => {
    replace.mockClear();
    const r = show(null, placing(), busyBoard);
    fireEvent.keyDown(document, { key: "Enter" });
    expect(replace).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(replace).toHaveBeenCalledWith("/planner", { scroll: false });
    r.unmount();
    replace.mockClear();
    show(null, placing(false), busyBoard);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(replace).not.toHaveBeenCalled();
  });

  it("says so when every load has a driver, and when the room has no drivers", () => {
    render(
      <PlannerScreen board={{ rows: [], unassigned: [], counts: { drivers: 0, free: 0, unassigned: 0 } }} week={WEEK} weekHrefs={{ prev: "/a", current: "/b", next: "/c" }} hrefFor={{}} selectedId={null} card={null} />,
    );
    expect(screen.getByText("Every load this week has a driver.")).toBeInTheDocument();
    expect(screen.getByText("No drivers yet. Add drivers to plan their week.")).toBeInTheDocument();
  });
});

describe("PlannerScreen on a phone (day, week and unassigned views)", () => {
  const PHONE = (o: Partial<PlannerPhone> = {}): PlannerPhone => ({
    view: "day",
    day: 2,
    viewHrefs: { day: "/planner", week: "/planner?view=week", unassigned: "/planner?view=unassigned" },
    dayHrefs: WEEK.days.map((d) => `/planner?day=${d}`),
    ...o,
  });
  function phoneShow(phone: PlannerPhone, assign: PlannerAssign | null = null, b = board) {
    return render(
      <PlannerScreen board={b} week={WEEK} weekHrefs={{ prev: "/p", current: "/c", next: "/n" }} hrefFor={hrefFor} selectedId={null} card={null} assign={assign} phone={phone} />,
    );
  }
  const dayList = () => document.querySelector("[data-planner-day]") as HTMLElement;

  it("switches views by links, marks the current one and counts the unassigned loads", () => {
    phoneShow(PHONE());
    const nav = screen.getByRole("navigation", { name: "Planner view" });
    expect(within(nav).getByRole("link", { name: "Day" })).toHaveAttribute("aria-current", "true");
    expect(within(nav).getByRole("link", { name: "Week" })).toHaveAttribute("href", "/planner?view=week");
    expect(within(nav).getByRole("link", { name: "Unassigned, 1" })).toHaveAttribute("href", "/planner?view=unassigned");
  });

  it("the day view: seven day chips with today named, and each driver with that day's loads or Free", () => {
    phoneShow(PHONE({ day: 1 }));
    const chips = within(screen.getByRole("navigation", { name: "Day" })).getAllByRole("link");
    expect(chips).toHaveLength(7);
    expect(chips[1]).toHaveAttribute("aria-current", "true");
    expect(chips[2]).toHaveAccessibleName("Wed 11/18, today");
    expect(chips[4]).toHaveAttribute("href", "/planner?day=2026-11-20");
    expect(screen.getByRole("heading", { name: /^Tue 11\/17/ })).toHaveTextContent("1 driver free");
    const rows = within(dayList()).getAllByRole("listitem");
    expect(rows.map((r) => r.getAttribute("data-planner-day-row"))).toEqual(["D-1", "D-2"]);
    // Angela on Tuesday: load 1 (Mon–Tue) and the delivered load 2 (Tue–Wed); the undated load 4 on every day.
    expect(within(rows[0]).getAllByRole("link").filter((a) => a.hasAttribute("data-planner-day-load")).map((a) => a.getAttribute("href"))).toEqual(["/planner?id=1", "/planner?id=2"]);
    expect(rows[0]).toHaveTextContent("Mon 11/16 8:00 AM – Tue 11/17 2:00 PM");
    expect(within(rows[0]).getByRole("link", { name: /no dates/ })).toHaveAttribute("href", "/planner?id=4");
    expect(rows[1]).toHaveTextContent("Free");
    // The week matrix and the side list stay in the page, hidden on a phone in this view.
    expect(screen.getByRole("region", { name: /^Unassigned/ })).toHaveClass("max-md:hidden");
  });

  it("the week view keeps the matrix for a phone, its driver column sticky; no day list", () => {
    phoneShow(PHONE({ view: "week" }));
    expect(dayList()).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Day" })).toBeNull();
    const row = document.querySelector('[data-planner-row="D-1"]') as HTMLElement;
    expect(row.firstElementChild).toHaveClass("max-md:sticky");
    expect(screen.getByText("Swipe sideways for the whole week.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /^Unassigned/ })).toHaveClass("max-md:hidden");
  });

  it("the unassigned view shows the side list on a phone, the matrix hidden", () => {
    phoneShow(PHONE({ view: "unassigned" }), { startHrefFor: START, current: null });
    expect(dayList()).toBeNull();
    expect(screen.getByRole("region", { name: /^Unassigned/ })).not.toHaveClass("max-md:hidden");
    expect(screen.getByRole("link", { name: "Assign 2611-00005 to a driver" })).toBeInTheDocument();
  });

  it("placing a load: the day list offers Assign here and the refusals exactly as the week rows do, even from the unassigned view", () => {
    const p = placing();
    const suspended = buildBoard({ drivers: [DRIVERS[0], { ...DRIVERS[1], driver_status: "suspended" }], loads: BUSY_LOADS, boundaries: WEEK.boundaries, tz: TZ, now: NOW });
    phoneShow(PHONE({ view: "unassigned", day: 3 }), p, suspended);
    const list = dayList();
    expect(list).not.toBeNull();
    const here = within(list).getByRole("link", { name: "Assign 2611-00005 to Angela Ruiz" });
    expect(here).toHaveAttribute("href", "/planner?id=5&assign=1&assign_driver=1");
    expect(list.querySelector("[data-planner-day-blocked]")).toHaveTextContent("Can't assign: not active");
    expect(within(list).queryByRole("link", { name: /to Curtis Pell/ })).toBeNull();
  });
});


describe("PlannerScreen, dispatchers (Task 7)", () => {
  const ALL = { dispatcher: "all", equipment: null, state: null, availableBy: null };
  const detailed = buildBoard({
    drivers: [
      {
        ...driver("1", "Angela Ruiz", "1033"),
        dispatcher_member_id: "m1",
        dispatcher_name: "Lee Park",
        co_seat_driver_name: "Bo Ortiz",
        trailer_id: "r1",
        trailer_unit: "5301",
        equipment_type: "reefer",
        next_available_city: "Dallas",
        next_available_state: "TX",
        next_available_at: "2026-12-03T20:00:00Z",
      },
    ],
    loads: [],
    boundaries: WEEK.boundaries,
    tz: TZ,
    now: NOW,
  });
  const SUMMARY = [
    { member_id: "m1", name: "Lee Park", drivers: 4, available_now: 1, open_loads: 6, delivering_this_week: 3 },
    { member_id: null, name: null, drivers: 2, available_now: 2, open_loads: 0, delivering_this_week: 0 },
  ];
  const filters = (dispatcher: string) => ({
    value: { ...ALL, dispatcher },
    dispatchers: [
      { value: "me", label: "My drivers" },
      { value: "all", label: "All dispatchers" },
      { value: "none", label: "No dispatcher" },
      { value: "m1", label: "Lee Park" },
    ],
    pathname: "/planner",
    searchParams: { week: "2026-11-16", id: "1" },
  });
  const showWith = (dispatcher: string) =>
    render(
      <PlannerScreen
        board={detailed}
        week={WEEK}
        weekHrefs={{ prev: "/p", current: "/c", next: "/n" }}
        hrefFor={{}}
        selectedId={null}
        card={null}
        filters={filters(dispatcher)}
        summary={SUMMARY}
      />,
    );

  it("shows the row's next availability, co-driver, trailer with its type, and dispatcher", () => {
    showWith("all");
    const row = document.querySelector('[data-planner-row="D-1"]') as HTMLElement;
    expect(row).toHaveTextContent("Available Dallas, TX · Thu 12/3 2:00 PM");
    expect(row).toHaveTextContent("Co-driver Bo Ortiz");
    expect(row).toHaveTextContent("Trailer 5301 · Reefer");
    expect(row).toHaveTextContent("Dispatcher Lee Park");
  });

  it("shows the dispatchers' summary only with the all filter; a row links to that dispatcher's board", () => {
    const { unmount } = showWith("all");
    const strip = screen.getByRole("region", { name: "Dispatchers" });
    const lee = within(strip).getByRole("link", { name: /Lee Park/ });
    expect(lee.getAttribute("href")).toBe("/planner?week=2026-11-16&dispatcher=m1");
    expect(within(strip).getByRole("link", { name: /No dispatcher/ }).getAttribute("href")).toBe("/planner?week=2026-11-16&dispatcher=none");
    unmount();
    showWith("me");
    expect(screen.queryByRole("region", { name: "Dispatchers" })).toBeNull();
  });

  it("offers the filters as a form that keeps the week", () => {
    showWith("m1");
    const form = screen.getByRole("search", { name: "Board filters" });
    expect((within(form).getByLabelText("Dispatcher") as HTMLSelectElement).value).toBe("m1");
    expect(within(form).getByLabelText("Trailer type")).toBeTruthy();
    expect(within(form).getByLabelText("State")).toBeTruthy();
    expect(within(form).getByLabelText("Available by")).toBeTruthy();
    expect((form.querySelector('input[type="hidden"][name="week"]') as HTMLInputElement).value).toBe("2026-11-16");
    expect(form.querySelector('input[name="id"]')).toBeNull();
  });
});

describe("PlannerScreen, empty filtered board (dispatchers Task 7)", () => {
  it("says no driver matches instead of no drivers yet", () => {
    render(
      <PlannerScreen
        board={{ rows: [], unassigned: [], counts: { drivers: 0, free: 0, unassigned: 0 } }}
        week={WEEK}
        weekHrefs={{ prev: "/a", current: "/b", next: "/c" }}
        hrefFor={{}}
        selectedId={null}
        card={null}
        filters={{ value: { dispatcher: "me", equipment: null, state: null, availableBy: null }, dispatchers: [], pathname: "/planner", searchParams: {} }}
      />,
    );
    expect(screen.getByText("No drivers match these filters.")).toBeTruthy();
    expect(screen.queryByText(/No drivers yet/)).toBeNull();
  });
});

describe("PlannerScreen, driver status and home time (colleague point 6)", () => {
  beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
  });
  const homeBoard = buildBoard({
    drivers: DRIVERS,
    loads: [load("1", { driver_id: "1", trip_start: at(2, 8), trip_end: at(2, 14) })],
    states: [
      { driver_id: "1", truck_id: null, truck_status: null, truck_in_repair: false, current_load_id: null, current_load_status: "loaded", last_delivered_at: null, home_starts_on: null, home_ends_on: null, location_label: "Joliet, IL", located_at: "2026-11-18T14:48:00Z" },
    ],
    homes: [{ id: "h1", driver_id: "1", starts_on: "2026-11-18", ends_on: "2026-11-19", note: "Family" }],
    boundaries: WEEK.boundaries,
    tz: TZ,
    now: NOW,
  });
  const showHome = (canEditHome: boolean) =>
    render(<PlannerScreen board={homeBoard} week={WEEK} weekHrefs={{ prev: "/a", current: "/b", next: "/c" }} hrefFor={hrefFor} selectedId={null} card={null} canEditHome={canEditHome} />);
  const row = (n: string) => document.querySelector(`[data-planner-row="${n}"]`) as HTMLElement;

  it("the row header shows the status chip and where the truck is", () => {
    showHome(false);
    expect(within(row("D-1")).getByText("Loaded")).toBeTruthy();
    expect(within(row("D-1")).getByText("Joliet, IL · 12 min")).toBeTruthy();
    expect(within(row("D-2")).getByText("Available")).toBeTruthy();
    expect(within(row("D-2")).getByText("No location")).toBeTruthy();
  });

  it("draws the home bar; a load on those days is a conflict on both", () => {
    showHome(false);
    const bar = within(row("D-1")).getByLabelText(/^Home time 11\/18–11\/19/);
    expect(bar.getAttribute("aria-label")).toMatch(/conflicts with a load$/);
    expect(bar.hasAttribute("data-conflict")).toBe(true);
    const load1 = within(row("D-1")).getByRole("link", { name: /conflicts with home time$/ });
    expect(load1.hasAttribute("data-conflict")).toBe(true);
  });

  it("only an editor of dispatch gets Add home time; a viewer's home bar opens nothing", () => {
    showHome(false);
    expect(screen.queryByRole("button", { name: /Add home time/ })).toBeNull();
    expect(within(row("D-1")).queryByRole("button", { name: /^Home time/ })).toBeNull();
  });

  it("Add home time opens the form with From, To and Note for that driver", () => {
    showHome(true);
    fireEvent.click(within(row("D-2")).getByRole("button", { name: "Add home time for Curtis Pell" }));
    const dialog = screen.getByRole("dialog", { name: "Home time · Curtis Pell" });
    expect(within(dialog).getByLabelText("From")).toBeTruthy();
    expect(within(dialog).getByLabelText("To")).toBeTruthy();
    expect(within(dialog).getByLabelText("Note")).toBeTruthy();
    expect((dialog.querySelector('input[name="driver_id"]') as HTMLInputElement).value).toBe("2");
    expect(within(dialog).queryByRole("button", { name: "Archive" })).toBeNull();
  });

  it("a home bar opens its period for editing, with Archive", async () => {
    showHome(true);
    fireEvent.click(within(row("D-1")).getByRole("button", { name: /^Home time 11\/18–11\/19/ }));
    const dialog = screen.getByRole("dialog", { name: "Home time · Angela Ruiz" });
    expect((dialog.querySelector('input[name="id"]') as HTMLInputElement).value).toBe("h1");
    expect((within(dialog).getByLabelText("Note") as HTMLTextAreaElement).value).toBe("Family");
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive" }));
    await vi.waitFor(() => expect(archiveHomeTime).toHaveBeenCalledWith("", "h1"));
  });
});
