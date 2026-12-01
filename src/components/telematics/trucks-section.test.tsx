// Fix round 1: the Trucks section never replaces the page (ruling 8) and,
// while the provider asks us to wait, says until when, in the room's zone,
// with a held list still shown (ruling 1).
import { cleanup, render, screen } from "@testing-library/react";

const getMatchSummary = vi.fn();
vi.mock("@/lib/telematics/queries", () => ({ getMatchSummary: (...a: unknown[]) => getMatchSummary(...a) }));
vi.mock("./vehicle-id-form", () => ({ VehicleIdForm: () => null }));
const addTrucksFromProvider = vi.fn();
vi.mock("@/lib/actions/telematics", () => ({ addTrucksFromProvider: (...a: unknown[]) => addTrucksFromProvider(...a) }));

import { AddedTrucksNotice } from "./fleet-import";
import { TrucksSection } from "./trucks-section";

const ROOM = "11111111-1111-4111-8111-111111111111";
const T1 = "aaaaaaaa-0000-4000-8000-000000000001";
const data = {
  provider: "samsara",
  matched: [{ truckId: T1, externalId: "v-1", via: "unit_number" }],
  ambiguous: [],
  unknownVehicles: [],
  trucksWithoutVehicle: [],
  trucks: [{ id: T1, unit_number: "1041", vin: null, external_vehicle_id: null, updated_at: "v1" }],
  vehicleNames: { "v-1": "Truck 1041" },
  positionsAt: {},
};

async function show(enabled = true, canEdit = true, canAddTrucks?: boolean) {
  // As on the page: the section sits under AddedTrucksNotice, which owns the add action.
  render(<AddedTrucksNotice>{await TrucksSection({ organizationId: ROOM, tz: "America/Chicago", canEdit, enabled, canAddTrucks })}</AddedTrucksNotice>);
}

// Integration of fix wave W2: a dated time omits the year only in the current year, so the clock is
// frozen (Date only: the tests await the server component) (the 2026 expectations would read "…/26" from 2027 on).
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-14T18:00:00Z") });
});
afterAll(() => {
  vi.useRealTimers();
});

describe("TrucksSection", () => {
  beforeEach(() => {
    getMatchSummary.mockReset();
  });

  it("shows the section's error text when the read throws (a missing environment variable, say)", async () => {
    getMatchSummary.mockImplementation(async () => {
      throw new Error("Missing the service key: secret-env-value");
    });
    await show();
    expect(screen.getByText("Could not load the vehicle list. Samsara returned an error.")).toBeTruthy();
    expect(document.body.innerHTML).not.toContain("secret-env-value");
  });

  it("has its own sentence for an internal failure; provider errors keep theirs (polish A, item 5)", async () => {
    getMatchSummary.mockResolvedValue({ error: "internal" });
    await show();
    expect(screen.getByText("Could not load the vehicle list. Samsara returned an error.")).toBeTruthy();
    expect(screen.queryByText("The sync failed. The next sync will try again.")).toBeNull();
    cleanup();
    getMatchSummary.mockResolvedValue({ error: "auth" });
    await show();
    expect(screen.getByText("Samsara did not accept the token. Create a new read-only API token and paste it here.")).toBeTruthy();
  });

  it("says until when the provider asked us to wait, when no list is held", async () => {
    getMatchSummary.mockResolvedValue({ error: "wait", waitUntil: "2026-11-14T20:05:00.000Z" });
    await show();
    expect(screen.getByText("Samsara asked us to wait. Try again after Sat 11/14 2:05 PM.")).toBeTruthy();
  });

  it("shows a held list with the wait", async () => {
    getMatchSummary.mockResolvedValue({ ...data, waitUntil: "2026-11-14T20:05:00.000Z" });
    await show();
    expect(screen.getByText("Samsara asked us to wait. Try again after Sat 11/14 2:05 PM.")).toBeTruthy();
    expect(screen.getByText("1 of 1 trucks matched")).toBeTruthy();
  });

  it("ACC-10: with no trucks, an empty state instead of a bare table header", async () => {
    getMatchSummary.mockResolvedValue({ ...data, matched: [], trucks: [], vehicleNames: {} });
    await show();
    expect(screen.getByText("No trucks yet. Add trucks, or add them from the provider above.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("0 of 0 trucks matched")).toBeNull();
    cleanup();
    // The provider's vehicles still list under the sentence.
    getMatchSummary.mockResolvedValue({ ...data, matched: [], trucks: [], vehicleNames: {}, unknownVehicles: [{ externalId: "v-9", name: "Volvo 9" }] });
    await show();
    expect(screen.getByText("No trucks yet. Add trucks, or add them from the provider above.")).toBeTruthy();
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByText("Not in your fleet")).toBeTruthy();
  });

  it("asks the queries for the session's room", async () => {
    getMatchSummary.mockResolvedValue(data);
    await show();
    expect(getMatchSummary).toHaveBeenCalledWith(ROOM);
  });

  // ── Fix wave C-5 ──
  // Stream P, P-3: a reload does not make Samsara answer.
  it("when Samsara is not answering it says so, not the sync's sentence nor a reload", async () => {
    getMatchSummary.mockResolvedValue({ error: "unavailable" });
    await show();
    expect(screen.getByText("Could not load the vehicle list. Samsara is not answering.")).toBeTruthy();
    expect(screen.queryByText(/next sync/)).toBeNull();
    expect(screen.queryByText(/Reload/)).toBeNull();
  });

  it("with the connection turned off, it asks to turn it on to load the list", async () => {
    getMatchSummary.mockResolvedValue({ error: "unavailable" });
    await show(false);
    expect(screen.getByText("Turn the connection on to load the vehicle list.")).toBeTruthy();
    expect(screen.queryByText(/Samsara is not answering/)).toBeNull();
  });

  // Fix round 1, ruling 4: who cannot edit cannot turn it on.
  it("with the connection turned off, a person who cannot edit is told only that it is off", async () => {
    getMatchSummary.mockResolvedValue({ error: "unavailable" });
    await show(false, false);
    expect(screen.getByText("The connection is turned off.")).toBeTruthy();
    expect(screen.queryByText(/Turn the connection on/)).toBeNull();
  });

  // Fix round 1, ruling 5: no sentence of the Trucks section speaks of the next sync.
  it("says what happened for a rate limit and for a provider error", async () => {
    getMatchSummary.mockResolvedValue({ error: "rate_limited" });
    await show();
    expect(screen.getByText("Could not load the vehicle list. Samsara is limiting requests. Try again in a minute.")).toBeTruthy();
    cleanup();
    getMatchSummary.mockResolvedValue({ error: "internal" });
    await show();
    expect(screen.getByText("Could not load the vehicle list. Samsara returned an error.")).toBeTruthy();
  });

  for (const code of ["auth", "licence", "rate_limited", "unavailable", "bad_response", "no_token", "internal", "not_configured"]) {
    for (const [enabled, canEdit] of [[true, true], [false, true], [false, false]]) {
      it(`the sentence for ${code} (on: ${enabled}, can edit: ${canEdit}) does not speak of a sync`, async () => {
        getMatchSummary.mockResolvedValue({ error: code });
        await show(enabled, canEdit);
        expect(document.body.textContent).not.toMatch(/sync/i);
        expect(document.body.textContent?.trim()).not.toBe("");
      });
    }
  }

  it("with the connection turned off, a list that loads is still shown", async () => {
    getMatchSummary.mockResolvedValue(data);
    await show(false);
    expect(screen.getByText("1 of 1 trucks matched")).toBeTruthy();
  });

  it("a truck without a position shows a dash under Last position, like every empty cell (R-11)", async () => {
    getMatchSummary.mockResolvedValue(data);
    await show();
    const row = screen.getByText("1041").closest("tr")!;
    const cells = Array.from(row.querySelectorAll("td")).map((td) => td.textContent);
    expect(cells[3]).toBe("—");
  });
});

describe("TrucksSection: add trucks from the provider", () => {
  const plan = {
    create: [
      { externalId: "v-2", name: "024 - 8530 Rafael", unit: "024", vin: "1FUJGLDR5CLBP8834", make: null, model: null, year: null, label: "8530 Rafael", sharedVinWith: null },
      { externalId: "v-3", name: "Dmytro 074", unit: "074", vin: null, make: null, model: null, year: null, label: "Dmytro", sharedVinWith: null },
    ],
    skipped: [
      { externalId: "v-4", name: "Spare tractor", reason: "no_unit", other: null },
      { externalId: "v-5", name: "1041 John", reason: "unit_taken", other: null },
      { externalId: "v-6", name: "77", reason: "vin_taken", other: null },
      { externalId: "v-7", name: "Unit 88", reason: "same_unit", other: "88" },
    ],
    vehicles: 7,
    matched: 1,
  };
  const withPlan = { ...data, importPlan: plan };

  beforeEach(() => {
    getMatchSummary.mockReset();
  });

  it("lists what would be added, with the unit each truck gets, one button, and the skipped vehicles with reasons", async () => {
    getMatchSummary.mockResolvedValue(withPlan);
    await show(true, true, true);
    expect(screen.getByText("Add trucks from the provider")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add 2 trucks" })).toBeTruthy();
    const row = screen.getByText("024 - 8530 Rafael").closest("tr")!;
    expect(Array.from(row.querySelectorAll("td")).map((td) => td.textContent)).toEqual(["024 - 8530 Rafael", "1FUJGLDR5CLBP8834", "024"]);
    expect(screen.getByText("Dmytro 074").closest("tr")!.textContent).toContain("None");
    expect(screen.getByText("No number in the name")).toBeTruthy();
    expect(screen.getByText("Unit number already used")).toBeTruthy();
    expect(screen.getByText("VIN already used")).toBeTruthy();
    expect(screen.getByText("Same number as another vehicle (88)")).toBeTruthy();
    expect(screen.getByText("4 cannot be added:")).toBeTruthy();
    expect(screen.getByText("7 vehicles at the provider: 1 matched, 2 can be added, 4 cannot.")).toBeTruthy();
    // The form posts nothing but the room: the server reads the list itself.
    const form = screen.getByRole("button", { name: "Add 2 trucks" }).closest("form")!;
    expect(Array.from(form.querySelectorAll("input")).map((i) => i.name)).toEqual(["room_id"]);
  });

  it("says 1 truck in the singular", async () => {
    getMatchSummary.mockResolvedValue({ ...data, importPlan: { create: plan.create.slice(0, 1), skipped: [], vehicles: 2, matched: 1 } });
    await show(true, true, true);
    expect(screen.getByRole("button", { name: "Add 1 truck" })).toBeTruthy();
  });

  it("with only skipped vehicles, lists them without a button", async () => {
    getMatchSummary.mockResolvedValue({ ...data, importPlan: { create: [], skipped: plan.skipped, vehicles: 5, matched: 1 } });
    await show(true, true, true);
    expect(screen.getByText("No vehicles can be added.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is hidden without the right to add trucks, with the connection off, or with no unmatched vehicle", async () => {
    for (const [enabled, canEdit, canAdd, d] of [
      [true, true, false, withPlan],
      [true, false, undefined, withPlan],
      [false, true, true, withPlan],
      [true, true, true, { ...data, importPlan: { create: [], skipped: [], vehicles: 1, matched: 1 } }],
    ] as const) {
      getMatchSummary.mockResolvedValue(d);
      await show(enabled, canEdit, canAdd);
      expect(screen.queryByText("Add trucks from the provider")).toBeNull();
      expect(screen.getByText("1 of 1 trucks matched")).toBeTruthy();
      cleanup();
    }
  });
});
