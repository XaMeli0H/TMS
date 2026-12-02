import { cleanup, render, screen, within } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";

vi.mock("@/lib/actions/trips", () => ({
  moveTripStop: vi.fn(async () => ({})),
  addLoadToTrip: vi.fn(async () => ({})),
  removeLoadFromTrip: vi.fn(async () => ({})),
  setTripMiles: vi.fn(async () => ({})),
  setTripActualMiles: vi.fn(async () => ({})),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }), usePathname: () => "/loads", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/loads/route-map", () => ({ RouteMap: () => <div data-testid="route-map" /> }));

import { TripPanel, type TripPanelView } from "./trip-panel";

const ROOM_ID = "11111111-1111-4111-8111-111111111111";

const stop = (stop_id: string, load_id: string, load_number: string, position: number, canUp: boolean, canDown: boolean) => ({
  stop_id,
  load_id,
  load_number,
  position,
  canUp,
  canDown,
  sequence: 1,
  stop_type: "pickup" as const,
  appointment_start: "2026-12-03T15:00:00Z",
  departed: false,
  lat: 41,
  lng: -88,
  name: stop_id,
  place: `Place ${stop_id}, Joliet, IL`,
  window: "Thu 12/3 9:00 AM",
});

function view(o: Partial<TripPanelView> = {}): TripPanelView {
  return {
    trip: { id: "22222222-2222-4222-8222-222222222222", trip_number: "T-2612-00004", updated_at: "2026-12-02T12:00:00Z" },
    stops: [stop("s1", "A", "2612-00001", 1, false, true), stop("s2", "B", "2612-00002", 2, true, false)],
    loads: [
      { id: "A", load_number: "2612-00001", customer: "TQL", href: "/loads?id=A", frozen: false, grossCents: 100000, loadedMi: 400, emptyMi: 20, rpmLoadedCents: 250 },
      { id: "B", load_number: "2612-00002", customer: "Coyote", href: "/loads?id=B", frozen: false, grossCents: 50000, loadedMi: 100, emptyMi: 0, rpmLoadedCents: 500 },
    ],
    totals: { grossCents: 150000, loadedMi: 500, emptyMi: 20, rpmLoadedCents: 300, rpmAllCents: 288 },
    candidates: [{ id: "C", load_number: "2612-00003", customer_name: "Echo" }],
    route: { stops: [], legs: [] },
    appleMaps: false,
    ...o,
  };
}

const show = (v: TripPanelView, canEdit = true) =>
  render(
    <RoomScope roomId={ROOM_ID}>
      <TripPanel view={v} canEdit={canEdit} closeHref="/loads" />
    </RoomScope>,
  );

afterEach(cleanup);

describe("TripPanel", () => {
  it("lists the stops in the shared order, with moves disabled where the order forbids them", () => {
    show(view());
    const rows = within(screen.getByRole("list", { name: "Trip stops" })).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining("Place s1"), expect.stringContaining("Place s2")]);
    expect(within(rows[0]).getByRole("button", { name: "Move up" })).toBeDisabled();
    expect(within(rows[0]).getByRole("button", { name: "Move down" })).toBeEnabled();
    expect(within(rows[1]).getByRole("button", { name: "Move down" })).toBeDisabled();
  });

  it("shows the trip's gross, miles and loaded and all-mile RPM", () => {
    show(view());
    const totals = screen.getByTestId("trip-totals");
    expect(totals).toHaveTextContent("$1,500.00");
    expect(totals).toHaveTextContent("500 mi loaded");
    expect(totals).toHaveTextContent("RPM $3.00 loaded · $2.88 all-mile");
  });

  it("shows the estimated profit, or that it is not known; nothing without the rights", () => {
    show(view({ profit: { cents: 41200 } }));
    expect(screen.getByTestId("trip-totals")).toHaveTextContent("Estimated profit $412.00");
    cleanup();
    show(view({ profit: { cents: null } }));
    expect(screen.getByTestId("trip-totals")).toHaveTextContent("Estimated profit not known");
    cleanup();
    show(view({ profit: null }));
    expect(screen.getByTestId("trip-totals")).not.toHaveTextContent("Estimated profit");
  });

  it("hides every edit control without loads edit", () => {
    show(view(), false);
    expect(screen.queryByRole("button", { name: "Move up" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(screen.queryByText("Add load")).toBeNull();
    expect(screen.queryByText("Trip miles")).toBeNull();
  });

  it("offers trip miles only while no load is frozen", () => {
    show(view({ loads: view().loads.map((l, i) => ({ ...l, frozen: i === 0 })) }));
    expect(screen.queryByRole("heading", { name: "Trip miles" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Actual miles" })).toBeInTheDocument();
  });
});
