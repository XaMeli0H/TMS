// Fix round 1: the Trucks section never replaces the page (ruling 8) and,
// while the provider asks us to wait, says until when, in the room's zone,
// with a held list still shown (ruling 1).
import { cleanup, render, screen } from "@testing-library/react";

const getMatchSummary = vi.fn();
vi.mock("@/lib/telematics/queries", () => ({ getMatchSummary: (...a: unknown[]) => getMatchSummary(...a) }));
vi.mock("./vehicle-id-form", () => ({ VehicleIdForm: () => null }));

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

async function show() {
  render(await TrucksSection({ organizationId: ROOM, tz: "America/Chicago", canEdit: true }));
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
    expect(screen.getByText("Could not load the vehicle list. Reload the page to try again.")).toBeTruthy();
    expect(document.body.innerHTML).not.toContain("secret-env-value");
  });

  it("has its own sentence for an internal failure; provider errors keep theirs (polish A, item 5)", async () => {
    getMatchSummary.mockResolvedValue({ error: "internal" });
    await show();
    expect(screen.getByText("Could not load the vehicle list. Reload the page to try again.")).toBeTruthy();
    expect(screen.queryByText("The sync failed. The next sync will try again.")).toBeNull();
    cleanup();
    getMatchSummary.mockResolvedValue({ error: "auth" });
    await show();
    expect(screen.getByText("Samsara did not accept the token. Create a new read-only API token and paste it here.")).toBeTruthy();
  });

  it("says until when the provider asked us to wait, when no list is held", async () => {
    getMatchSummary.mockResolvedValue({ error: "wait", waitUntil: "2026-11-14T20:05:00.000Z" });
    await show();
    expect(screen.getByText("Samsara asked us to wait. Try again after Sat 11/14 14:05.")).toBeTruthy();
  });

  it("shows a held list with the wait", async () => {
    getMatchSummary.mockResolvedValue({ ...data, waitUntil: "2026-11-14T20:05:00.000Z" });
    await show();
    expect(screen.getByText("Samsara asked us to wait. Try again after Sat 11/14 14:05.")).toBeTruthy();
    expect(screen.getByText("1 of 1 trucks matched")).toBeTruthy();
  });

  it("asks the queries for the session's room", async () => {
    getMatchSummary.mockResolvedValue(data);
    await show();
    expect(getMatchSummary).toHaveBeenCalledWith(ROOM);
  });

  // ── Fix wave C-5 ──
  it("when Samsara is not answering it says the list could not be loaded, not the sync's sentence", async () => {
    getMatchSummary.mockResolvedValue({ error: "unavailable" });
    await show();
    expect(screen.getByText("Could not load the vehicle list. Reload the page to try again.")).toBeTruthy();
    expect(screen.queryByText(/next sync/)).toBeNull();
  });
});
