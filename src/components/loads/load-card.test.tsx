import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import type { OrgSessionContext } from "@/lib/auth/session";
import type { LoadDetail } from "@/lib/loads/types";
import type { LoadCharge, LoadEventView, LoadListRow, LoadStopView } from "@/types/database";

vi.mock("@/lib/actions/loads", () => ({
  advanceLoad: vi.fn(async () => ({})),
  stepBackLoad: vi.fn(async () => ({})),
  cancelLoad: vi.fn(async () => ({})),
  assignLoad: vi.fn(async () => ({})),
  setLoadBillingStatus: vi.fn(async () => ({})),
  saveLoad: vi.fn(async () => ({})),
}));
const auditFeedProps: Record<string, unknown>[] = [];
vi.mock("@/components/masterdata/audit-feed", () => ({ AuditFeed: (p: Record<string, unknown>) => (auditFeedProps.push(p), null) }));
vi.mock("@/lib/loads/queries", () => ({ getLoadDetail: vi.fn(), getLoadFormOptions: vi.fn(), getPlacesById: vi.fn(async () => []), getPickerStock: vi.fn(async () => ({ customers: true, places: true })) }));
vi.mock("@/lib/actions/accounting", () => ({ createInvoice: vi.fn(), markInvoicePaid: vi.fn(), voidInvoice: vi.fn(), factorInvoice: vi.fn(), unfactorInvoice: vi.fn() }));
vi.mock("@/lib/actions/load-pickers", () => ({ searchLoadCustomers: vi.fn(async () => []), searchLoadPlaces: vi.fn(async () => []) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/loads",
  useSearchParams: () => new URLSearchParams("id=l1"),
}));

import { advanceLoad, assignLoad, setLoadBillingStatus } from "@/lib/actions/loads";
import { getLoadDetail, getLoadFormOptions } from "@/lib/loads/queries";
import { cardShowsZones, LoadCard, type LoadCardSlots } from "./load-card";
import { stopTimes } from "./load-stops";
import { liveCardSlots, type LoadLiveInfo } from "@/components/live/card-slots";
import { LoadDialogs, statusDialogProps } from "./load-dialogs";
import { CancelDialog } from "./cancel-dialog";
import { StatusDialog, type StatusDialogProps } from "./status-dialog";
import { dateTimeValue, setDateTime } from "@/components/ui/date-time-field.testing";

beforeAll(() => {
  // jsdom has no <dialog> methods.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

// Shown times carry the year only outside the current one: every test reads them in November 2026.
// A test that needs its own clock sets it again (Date only; timers stay real unless it fakes them).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(advanceLoad).mockReset().mockResolvedValue({});
  vi.mocked(setLoadBillingStatus).mockReset().mockResolvedValue({});
});

// ── The mockup's load ────────────────────────────────────────────────────────

const LOAD_ID = "11111111-1111-4111-8111-111111111111";
const ORG = "99999999-9999-4999-8999-999999999999";
const ROOM_TZ = "America/Chicago";

function loadRow(patch: Partial<LoadListRow> = {}): LoadListRow {
  return {
    id: LOAD_ID,
    organization_id: ORG,
    load_number: "2611-00184",
    customer_id: "c1",
    customer_ref: "3142728",
    status: "en_route_to_receiver",
    billing_status: "not_ready",
    load_type: "spot",
    dispatcher_member_id: null,
    sales_rep_member_id: null,
    driver_id: "d1",
    truck_id: "t1",
    trailer_id: "r1",
    commodity: null,
    weight_lb: null,
    loaded_mi: 2402,
    empty_mi: null,
    loaded_mi_estimated: false,
    empty_mi_estimated: false,
    notes: null,
    delivered_at: null,
    cancelled_at: null,
    archived_at: null,
    created_at: "2026-11-10T12:00:00Z",
    updated_at: "2026-11-11T20:10:00.123456+00:00",
    customer_name: "TQL",
    driver_name: "Marcus Hill",
    driver_number: "D-104",
    driver_status: "active",
    driver_archived_at: null,
    truck_unit: "1041",
    truck_archived_at: null,
    trailer_unit: "27734",
    trailer_archived_at: null,
    dispatcher_name: null,
    first_pickup_at: "2026-11-11T14:00:00Z",
    first_pickup_end: null,
    first_pickup_place_name: "Prairie Foods DC",
    first_pickup_city: "Groveport",
    first_pickup_state: "OH",
    first_pickup_tz: "America/New_York",
    last_delivery_at: "2026-11-16T15:00:00Z",
    last_delivery_end: "2026-11-16T22:00:00Z",
    last_delivery_place_name: "Cascade Grocers DC",
    last_delivery_city: "Portland",
    last_delivery_state: "OR",
    last_delivery_tz: "America/Los_Angeles",
    current_stop_id: "s2",
    current_stop_sequence: 2,
    current_stop_type: "delivery",
    current_stop_place_name: "Cascade Grocers DC",
    current_stop_city: "Portland",
    current_stop_state: "OR",
    current_stop_tz: "America/Los_Angeles",
    current_stop_lat: null,
    current_stop_lng: null,
    current_stop_appointment_start: "2026-11-16T15:00:00Z",
    current_stop_appointment_end: "2026-11-16T22:00:00Z",
    stop_count: 2,
    total_cents: 691250,
    linehaul_cents: 650000,
    fuel_surcharge_cents: 41250,
    rate_basis_cents: 691250,
    pending_cents: 0,
    status_rank: 6,
    pod_state: "none",
    ...patch,
  } as LoadListRow;
}

function stop(id: string, seq: number, patch: Partial<LoadStopView>): LoadStopView {
  return {
    id,
    organization_id: ORG,
    load_id: LOAD_ID,
    sequence: seq,
    stop_type: "pickup",
    place_id: `p-${id}`,
    appointment_start: "2026-11-11T14:00:00Z",
    appointment_end: null,
    arrived_at: null,
    departed_at: null,
    reference: null,
    notes: null,
    fcfs: false,
    created_at: "2026-11-10T12:00:00Z",
    updated_at: "2026-11-10T12:00:00Z",
    place_name: "Place",
    place_city: "City",
    place_state: "OH",
    place_timezone: "America/New_York",
    place_lat: null,
    place_lng: null,
    place_is_banned: false,
    ...patch,
  };
}

const GROVEPORT = stop("s1", 1, {
  place_name: "Prairie Foods DC",
  place_city: "Groveport",
  place_state: "OH",
  place_timezone: "America/New_York",
  arrived_at: "2026-11-11T18:42:00Z",
  departed_at: "2026-11-11T20:10:00Z",
});
const PORTLAND = stop("s2", 2, {
  stop_type: "delivery",
  place_name: "Cascade Grocers DC",
  place_city: "Portland",
  place_state: "OR",
  place_timezone: "America/Los_Angeles",
  appointment_start: "2026-11-16T15:00:00Z",
  appointment_end: "2026-11-16T22:00:00Z",
});

const charge = (id: string, kind: LoadCharge["kind"], amount_cents: number): LoadCharge => ({
  id,
  organization_id: ORG,
  load_id: LOAD_ID,
  sequence: 1,
  kind,
  amount_cents,
  description: null,
  created_at: "2026-11-10T12:00:00Z",
  updated_at: "2026-11-10T12:00:00Z",
});

const event = (id: string, patch: Partial<LoadEventView>): LoadEventView => ({
  id,
  organization_id: ORG,
  load_id: LOAD_ID,
  field: "status",
  from_status: "en_route_to_shipper",
  to_status: "at_shipper",
  stop_id: "s1",
  occurred_at: "2026-11-11T18:42:00Z",
  recorded_at: "2026-11-11T18:42:00Z",
  actor_id: "u1",
  source: "manual",
  note: null,
  created_at: "2026-11-11T18:42:00Z",
  actor_name: "Dana Kowal",
  ...patch,
});

function detail(patch: { load?: Partial<LoadListRow>; stops?: LoadStopView[]; charges?: LoadCharge[]; events?: LoadEventView[] } = {}): LoadDetail {
  return {
    load: loadRow(patch.load),
    stops: patch.stops ?? [GROVEPORT, PORTLAND],
    charges: patch.charges ?? [charge("c1", "linehaul", 650000), charge("c2", "fuel_surcharge", 41250)],
    events: patch.events ?? [event("e1", {})],
  };
}

const EDIT = { edit: true, bill: false };

function card(d: LoadDetail = detail(), can: { edit: boolean; bill: boolean; billingOff?: boolean; accountingOff?: boolean } = EDIT, slots?: LoadCardSlots) {
  return render(<LoadCard detail={d} can={can} tz={ROOM_TZ} pathname="/loads" searchParams={{ tab: "active", id: LOAD_ID }} slots={slots} />);
}

const row = (text: RegExp) => screen.getByText(text).closest("li") as HTMLElement;
const panel = () => screen.getByRole("complementary");
/** The card's buttons outside the Documents section's upload form (Phase 4: office uploads are offered on any load to loads editors). */
// The Documents section's upload form and driver link controls are offered on any load an editor sees (their own tests cover them).
// So is "Add pending charge" (0047; pending-charges.test.tsx): a cancelled load still takes a TONU.
const loadButtons = () =>
  within(panel()).queryAllByRole("button").filter((b) => !b.closest('form[aria-label="Upload a document"]') && !b.closest('[aria-label="Driver upload link"]') && b.textContent !== "Add pending charge");

// ── The brief's cases ────────────────────────────────────────────────────────

describe("LoadCard", () => {
  it("shows lane, stops and charges like the mockup", () => {
    card();
    expect(screen.getByRole("heading", { name: /2611-00184/ })).toBeInTheDocument();
    expect(panel()).toHaveTextContent("Groveport, OH to Portland, OR");
    expect(screen.getByText("TQL · ref 3142728 · 2,402 mi · Spot")).toBeInTheDocument();
    // A long reference without spaces breaks inside the card (OPS-6).
    expect(screen.getByText("TQL · ref 3142728 · 2,402 mi · Spot")).toHaveClass("[overflow-wrap:anywhere]");
    expect(screen.getByText("Arrived Wed 11/11 1:42 PM EST · departed 3:10 PM")).toBeInTheDocument();
    expect(screen.getByText("Appointment Mon 11/16 7:00 AM–2:00 PM PST")).toBeInTheDocument();
    expect(screen.getByText("Pickup · Prairie Foods DC, Groveport, OH")).toBeInTheDocument();
    expect(screen.getByText("Total")).toBeInTheDocument();
    expect(screen.getByText("$6,912.50")).toBeInTheDocument();
  });

  it("0047: shows the estimated profit it is given; without one, and on an imported load, nothing", () => {
    const profit = { load_id: LOAD_ID, revenue_cents: 300_000, lumper_cents: 0, driver_pay_cents: 90_000, driver_pay_settled: false, commission_cents: 0, truck_cost_cents: 80_000, cost_source: "truck" as const, profit_cents: 130_000, missing: null };
    const show = (d: LoadDetail, p: typeof profit | null) => render(<LoadCard detail={d} can={EDIT} tz={ROOM_TZ} pathname="/loads" searchParams={{ id: LOAD_ID }} profit={p} />);
    show(detail(), profit);
    expect(screen.getByTestId("load-profit")).toHaveTextContent("$1,300.00");
    cleanup();
    show(detail(), null);
    expect(screen.queryByText("Estimated profit")).toBeNull();
    cleanup();
    show(detail({ load: { status: "delivered", imported_at: "2026-11-01T00:00:00Z" } as Partial<LoadListRow> }), profit);
    expect(screen.queryByText("Estimated profit")).toBeNull();
  });

  it("Task 8: the rate confirmation notice shows under ?notice=; an unknown notice shows nothing; a dialog link drops it", () => {
    render(<LoadCard detail={detail()} can={EDIT} tz={ROOM_TZ} pathname="/loads" searchParams={{ id: LOAD_ID, notice: "rate_con_not_attached" }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Load saved. The rate confirmation was not attached");
    expect(screen.getByRole("link", { name: "Edit" }).getAttribute("href")).not.toContain("notice=");
    cleanup();
    render(<LoadCard detail={detail()} can={EDIT} tz={ROOM_TZ} pathname="/loads" searchParams={{ id: LOAD_ID, notice: "x" }} />);
    expect(screen.queryByText(/rate confirmation was not attached/)).toBeNull();
  });

  it("0044: a Route section after the stops when the detail carries the route; none without it", () => {
    const { unmount } = card();
    expect(screen.queryByRole("heading", { name: "Route" })).toBeNull();
    unmount();
    const stops = [
      { lat: 39.88, lng: -82.99, stop_type: "pickup" as const, sequence: 1, name: "Prairie Foods DC" },
      { lat: 45.52, lng: -122.68, stop_type: "delivery" as const, sequence: 2, name: "Portland dock" },
    ];
    card({ ...detail(), route: { stops, legs: [], appleMaps: false } });
    expect(screen.getByRole("heading", { name: "Route" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "1 P: Prairie Foods DC" })).toBeInTheDocument();
  });

  it("0044: the miles lines for an estimated load, and Edit actual miles for an editor only", () => {
    const d = detail({ load: { loaded_mi: 1240, empty_mi: 85, loaded_mi_estimated: true, empty_mi_estimated: true }, charges: [charge("c1", "linehaul", 298840)] });
    const { unmount } = card(d);
    const miles = within(screen.getByRole("heading", { name: "Miles" }).closest("section") as HTMLElement);
    expect(miles.getByText("Loaded 1,240 mi est. · Empty 85 mi est. · Total 1,325 mi")).toBeInTheDocument();
    expect(miles.getByText("RPM $2.41 loaded · $2.26 all-mile (est.)")).toBeInTheDocument();
    expect(miles.queryByText(/^Actual/)).toBeNull();
    expect(miles.getByRole("link", { name: "Edit actual miles" }).getAttribute("href")).toContain("actual=1");
    unmount();
    card(d, { edit: false, bill: false });
    expect(screen.queryByRole("link", { name: "Edit actual miles" })).toBeNull();
  });

  it("0044: the actual line for a load with actual miles", () => {
    card(detail({ load: { loaded_mi: 1240, empty_mi: 85, loaded_mi_estimated: true, empty_mi_estimated: true, actual_loaded_mi: 1262, actual_empty_mi: 91 }, charges: [charge("c1", "linehaul", 298840)] }));
    expect(screen.getByText("Actual 1,262 + 91 = 1,353 mi")).toBeInTheDocument();
    expect(screen.getByText("RPM $2.37 loaded · $2.21 all-mile (actual)")).toBeInTheDocument();
  });

  it("0046: a trip load links to its trip, shows the trip's RPM and each stop's place in the shared order", () => {
    const TRIP = "22222222-2222-4222-8222-222222222222";
    card({ ...detail({ load: { loaded_mi: 1240, empty_mi: 85 } }), trip: { id: TRIP, trip_number: "T-2612-00004", load_ids: [LOAD_ID], stopIndex: { s1: 1, s2: 4 }, stopCount: 5, rpm: "Trip RPM $2.10 loaded · $1.95 all-mile" } });
    expect(screen.getByRole("link", { name: "Trip T-2612-00004" })).toHaveAttribute("href", `/loads?trip=${TRIP}`);
    expect(screen.getByText("Trip RPM $2.10 loaded · $1.95 all-mile")).toBeInTheDocument();
    expect(within(row(/^Pickup · .*Groveport, OH$/)).getByText("Trip stop 1 of 5")).toBeInTheDocument();
    expect(within(row(/^Delivery · .*Portland, OR$/)).getByText("Trip stop 4 of 5")).toBeInTheDocument();
  });

  it("0046: no trip line on a load outside a trip", () => {
    card();
    expect(screen.queryByText(/^Trip /)).toBeNull();
  });

  it("marks estimated miles", () => {
    card(detail({ load: { loaded_mi_estimated: true } }));
    expect(screen.getByText("TQL · ref 3142728 · 2,402 mi est. · Spot")).toBeInTheDocument();
  });

  it("puts the next step on the current stop", () => {
    card();
    expect(within(row(/^Delivery · .*Portland, OR$/)).getByRole("button", { name: "Arrived at receiver" })).toBeEnabled();
    expect(within(row(/^Pickup · .*Groveport, OH$/)).queryByRole("button")).toBeNull();
  });

  it("puts Mark assigned on the first stop", () => {
    card(detail({ load: { status: "booked" }, stops: [stop("s1", 1, {}), stop("s2", 2, { stop_type: "delivery", place_city: "Portland", place_state: "OR" })] }));
    expect(within(row(/City, OH$/)).getByRole("button", { name: "Mark assigned" })).toBeInTheDocument();
  });

  it("never shows Message driver, ETA or miles left; Documents since Phase 4", () => {
    card();
    expect(screen.queryByText(/Message driver|ETA|mi left/)).toBeNull();
    expect(screen.getByText("Documents")).toBeInTheDocument();
    expect(screen.getByText("No documents yet.")).toBeInTheDocument();
  });

  it("shows no action buttons to a viewer, and only Update status to billing when delivered", () => {
    const { unmount } = card(detail(), { edit: false, bill: false });
    expect(loadButtons()).toHaveLength(0);
    expect(within(panel()).getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual(["Back", "Close"]); // the phone's Back and the × close link only
    expect(screen.queryByText(/^(Assign|Change)$/)).toBeNull();
    unmount();

    const delivered = detail({
      load: { status: "delivered", delivered_at: "2026-11-16T18:00:00Z" },
      stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T16:00:00Z", departed_at: "2026-11-16T18:00:00Z" }],
    });
    card(delivered, { edit: false, bill: true });
    expect(loadButtons()).toHaveLength(0);
    const links = within(panel()).getAllByRole("link").filter((a) => a.textContent);
    // Phase 5: the Billing section points to the same dialog.
    expect(links.map((a) => a.textContent)).toEqual(["Move to Ready to bill", "Update status"]);
    for (const a of links) expect(a).toHaveAttribute("href", `/loads?tab=active&id=${LOAD_ID}&status=1`);
  });

  it("flags a terminated driver and disables the next step", () => {
    card(detail({ load: { driver_status: "terminated" } }));
    expect(screen.getByText("Terminated")).toBeInTheDocument();
    expect(screen.getByText("Reassign before the next step.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Arrived at receiver" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "Change" })).toHaveAttribute("href", `/loads?tab=active&id=${LOAD_ID}&assign=1`);
  });

  it("a delivered load with an archived unit or an inactive driver: no step back, and the card says to restore the crew (fix round 2, ruling 1)", () => {
    const delivered = (patch: Partial<LoadListRow>) =>
      detail({ load: { status: "delivered", delivered_at: "2026-11-16T18:00:00Z", ...patch }, stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T16:00:00Z", departed_at: "2026-11-16T18:00:00Z" }] });
    let r = card(delivered({ truck_archived_at: "2026-11-17T09:00:00Z" }));
    expect(screen.getByText("Truck archived")).toBeInTheDocument();
    expect(screen.getByText("Restore the archived truck or trailer, or change the crew, before stepping back.")).toBeInTheDocument();
    expect(screen.queryByText("Reassign before the next step.")).toBeNull();
    r.unmount();
    r = card(delivered({ driver_status: "terminated" }));
    expect(screen.getByText("Make the driver active again, or change the driver, before stepping back.")).toBeInTheDocument();
    r.unmount();
    // With billing rights the status dialog opens for billing; it says the same under the billing form.
    statusDialog(delivered({ trailer_id: "00000000-0000-4000-8000-0000000000e1", trailer_archived_at: "2026-11-17T09:00:00Z" }), { edit: true, bill: true });
    expect(screen.queryByRole("button", { name: /Step back/ })).toBeNull();
    expect(screen.getByText("This unit is archived. Restore the archived truck or trailer, or change the crew, before stepping back.")).toBeInTheDocument();
  });

  it("says in one muted line when the crew is not active, without blocking (fix wave W2)", () => {
    const { unmount } = card(detail({ load: { driver_status: "suspended" } }));
    const line = screen.getByText("Driver: suspended");
    expect(line).toHaveClass("text-muted");
    expect(screen.queryByText("Reassign before the next step.")).toBeNull();
    expect(screen.getByRole("button", { name: "Arrived at receiver" })).toBeEnabled();
    unmount();
    // Unit statuses are read when the list row carries them.
    card(detail({ load: { driver_status: "pre_hire", truck_status: "out_of_service", trailer_status: "needs_repair" } as Partial<LoadListRow> }));
    expect(screen.getByText("Driver: pre-hire · truck: out of service · trailer: needs repair")).toBeInTheDocument();
  });

  it("no crew line for an active crew, nor beside the Terminated pill", () => {
    const { unmount } = card(detail({ load: { driver_status: "active" } }));
    expect(screen.queryByText(/^Driver /)).toBeNull();
    unmount();
    card(detail({ load: { driver_status: "terminated" } }));
    expect(screen.queryByText(/^Driver: terminated/)).toBeNull();
  });

  it("a delivered load says billing is switched off to someone who would otherwise bill (fix wave W2)", () => {
    const delivered = detail({ load: { status: "delivered" }, stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T16:00:00Z", departed_at: "2026-11-16T18:00:00Z" }] });
    const { unmount } = card(delivered, { edit: true, bill: false, billingOff: true, accountingOff: true });
    expect(screen.getByText("Billing is switched off for this company.")).toBeInTheDocument();
    unmount();
    // Not before delivery, and not for someone who can bill.
    const { unmount: u2 } = card(detail(), { edit: true, bill: false, billingOff: true, accountingOff: true });
    expect(screen.queryByText("Billing is switched off for this company.")).toBeNull();
    u2();
    card(delivered, { edit: true, bill: true, billingOff: false });
    expect(screen.queryByText("Billing is switched off for this company.")).toBeNull();
  });

  it("renders Phase 3 slots", () => {
    card(detail(), EDIT, { headerExtra: "RISK", stopExtra: () => "ETA-X", crewExtra: "HOS" });
    expect(screen.getByText("RISK")).toBeInTheDocument();
    expect(screen.getByText("HOS")).toBeInTheDocument();
    expect(screen.getAllByText("ETA-X")).toHaveLength(2);
  });

  it("never ellipsizes the load number; the pills wrap beside or below it (polish A, item 1)", () => {
    card(detail(), EDIT, { headerExtra: <span>Late by 2h 15m</span> });
    const heading = screen.getByRole("heading", { name: /2611-00184/ });
    const number = within(heading).getByText("2611-00184");
    expect(number).not.toHaveClass("truncate");
    expect(number).toHaveClass("whitespace-nowrap", "flex-none");
    // Number and pills share one wrapping row, so the pills drop to a second line when they do not fit.
    const row = number.parentElement as HTMLElement;
    expect(row).toHaveClass("flex", "flex-wrap");
    expect(within(row).getByText("Late by 2h 15m")).toBeInTheDocument();
  });

  it("hides Cancel when delivered", () => {
    const { unmount } = card();
    expect(screen.getByRole("link", { name: "Cancel load" })).toHaveAttribute("href", `/loads?tab=active&id=${LOAD_ID}&cancel=1`);
    unmount();
    card(detail({ load: { status: "delivered" }, stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T16:00:00Z", departed_at: "2026-11-16T18:00:00Z" }] }));
    expect(screen.queryByRole("link", { name: "Cancel load" })).toBeNull();
    expect(screen.getByRole("link", { name: "Edit" })).toBeInTheDocument();
  });

  it("offers Duplicate: the new-load form with this load to copy", () => {
    card();
    expect(screen.getByRole("link", { name: "Duplicate" })).toHaveAttribute("href", `/loads?tab=active&id=${LOAD_ID}&new=1&copy=${LOAD_ID}`);
  });

  it("shows when a late-recorded step was recorded", () => {
    const { unmount } = card(detail({ events: [event("e1", { recorded_at: "2026-11-11T21:42:00Z" })] }));
    expect(screen.getByText(/recorded Wed 11\/11 4:42 PM/)).toBeInTheDocument();
    expect(screen.getByText("At shipper").closest("li")).toHaveTextContent("At shipper · Wed 11/11 1:42 PM EST · Dana Kowal · recorded Wed 11/11 4:42 PM EST");
    unmount();
    card(detail({ events: [event("e1", { recorded_at: "2026-11-11T18:44:00Z" })] }));
    expect(screen.queryByText(/recorded/)).toBeNull();
  });

  it("shows history in the stop's zone, the room's zone without a stop, and billing events by name", () => {
    card(
      detail({
        events: [
          event("e3", { field: "billing_status", from_status: "not_ready", to_status: "ready_to_bill", stop_id: null, occurred_at: "2026-11-17T15:00:00Z", recorded_at: "2026-11-17T15:00:00Z", actor_name: "Platform support" }),
          event("e2", { from_status: "at_receiver", to_status: "en_route_to_receiver", stop_id: "s2", note: "Wrong button", occurred_at: "2026-11-16T16:05:00Z", recorded_at: "2026-11-16T16:05:00Z" }),
        ],
      }),
    );
    expect(screen.getByText("Billing: Ready to bill").closest("li")).toHaveTextContent("Billing: Ready to bill · Tue 11/17 9:00 AM CST · Platform support"); // Chicago
    expect(screen.getByText("Back to En route to receiver").closest("li")).toHaveTextContent("Mon 11/16 8:05 AM PST · Dana Kowal"); // Portland
    expect(screen.getByText("Wrong button")).toBeInTheDocument();
  });

  it("does not call a departure to the next pickup a step back", () => {
    card(detail({ events: [event("e4", { from_status: "loaded", to_status: "en_route_to_shipper", note: null })] }));
    expect(screen.getByText("En route to shipper")).toBeInTheDocument();
    expect(screen.queryByText(/Back to/)).toBeNull();
  });

  it("shows the rate per mile with every charge but lumper", () => {
    card(detail({ charges: [charge("c1", "linehaul", 650000), charge("c2", "detention", 25000), charge("c3", "lumper", 5000)] }));
    expect(screen.getByText("$6,800.00")).toBeInTheDocument();
    expect(screen.getByText("$2.81/mi")).toBeInTheDocument();
  });

  it("shows no next-step button and one plain line on a malformed route", () => {
    card(detail({ load: { status: "booked" }, stops: [stop("s2", 1, { stop_type: "delivery" }), stop("s1", 2, {})] }));
    expect(loadButtons()).toHaveLength(0);
    expect(screen.getByText(/The stops need fixing before this load can move/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Update status" })).toBeNull();
  });

  it("offers on a billed load only what the rules allow", () => {
    const billed = detail({
      load: { status: "delivered", billing_status: "billed", delivered_at: "2026-11-16T18:00:00Z" },
      stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T16:00:00Z", departed_at: "2026-11-16T18:00:00Z" }],
    });
    const { unmount } = card(billed, EDIT);
    // No step back (billing started), no cancel (delivered), no crew change (billed), no Edit (ruling 11).
    expect(screen.queryByRole("link", { name: "Update status" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Cancel load" })).toBeNull();
    expect(screen.queryByRole("link", { name: /^(Assign|Change)$/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
    expect(screen.getByText(/Billed: charges, stops and crew are locked/)).toBeInTheDocument();
    expect(loadButtons()).toHaveLength(0);
    unmount();
    // Phase 5: billed and paid are the invoice's, so the status dialog has nothing to offer here either.
    card(billed, { edit: true, bill: true });
    expect(screen.queryByRole("link", { name: "Update status" })).toBeNull();
  });

  it("offers nothing to change on a cancelled load (a copy of it only)", () => {
    card(detail({ load: { status: "cancelled" } }), { edit: true, bill: true });
    expect(within(panel()).getAllByRole("link").filter((a) => a.textContent).map((a) => a.textContent)).toEqual(["Duplicate"]);
    expect(loadButtons()).toHaveLength(0);
  });
});

// ── Exploratory fix A2-1: one card, more than one zone ───────────────────────

/** Every "Wed 11/11 1:42 PM" (or "Wed 11/11/25 1:42 PM") on the card, with what follows it. */
const DAY_TIME = /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}\/\d{1,2}(?:\/\d{2})? \d{1,2}:\d{2} [AP]M(?:–\d{1,2}:\d{2} [AP]M)?( [A-Z]{2,4}T)?/g;
const ZONE_NAME = /\b(?:[ECMP]|AK|H)[SD]T\b/;

describe("exploratory fix A2-1: zone names on a card that shows more than one zone", () => {
  // Every kind of time the card prints: stop stamps and windows, steps at a stop, steps without one, a late record, billing.
  const events = [
    event("e5", { field: "billing_status", from_status: "not_ready", to_status: "ready_to_bill", stop_id: null, occurred_at: "2026-11-17T15:00:00Z", recorded_at: "2026-11-17T15:00:00Z" }),
    event("e4", { from_status: "at_receiver", to_status: "en_route_to_receiver", stop_id: "s2", note: "Wrong button", occurred_at: "2026-11-16T16:05:00Z", recorded_at: "2026-11-16T16:05:00Z" }),
    event("e3", { recorded_at: "2026-11-11T21:42:00Z" }),
    event("e2", { from_status: "assigned", to_status: "en_route_to_shipper", stop_id: null, occurred_at: "2026-11-11T12:00:00Z", recorded_at: "2026-11-11T12:00:00Z" }),
    event("e1", { from_status: "booked", to_status: "assigned", stop_id: null, occurred_at: "2026-11-11T11:30:00Z", recorded_at: "2026-11-11T11:30:00Z" }),
  ];

  it("the room's zone and the stops' zones differ: no day-time on the card is without its zone", () => {
    auditFeedProps.length = 0;
    card(detail({ events }));
    const shown = [...(panel().textContent ?? "").matchAll(DAY_TIME)];
    expect(shown.length).toBeGreaterThanOrEqual(8);
    expect(shown.filter((m) => !m[1]).map((m) => m[0])).toEqual([]);
    // Stops in their place's zone; the departure on the same day keeps no second name.
    expect(screen.getByText("Arrived Wed 11/11 1:42 PM EST · departed 3:10 PM")).toBeInTheDocument();
    expect(screen.getByText("Appointment Mon 11/16 7:00 AM–2:00 PM PST")).toBeInTheDocument();
    // History: a step at a stop in that stop's zone, the start of the trip in the first stop's, billing in the room's.
    expect(screen.getByText("Back to En route to receiver").closest("li")).toHaveTextContent("Mon 11/16 8:05 AM PST · Dana Kowal");
    expect(screen.getByText("En route to shipper").closest("li")).toHaveTextContent("Wed 11/11 7:00 AM EST");
    expect(screen.getByText("Billing: Ready to bill").closest("li")).toHaveTextContent("Tue 11/17 9:00 AM CST · Dana Kowal");
    expect(screen.getByText("At shipper").closest("li")).toHaveTextContent("At shipper · Wed 11/11 1:42 PM EST · Dana Kowal · recorded Wed 11/11 4:42 PM EST");
    // The changes feed is told once, by the card.
    expect(auditFeedProps.at(-1)).toMatchObject({ tz: ROOM_TZ, zoneLabels: true });
  });

  it("the room and every stop in one zone: the card looks as before, without zone names", () => {
    auditFeedProps.length = 0;
    const ny = (s: LoadStopView) => ({ ...s, place_timezone: "America/New_York" });
    render(<LoadCard detail={detail({ stops: [ny(GROVEPORT), ny(PORTLAND)], events })} can={EDIT} tz="America/New_York" pathname="/loads" searchParams={{ id: LOAD_ID }} />);
    const text = panel().textContent ?? "";
    expect([...text.matchAll(DAY_TIME)].length).toBeGreaterThanOrEqual(8);
    expect(text).not.toMatch(ZONE_NAME);
    expect(screen.getByText("Arrived Wed 11/11 1:42 PM · departed 3:10 PM")).toBeInTheDocument();
    expect(screen.getByText("Appointment Mon 11/16 10:00 AM–5:00 PM")).toBeInTheDocument();
    expect(auditFeedProps.at(-1)).toMatchObject({ zoneLabels: false });
  });

  it("a same-day departure names its zone again only when the name changed in between", () => {
    const night = stop("s9", 1, { place_timezone: "America/Chicago", arrived_at: "2026-11-01T05:30:00Z", departed_at: "2026-11-01T09:00:00Z" });
    expect(stopTimes(night, { zone: true })).toBe("Arrived Sun 11/1 12:30 AM CDT · departed 3:00 AM CST");
    expect(stopTimes(night)).toBe("Arrived Sun 11/1 12:30 AM · departed 3:00 AM");
  });

  it("an FCFS stop not yet reached reads FCFS and its opening hours (group 3, point 5)", () => {
    const s = stop("s8", 1, { place_timezone: "America/Chicago", appointment_start: "2026-12-03T14:00:00Z", appointment_end: "2026-12-03T22:00:00Z", fcfs: true });
    expect(stopTimes(s)).toBe("FCFS Thu 12/3 8:00 AM–4:00 PM");
  });

  it("cardShowsZones: the room's zone against each printed time's zone, by the clock a reader sees (A2-5)", () => {
    const at = (tz: string, iso: string) => stop("z", 1, { place_timezone: tz, appointment_start: iso });
    const WINTER = "2026-01-14T15:00:00Z";
    const SUMMER = "2026-07-14T15:00:00Z";
    expect(cardShowsZones({ stops: [GROVEPORT, PORTLAND], events: [] }, ROOM_TZ)).toBe(true);
    expect(cardShowsZones({ stops: [GROVEPORT], events: [] }, "America/New_York")).toBe(false);
    expect(cardShowsZones({ stops: [], events: [] }, ROOM_TZ)).toBe(false);
    // Detroit and New York keep the same clock: no names.
    expect(cardShowsZones({ stops: [at("America/Detroit", WINTER)], events: [] }, "America/New_York")).toBe(false);
    expect(cardShowsZones({ stops: [at("America/Detroit", SUMMER)], events: [] }, "America/New_York")).toBe(false);
    // Phoenix and Denver agree in winter (MST) and differ in summer (MST against MDT).
    expect(cardShowsZones({ stops: [at("America/Phoenix", WINTER)], events: [] }, "America/Denver")).toBe(false);
    expect(cardShowsZones({ stops: [at("America/Phoenix", SUMMER)], events: [] }, "America/Denver")).toBe(true);
    expect(cardShowsZones({ stops: [at("America/Denver", SUMMER)], events: [] }, "America/Phoenix")).toBe(true);
    // A history step at a stop counts too, and so does a time a slot prints (the ETA).
    const winterStop = at("America/Phoenix", WINTER);
    expect(cardShowsZones({ stops: [winterStop], events: [event("e", { stop_id: "z", occurred_at: SUMMER, recorded_at: SUMMER })] }, "America/Denver")).toBe(true);
    expect(cardShowsZones({ stops: [winterStop], events: [] }, "America/Denver", [{ iso: SUMMER, tz: "America/Phoenix" }])).toBe(true);
  });

  it("the live slots follow the card: the ETA and \"as of\" are event times in the reader's zone, and carry their names on a card of several zones (A2-3)", () => {
    const now = new Date("2026-11-16T23:30:00Z");
    // Room in Chicago, current stop in Portland: the ETA and the driver's clock read in the reader's zone (here the room's, Central).
    const info = {
      estimate: { state: "estimated", risk: "on_time", milesLeft: 40, drivingMin: 56, breaks: 0, eta: "2026-11-17T02:26:00Z", windowEnd: "2026-11-17T04:00:00Z", bufferMin: 94, clockKnown: true, positionAgeMin: 2 },
      hos: { id: "h", organization_id: ORG, driver_id: "d1", duty_status: "off_duty", drive_remaining_min: 600, shift_remaining_min: 840, cycle_remaining_min: 3000, captured_at: "2026-11-16T23:25:00Z" },
      position: null,
    } as unknown as LoadLiveInfo;
    const { unmount } = card(detail(), EDIT, liveCardSlots(info, PORTLAND.place_timezone, "s2", ROOM_TZ, now));
    expect(screen.getByText("ETA Mon 11/16 8:26 PM CST")).toBeInTheDocument();
    expect(screen.getByText(/^Off duty · as of Mon 11\/16 5:25 PM CST/)).toBeInTheDocument();
    unmount();
    // A reader who chose Pacific: the ETA and the clock follow; the stop's appointment stays in its place's zone.
    const pacific = render(
      <LoadCard detail={detail()} can={EDIT} tz={ROOM_TZ} displayTz="America/Los_Angeles" pathname="/loads" searchParams={{ id: LOAD_ID }} slots={liveCardSlots(info, PORTLAND.place_timezone, "s2", "America/Los_Angeles", now)} />,
    );
    expect(screen.getByText("ETA Mon 11/16 6:26 PM PST")).toBeInTheDocument();
    expect(screen.getByText(/^Off duty · as of Mon 11\/16 3:25 PM PST/)).toBeInTheDocument();
    pacific.unmount();
    // One zone on the card: the same lines without names.
    const chicago = (st: LoadStopView) => ({ ...st, place_timezone: ROOM_TZ });
    render(
      <LoadCard detail={detail({ stops: [chicago(GROVEPORT), chicago(PORTLAND)], events: [] })} can={EDIT} tz={ROOM_TZ} pathname="/loads" searchParams={{ id: LOAD_ID }} slots={liveCardSlots(info, ROOM_TZ, "s2", ROOM_TZ, now)} />,
    );
    expect(screen.getByText("ETA Mon 11/16 8:26 PM")).toBeInTheDocument();
    expect(screen.getByText(/^Off duty · as of Mon 11\/16 5:25 PM$/)).toBeInTheDocument();
  });
});

// ── The status dialog ────────────────────────────────────────────────────────

const HREFS = { closeHref: `/loads?id=${LOAD_ID}`, returnTo: `/loads?id=${LOAD_ID}&status=1` };

/** `renderedAt`: when the server rendered the page; the dialog must not depend on it (fix round 1, ruling 2). */
function statusDialog(d: LoadDetail = detail(), can: { edit: boolean; bill: boolean; accountingOff?: boolean } = EDIT, renderedAt = "2026-11-16T18:00:00.000Z") {
  const props = (statusDialogProps as (...a: unknown[]) => StatusDialogProps)(d, can, ROOM_TZ, HREFS, renderedAt);
  return render(
    <RoomScope roomId={ROOM_ID}>
      <StatusDialog {...props} />
    </RoomScope>,
  );
}
/** The room the dialogs are rendered in; every load form posts it (final review A-I1). */
const ROOM_ID = "99999999-9999-4999-8999-999999999999";

const formOf = (name: string | RegExp) => screen.getByRole("button", { name }).closest("form") as HTMLFormElement;

describe("StatusDialog", () => {
  it("prefills the status dialog's Time in the current stop's zone", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
    statusDialog();
    const input = screen.getByLabelText(/Pacific time/) as HTMLInputElement;
    expect(dateTimeValue(input)).toBe("2026-11-16T10:00");
    // Untouched: no time at all is posted; the server takes its own now (A1 fix round 1, ruling 1a).
    let posted = new FormData(formOf("Arrived at receiver"));
    expect(posted.has("at")).toBe(false);
    expect(posted.has("at_local")).toBe(false);
    expect(posted.has("at_tz")).toBe(false);
    expect(posted.get("id")).toBe(LOAD_ID);
    expect(posted.get("updated_at")).toBe("2026-11-11T20:10:00.123456+00:00");
    expect(posted.get("returnTo")).toBe(HREFS.returnTo);
    // Edited: `at_local` only.
    setDateTime(input, "2026-11-16T09:30");
    posted = new FormData(formOf("Arrived at receiver"));
    expect(posted.get("at_local")).toBe("2026-11-16T09:30");
    expect(posted.has("at")).toBe(false);
    expect(posted.has("at_tz")).toBe(false);
  });

  it("uses the first stop's zone for Start trip and never defaults before the latest stamp", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-11T12:00:00Z"));
    statusDialog(detail({ load: { status: "assigned" }, stops: [{ ...GROVEPORT, arrived_at: null, departed_at: null }, PORTLAND] }), EDIT, "2026-11-11T12:00:00.000Z");
    expect(dateTimeValue((screen.getByLabelText(/Eastern time/) as HTMLInputElement))).toBe("2026-11-11T07:00");
  });

  it("shows the server's time error under the field and keeps the entered time", async () => {
    vi.mocked(advanceLoad).mockResolvedValue({ fieldErrors: { at_local: "time_in_future" }, values: { id: LOAD_ID, at_local: "2026-11-16T11:00" } });
    statusDialog();
    const input = screen.getByLabelText(/Pacific time/);
    setDateTime(input, "2026-11-16T11:00");
    await act(async () => {
      fireEvent.submit(formOf("Arrived at receiver"));
    });
    expect(screen.getByText("This time is in the future.")).toBeInTheDocument();
    expect(dateTimeValue((screen.getByLabelText(/Pacific time/) as HTMLInputElement))).toBe("2026-11-16T11:00");
    expect(new FormData(formOf("Arrived at receiver")).has("at")).toBe(false);
  });

  it("a time before the previous step names the limit in the field's zone, keeps the entered time and takes the focus (A1-1)", async () => {
    vi.mocked(advanceLoad).mockResolvedValue({ fieldErrors: { at_local: "time_before_previous" }, values: { id: LOAD_ID, at_local: "2026-11-16T09:00", at_limit: "2026-11-16T23:32:10.250Z" } });
    statusDialog();
    setDateTime(screen.getByLabelText(/Pacific time/), "2026-11-16T09:00");
    await act(async () => {
      fireEvent.submit(formOf("Arrived at receiver"));
    });
    expect(screen.getByText(/^This time is earlier than the previous step \(Mon 11\/16(\/26)? 3:32 PM\)\.$/)).toBeInTheDocument();
    const input = screen.getByLabelText(/Pacific time/) as HTMLInputElement;
    expect(dateTimeValue(input)).toBe("2026-11-16T09:00");
    expect(document.activeElement).toBe(input);
    // Without the limit: the plain sentence; the focus still goes to the field.
    vi.mocked(advanceLoad).mockResolvedValue({ fieldErrors: { at_local: "time_in_future" }, values: { id: LOAD_ID, at_local: "2026-11-16T11:00" } });
    setDateTime(screen.getByLabelText(/Pacific time/), "2026-11-16T11:00");
    await act(async () => {
      fireEvent.submit(formOf("Arrived at receiver"));
    });
    expect(screen.getByText("This time is in the future.")).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByLabelText(/Pacific time/));
  });

  it("renders a field error for a field the dialog does not have as the form error", async () => {
    vi.mocked(advanceLoad).mockResolvedValue({ fieldErrors: { driver_id: "driver_inactive" }, values: {} });
    statusDialog();
    await act(async () => {
      fireEvent.submit(formOf("Arrived at receiver"));
    });
    expect(screen.getByRole("alert")).toHaveTextContent("This driver is terminated or archived.");
  });

  it("says a saved but unrecorded step was saved, and posts the saved version next", async () => {
    vi.mocked(advanceLoad).mockResolvedValueOnce({ error: "audit_failed", values: {}, saved: { id: LOAD_ID, updatedAt: "2026-11-16T18:00:01.5+00:00" } }).mockResolvedValueOnce({ error: "stale_record", values: {} });
    statusDialog();
    await act(async () => {
      fireEvent.submit(formOf("Arrived at receiver"));
    });
    expect(screen.getByText("The change was saved but not recorded in the history. Tell your admin.")).toBeInTheDocument();
    expect(new FormData(formOf("Arrived at receiver")).get("updated_at")).toBe("2026-11-16T18:00:01.5+00:00");
    await act(async () => {
      fireEvent.submit(formOf("Arrived at receiver"));
    });
    // A later failure without `saved` keeps posting the saved version.
    expect(new FormData(formOf("Arrived at receiver")).get("updated_at")).toBe("2026-11-16T18:00:01.5+00:00");
  });

  it("offers the step back with a required note", () => {
    statusDialog();
    const back = formOf("Step back to Loaded");
    expect(within(back).getByLabelText("Note")).toBeRequired();
  });

  it("offers billing only BILLING_TRANSITIONS of the current status, and requires a note for a move back", () => {
    const delivered = (billing_status: LoadListRow["billing_status"]) =>
      detail({ load: { status: "delivered", billing_status }, stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T16:00:00Z", departed_at: "2026-11-16T18:00:00Z" }] });
    const options = () => (screen.getByLabelText("Billing") as HTMLSelectElement).querySelectorAll("option");
    const values = () => [...options()].map((o) => o.value).filter(Boolean);

    let r = statusDialog(delivered("not_ready"), { edit: false, bill: true });
    expect(values()).toEqual(["missing_paperwork", "ready_to_bill"]);
    expect(screen.queryByRole("button", { name: /Step back/ })).toBeNull();
    r.unmount();

    r = statusDialog(delivered("ready_to_bill"), { edit: false, bill: true });
    // Phase 5: billed is reached only by creating the invoice.
    expect(values()).toEqual(["missing_paperwork", "not_ready"]);
    const note = () => within(formOf("Change billing")).getByRole("textbox");
    fireEvent.change(screen.getByLabelText("Billing"), { target: { value: "missing_paperwork" } });
    expect(note()).not.toBeRequired();
    fireEvent.change(screen.getByLabelText("Billing"), { target: { value: "not_ready" } });
    expect(note()).toBeRequired();
    expect(screen.getByLabelText("Note (required)")).toBe(note());
    r.unmount();

    // Billed and paid: nothing to offer by hand (the invoice pays or voids).
    r = statusDialog(delivered("billed"), { edit: false, bill: true });
    expect(screen.queryByLabelText("Billing")).toBeNull();
    r.unmount();

    statusDialog(delivered("paid"), { edit: false, bill: true });
    expect(screen.queryByLabelText("Billing")).toBeNull();
  });

  it("shows the server's note_required under the billing note", async () => {
    vi.mocked(setLoadBillingStatus).mockResolvedValue({ fieldErrors: { note: "note_required" }, values: { to: "not_ready", note: "" } });
    statusDialog(detail({ load: { status: "delivered", billing_status: "ready_to_bill" }, stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T16:00:00Z", departed_at: "2026-11-16T18:00:00Z" }] }), { edit: false, bill: true });
    await act(async () => {
      fireEvent.submit(formOf("Change billing"));
    });
    expect(screen.getByText("Add a note.")).toBeInTheDocument();
    expect((screen.getByLabelText("Billing") as HTMLSelectElement).value).toBe("not_ready");
  });

  it("billing has started: someone who can reset it reads how; with Accounting off, one sentence (A1-2)", () => {
    const delivered = (billing_status: "ready_to_bill" | "billed") =>
      detail({ load: { status: "delivered", billing_status }, stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T16:00:00Z", departed_at: "2026-11-16T18:00:00Z" }] });
    const r = statusDialog(delivered("ready_to_bill"), { edit: true, bill: true });
    expect(screen.getByText("Billing has started for this load. Reset billing to change it.")).toBeInTheDocument();
    expect(screen.queryByText(/Ask accounting/)).toBeNull();
    r.unmount();
    const off = "Billing is switched off for this company. Turn Accounting back on to change this load.";
    const c = card(delivered("billed"), { edit: true, bill: false, billingOff: true, accountingOff: true });
    expect(screen.getByText(off)).toBeInTheDocument();
    expect(screen.queryByText("Billing is switched off for this company.")).toBeNull();
    expect(screen.queryByText(/until accounting voids/)).toBeNull();
    c.unmount();
    statusDialog(delivered("ready_to_bill"), { edit: true, bill: false, accountingOff: true });
    expect(screen.getByText(off)).toBeInTheDocument();
    expect(screen.queryByText(/Ask accounting/)).toBeNull();
  });

  it("a delivered load tells someone who cannot bill that accounting takes it from here, while Accounting is on (A1-2)", () => {
    const delivered = detail({ load: { status: "delivered" }, stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T16:00:00Z", departed_at: "2026-11-16T18:00:00Z" }] });
    const r = card(delivered, { edit: true, bill: false });
    expect(screen.getByText("Delivered. Accounting handles billing from here.")).toHaveClass("text-muted");
    r.unmount();
    const r2 = card(delivered, { edit: true, bill: true });
    expect(screen.queryByText("Delivered. Accounting handles billing from here.")).toBeNull();
    r2.unmount();
    card(detail(), { edit: true, bill: false });
    expect(screen.queryByText("Delivered. Accounting handles billing from here.")).toBeNull();
  });

  it("Phase 5: Ready to bill without an accepted POD offers the override, which needs a note; with a POD there is none", async () => {
    const delivered = (pod_state: LoadListRow["pod_state"]) =>
      detail({ load: { status: "delivered", billing_status: "missing_paperwork", pod_state }, stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T16:00:00Z", departed_at: "2026-11-16T18:00:00Z" }] });
    const r = statusDialog(delivered("accepted"), { edit: false, bill: true });
    fireEvent.change(screen.getByLabelText("Billing"), { target: { value: "ready_to_bill" } });
    expect(screen.queryByLabelText("Bill without an accepted POD")).toBeNull();
    r.unmount();

    statusDialog(delivered("pending"), { edit: false, bill: true });
    // Only for the move to Ready to bill.
    expect(screen.queryByLabelText("Bill without an accepted POD")).toBeNull();
    fireEvent.change(screen.getByLabelText("Billing"), { target: { value: "ready_to_bill" } });
    expect(screen.getByText("This load has no accepted POD.")).toBeInTheDocument();
    const box = screen.getByLabelText("Bill without an accepted POD");
    expect(box).not.toBeChecked();
    const note = () => within(formOf("Change billing")).getByRole("textbox");
    expect(note()).not.toBeRequired();
    fireEvent.click(box);
    expect(note()).toBeRequired();
    expect(screen.getByLabelText("Note (required)")).toBe(note());
    fireEvent.change(note(), { target: { value: "Receiver confirmed by email" } });
    await act(async () => {
      fireEvent.submit(formOf("Change billing"));
    });
    const posted = Object.fromEntries(vi.mocked(setLoadBillingStatus).mock.calls.at(-1)![1] as FormData);
    expect(posted).toMatchObject({ to: "ready_to_bill", pod_override: "on", note: "Receiver confirmed by email" });
  });

  it("Phase 5: the server's pod_required is shown, and the override stays offered", async () => {
    vi.mocked(setLoadBillingStatus).mockResolvedValueOnce({ error: "pod_required", values: { to: "ready_to_bill", note: "" } });
    statusDialog(detail({ load: { status: "delivered", billing_status: "not_ready", pod_state: "none" }, stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T16:00:00Z", departed_at: "2026-11-16T18:00:00Z" }] }), { edit: false, bill: true });
    fireEvent.change(screen.getByLabelText("Billing"), { target: { value: "ready_to_bill" } });
    await act(async () => {
      fireEvent.submit(formOf("Change billing"));
    });
    expect(screen.getByText("Accept a POD before billing this load.")).toBeInTheDocument();
    expect(screen.getByLabelText("Bill without an accepted POD")).toBeInTheDocument();
  });

  it("says why there is no step back once billing has started", () => {
    statusDialog(
      detail({ load: { status: "delivered", billing_status: "ready_to_bill" }, stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T16:00:00Z", departed_at: "2026-11-16T18:00:00Z" }] }),
      { edit: true, bill: false },
    );
    expect(screen.queryByRole("button", { name: /Step back/ })).toBeNull();
    expect(screen.getByText("Billing has started for this load. Ask accounting to reset it first.")).toBeInTheDocument();
  });
});

// ── LoadDialogs: rights and rooms ────────────────────────────────────────────

function session(access: Record<string, "view" | "edit">): OrgSessionContext {
  return {
    userId: "u1",
    email: "u@example.test",
    profile: {} as OrgSessionContext["profile"],
    isPlatformAdmin: false,
    memberships: [],
    organization: { id: ORG, name: "Room", timezone: ROOM_TZ, enabled_modules: ["loads", "accounting"], settings: {}, archived_at: null, created_at: "", updated_at: "" },
    member: { id: "m1", organization_id: ORG, user_id: "u1", is_owner: false, is_active: true, title: null, module_access: access, created_at: "", updated_at: "" },
    timezone: ROOM_TZ,
    displayTimezone: ROOM_TZ,
  } as OrgSessionContext;
}

async function dialogs(access: Record<string, "view" | "edit">, params: Record<string, string>) {
  const node = await LoadDialogs({ session: session(access), pathname: "/loads", searchParams: { id: LOAD_ID, ...params } });
  return node === null ? null : render(<>{node}</>);
}

describe("LoadDialogs", () => {
  beforeEach(() => {
    vi.mocked(getLoadDetail).mockReset().mockResolvedValue(detail());
    vi.mocked(getLoadFormOptions).mockReset().mockResolvedValue({ drivers: [], trucks: [], trailers: [], members: [] });
  });

  it("renders nothing for a viewer's ?status=1 and reads nothing", async () => {
    expect(await dialogs({ loads: "view" }, { status: "1" })).toBeNull();
    expect(await dialogs({ loads: "view" }, { cancel: "1" })).toBeNull();
    expect(await dialogs({ loads: "view" }, { assign: "1" })).toBeNull();
    expect(getLoadDetail).not.toHaveBeenCalled();
  });

  it("renders nothing for accounting before delivery, and for another room's id", async () => {
    expect(await dialogs({ loads: "view", accounting: "edit" }, { status: "1" })).toBeNull();
    vi.mocked(getLoadDetail).mockResolvedValue(null);
    expect(await dialogs({ loads: "edit" }, { status: "1" })).toBeNull();
    expect(getLoadDetail).toHaveBeenLastCalledWith(ORG, LOAD_ID);
  });

  it("opens the status dialog for an editor; the crew lists are read only for the assign dialog", async () => {
    await dialogs({ loads: "edit" }, { status: "1" });
    expect(screen.getByRole("dialog", { name: "Update status" })).toBeInTheDocument();
    expect(getLoadFormOptions).not.toHaveBeenCalled();
  });

  it("opens the assign dialog with the load's crew and reads the lists of the room", async () => {
    vi.mocked(getLoadFormOptions).mockResolvedValue({
      drivers: [{ id: "d2", name: "Ana Ruiz", driver_number: "D-7", truck_id: "t2", trailer_id: null }],
      trucks: [{ id: "t2", unit_number: "1050", holder_name: "Ana Ruiz", last_drop: null }],
      trailers: [],
      members: [],
    });
    await dialogs({ loads: "edit" }, { assign: "1" });
    expect(getLoadFormOptions).toHaveBeenCalledWith(ORG, LOAD_ID);
    const dialog = screen.getByRole("dialog");
    const posted = new FormData(within(dialog).getByRole("button", { name: "Assign" }).closest("form") as HTMLFormElement);
    expect(posted.get("driver_id")).toBe("d1");
    expect(posted.get("truck_id")).toBe("t1");
    expect(posted.get("trailer_id")).toBe("r1");
    expect(within(dialog).getByRole("combobox", { name: "Driver" })).toHaveValue("Marcus Hill");
  });

  it("marks a crew member that is not active, lists it after the active ones and keeps the mark in the field (fix wave W2)", async () => {
    vi.mocked(getLoadFormOptions).mockResolvedValue({
      drivers: [
        { id: "d1", name: "Marcus Hill", driver_number: "D-104", truck_id: "t1", trailer_id: "r1", status: "suspended" },
        { id: "d2", name: "Ana Ruiz", driver_number: "D-7", truck_id: "t2", trailer_id: null, status: "active" },
      ],
      trucks: [
        { id: "t1", unit_number: "1041", holder_name: "Marcus Hill", last_drop: null, status: "out_of_service" },
        { id: "t2", unit_number: "1050", holder_name: "Ana Ruiz", last_drop: null },
      ],
      trailers: [{ id: "r1", unit_number: "27734", holder_name: "Marcus Hill" }],
      members: [],
    } as unknown as Awaited<ReturnType<typeof getLoadFormOptions>>);
    await dialogs({ loads: "edit" }, { assign: "1" });
    const driver = screen.getByRole("combobox", { name: "Driver" });
    // The load's own driver shows his status; nothing is blocked.
    expect(driver).toHaveValue("Marcus Hill · suspended");
    expect(screen.getByRole("combobox", { name: "Truck" })).toHaveValue("1041 · out of service");
    fireEvent.click(driver);
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Ana RuizD-7", "Marcus Hill · suspendedD-104"]);
  });

  it("fills truck and trailer from the chosen driver until one is picked by hand; clearing the driver unassigns", async () => {
    vi.mocked(getLoadFormOptions).mockResolvedValue({
      drivers: [
        { id: "d1", name: "Marcus Hill", driver_number: "D-104", truck_id: "t1", trailer_id: "r1" },
        { id: "d2", name: "Ana Ruiz", driver_number: "D-7", truck_id: "t2", trailer_id: null },
      ],
      trucks: [
        { id: "t1", unit_number: "1041", holder_name: "Marcus Hill", last_drop: null },
        { id: "t2", unit_number: "1050", holder_name: "Ana Ruiz", last_drop: null },
        { id: "t3", unit_number: "1077", holder_name: null, last_drop: null },
      ],
      trailers: [{ id: "r1", unit_number: "27734", holder_name: "Marcus Hill" }],
      members: [],
    });
    await dialogs({ loads: "edit" }, { assign: "1" });
    const form = () => screen.getByRole("button", { name: "Assign" }).closest("form") as HTMLFormElement;
    const choose = (label: string, text: string) => {
      const box = screen.getByRole("combobox", { name: label });
      box.focus();
      fireEvent.change(box, { target: { value: text } });
      fireEvent.click(screen.getByRole("option", { name: new RegExp(text) }));
    };
    choose("Driver", "Ana");
    expect(new FormData(form()).get("truck_id")).toBe("t2"); // her truck
    expect(new FormData(form()).get("trailer_id")).toBe("r1"); // she has none: kept
    choose("Truck", "1077");
    choose("Driver", "Marcus");
    expect(new FormData(form()).get("truck_id")).toBe("t3"); // picked by hand: kept
    expect(new FormData(form()).get("trailer_id")).toBe("r1");
    fireEvent.click(screen.getByRole("button", { name: "Clear Driver" }));
    expect(new FormData(form()).get("driver_id")).toBe("");
    expect(new FormData(form()).get("truck_id")).toBe("t3"); // by hand
    expect(new FormData(form()).get("trailer_id")).toBe(""); // followed the driver
  });

  it("starts from the driver `assign_driver` names when the picker offers him, with his truck; anything else keeps the load's crew (Planner)", async () => {
    const ANA = "22222222-2222-4222-8222-222222222222";
    vi.mocked(getLoadFormOptions).mockResolvedValue({
      drivers: [
        { id: "d1", name: "Marcus Hill", driver_number: "D-104", truck_id: "t1", trailer_id: "r1" },
        { id: ANA, name: "Ana Ruiz", driver_number: "D-7", truck_id: "t2", trailer_id: null },
      ],
      trucks: [
        { id: "t1", unit_number: "1041", holder_name: "Marcus Hill", last_drop: null },
        { id: "t2", unit_number: "1050", holder_name: "Ana Ruiz", last_drop: null },
      ],
      trailers: [{ id: "r1", unit_number: "27734", holder_name: "Marcus Hill" }],
      members: [],
    });
    const posted = () => new FormData(screen.getByRole("button", { name: "Assign" }).closest("form") as HTMLFormElement);
    const r = await dialogs({ loads: "edit" }, { assign: "1", assign_driver: ANA.toUpperCase() });
    expect(posted().get("driver_id")).toBe(ANA);
    expect(posted().get("truck_id")).toBe("t2"); // her truck
    expect(posted().get("trailer_id")).toBe("r1"); // she has none: the load's own
    expect(screen.getByRole("combobox", { name: "Driver" })).toHaveValue("Ana Ruiz");
    r?.unmount();
    // Not offered, or not an id: the load's crew, as without the parameter.
    for (const other of ["33333333-3333-4333-8333-333333333333", "d2"]) {
      const again = await dialogs({ loads: "edit" }, { assign: "1", assign_driver: other });
      expect(posted().get("driver_id"), other).toBe("d1");
      expect(posted().get("truck_id"), other).toBe("t1");
      again?.unmount();
    }
  });

  it("after a refused terminated driver, a new driver still brings the truck", async () => {
    vi.mocked(getLoadDetail).mockResolvedValue(detail({ load: { driver_status: "terminated", trailer_id: null, trailer_unit: null } }));
    vi.mocked(getLoadFormOptions).mockResolvedValue({
      drivers: [{ id: "d2", name: "Ana Ruiz", driver_number: "D-7", truck_id: "t2", trailer_id: null }],
      trucks: [{ id: "t2", unit_number: "1050", holder_name: "Ana Ruiz", last_drop: null }],
      trailers: [],
      members: [],
    });
    vi.mocked(assignLoad).mockResolvedValueOnce({ fieldErrors: { driver_id: "driver_inactive" }, values: { id: LOAD_ID, driver_id: "d1", truck_id: "t1", trailer_id: "" } });
    await dialogs({ loads: "edit" }, { assign: "1" });
    const form = () => screen.getByRole("button", { name: "Assign" }).closest("form") as HTMLFormElement;
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(screen.getByText("This driver is terminated or archived.")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Driver" })).toHaveValue("Marcus Hill");
    const box = screen.getByRole("combobox", { name: "Driver" });
    box.focus();
    fireEvent.change(box, { target: { value: "Ana" } });
    fireEvent.click(screen.getByRole("option", { name: /Ana/ }));
    expect(new FormData(form()).get("truck_id")).toBe("t2");
  });

  it("a delivered load gets no cancel dialog: a notice says why instead of nothing (OPS-8)", async () => {
    vi.mocked(getLoadDetail).mockResolvedValue(detail({ load: { status: "delivered" } }));
    await dialogs({ loads: "edit" }, { cancel: "1" });
    const d = screen.getByRole("dialog", { name: /^Cancel load / });
    expect(d).toHaveTextContent("A delivered load can't be cancelled.");
    expect(screen.queryByRole("button", { name: "Cancel load" })).toBeNull();
    expect(within(d).getAllByRole("link", { name: "Close" })[0]).toHaveAttribute("href", `/loads?id=${LOAD_ID}`);
  });

  it("a cancelled load's crew dialog says why it does not open (OPS-8)", async () => {
    vi.mocked(getLoadDetail).mockResolvedValue(detail({ load: { status: "cancelled" } }));
    await dialogs({ loads: "edit" }, { assign: "1" });
    expect(screen.getByRole("dialog", { name: /^Crew of load / })).toHaveTextContent("This load is cancelled. Its crew can no longer be changed.");
  });

  it("a card dialog without a load id says the load was not found; a viewer still gets nothing (OPS-8)", async () => {
    const node = await LoadDialogs({ session: session({ loads: "edit" }), pathname: "/loads", searchParams: { cancel: "1" } });
    render(<>{node}</>);
    expect(screen.getByRole("dialog", { name: "Load not found" })).toHaveTextContent("This load was not found.");
    expect(await LoadDialogs({ session: session({ loads: "view" }), pathname: "/loads", searchParams: { cancel: "1" } })).toBeNull();
  });
});

// ── Fix round 1 ──────────────────────────────────────────────────────────────

const bookedNoTruck = () => detail({ load: { status: "booked", truck_id: null, truck_unit: null }, stops: [{ ...GROVEPORT, arrived_at: null, departed_at: null }, PORTLAND] });
const bookedWithCrew = () => detail({ load: { status: "booked" }, stops: [{ ...GROVEPORT, arrived_at: null, departed_at: null }, PORTLAND] });
const postedAt = (call: number) => (vi.mocked(advanceLoad).mock.calls[call][1] as FormData);

describe("fix round 1: a booked load without a full crew leads with Assign crew (ruling 1)", () => {
  it("card: Assign crew instead of Mark assigned on the first stop; a viewer sees neither", () => {
    const { unmount } = card(bookedNoTruck());
    const first = row(/^Pickup · .*Groveport, OH$/);
    expect(within(first).getByRole("link", { name: "Assign crew" })).toHaveAttribute("href", `/loads?tab=active&id=${LOAD_ID}&assign=1`);
    expect(screen.queryByRole("button", { name: "Mark assigned" })).toBeNull();
    unmount();
    card(bookedNoTruck(), { edit: false, bill: false });
    expect(screen.queryByRole("link", { name: "Assign crew" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark assigned" })).toBeNull();
  });

  it("card: Mark assigned stays for a booked load with driver and truck", () => {
    card(bookedWithCrew());
    expect(within(row(/^Pickup · .*Groveport, OH$/)).getByRole("button", { name: "Mark assigned" })).toBeEnabled();
    expect(screen.queryByRole("link", { name: "Assign crew" })).toBeNull();
  });

  it("status dialog: one line with the Assign crew link, no step and no Time field", () => {
    statusDialog(bookedNoTruck());
    expect(screen.getByText("Assign a driver and a truck first.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Assign crew" })).toHaveAttribute("href", `/loads?id=${LOAD_ID}&assign=1`);
    expect(screen.queryByRole("button", { name: "Mark assigned" })).toBeNull();
    expect(screen.queryByLabelText(/time\)/)).toBeNull();
  });

  it("status dialog: Mark assigned with its Time for a booked load with its crew", () => {
    statusDialog(bookedWithCrew());
    expect(screen.getByRole("button", { name: "Mark assigned" })).toBeInTheDocument();
    expect(screen.getByLabelText(/Eastern time/)).toBeInTheDocument();
  });
});

describe("fix round 1: the untouched time is the browser's current time (ruling 2)", () => {
  it("ignores an old server render: the field follows the browser clock, also 10 minutes later; untouched posts no time", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-16T18:30:00Z"));
    statusDialog(detail(), EDIT, "2026-11-16T18:00:00.000Z"); // rendered 30 minutes ago
    const input = () => screen.getByLabelText(/Pacific time/) as HTMLInputElement;
    expect(dateTimeValue(input())).toBe("2026-11-16T10:30");
    await act(async () => {
      fireEvent.submit(formOf("Arrived at receiver"));
    });
    expect(postedAt(0).has("at")).toBe(false); // (A1 fix round 1, ruling 1a: untouched posts no time; the server takes its now)
    expect(postedAt(0).has("at_local")).toBe(false);
    act(() => {
      vi.advanceTimersByTime(10 * 60_000);
    });
    expect(dateTimeValue(input())).toBe("2026-11-16T10:40");
    await act(async () => {
      fireEvent.submit(formOf("Arrived at receiver"));
    });
    expect(postedAt(1).has("at")).toBe(false);
    expect(postedAt(1).has("at_local")).toBe(false);
  });

  it("untouched between refreshes: no time is posted, whatever the browser clock says", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
    statusDialog();
    vi.setSystemTime(new Date("2026-11-16T18:07:30Z")); // no tick yet
    await act(async () => {
      formOf("Arrived at receiver").requestSubmit();
    });
    expect(postedAt(0).has("at")).toBe(false);
    expect(postedAt(0).has("at_local")).toBe(false);
  });

  it("never shows a default before the latest stamp, and posts no time for it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-11T20:08:00Z")); // two minutes before the departure stamp 20:10
    statusDialog();
    expect(dateTimeValue((screen.getByLabelText(/Pacific time/) as HTMLInputElement))).toBe("2026-11-11T12:10");
    await act(async () => {
      fireEvent.submit(formOf("Arrived at receiver"));
    });
    expect(timeEntries(0)).toEqual([]);
  });

  it("keeps ticking while the field has focus and is untouched (fix round 2 replaces the hold at focus)", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
    statusDialog();
    const input = screen.getByLabelText(/Pacific time/) as HTMLInputElement;
    fireEvent.focus(input);
    act(() => {
      vi.advanceTimersByTime(5 * 60_000);
    });
    expect(dateTimeValue(input)).toBe("2026-11-16T10:05");
  });
});

describe("fix round 1: touched means different from the default (ruling 3) and belongs to its step (ruling 4)", () => {
  it("a value equal to the live default posts no time; clearing an edit and leaving the field returns to the live default", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
    statusDialog();
    const input = screen.getByLabelText(/Pacific time/) as HTMLInputElement;
    setDateTime(input, "2026-11-16T10:00");
    await act(async () => {
      formOf("Arrived at receiver").requestSubmit();
    });
    expect(timeEntries(0)).toEqual([]);
    setDateTime(input, "2026-11-16T09:15");
    expect(new FormData(formOf("Arrived at receiver")).get("at_local")).toBe("2026-11-16T09:15");
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    const posted = new FormData(formOf("Arrived at receiver"));
    expect(posted.has("at_local")).toBe(false);
    expect(posted.has("at")).toBe(false);
    expect(dateTimeValue(input)).toBe("2026-11-16T10:00");
  });

  it("an edited time does not carry over to the next step after audit_failed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
    vi.mocked(advanceLoad).mockResolvedValueOnce({ error: "audit_failed", values: { id: LOAD_ID, at_local: "2026-11-16T09:15" }, saved: { id: LOAD_ID, updatedAt: "2026-11-16T17:15:00+00:00" } });
    const d = detail();
    const { rerender } = render(<StatusDialog {...statusDialogProps(d, EDIT, ROOM_TZ, HREFS)} />);
    setDateTime(screen.getByLabelText(/Pacific time/), "2026-11-16T09:15");
    await act(async () => {
      fireEvent.submit(formOf("Arrived at receiver"));
    });
    // The refreshed dialog now offers the next step at the same stop.
    const after = detail({ load: { status: "at_receiver", updated_at: "2026-11-16T17:15:00+00:00" }, stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T17:15:00Z" }] });
    rerender(<StatusDialog {...statusDialogProps(after, EDIT, ROOM_TZ, HREFS)} />);
    const input = screen.getByLabelText(/Pacific time/) as HTMLInputElement;
    expect(dateTimeValue(input)).toBe("2026-11-16T10:00");
    const posted = new FormData(formOf("Mark delivered"));
    expect(posted.has("at_local")).toBe(false);
    expect(posted.has("at")).toBe(false);
  });
});

describe("fix round 1: history of steps without a stop in the zone they were entered in (ruling 6)", () => {
  it("Assigned and the start of the trip read in the first stop's zone; cancel in the room's", () => {
    // Chicago room, first stop in New York; start trip entered at 07:00 Eastern.
    card(
      detail({
        load: { status: "cancelled" },
        stops: [{ ...GROVEPORT, arrived_at: null, departed_at: null }, PORTLAND],
        events: [
          event("e3", { from_status: "en_route_to_shipper", to_status: "cancelled", stop_id: null, note: "Gone", occurred_at: "2026-11-11T14:00:00Z", recorded_at: "2026-11-11T14:00:00Z" }),
          event("e2", { from_status: "assigned", to_status: "en_route_to_shipper", stop_id: null, occurred_at: "2026-11-11T12:00:00Z", recorded_at: "2026-11-11T12:00:00Z" }),
          event("e1", { from_status: "booked", to_status: "assigned", stop_id: null, occurred_at: "2026-11-11T11:30:00Z", recorded_at: "2026-11-11T11:30:00Z" }),
        ],
      }),
    );
    expect(screen.getByText("En route to shipper").closest("li")).toHaveTextContent("Wed 11/11 7:00 AM");
    expect(screen.getByText("Assigned").closest("li")).toHaveTextContent("Wed 11/11 6:30 AM");
    expect(screen.getAllByText("Cancelled").find((e) => e.closest("li"))?.closest("li")).toHaveTextContent("Wed 11/11 8:00 AM"); // Chicago
  });
});

describe("fix round 1: URLs, labels and the posted notes (rulings 8, 9)", () => {
  it("closing the card removes every dialog parameter and id; closing a dialog removes every dialog parameter", async () => {
    render(<LoadCard detail={detail()} can={EDIT} tz={ROOM_TZ} pathname="/loads" searchParams={{ tab: "active", id: LOAD_ID, status: "1", cancel: "1", assign: "1", edit: LOAD_ID, new: "1" }} />);
    expect(within(panel()).getAllByRole("link", { name: "Close" })[0]).toHaveAttribute("href", "/loads?tab=active");
    vi.mocked(getLoadDetail).mockReset().mockResolvedValue(detail());
    const node = await LoadDialogs({ session: session({ loads: "edit" }), pathname: "/loads", searchParams: { tab: "active", id: LOAD_ID, status: "1", cancel: "1", assign: "1" } });
    render(<>{node}</>);
    const dialog = screen.getByRole("dialog", { name: "Update status" });
    for (const a of within(dialog).getAllByRole("link", { name: "Close" })) expect(a).toHaveAttribute("href", `/loads?tab=active&id=${LOAD_ID}`);
  });

  it("ties the reason of a disabled step button to it", () => {
    card(detail({ load: { driver_status: "terminated" } }));
    const button = screen.getByRole("button", { name: "Arrived at receiver" });
    expect(button).toHaveAccessibleDescription("Reassign before the next step.");
    cleanupAndDialog();
    const b = screen.getByRole("button", { name: "Arrived at receiver" });
    expect(b).toBeDisabled();
    expect(b).toHaveAccessibleDescription(/Reassign before the next step\./);
  });

  it("empty crew pickers say there is nothing to choose from (fix round 1, ruling 5)", async () => {
    vi.mocked(getLoadDetail).mockReset().mockResolvedValue(detail({ load: { driver_id: null, driver_name: null, truck_id: null, truck_unit: null, trailer_id: null, trailer_unit: null } }));
    vi.mocked(getLoadFormOptions).mockReset().mockResolvedValue({ drivers: [], trucks: [], trailers: [], members: [] });
    await dialogs({ loads: "edit" }, { assign: "1" });
    for (const [label, text] of [["Driver", "No drivers to choose from."], ["Truck", "No trucks to choose from."], ["Trailer", "No trailers to choose from."]]) {
      const box = screen.getByRole("combobox", { name: label });
      fireEvent.click(box);
      expect(document.getElementById(box.getAttribute("aria-controls")!)!.parentElement).toHaveTextContent(text);
      fireEvent.click(box);
    }
  });

  it("the assign dialog's footer link reads Close", async () => {
    vi.mocked(getLoadDetail).mockReset().mockResolvedValue(detail());
    vi.mocked(getLoadFormOptions).mockReset().mockResolvedValue({ drivers: [], trucks: [], trailers: [], members: [] });
    await dialogs({ loads: "edit" }, { assign: "1" });
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("link", { name: "Cancel" })).toBeNull();
    expect(within(dialog).getAllByRole("link", { name: "Close" }).length).toBe(2);
  });

  it("step back posts its note, also an empty one", async () => {
    statusDialog();
    const form = formOf("Step back to Loaded");
    expect(new FormData(form).get("note")).toBe("");
    fireEvent.change(within(form).getByLabelText("Note"), { target: { value: "Pressed too early" } });
    const posted = new FormData(form);
    expect(posted.get("note")).toBe("Pressed too early");
    expect(posted.get("id")).toBe(LOAD_ID);
    expect(posted.get("updated_at")).toBe("2026-11-11T20:10:00.123456+00:00");
    expect(posted.get("returnTo")).toBe(HREFS.returnTo);
    expect(posted.get("room_id")).toBe(ROOM_ID);
    expect([...posted.keys()].sort()).toEqual(["id", "note", "returnTo", "room_id", "updated_at"]);
  });

  it("cancel posts the reason as note", () => {
    render(
      <RoomScope roomId={ROOM_ID}>
        <CancelDialog loadId={LOAD_ID} loadNumber="2611-00184" updatedAt="2026-11-11T20:10:00.123456+00:00" closeHref={HREFS.closeHref} returnTo={HREFS.returnTo} />
      </RoomScope>,
    );
    const form = screen.getByRole("button", { name: "Cancel load" }).closest("form") as HTMLFormElement;
    expect(new FormData(form).get("note")).toBe("");
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Customer pulled it" } });
    expect(Object.fromEntries(new FormData(form))).toEqual({ id: LOAD_ID, updated_at: "2026-11-11T20:10:00.123456+00:00", returnTo: HREFS.returnTo, room_id: ROOM_ID, note: "Customer pulled it" });
  });
});

/** Replaces the rendered card with the status dialog of the same terminated-driver load. */
function cleanupAndDialog() {
  cleanup();
  statusDialog(detail({ load: { driver_status: "terminated" } }));
}

// ── Task 7 fix round 1, ruling 8: the create and edit dialog in LoadDialogs ──
describe("LoadDialogs: the create and edit dialog (Task 7 slot)", () => {
  beforeEach(() => {
    vi.mocked(getLoadDetail).mockReset().mockResolvedValue(detail({ load: { status: "booked", billing_status: "not_ready" } }));
    vi.mocked(getLoadFormOptions).mockReset().mockResolvedValue({ drivers: [], trucks: [], trailers: [], members: [] });
  });
  const open = async (access: Record<string, "view" | "edit">, params: Record<string, string>) => {
    const node = await LoadDialogs({ session: session(access), pathname: "/loads", searchParams: { tab: "active", ...params } });
    return node === null ? null : render(<>{node}</>);
  };

  it("?edit=<id> opens the edit dialog of the room's load; closing removes every dialog parameter and keeps the card", async () => {
    await open({ loads: "edit" }, { id: LOAD_ID, edit: LOAD_ID, status: "1" });
    const d = screen.getByRole("dialog", { name: /^Edit / });
    expect(within(d).getByRole("link", { name: "Cancel" })).toHaveAttribute("href", `/loads?tab=active&id=${LOAD_ID}`);
    expect(d.querySelector('input[name="returnTo"]')).toHaveValue(`/loads?tab=active&id=${LOAD_ID}&edit=${LOAD_ID}&status=1`);
    expect(getLoadDetail).toHaveBeenCalledWith(ORG, LOAD_ID);
    expect(getLoadFormOptions).toHaveBeenCalledWith(ORG, LOAD_ID);
  });

  it("?new=1 (also with an empty edit) opens the create dialog; closing goes back to the list", async () => {
    await open({ loads: "edit" }, { new: "1", edit: "" });
    const d = screen.getByRole("dialog", { name: "New load" });
    expect(within(d).getByRole("link", { name: "Cancel" })).toHaveAttribute("href", "/loads?tab=active");
    expect(getLoadDetail).not.toHaveBeenCalled();
  });

  it("?edit= renders nothing for a viewer; a billed, paid or cancelled load says why; another room's id is not found like ?id= (OPS-8)", async () => {
    expect(await open({ loads: "view" }, { id: LOAD_ID, edit: LOAD_ID })).toBeNull();
    expect(getLoadDetail).not.toHaveBeenCalled();
    for (const load of [{ status: "delivered", billing_status: "billed" }, { status: "delivered", billing_status: "paid" }, { status: "cancelled" }] as const) {
      vi.mocked(getLoadDetail).mockResolvedValue(detail({ load }));
      const r = await open({ loads: "edit" }, { id: LOAD_ID, edit: LOAD_ID });
      expect(screen.getByRole("dialog", { name: /^Edit / })).toHaveTextContent(/can no longer be edited|can't be edited until/);
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
      r?.unmount();
    }
    vi.mocked(getLoadDetail).mockResolvedValue(null);
    await open({ loads: "edit" }, { edit: LOAD_ID });
    expect(screen.getByRole("dialog", { name: "Load not found" })).toHaveTextContent("This load was not found. It may have been removed, or it belongs to another company.");
  });
});

// ── Fix round 2 ──────────────────────────────────────────────────────────────

/** Every time-related entry the action received on call `n` (a real form, through the form's action). */
const timeEntries = (n: number) => [...(vi.mocked(advanceLoad).mock.calls[n][1] as FormData).entries()].filter(([k]) => k === "at" || k === "at_local" || k === "at_tz");

describe("fix round 2: what is posted is decided at submit from what the field shows (rulings 1–4)", () => {
  const field = () => screen.getByLabelText(/Pacific time/) as HTMLInputElement;
  const enter = async () => {
    await act(async () => {
      formOf("Arrived at receiver").requestSubmit(); // what Enter in the field does (implicit submission)
    });
  };

  it("open at 10:00 and focus; at 10:10 type 10:00 and press Enter → at_local 10:00, no at", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
    statusDialog();
    fireEvent.focus(field());
    act(() => {
      vi.advanceTimersByTime(10 * 60_000);
    });
    setDateTime(field(), "2026-11-16T10:00");
    expect(dateTimeValue(field())).toBe("2026-11-16T10:00");
    await enter();
    expect(timeEntries(0)).toEqual([["at_local", "2026-11-16T10:00"]]);
  });

  it("focused and untouched for 10 minutes: shows 10:10 and Enter posts no time", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
    statusDialog();
    fireEvent.focus(field());
    act(() => {
      vi.advanceTimersByTime(10 * 60_000 + 20_000);
    });
    expect(dateTimeValue(field())).toBe("2026-11-16T10:10");
    await enter();
    expect(timeEntries(0)).toEqual([]);
  });

  it("typing the current minute exactly posts no time", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
    statusDialog();
    act(() => {
      vi.advanceTimersByTime(4 * 60_000 + 30_000);
    });
    setDateTime(field(), "2026-11-16T10:04");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Arrived at receiver" }));
    });
    expect(timeEntries(0)).toEqual([]);
  });

  it("a cleared segment while editing never snaps; blur while empty brings the live default back", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
    statusDialog();
    fireEvent.focus(field());
    setDateTime(field(), "2026-11-16T09:15");
    fireEvent.change(field(), { target: { value: "" } }); // one segment cleared in the native control
    expect(field().value).toBe("");
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(field().value).toBe("");
    setDateTime(field(), "2026-11-16T09:20");
    expect(dateTimeValue(field())).toBe("2026-11-16T09:20");
    fireEvent.change(field(), { target: { value: "" } });
    fireEvent.blur(field());
    expect(dateTimeValue(field())).toBe("2026-11-16T10:01");
    await enter();
    expect(timeEntries(0)).toEqual([]);
  });

  it("an empty value at submit posts no time", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
    statusDialog();
    setDateTime(field(), "2026-11-16T09:15");
    fireEvent.change(field(), { target: { value: "" } });
    vi.setSystemTime(new Date("2026-11-16T18:02:05Z"));
    await enter();
    expect(timeEntries(0)).toEqual([]);
  });

  it("the repeated fall-back hour, untouched: no time is posted, so the hour is never ambiguous (the server's now)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-01T06:30:15Z")); // 01:30:15 EST, the second 01:30 in New York
    statusDialog(detail({ load: { status: "assigned" }, stops: [{ ...GROVEPORT, arrived_at: null, departed_at: null }, PORTLAND] }));
    expect(dateTimeValue((screen.getByLabelText(/Eastern time/) as HTMLInputElement))).toBe("2026-11-01T01:30");
    await act(async () => {
      formOf("Start trip").requestSubmit();
    });
    expect(timeEntries(0)).toEqual([]);
  });

  it("the step key is not posted", async () => {
    statusDialog();
    await enter();
    expect((vi.mocked(advanceLoad).mock.calls[0][1] as FormData).has("step")).toBe(false);
  });
});

describe("fix round 2: a fresh load without driver and truck (m-a)", () => {
  const fresh = () => detail({ load: { status: "booked", driver_id: null, driver_name: null, driver_number: null, truck_id: null, truck_unit: null, trailer_id: null, trailer_unit: null }, stops: [{ ...GROVEPORT, arrived_at: null, departed_at: null }, PORTLAND] });
  it("card leads with Assign crew; the dialog says assign first", () => {
    const { unmount } = card(fresh());
    expect(within(row(/^Pickup · .*Groveport, OH$/)).getByRole("link", { name: "Assign crew" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark assigned" })).toBeNull();
    unmount();
    statusDialog(fresh());
    expect(screen.getByText("Assign a driver and a truck first.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark assigned" })).toBeNull();
  });
});

// ── Exploratory fix wave A1, fix round 1, ruling 1 ──────────────────────────
describe("A1 fix round 1, ruling 1: an untouched time posts none; the default is never before the previous step", () => {
  // Start trip recorded at 21:32:01.400 (quick button, server's now); en route to the Groveport pickup.
  const START = "2026-11-14T21:32:01.400Z";
  const started = () =>
    detail({
      load: { status: "en_route_to_shipper", updated_at: "2026-11-14T21:32:01.400+00:00" },
      stops: [{ ...GROVEPORT, arrived_at: null, departed_at: null }, PORTLAND],
      events: [event("e1", { from_status: "assigned", to_status: "en_route_to_shipper", stop_id: null, occurred_at: START, recorded_at: START })],
    });
  const field = () => screen.getByLabelText(/Eastern time/) as HTMLInputElement;

  it("a browser two minutes slow: the default shows the reference's minute and the untouched field posts no time (the server takes its now)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-14T21:30:30Z")); // two minutes behind the server
    statusDialog(started());
    expect(dateTimeValue(field())).toBe("2026-11-14T16:32"); // the Start trip's minute in Eastern time, not 16:30
    await act(async () => {
      formOf("Arrived at shipper").requestSubmit();
    });
    expect(timeEntries(0)).toEqual([]);
  });

  it("the same browser typing a time before the reference posts it, and the refusal names the limit", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-14T21:30:30Z"));
    vi.mocked(advanceLoad).mockResolvedValue({ fieldErrors: { at_local: "time_before_previous" }, values: { id: LOAD_ID, at_local: "2026-11-14T16:31", at_limit: START } });
    statusDialog(started());
    setDateTime(field(), "2026-11-14T16:31");
    await act(async () => {
      formOf("Arrived at shipper").requestSubmit();
    });
    expect(timeEntries(0)).toEqual([["at_local", "2026-11-14T16:31"]]);
    expect(screen.getByText(/^This time is earlier than the previous step \(Sat 11\/14(\/26)? 4:32 PM\)\.$/)).toBeInTheDocument();
    expect(dateTimeValue(field())).toBe("2026-11-14T16:31");
  });

  it("a browser ahead of the reference shows its own minute", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-14T21:40:10Z"));
    statusDialog(started());
    expect(dateTimeValue(field())).toBe("2026-11-14T16:40");
  });
});
