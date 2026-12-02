import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import type { ComboOption } from "@/components/ui/combobox";
import { saveLoad } from "@/lib/actions/loads";
import { errorMessage } from "@/lib/errors/messages";
import { DEN, detail, enRouteDetail, fixtureOptions, GRV, loadRow, PDX } from "@/lib/loads/form-model.fixtures";
import { estimateEmptyMiles, estimateLoadedMiles } from "@/lib/loads/miles";
import { placeOption } from "@/lib/loads/pickers";
import type { LoadDetail, LoadFormOptions } from "@/lib/loads/types";
import type { FormState } from "@/lib/masterdata/form";
import { readRateConfirmation } from "@/lib/actions/rate-con";
import type { LoadDraft } from "@/lib/loads/draft";
import { LoadForm } from "./load-form";
import { dateTimeValue, setDateTime } from "@/components/ui/date-time-field.testing";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/actions/loads", () => ({ saveLoad: vi.fn() }));
vi.mock("@/lib/actions/rate-con", () => ({ readRateConfirmation: vi.fn() }));
vi.mock("@/lib/actions/load-pickers", async () => {
  const f = await import("@/lib/loads/form-model.fixtures");
  const p = await import("@/lib/loads/pickers");
  const places = [f.GRV, f.PDX, f.DEN].map(p.placeOption);
  const customers: ComboOption[] = [p.customerOption({ id: "C-ACME", name: "Acme Freight", mc_number: "411122" }), p.customerOption({ id: "C-TQL", name: "TQL", mc_number: null })];
  const match = (list: ComboOption[], q: string) => list.filter((o) => `${o.label} ${o.detail ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  // 0044: one Apple suggestion (an address in Texas, a two-zone state), resolved by placeFromSuggestion.
  const apple: ComboOption = { value: "apple:/v1/search?q=lone", label: "500 Lone Star Rd", detail: "Amarillo, TX 79101", group: "Addresses from Apple Maps" };
  const AMA = { id: "AMA", name: "500 Lone Star Rd, Amarillo, TX", city: "Amarillo", state: "TX", zip: "79101", timezone: "America/Chicago", lat: 35.2, lng: -101.8, is_banned: false };
  return {
    searchLoadPlaces: vi.fn(async (q: string) => [...match(places, q), ...(q.includes("lone") ? [apple] : [])]),
    searchLoadCustomers: vi.fn(async (q: string) => match(customers, q)),
    placeFromSuggestion: vi.fn(async () => p.placeOption(AMA)),
  };
});

// The server's route estimate (0044), faked with the straight-line functions over the fixture places
// so the expected miles stay computable here; no Apple call is ever made in a test.
vi.mock("@/lib/actions/load-route", async () => {
  const f = await import("@/lib/loads/form-model.fixtures");
  const m = await import("@/lib/loads/miles");
  const byId: Record<string, { lat: number | null; lng: number | null }> = { GRV: f.GRV, PDX: f.PDX, DEN: f.DEN };
  return {
    estimateLoadRoute: vi.fn(async ({ stops, truck_id }: { stops: { place_id: string; stop_type: string }[]; truck_id: string | null }) => {
      const ps = stops.map((s) => byId[s.place_id] ?? { lat: null, lng: null });
      const pickup = stops.findIndex((s) => s.stop_type === "pickup");
      const lastDrop = f.fixtureOptions().trucks.find((t) => t.id === truck_id)?.last_drop ?? null;
      return { loaded_mi: m.estimateLoadedMiles(ps).miles, empty_mi: pickup === -1 ? null : m.estimateEmptyMiles(lastDrop, ps[pickup]), legs: [] };
    }),
  };
});

/** Lets the estimate's pause (ESTIMATE_DEBOUNCE_MS) pass and its answer land. */
async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 650));
  });
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

const save = vi.mocked(saveLoad);
let posted: Record<string, string>[] = [];
let answers: FormState[] = [];
/** Every name posted more than once, over all submits of a test (must stay empty). */
let duplicates: string[] = [];

beforeEach(() => {
  posted = [];
  answers = [];
  duplicates = [];
  save.mockReset();
  save.mockImplementation(async (_prev: FormState, form: FormData) => {
    const entries = [...form.entries()].map(([k, v]) => [k, String(v)] as const);
    const names = entries.map(([k]) => k);
    duplicates.push(...names.filter((k, i) => names.indexOf(k) !== i));
    const values = Object.fromEntries(entries);
    posted.push(values);
    const next = answers.shift() ?? { error: "save_failed" };
    return next.values === undefined && (next.error || next.fieldErrors) ? { ...next, values } : next;
  });
});

afterEach(() => {
  // A name posted twice (a hidden input beside a control of the same name) would be read as one value by the server.
  expect(duplicates).toEqual([]);
});

const o = fixtureOptions();

function renderForm(d: LoadDetail | null = null, opts: { options?: LoadFormOptions; dispatcher?: string | null; canEditPlaces?: boolean } = {}) {
  const utils = render(
    <RoomScope roomId="R-1">
      <LoadForm options={opts.options ?? o} detail={d} places={[]} defaultDispatcherId={opts.dispatcher === undefined ? "M-1" : opts.dispatcher} closeHref="/loads" returnTo="/loads?tab=all" canEditPlaces={opts.canEditPlaces ?? false} />
    </RoomScope>,
  );
  const form = () => utils.container.ownerDocument.querySelector("form") as HTMLFormElement;
  return { ...utils, form };
}

const byId = (id: string) => document.getElementById(id) as HTMLInputElement;
const typeIn = (el: HTMLElement, value: string) =>
  /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) ? setDateTime(el, value) : fireEvent.change(el, { target: { value } });

/** Types into an async picker and clicks the option whose label matches. */
async function pickAsync(id: string, text: string, option: RegExp) {
  typeIn(byId(id), text);
  const el = await screen.findByRole("option", { name: option }, { timeout: 2000 });
  fireEvent.click(el);
}

function pickFixed(id: string, text: string, option: RegExp) {
  typeIn(byId(id), text);
  fireEvent.click(screen.getByRole("option", { name: option }));
}

/** The form's default button (what Enter in a text field clicks), clicked. */
async function submit(form: HTMLFormElement) {
  const button = form.querySelector<HTMLButtonElement>("button[type=submit], input[type=submit]")!;
  await act(async () => {
    form.requestSubmit(button);
  });
}

const loaded = (...ps: { lat: number | null; lng: number | null }[]) => String(estimateLoadedMiles(ps).miles);
const CHI = { lat: 41.8781, lng: -87.6298 };

/** A new two-stop load with a crew and two charges, typed through the form. */
async function fillTwoStops() {
  const r = renderForm();
  await pickAsync("customer_id", "acme", /Acme Freight/);
  typeIn(byId("customer_ref"), "3142728");
  await pickAsync("stops.0.place_id", "prairie", /Prairie Foods DC/);
  typeIn(byId("stops.0.start_local"), "2026-11-16T07:00");
  typeIn(byId("stops.0.end_local"), "2026-11-16T14:00");
  typeIn(byId("stops.0.reference"), "PU-1");
  await pickAsync("stops.1.place_id", "cascade", /Cascade Cold Storage/);
  typeIn(byId("stops.1.start_local"), "2026-11-18T08:00");
  typeIn(byId("stops.1.notes"), "Call ahead");
  pickFixed("driver_id", "marcus", /Marcus Hill/);
  typeIn(byId("commodity"), "Frozen food");
  typeIn(byId("weight_lb"), "42000");
  typeIn(byId("charges.0.amount"), "6,500.00");
  fireEvent.click(screen.getByRole("button", { name: "Add charge" }));
  fireEvent.change(byId("charges.1.kind"), { target: { value: "fuel_surcharge" } });
  typeIn(byId("charges.1.amount"), "412.50");
  typeIn(byId("charges.1.description"), "FSC");
  await settle();
  return r;
}

const TWO_STOPS = {
  returnTo: "/loads?tab=all",
  // The room the form was opened in (final review A-I1), posted by EntityForm.
  room_id: "R-1",
  customer_id: "C-ACME",
  customer_ref: "3142728",
  load_type: "spot",
  dispatcher_member_id: "M-1",
  sales_rep_member_id: "",
  "stops.0.stop_type": "pickup",
  "stops.0.place_id": "GRV",
  "stops.0.fcfs": "0",
  "stops.0.start_local": "2026-11-16T07:00",
  "stops.0.end_local": "2026-11-16T14:00",
  "stops.0.reference": "PU-1",
  "stops.0.notes": "",
  "stops.1.stop_type": "delivery",
  "stops.1.place_id": "PDX",
  "stops.1.fcfs": "0",
  "stops.1.start_local": "2026-11-18T08:00",
  "stops.1.end_local": "",
  "stops.1.reference": "",
  "stops.1.notes": "Call ahead",
  driver_id: "D-101",
  co_driver_id: "",
  truck_id: "T1031",
  trailer_id: "R27721",
  equipment_touched: "",
  commodity: "Frozen food",
  weight_lb: "42000",
  loaded_mi: loaded(GRV, PDX),
  empty_mi: String(estimateEmptyMiles(CHI, GRV)),
  loaded_mi_touched: "",
  empty_mi_touched: "",
  "charges.0.kind": "linehaul",
  "charges.0.amount": "6,500.00",
  "charges.0.description": "",
  "charges.1.kind": "fuel_surcharge",
  "charges.1.amount": "412.50",
  "charges.1.description": "FSC",
  notes: "",
};

describe("LoadForm posts", () => {
  it("a new two-stop load: every name and value", async () => {
    const { form } = await fillTwoStops();
    expect(screen.getByText("$6,912.50")).toBeInTheDocument();
    expect(screen.getByLabelText("Window start (Pacific time)")).toBe(byId("stops.1.start_local"));
    await submit(form());
    expect(posted).toEqual([TWO_STOPS]);
  });

  it("the same after adding a delivery, moving it up and removing a charge", async () => {
    const { form } = await fillTwoStops();
    fireEvent.click(screen.getByRole("button", { name: "Add delivery" }));
    expect(document.activeElement).toBe(byId("stops.2.stop_type"));
    await pickAsync("stops.2.place_id", "high plains", /High Plains Market/);
    typeIn(byId("stops.2.start_local"), "2026-11-17T09:00");
    fireEvent.click(screen.getByRole("button", { name: "Move stop 3 up" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Move stop 2 up" }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Remove charge 1" }));
    expect(document.activeElement).toBe(byId("charges.0.kind"));
    await submit(form());
    const rest: Record<string, string> = { ...TWO_STOPS };
    for (const k of ["charges.1.kind", "charges.1.amount", "charges.1.description"]) delete rest[k];
    expect(posted[0]).toEqual({
      ...rest,
      "stops.1.stop_type": "delivery",
      "stops.1.place_id": "DEN",
      "stops.1.fcfs": "0",
      "stops.1.start_local": "2026-11-17T09:00",
      "stops.1.end_local": "",
      "stops.1.reference": "",
      "stops.1.notes": "",
      "stops.2.stop_type": "delivery",
      "stops.2.place_id": "PDX",
      "stops.2.fcfs": "0",
      "stops.2.start_local": "2026-11-18T08:00",
      "stops.2.end_local": "",
      "stops.2.reference": "",
      "stops.2.notes": "Call ahead",
      loaded_mi: loaded(GRV, DEN, PDX),
      "charges.0.kind": "fuel_surcharge",
      "charges.0.amount": "412.50",
      "charges.0.description": "FSC",
    });
  });

  it("a locked row posts its id, type and place through hidden inputs and offers no row buttons", async () => {
    const { form } = renderForm(enRouteDetail);
    expect(screen.getByRole("dialog", { hidden: true })).toHaveTextContent("Edit 2611-00184");
    const rows = screen.getAllByRole("group");
    expect(within(rows[0]).getByText("Reached")).toBeInTheDocument();
    expect(byId("stops.0.stop_type")).toBeNull();
    expect(byId("stops.0.place_id")).toBeNull();
    expect(byId("stops.1.stop_type")).toBeNull();
    expect(byId("stops.1.place_id")).not.toBeNull(); // the current stop's place may change
    expect(within(rows[0]).queryAllByRole("button", { name: /Move|Remove/ })).toHaveLength(0);
    expect(within(rows[1]).queryAllByRole("button", { name: /Move|Remove/ })).toHaveLength(0);
    expect(within(rows[2]).getByRole("button", { name: "Move stop 3 up" })).toBeDisabled();
    await submit(form());
    expect(posted[0]).toMatchObject({
      id: "L-1",
      updated_at: enRouteDetail.load.updated_at,
      "stops.0.id": "S-1",
      "stops.0.stop_type": "pickup",
      "stops.0.place_id": "GRV",
      "stops.0.start_local": "2026-11-11T08:00",
      "stops.1.id": "S-2",
      "stops.1.stop_type": "delivery",
      "stops.1.place_id": "DEN",
      "stops.1.start_local": "2026-11-13T08:00",
      "stops.2.id": "S-3",
      "stops.2.stop_type": "delivery",
      "stops.2.place_id": "PDX",
      "charges.0.id": "CH-1",
      "charges.0.amount": "6,500.00",
      driver_id: "D-101",
      truck_id: "T1031",
    });
  });

  it("a delivered load offers no Add buttons; 20 stops disable them with a line saying why", () => {
    const delivered = { ...enRouteDetail, load: loadRow({ ...enRouteDetail.load, status: "delivered" }), stops: enRouteDetail.stops.map((s) => ({ ...s, arrived_at: "2026-11-11T18:42:00Z", departed_at: "2026-11-11T20:10:00Z" })) };
    const { unmount } = renderForm(delivered);
    expect(screen.queryByRole("button", { name: "Add pickup" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add delivery" })).toBeNull();
    unmount();
    renderForm();
    for (let i = 0; i < 18; i++) fireEvent.click(screen.getByRole("button", { name: "Add delivery" }));
    expect(screen.getByRole("button", { name: "Add pickup" })).toBeDisabled();
    expect(screen.getByText("A load can have up to 20 stops.")).toBeInTheDocument();
  });
});

describe("LoadForm crew defaults", () => {
  /** T1031 driven as a team: Marcus Hill in the primary seat, Dana Ortiz as co-driver. */
  const team: LoadFormOptions = { ...o, trucks: o.trucks.map((t) => (t.id === "T1031" ? { ...t, primary_driver_id: "D-101", co_driver_id: "D-102" } : t)) };

  it("picking a driver fills the empty dispatcher with the driver's dispatcher", () => {
    renderForm(null, { dispatcher: null });
    expect(byId("dispatcher_member_id").value).toBe("");
    pickFixed("driver_id", "marcus", /Marcus Hill/);
    expect(byId("dispatcher_member_id").value).toBe("Lee Park");
  });

  it("picking a driver keeps a dispatcher already chosen", () => {
    renderForm();
    pickFixed("driver_id", "marcus", /Marcus Hill/);
    expect(byId("dispatcher_member_id").value).toBe("Dana Kowal");
  });

  it("picking a team truck's driver fills the co-driver from the truck", () => {
    const { form } = renderForm(null, { options: team });
    pickFixed("driver_id", "marcus", /Marcus Hill/);
    expect(byId("co_driver_id").value).toBe("Dana Ortiz");
    expect(new FormData(form()).get("co_driver_id")).toBe("D-102");
  });

  it("picking a truck by hand fills an empty driver and co-driver", () => {
    const { form } = renderForm(null, { options: team });
    pickFixed("truck_id", "1031", /1031/);
    expect(byId("driver_id").value).toBe("Marcus Hill");
    expect(byId("co_driver_id").value).toBe("Dana Ortiz");
    expect(new FormData(form()).get("co_driver_id")).toBe("D-102");
  });

  it("the co-driver cannot be the driver: choosing the co-driver as driver clears the co-driver", () => {
    const { form } = renderForm(null, { options: team });
    pickFixed("driver_id", "marcus", /Marcus Hill/);
    pickFixed("driver_id", "dana", /Dana Ortiz/);
    expect(new FormData(form()).get("co_driver_id")).toBe("");
  });

  it("an edit posts the load's stored co-driver", () => {
    const d = { ...enRouteDetail, load: { ...enRouteDetail.load, co_driver_id: "D-102", co_driver_name: "Dana Ortiz" } };
    const { form } = renderForm(d);
    expect(new FormData(form()).get("co_driver_id")).toBe("D-102");
  });
});

describe("LoadForm after a failed save", () => {
  it("keeps every typed and picked value through the remount and posts the same data again", async () => {
    const { form } = await fillTwoStops();
    fireEvent.click(screen.getByRole("button", { name: "Add delivery" }));
    await pickAsync("stops.2.place_id", "high plains", /High Plains Market/);
    fireEvent.click(screen.getByRole("button", { name: "Move stop 3 up" }));
    typeIn(byId("loaded_mi"), "2100");
    answers = [{ fieldErrors: { "stops.1.start_local": "required" } }, { fieldErrors: { "stops.1.start_local": "required" } }, { fieldErrors: { "stops.1.start_local": "required" } }];
    await submit(form());
    expect(screen.getByText("Required.")).toBeInTheDocument();
    expect(byId("customer_id").value).toBe("Acme Freight");
    expect(byId("stops.0.place_id").value).toBe("Prairie Foods DC");
    expect(byId("stops.1.place_id").value).toBe("High Plains Market");
    expect(byId("stops.2.place_id").value).toBe("Cascade Cold Storage");
    expect(byId("stops.2.notes").value).toBe("Call ahead");
    expect(dateTimeValue(byId("stops.0.start_local"))).toBe("2026-11-16T07:00");
    expect(byId("charges.1.kind").value).toBe("fuel_surcharge");
    expect(byId("loaded_mi").value).toBe("2100");
    expect(byId("driver_id").value).toBe("Marcus Hill");
    // The second submit posts the same data (a remount); the third has nothing new to remount with.
    await submit(form());
    await submit(form());
    expect(posted).toHaveLength(3);
    expect(posted[1]).toEqual(posted[0]);
    expect(posted[2]).toEqual(posted[0]);
    expect(posted[0]).toMatchObject({ "stops.1.place_id": "DEN", loaded_mi: "2100", loaded_mi_touched: "1", customer_id: "C-ACME" });
  });

  it("an emptied miles field returns to the estimate when focus leaves", async () => {
    await fillTwoStops();
    typeIn(byId("loaded_mi"), "2100");
    typeIn(byId("loaded_mi"), "");
    expect(byId("loaded_mi").value).toBe("");
    fireEvent.blur(byId("loaded_mi"));
    expect(byId("loaded_mi").value).toBe(loaded(GRV, PDX));
    expect(document.getElementById("loaded_mi-hint")).toHaveTextContent("Estimate from the route");
  });

  it("shows row errors on their fields, list errors above the editor, and the rest as the form's error", async () => {
    const { form } = renderForm();
    answers = [
      {
        fieldErrors: {
          customer_id: "required",
          stops: "pickup_required",
          "stops.0.place_id": "required",
          "stops.1.end_local": "window_end_before_start",
          "stops.1.stop_type": "last_stop_delivery",
          "stops.1.id": "invalid",
          "charges.0.amount": "invalid_money",
          driver_id: "driver_inactive",
        },
      },
    ];
    await submit(form());
    const err = (id: string) => document.getElementById(`${id}-error`)?.textContent;
    expect(err("customer_id")).toBe("Required.");
    expect(err("stops.0.place_id")).toBe("Required.");
    expect(err("stops.1.end_local")).toBe("The window ends before it starts.");
    expect(err("stops.1.stop_type")).toBe("The last stop must be a delivery.");
    expect(err("charges.0.amount")).toBe("Enter a dollar amount such as 1,250.00.");
    expect(err("driver_id")).toBe("This driver is terminated or archived.");
    const listError = screen.getByText("Add at least one pickup.");
    expect(listError.compareDocumentPosition(screen.getAllByRole("group")[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(`Stop 2: ${errorMessage("invalid")}`)).toBeInTheDocument();
    expect(screen.getByLabelText("Window start (choose a place first)", { selector: "#stops\\.0\\.start_local" })).toBeInTheDocument();
  });

  it("audit_failed after a create turns the next Save into an edit of the saved load", async () => {
    const { form } = await fillTwoStops();
    answers = [{ error: "audit_failed", saved: { id: "L-NEW", updatedAt: "2026-11-14T10:00:00.5+00:00" } }, {}];
    await submit(form());
    expect(screen.getByText("The change was saved but not recorded in the history. Tell your admin.")).toBeInTheDocument();
    await submit(form());
    expect(posted[0].id).toBeUndefined();
    expect(posted[1]).toMatchObject({ id: "L-NEW", updated_at: "2026-11-14T10:00:00.5+00:00", customer_id: "C-ACME", "stops.1.place_id": "PDX" });
  });

  it("stale_record says to reload and keeps the input", async () => {
    const { form } = renderForm(detail);
    typeIn(byId("stops.0.reference"), "PU-99");
    answers = [{ error: "stale_record" }];
    await submit(form());
    expect(screen.getByText("Someone else changed this record. Reload it and try again.")).toBeInTheDocument();
    expect(byId("stops.0.reference").value).toBe("PU-99");
  });
});

describe("LoadForm buttons", () => {
  it("Save is the form's only submit button; no row button submits", async () => {
    const { form } = await fillTwoStops();
    const submits = form().querySelectorAll("button[type=submit], input[type=submit], button:not([type])");
    expect([...submits].map((b) => b.textContent)).toEqual(["Save"]);
    for (const name of ["Add pickup", "Add delivery", "Add charge", "Move stop 1 down", "Remove stop 3", "Remove charge 3"]) {
      const b = screen.queryByRole("button", { name });
      if (b) fireEvent.click(b);
    }
    expect(save).not.toHaveBeenCalled();
  });

  it("after removing the last stop row focus goes to the row before it", () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Add pickup" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove stop 3" }));
    expect(document.activeElement).toBe(byId("stops.1.stop_type"));
    fireEvent.click(screen.getByRole("button", { name: "Remove stop 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove stop 1" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add pickup" }));
  });

  it("an edit shows each window in its place's zone and the current customer", () => {
    renderForm(detail);
    expect(byId("customer_id").value).toBe("TQL");
    expect(dateTimeValue(screen.getByLabelText("Window start (Eastern time)"))).toBe("2026-11-11T08:00");
    expect(dateTimeValue(screen.getByLabelText("Window start (Pacific time)"))).toBe("2026-11-16T07:00");
    expect(byId("stops.1.place_id").value).toBe(placeOption(PDX).label);
    expect(screen.getByText("$6,912.50")).toBeInTheDocument();
  });

  it("a stop switched to FCFS posts the flag and names its times Opens and Closes (group 3, point 5)", () => {
    renderForm(detail);
    const second = within(screen.getByRole("radiogroup", { name: "Stop 2 timing" }));
    expect((second.getByRole("radio", { name: "Appointment" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(second.getByRole("radio", { name: "FCFS" }));
    expect(screen.getByLabelText("Opens (Pacific time)")).toBeInTheDocument();
    expect(screen.getByLabelText("Closes, optional (Pacific time)")).toBeInTheDocument();
    expect(screen.getByLabelText("Window start (Eastern time)")).toBeInTheDocument();
    const form = byId("stops.1.start_local").closest("form") as HTMLFormElement;
    const fd = new FormData(form);
    expect(fd.get("stops.1.fcfs")).toBe("1");
    expect(fd.get("stops.0.fcfs")).toBe("0");
  });
});

/** The values one stop row shows: type (select or fixed text), place, window, reference, notes. */
function rowShows(i: number) {
  const type = byId(`stops.${i}.stop_type`);
  return [type ? type.value : null, byId(`stops.${i}.place_id`).value, dateTimeValue(byId(`stops.${i}.start_local`)), dateTimeValue(byId(`stops.${i}.end_local`)), byId(`stops.${i}.reference`).value, byId(`stops.${i}.notes`).value];
}
const rowPosted = (p: Record<string, string>, i: number) => ["stop_type", "place_id", "start_local", "end_local", "reference", "notes"].map((f) => p[`stops.${i}.${f}`]);

describe("fix round 1", () => {
  /** Three rows that differ in every part: Groveport pickup, Portland delivery, a Denver pickup added last. */
  async function threeDistinctRows() {
    const r = renderForm();
    await pickAsync("customer_id", "acme", /Acme Freight/);
    const fill = async (i: number, q: string, option: RegExp, start: string, end: string, ref: string, notes: string) => {
      await pickAsync(`stops.${i}.place_id`, q, option);
      typeIn(byId(`stops.${i}.start_local`), start);
      typeIn(byId(`stops.${i}.end_local`), end);
      typeIn(byId(`stops.${i}.reference`), ref);
      typeIn(byId(`stops.${i}.notes`), notes);
    };
    await fill(0, "prairie", /Prairie Foods DC/, "2026-11-16T07:00", "2026-11-16T09:00", "REF-A", "Notes A");
    await fill(1, "cascade", /Cascade Cold Storage/, "2026-11-18T08:00", "2026-11-18T10:00", "REF-B", "Notes B");
    fireEvent.click(screen.getByRole("button", { name: "Add pickup" }));
    await fill(2, "high plains", /High Plains Market/, "2026-11-17T06:00", "2026-11-17T11:00", "REF-C", "Notes C");
    return r;
  }
  const A = ["pickup", "Prairie Foods DC", "2026-11-16T07:00", "2026-11-16T09:00", "REF-A", "Notes A"];
  const B = ["delivery", "Cascade Cold Storage", "2026-11-18T08:00", "2026-11-18T10:00", "REF-B", "Notes B"];
  const C = ["pickup", "High Plains Market", "2026-11-17T06:00", "2026-11-17T11:00", "REF-C", "Notes C"];
  const posted4 = (row: string[]) => [row[0], { "Prairie Foods DC": "GRV", "Cascade Cold Storage": "PDX", "High Plains Market": "DEN" }[row[1]]!, ...row.slice(2)];

  it("ruling 4: every part of a row stays with it after a move and after a remove, shown and posted", async () => {
    const { form } = await threeDistinctRows();
    fireEvent.click(screen.getByRole("button", { name: "Move stop 3 up" }));
    expect([rowShows(0), rowShows(1), rowShows(2)]).toEqual([A, C, B]);
    await submit(form());
    expect([0, 1, 2].map((i) => rowPosted(posted[0], i))).toEqual([A, C, B].map(posted4));
    fireEvent.click(screen.getByRole("button", { name: "Remove stop 1" }));
    expect([rowShows(0), rowShows(1)]).toEqual([C, B]);
    await submit(form());
    expect([0, 1].map((i) => rowPosted(posted[1], i))).toEqual([C, B].map(posted4));
    expect(posted[1]["stops.2.stop_type"]).toBeUndefined();
  });

  it("ruling 1: row errors follow their row through a move and go with it on a remove; no stray line", async () => {
    const { form } = await threeDistinctRows();
    typeIn(byId("charges.0.amount"), "100");
    fireEvent.click(screen.getByRole("button", { name: "Add charge" }));
    typeIn(byId("charges.1.amount"), "2x");
    answers = [{ fieldErrors: { "stops.1.start_local": "required", "stops.2.place_id": "invalid_choice", "stops.1.id": "invalid", "charges.1.amount": "invalid_money" } }];
    await submit(form());
    const err = (id: string) => document.getElementById(`${id}-error`)?.textContent ?? null;
    expect(err("stops.1.start_local")).toBe("Required.");
    expect(err("stops.2.place_id")).toBe("Choose one of the listed options.");
    expect(screen.getByText(`Stop 2: ${errorMessage("invalid")}`)).toBeInTheDocument();
    // Portland (row 2) moves down below Denver: its error goes with it, Denver's with Denver.
    fireEvent.click(screen.getByRole("button", { name: "Move stop 2 down" }));
    expect(rowShows(2)[1]).toBe("Cascade Cold Storage");
    expect(err("stops.2.start_local")).toBe("Required.");
    expect(err("stops.1.start_local")).toBeNull();
    expect(err("stops.1.place_id")).toBe("Choose one of the listed options.");
    expect(err("stops.2.place_id")).toBeNull();
    expect(screen.getByText(`Stop 3: ${errorMessage("invalid")}`)).toBeInTheDocument();
    // Removing Denver drops its error; nothing reappears at the top of the form.
    fireEvent.click(screen.getByRole("button", { name: "Remove stop 2" }));
    expect(err("stops.0.place_id")).toBeNull();
    expect(err("stops.1.place_id")).toBeNull();
    expect(err("stops.1.start_local")).toBe("Required.");
    // Charges: removing the first charge keeps the error under its own row; removing that row drops it.
    fireEvent.click(screen.getByRole("button", { name: "Remove charge 1" }));
    expect(err("charges.0.amount")).toBe("Enter a dollar amount such as 1,250.00.");
    fireEvent.click(screen.getByRole("button", { name: "Remove charge 1" }));
    expect(screen.queryByText("Enter a dollar amount such as 1,250.00.")).toBeNull();
    expect(screen.queryByText(/^Charge \d+: /)).toBeNull();
    // Removing Portland drops the window error and the leftover of its id.
    fireEvent.click(screen.getByRole("button", { name: "Remove stop 2" }));
    expect(screen.queryByText("Required.")).toBeNull();
    expect(screen.queryByText(/^Stop \d+: /)).toBeNull();
  });

  it("ruling 2: an edit with stored empty miles posts them empty; nothing is filled in on open", async () => {
    const d = { ...detail, load: loadRow({ truck_id: "T1031", driver_id: "D-101", empty_mi: null, empty_mi_estimated: false, loaded_mi: null, loaded_mi_estimated: false }) };
    const { form } = renderForm(d);
    expect(byId("empty_mi").value).toBe("");
    expect(byId("loaded_mi").value).toBe("");
    await submit(form());
    expect(posted[0]).toMatchObject({ empty_mi: "", loaded_mi: "", empty_mi_touched: "", loaded_mi_touched: "" });
  });

  it("ruling 2: an edit estimates once a stop's place changes", async () => {
    const d = { ...detail, load: loadRow({ truck_id: "T1031", driver_id: "D-101", empty_mi: null, empty_mi_estimated: false }) };
    renderForm(d);
    await pickAsync("stops.0.place_id", "high plains", /High Plains Market/);
    expect(document.getElementById("empty_mi-hint")).toHaveTextContent("Calculating…");
    await settle();
    expect(byId("empty_mi").value).toBe(String(estimateEmptyMiles(CHI, DEN)));
  });

  it("ruling 3: Enter inside an emptied miles field posts the estimate", async () => {
    const { form } = await fillTwoStops();
    typeIn(byId("loaded_mi"), "2100");
    typeIn(byId("loaded_mi"), "");
    expect(byId("loaded_mi").value).toBe("");
    await submit(form()); // what Enter in the field does: no blur
    expect(posted[0]).toMatchObject({ loaded_mi: loaded(GRV, PDX), loaded_mi_touched: "" });
  });

  it("ruling 3: an emptied field without an estimate posts empty", async () => {
    const { form } = await fillTwoStops();
    pickFixed("truck_id", "1032", /1032/);
    await settle();
    typeIn(byId("empty_mi"), "40");
    typeIn(byId("empty_mi"), "");
    await submit(form());
    expect(posted[0]).toMatchObject({ empty_mi: "", empty_mi_touched: "" });
  });

  it("minor: after audit_failed on a create the title says the saved load is being edited", async () => {
    const { form } = await fillTwoStops();
    answers = [{ error: "audit_failed", saved: { id: "L-NEW", updatedAt: "2026-11-14T10:00:00.5+00:00" } }];
    await submit(form());
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Edit the saved load");
  });

  it("minor: a fixed row's type, place and error are real text for assistive technology", () => {
    renderForm(enRouteDetail);
    const reached = screen.getAllByRole("group")[0];
    expect(within(reached).getByText("Reached")).toBeInTheDocument();
    expect(reached.querySelector("span[aria-describedby]")).toBeNull();
    expect([...reached.querySelectorAll("p")].map((x) => x.textContent)).toEqual(expect.arrayContaining(["Pickup", expect.stringContaining("Prairie Foods DC")]));
    expect(document.querySelector("span[aria-label]")).toBeNull();
    expect(screen.getByText("Reads as", { exact: false })).toHaveClass("sr-only");
  });
});

// Polish A, item 6: EntityForm moves focus to the first field with an error (DOM order)
// after a refused save; the load form's rows and pickers take part without opting out.
describe("LoadForm focus after a refused save", () => {
  it("a row field before a later one: the first error in DOM order", async () => {
    const { form } = renderForm();
    answers = [{ fieldErrors: { "charges.0.amount": "invalid_money", weight_lb: "invalid", "stops.1.end_local": "window_end_before_start" } }];
    await submit(form());
    expect(document.activeElement).toBe(byId("stops.1.end_local"));
  });

  it("the customer picker when it comes first", async () => {
    const { form } = renderForm();
    answers = [{ fieldErrors: { weight_lb: "invalid", "stops.0.place_id": "required", customer_id: "required" } }];
    await submit(form());
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Customer" }));
  });

  it("a row picker (a stop's place)", async () => {
    const { form } = renderForm();
    answers = [{ fieldErrors: { "charges.0.amount": "invalid_money", "stops.0.place_id": "required" } }];
    await submit(form());
    expect(document.activeElement).toBe(byId("stops.0.place_id"));
  });

  it("a plain text input (weight)", async () => {
    const { form } = renderForm();
    answers = [{ fieldErrors: { weight_lb: "invalid" } }];
    await submit(form());
    expect(document.activeElement).toBe(byId("weight_lb"));
  });

  it("only errors without a field: the alert that lists them", async () => {
    const { form } = renderForm();
    answers = [{ fieldErrors: { "stops.1.id": "invalid" } }];
    await submit(form());
    expect(document.activeElement).toBe(screen.getByText(`Stop 2: ${errorMessage("invalid")}`).closest("[role=alert]"));
  });

  it("a stop added after a refused save takes focus as before (the editor's own focus is not fought)", async () => {
    const { form } = renderForm();
    answers = [{ fieldErrors: { weight_lb: "invalid" } }];
    await submit(form());
    expect(document.activeElement).toBe(byId("weight_lb"));
    fireEvent.click(screen.getByRole("button", { name: "Add delivery" }));
    expect(document.activeElement?.id).toMatch(/^stops\.\d\./);
  });
});

// ── Fix wave W2, item 4: the first load in an empty room ──
describe("LoadForm in an empty room", () => {
  it("the customer and place pickers say what to do, with links and the note that entries are not kept", async () => {
    const { pickerEmpties } = await import("@/lib/loads/pickers");
    const empties = pickerEmpties({ hasCustomers: false, hasPlaces: false, canCreate: { customers: true, places: true, drivers: true, trucks: true, trailers: true } });
    render(<LoadForm options={o} detail={null} places={[]} empties={empties} defaultDispatcherId="M-1" closeHref="/loads" returnTo="/loads" />);
    fireEvent.click(screen.getByRole("combobox", { name: "Customer" }));
    expect(screen.getAllByTestId("combobox-popup").find((p) => !p.hidden)).toHaveTextContent("No customers yet. Add one under Customers. Your entries here are not kept.");
    const place = screen.getAllByRole("combobox", { name: "Place" })[0];
    fireEvent.click(place);
    const open = document.getElementById(place.getAttribute("aria-controls")!)!.parentElement!;
    expect(open).toHaveTextContent("No places yet. Add one under Places.");
    expect(within(open).getByText("Places").closest("a")).toHaveAttribute("href", "/places?new=1");
  });
});

describe("fix wave E: the load form's dialog", () => {
  const esc = () => fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));

  it("E-4: a new load opens with focus in the customer picker", () => {
    renderForm();
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Customer" }));
  });

  it("E-4: an edit opens with focus in the customer picker too", () => {
    renderForm({ ...detail, load: loadRow({}) });
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Customer" }));
  });

  it("E-1: Esc on a half-filled new load asks Discard this load?", async () => {
    renderForm();
    await pickAsync("customer_id", "acme", /Acme Freight/);
    esc();
    expect(screen.getByRole("alertdialog", { name: "Discard this load?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep editing" })).toHaveFocus();
  });

  it("E-1: a changed edit asks Discard your changes? (also from Cancel)", () => {
    renderForm({ ...detail, load: loadRow({}) });
    typeIn(byId("commodity"), "Steel coils");
    expect(fireEvent.click(screen.getByRole("link", { name: "Cancel" }))).toBe(false);
    expect(screen.getByRole("alertdialog", { name: "Discard your changes?" })).toBeInTheDocument();
  });

  it("E-1: nothing is asked while nothing was changed, also after a refused save of the untouched form", async () => {
    const { form } = renderForm();
    esc();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    answers = [{ fieldErrors: { customer_id: "required" } }];
    await submit(form());
    esc();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("E-6: a number field says what it expects", async () => {
    const { form } = renderForm();
    answers = [{ fieldErrors: { weight_lb: "invalid", loaded_mi: "out_of_range", empty_mi: "invalid" } }];
    await submit(form());
    expect(screen.getAllByText("Enter a number.")).toHaveLength(2);
    expect(screen.getByText("Enter a value from 0 to 10,000.")).toBeInTheDocument();
  });

  it("fix round 1, ruling 2: a fraction typed into the weight asks for a whole number", async () => {
    const { form } = renderForm();
    typeIn(byId("weight_lb"), "12.5");
    answers = [{ fieldErrors: { weight_lb: "invalid" } }];
    await submit(form());
    expect(screen.getByText("Enter a whole number.")).toBeInTheDocument();
    expect(screen.queryByText("Enter a number.")).toBeNull();
  });

  it("OPS-3: the total leaves out an amount the server refuses, which is marked once the field is left", () => {
    renderForm();
    typeIn(byId("charges.0.amount"), "1 000");
    expect(screen.getByText(/^Total/)).toHaveTextContent("Total $0.00");
    // Not yet: the user is still typing.
    expect(screen.queryByText(errorMessage("invalid_money"))).toBeNull();
    fireEvent.blur(byId("charges.0.amount"));
    expect(screen.getByText(errorMessage("invalid_money"))).toBeInTheDocument();
    typeIn(byId("charges.0.amount"), "10,000,000.01");
    expect(screen.getByText(errorMessage("out_of_range"))).toBeInTheDocument();
    expect(screen.getByText(/^Total/)).toHaveTextContent("Total $0.00");
    typeIn(byId("charges.0.amount"), "1,000");
    expect(screen.queryByText(errorMessage("out_of_range"))).toBeNull();
    expect(screen.getByText(/^Total/)).toHaveTextContent("Total $1,000.00");
  });
});

describe("LoadForm route estimate (0044)", () => {
  it("only the latest answer counts, and a failed estimate says so", async () => {
    const { estimateLoadRoute } = await import("@/lib/actions/load-route");
    const est = vi.mocked(estimateLoadRoute);
    await fillTwoStops();
    const calls = est.mock.calls.length;
    // Two quick route changes inside the pause ask once.
    pickFixed("truck_id", "1032", /1032/);
    pickFixed("truck_id", "1031", /1031/);
    await settle();
    expect(est.mock.calls.length).toBe(calls + 1);
    est.mockRejectedValueOnce(new Error("estimate_failed"));
    pickFixed("truck_id", "1032", /1032/);
    await settle();
    expect(document.getElementById("empty_mi-hint")).toHaveTextContent("Could not estimate miles");
    expect(byId("loaded_mi").value).toBe(loaded(GRV, PDX));
  });
});

describe("LoadForm, Show route (0044)", () => {
  it("draws the route of the stops on request, and hides it when the stops change", async () => {
    await fillTwoStops();
    await settle();
    expect(screen.queryByTestId("route-map")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Show route" }));
    });
    expect(screen.getByTestId("route-map")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "1 P: Prairie Foods DC" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2 D: Cascade Cold Storage" })).toBeInTheDocument();
    pickFixed("truck_id", "1032", /1032/);
    expect(screen.queryByTestId("route-map")).toBeNull();
    expect(screen.getByRole("button", { name: "Show route" })).toBeInTheDocument();
  });
});

describe("LoadForm, a place from an Apple suggestion (0044)", () => {
  it("adds the address as the stop's place, then offers to change a two-zone state's zone", async () => {
    const { placeFromSuggestion } = await import("@/lib/actions/load-pickers");
    renderForm(null, { canEditPlaces: true });
    await pickAsync("stops.0.place_id", "lone", /500 Lone Star Rd/);
    expect(placeFromSuggestion).toHaveBeenCalledWith("/v1/search?q=lone", "R-1");
    expect(await screen.findByDisplayValue("500 Lone Star Rd, Amarillo, TX")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Change" })).toHaveAttribute("href", "/places?edit=AMA");
    // Opened beside the form: following it in place would drop the unsaved load (final review 8).
    expect(screen.getByRole("link", { name: "Change" })).toHaveAttribute("target", "_blank");
  });

  it("without places rights the zone note has no link; a failure keeps the old place and says so", async () => {
    const { placeFromSuggestion } = await import("@/lib/actions/load-pickers");
    renderForm();
    await pickAsync("stops.0.place_id", "prairie", /Prairie Foods DC/);
    vi.mocked(placeFromSuggestion).mockRejectedValueOnce(new Error("address_not_found"));
    await pickAsync("stops.0.place_id", "lone", /500 Lone Star Rd/);
    expect(await screen.findByText("Could not add this address")).toBeInTheDocument();
    expect(byId("stops.0.place_id")).toHaveValue("Prairie Foods DC");
    vi.mocked(placeFromSuggestion).mockClear();
    await pickAsync("stops.0.place_id", "lone", /500 Lone Star Rd/);
    expect(await screen.findByDisplayValue("500 Lone Star Rd, Amarillo, TX")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Change" })).toBeNull();
    expect(screen.getByText(/Central time; part of TX uses another zone/)).toBeInTheDocument();
  });
});

describe("fill from a rate confirmation (Task 8)", () => {
  const read = vi.mocked(readRateConfirmation);
  const RC_DRAFT: LoadDraft = {
    customer: { id: "C-ACME", name: "Acme Freight" },
    values: { customer_ref: "RC-77", commodity: "Paper rolls" },
    charges: [{ kind: "linehaul", amount: "2,500.00", description: "" }],
    stops: [
      { stop_type: "pickup", place: GRV, fcfs: false, start_local: "2026-12-07T08:00", end_local: "", reference: "PU-1", notes: "", address_query: "" },
      { stop_type: "delivery", place: null, fcfs: false, start_local: "", end_local: "", reference: "", notes: "", address_query: "12 Main St, Joliet, IL 60431" },
    ],
    source: { kind: "rate_con", fileName: "rc-1234.pdf", problems: ["Weight not read", "Place of stop 2 not found. Pick it from the address search"] },
  };
  const pdf = () => new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], "rc-1234.pdf", { type: "application/pdf" });
  const renderRc = (d: LoadDetail | null = null, rateCon = true) =>
    render(
      <RoomScope roomId="R-1">
        <LoadForm options={o} detail={d} places={[]} defaultDispatcherId="M-1" closeHref="/loads" returnTo="/loads?tab=all" rateCon={rateCon} />
      </RoomScope>,
    );
  const fileInput = () => document.querySelector<HTMLInputElement>('input[type="file"][data-rate-con-file]')!;
  async function choose(file: File) {
    await act(async () => {
      fireEvent.change(fileInput(), { target: { files: [file] } });
    });
  }

  beforeEach(() => read.mockReset());

  it("is offered on a new load with the key set, not on an edit or without the key", () => {
    renderRc();
    expect(screen.getByRole("button", { name: "Fill from rate confirmation" })).toBeInTheDocument();
    expect(fileInput().name).toBe("");
    cleanup();
    renderRc(null, false);
    expect(screen.queryByRole("button", { name: "Fill from rate confirmation" })).toBeNull();
    cleanup();
    renderRc(detail);
    expect(screen.queryByRole("button", { name: "Fill from rate confirmation" })).toBeNull();
  });

  it("fills the form from the draft, lists what was not read and posts the file with the save", async () => {
    read.mockResolvedValue({ draft: RC_DRAFT });
    renderRc();
    await choose(pdf());
    const sent = read.mock.calls[0][0];
    expect((sent.get("file") as File).name).toBe("rc-1234.pdf");
    expect(sent.get("room_id")).toBe("R-1");
    expect(screen.getByText("Filled from rc-1234.pdf. Check every field before saving")).toBeInTheDocument();
    expect(screen.getByText("Weight not read")).toBeInTheDocument();
    expect(screen.getByText("Place of stop 2 not found. Pick it from the address search")).toBeInTheDocument();
    expect(byId("customer_id").value).toBe("Acme Freight");
    expect(byId("customer_ref").value).toBe("RC-77");
    expect(byId("stops.1.place_id").value).toBe("12 Main St, Joliet, IL 60431");
    await pickAsync("stops.1.place_id", "Portland", /Cascade/);
    await submit(document.querySelector("form") as HTMLFormElement);
    const form = save.mock.calls[0][1];
    expect((form.get("rate_con_file") as File).name).toBe("rc-1234.pdf");
  });

  it("an error shows on the form and keeps what was typed", async () => {
    read.mockResolvedValue({ error: "rate_con_limit" });
    renderRc();
    typeIn(byId("commodity"), "Steel coils");
    await choose(pdf());
    expect(screen.getByText(errorMessage("rate_con_limit"))).toBeInTheDocument();
    expect(byId("commodity").value).toBe("Steel coils");
    expect(screen.getByRole("button", { name: "Fill from rate confirmation" })).not.toBeDisabled();
  });

  it("a file refused by the server shows its message", async () => {
    read.mockResolvedValue({ fieldErrors: { file: "rate_con_too_large" } });
    renderRc();
    await choose(pdf());
    expect(screen.getByText(errorMessage("rate_con_too_large"))).toBeInTheDocument();
  });
});
