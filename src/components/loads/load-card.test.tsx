import { act, fireEvent, render, screen, within } from "@testing-library/react";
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
vi.mock("@/components/masterdata/audit-feed", () => ({ AuditFeed: () => null }));
vi.mock("@/lib/loads/queries", () => ({ getLoadDetail: vi.fn(), getLoadFormOptions: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/loads",
  useSearchParams: () => new URLSearchParams("id=l1"),
}));

import { advanceLoad, assignLoad, setLoadBillingStatus } from "@/lib/actions/loads";
import { getLoadDetail, getLoadFormOptions } from "@/lib/loads/queries";
import { LoadCard, type LoadCardSlots } from "./load-card";
import { LoadDialogs, statusDialogProps } from "./load-dialogs";
import { StatusDialog } from "./status-dialog";

beforeAll(() => {
  // jsdom has no <dialog> methods.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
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
    status_rank: 6,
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

function card(d: LoadDetail = detail(), can = EDIT, slots?: LoadCardSlots) {
  return render(<LoadCard detail={d} can={can} tz={ROOM_TZ} pathname="/loads" searchParams={{ tab: "active", id: LOAD_ID }} slots={slots} />);
}

const row = (text: RegExp) => screen.getByText(text).closest("li") as HTMLElement;
const panel = () => screen.getByRole("complementary");

// ── The brief's cases ────────────────────────────────────────────────────────

describe("LoadCard", () => {
  it("shows lane, stops and charges like the mockup", () => {
    card();
    expect(screen.getByRole("heading", { name: /2611-00184/ })).toBeInTheDocument();
    expect(panel()).toHaveTextContent("Groveport, OH to Portland, OR");
    expect(screen.getByText("TQL · ref 3142728 · 2,402 mi · Spot")).toBeInTheDocument();
    expect(screen.getByText("Arrived Wed 13:42 · departed 15:10")).toBeInTheDocument();
    expect(screen.getByText("Appointment Mon 07:00–14:00")).toBeInTheDocument();
    expect(screen.getByText("Pickup · Prairie Foods DC, Groveport, OH")).toBeInTheDocument();
    expect(screen.getByText("Total")).toBeInTheDocument();
    expect(screen.getByText("$6,912.50")).toBeInTheDocument();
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

  it("never shows Documents, Message driver, ETA or miles left", () => {
    card();
    expect(screen.queryByText(/Documents|Message driver|ETA|mi left/)).toBeNull();
  });

  it("shows no action buttons to a viewer, and only Update status to billing when delivered", () => {
    const { unmount } = card(detail(), { edit: false, bill: false });
    expect(within(panel()).queryAllByRole("button")).toHaveLength(0);
    expect(within(panel()).getAllByRole("link").map((a) => a.textContent)).toEqual([""]); // the × close link only
    expect(screen.queryByText(/^(Assign|Change)$/)).toBeNull();
    unmount();

    const delivered = detail({
      load: { status: "delivered", delivered_at: "2026-11-16T18:00:00Z" },
      stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T16:00:00Z", departed_at: "2026-11-16T18:00:00Z" }],
    });
    card(delivered, { edit: false, bill: true });
    expect(within(panel()).queryAllByRole("button")).toHaveLength(0);
    const links = within(panel()).getAllByRole("link").filter((a) => a.textContent);
    expect(links.map((a) => a.textContent)).toEqual(["Update status"]);
    expect(links[0]).toHaveAttribute("href", `/loads?tab=active&id=${LOAD_ID}&status=1`);
  });

  it("flags a terminated driver and disables the next step", () => {
    card(detail({ load: { driver_status: "terminated" } }));
    expect(screen.getByText("Terminated")).toBeInTheDocument();
    expect(screen.getByText("Reassign before the next step.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Arrived at receiver" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "Change" })).toHaveAttribute("href", `/loads?tab=active&id=${LOAD_ID}&assign=1`);
  });

  it("renders Phase 3 slots", () => {
    card(detail(), EDIT, { headerExtra: "RISK", stopExtra: () => "ETA-X", crewExtra: "HOS" });
    expect(screen.getByText("RISK")).toBeInTheDocument();
    expect(screen.getByText("HOS")).toBeInTheDocument();
    expect(screen.getAllByText("ETA-X")).toHaveLength(2);
  });

  it("hides Cancel when delivered", () => {
    const { unmount } = card();
    expect(screen.getByRole("link", { name: "Cancel" })).toHaveAttribute("href", `/loads?tab=active&id=${LOAD_ID}&cancel=1`);
    unmount();
    card(detail({ load: { status: "delivered" }, stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T16:00:00Z", departed_at: "2026-11-16T18:00:00Z" }] }));
    expect(screen.queryByRole("link", { name: "Cancel" })).toBeNull();
    expect(screen.getByRole("link", { name: "Edit" })).toBeInTheDocument();
  });

  it("shows when a late-recorded step was recorded", () => {
    const { unmount } = card(detail({ events: [event("e1", { recorded_at: "2026-11-11T21:42:00Z" })] }));
    expect(screen.getByText(/recorded Wed 16:42/)).toBeInTheDocument();
    expect(screen.getByText("At shipper").closest("li")).toHaveTextContent("At shipper · Wed 13:42 · Dana Kowal · recorded Wed 16:42");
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
    expect(screen.getByText("Billing: Ready to bill").closest("li")).toHaveTextContent("Billing: Ready to bill · Tue 09:00 · Platform support"); // Chicago
    expect(screen.getByText("Back to En route to receiver").closest("li")).toHaveTextContent("Mon 08:05 · Dana Kowal"); // Portland
    expect(screen.getByText("Wrong button")).toBeInTheDocument();
  });

  it("does not call a departure to the next pickup a step back", () => {
    card(detail({ events: [event("e4", { from_status: "loaded", to_status: "en_route_to_shipper", note: null })] }));
    expect(screen.getByText("En route to shipper")).toBeInTheDocument();
    expect(screen.queryByText(/Back to/)).toBeNull();
  });

  it("shows the rate per mile without detention", () => {
    card(detail({ charges: [charge("c1", "linehaul", 650000), charge("c2", "detention", 25000)] }));
    expect(screen.getByText("$6,750.00")).toBeInTheDocument();
    expect(screen.getByText("$2.71/mi")).toBeInTheDocument();
  });

  it("shows no next-step button and one plain line on a malformed route", () => {
    card(detail({ load: { status: "booked" }, stops: [stop("s2", 1, { stop_type: "delivery" }), stop("s1", 2, {})] }));
    expect(within(panel()).queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText(/The stops need fixing before this load can move/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Update status" })).toBeNull();
  });

  it("offers on a billed load only what the rules allow", () => {
    const billed = detail({
      load: { status: "delivered", billing_status: "billed", delivered_at: "2026-11-16T18:00:00Z" },
      stops: [GROVEPORT, { ...PORTLAND, arrived_at: "2026-11-16T16:00:00Z", departed_at: "2026-11-16T18:00:00Z" }],
    });
    const { unmount } = card(billed, EDIT);
    // No step back (billing started), no cancel (delivered), no crew change (billed); Edit stays for notes.
    expect(screen.queryByRole("link", { name: "Update status" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Cancel" })).toBeNull();
    expect(screen.queryByRole("link", { name: /^(Assign|Change)$/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Edit" })).toBeInTheDocument();
    expect(screen.getByText(/Billed: charges, stops and crew are locked/)).toBeInTheDocument();
    expect(within(panel()).queryAllByRole("button")).toHaveLength(0);
    unmount();
    card(billed, { edit: true, bill: true });
    expect(screen.getByRole("link", { name: "Update status" })).toBeInTheDocument();
  });

  it("offers nothing to change on a cancelled load", () => {
    card(detail({ load: { status: "cancelled" } }), { edit: true, bill: true });
    expect(within(panel()).getAllByRole("link").filter((a) => a.textContent)).toHaveLength(0);
    expect(within(panel()).queryAllByRole("button")).toHaveLength(0);
  });
});

// ── The status dialog ────────────────────────────────────────────────────────

const HREFS = { closeHref: `/loads?id=${LOAD_ID}`, returnTo: `/loads?id=${LOAD_ID}&status=1` };

function statusDialog(d: LoadDetail = detail(), can = EDIT, now = "2026-11-16T18:00:00.000Z") {
  return render(<StatusDialog {...statusDialogProps(d, can, ROOM_TZ, HREFS, now)} />);
}

const formOf = (name: string | RegExp) => screen.getByRole("button", { name }).closest("form") as HTMLFormElement;

describe("StatusDialog", () => {
  it("prefills the status dialog's Time in the current stop's zone", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
    statusDialog();
    const input = screen.getByLabelText(/Pacific time/) as HTMLInputElement;
    expect(input.value).toBe("2026-11-16T10:00");
    // Untouched: the instant travels as `at`; nothing else carries a time.
    let posted = new FormData(formOf("Arrived at receiver"));
    expect(posted.get("at")).toBe("2026-11-16T18:00:00.000Z");
    expect(posted.has("at_local")).toBe(false);
    expect(posted.has("at_tz")).toBe(false);
    expect(posted.get("id")).toBe(LOAD_ID);
    expect(posted.get("updated_at")).toBe("2026-11-11T20:10:00.123456+00:00");
    expect(posted.get("returnTo")).toBe(HREFS.returnTo);
    // Edited: `at_local` only.
    fireEvent.change(input, { target: { value: "2026-11-16T09:30" } });
    posted = new FormData(formOf("Arrived at receiver"));
    expect(posted.get("at_local")).toBe("2026-11-16T09:30");
    expect(posted.has("at")).toBe(false);
    expect(posted.has("at_tz")).toBe(false);
  });

  it("uses the first stop's zone for Start trip and never defaults before the latest stamp", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-11T12:00:00Z"));
    statusDialog(detail({ load: { status: "assigned" }, stops: [{ ...GROVEPORT, arrived_at: null, departed_at: null }, PORTLAND] }), EDIT, "2026-11-11T12:00:00.000Z");
    expect((screen.getByLabelText(/Eastern time/) as HTMLInputElement).value).toBe("2026-11-11T07:00");
  });

  it("shows the server's time error under the field and keeps the entered time", async () => {
    vi.mocked(advanceLoad).mockResolvedValue({ fieldErrors: { at_local: "time_in_future" }, values: { id: LOAD_ID, at_local: "2026-11-16T11:00" } });
    statusDialog();
    const input = screen.getByLabelText(/Pacific time/);
    fireEvent.change(input, { target: { value: "2026-11-16T11:00" } });
    await act(async () => {
      fireEvent.submit(formOf("Arrived at receiver"));
    });
    expect(screen.getByText("This time is in the future.")).toBeInTheDocument();
    expect((screen.getByLabelText(/Pacific time/) as HTMLInputElement).value).toBe("2026-11-16T11:00");
    expect(new FormData(formOf("Arrived at receiver")).has("at")).toBe(false);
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
    expect(values()).toEqual(["missing_paperwork", "billed", "not_ready"]);
    const note = () => within(formOf("Change billing")).getByRole("textbox");
    fireEvent.change(screen.getByLabelText("Billing"), { target: { value: "billed" } });
    expect(note()).not.toBeRequired();
    fireEvent.change(screen.getByLabelText("Billing"), { target: { value: "not_ready" } });
    expect(note()).toBeRequired();
    expect(screen.getByLabelText("Note (required)")).toBe(note());
    r.unmount();

    r = statusDialog(delivered("billed"), { edit: false, bill: true });
    expect(values()).toEqual(["paid", "ready_to_bill"]);
    r.unmount();

    // Paid is terminal: nothing to offer.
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
    expect(getLoadFormOptions).toHaveBeenCalledWith(ORG);
    const dialog = screen.getByRole("dialog");
    const posted = new FormData(within(dialog).getByRole("button", { name: "Assign" }).closest("form") as HTMLFormElement);
    expect(posted.get("driver_id")).toBe("d1");
    expect(posted.get("truck_id")).toBe("t1");
    expect(posted.get("trailer_id")).toBe("r1");
    expect(within(dialog).getByRole("combobox", { name: "Driver" })).toHaveValue("Marcus Hill");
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

  it("renders no cancel dialog for a delivered load", async () => {
    vi.mocked(getLoadDetail).mockResolvedValue(detail({ load: { status: "delivered" } }));
    expect(await dialogs({ loads: "edit" }, { cancel: "1" })).toBeNull();
  });
});
