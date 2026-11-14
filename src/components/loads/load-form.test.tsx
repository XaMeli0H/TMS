import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComboOption } from "@/components/ui/combobox";
import { saveLoad } from "@/lib/actions/loads";
import { errorMessage } from "@/lib/errors/messages";
import { DEN, detail, enRouteDetail, fixtureOptions, GRV, loadRow, PDX } from "@/lib/loads/form-model.fixtures";
import { estimateEmptyMiles, estimateLoadedMiles } from "@/lib/loads/miles";
import { placeOption } from "@/lib/loads/pickers";
import type { LoadDetail } from "@/lib/loads/types";
import type { FormState } from "@/lib/masterdata/form";
import { LoadForm } from "./load-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/actions/loads", () => ({ saveLoad: vi.fn() }));
vi.mock("@/lib/actions/load-pickers", async () => {
  const f = await import("@/lib/loads/form-model.fixtures");
  const p = await import("@/lib/loads/pickers");
  const places = [f.GRV, f.PDX, f.DEN].map(p.placeOption);
  const customers: ComboOption[] = [p.customerOption({ id: "C-ACME", name: "Acme Freight", mc_number: "411122" }), p.customerOption({ id: "C-TQL", name: "TQL", mc_number: null })];
  const match = (list: ComboOption[], q: string) => list.filter((o) => `${o.label} ${o.detail ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  return {
    searchLoadPlaces: vi.fn(async (q: string) => match(places, q)),
    searchLoadCustomers: vi.fn(async (q: string) => match(customers, q)),
  };
});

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

beforeEach(() => {
  posted = [];
  answers = [];
  save.mockReset();
  save.mockImplementation(async (_prev: FormState, form: FormData) => {
    const values = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)]));
    posted.push(values);
    const next = answers.shift() ?? { error: "save_failed" };
    return next.values === undefined && (next.error || next.fieldErrors) ? { ...next, values } : next;
  });
});

const o = fixtureOptions();

function renderForm(d: LoadDetail | null = null) {
  const utils = render(<LoadForm options={o} detail={d} places={[]} defaultDispatcherId="M-1" closeHref="/loads" returnTo="/loads?tab=all" />);
  const form = () => utils.container.ownerDocument.querySelector("form") as HTMLFormElement;
  return { ...utils, form };
}

const byId = (id: string) => document.getElementById(id) as HTMLInputElement;
const typeIn = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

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
  return r;
}

const TWO_STOPS = {
  returnTo: "/loads?tab=all",
  customer_id: "C-ACME",
  customer_ref: "3142728",
  load_type: "spot",
  dispatcher_member_id: "M-1",
  sales_rep_member_id: "",
  "stops.0.stop_type": "pickup",
  "stops.0.place_id": "GRV",
  "stops.0.start_local": "2026-11-16T07:00",
  "stops.0.end_local": "2026-11-16T14:00",
  "stops.0.reference": "PU-1",
  "stops.0.notes": "",
  "stops.1.stop_type": "delivery",
  "stops.1.place_id": "PDX",
  "stops.1.start_local": "2026-11-18T08:00",
  "stops.1.end_local": "",
  "stops.1.reference": "",
  "stops.1.notes": "Call ahead",
  driver_id: "D-101",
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
    fireEvent.click(screen.getByRole("button", { name: "Remove charge 1" }));
    expect(document.activeElement).toBe(byId("charges.0.kind"));
    await submit(form());
    const rest: Record<string, string> = { ...TWO_STOPS };
    for (const k of ["charges.1.kind", "charges.1.amount", "charges.1.description"]) delete rest[k];
    expect(posted[0]).toEqual({
      ...rest,
      "stops.1.stop_type": "delivery",
      "stops.1.place_id": "DEN",
      "stops.1.start_local": "2026-11-17T09:00",
      "stops.1.end_local": "",
      "stops.1.reference": "",
      "stops.1.notes": "",
      "stops.2.stop_type": "delivery",
      "stops.2.place_id": "PDX",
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
    expect(within(rows[0]).queryAllByRole("button")).toHaveLength(0);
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
    expect(byId("stops.0.start_local").value).toBe("2026-11-16T07:00");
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
    expect(document.getElementById("loaded_mi-hint")).toHaveTextContent("Estimate: straight line × 1.2");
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
    expect(screen.getByLabelText("Window start (Eastern time)")).toHaveValue("2026-11-11T08:00");
    expect(screen.getByLabelText("Window start (Pacific time)")).toHaveValue("2026-11-16T07:00");
    expect(byId("stops.1.place_id").value).toBe(placeOption(PDX).label);
    expect(screen.getByText("$6,912.50")).toBeInTheDocument();
  });
});
