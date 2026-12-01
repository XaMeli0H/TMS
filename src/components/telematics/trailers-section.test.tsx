// The Trailers section: the counts line (naming the provider), each unlinked name with its reason, and its own
// sentence for every state of the trailer list.
import { cleanup, render, screen } from "@testing-library/react";

const getTrailerMatchSummary = vi.fn();
vi.mock("@/lib/telematics/queries", () => ({ getTrailerMatchSummary: (...a: unknown[]) => getTrailerMatchSummary(...a) }));
vi.mock("./vehicle-id-form", () => ({ VehicleIdForm: () => null }));

import { TrailersSection } from "./trailers-section";

const ROOM = "11111111-1111-4111-8111-111111111111";
async function show(enabled = true, canEdit = true) {
  render(await TrailersSection({ organizationId: ROOM, tz: "America/Chicago", canEdit, enabled }));
}

describe("TrailersSection", () => {
  beforeEach(() => {
    getTrailerMatchSummary.mockReset();
    cleanup();
  });

  it("shows the counts and each unlinked trailer with its reason", async () => {
    getTrailerMatchSummary.mockResolvedValue({
      provider: "samsara",
      total: 40,
      linked: 31,
      units: { a: "27730", b: "27731" },
      unlinked: [
        { externalId: "s1", name: "Yard spare 9001", reason: "no_trailer", trailerIds: [] },
        { externalId: "s2", name: "Pair 27730 27731", reason: "several_trailers", trailerIds: ["a", "b"] },
        { externalId: "s3", name: "Also 27730", reason: "shared_trailer", trailerIds: ["a"] },
      ],
    });
    await show();
    expect(getTrailerMatchSummary).toHaveBeenCalledWith(ROOM);
    expect(screen.getByText("Samsara trailers: 40 · linked to TMS trailers: 31")).toBeTruthy();
    expect(screen.getByText("Yard spare 9001")).toBeTruthy();
    expect(screen.getByText("No TMS trailer with this number")).toBeTruthy();
    expect(screen.getByText("Fits several TMS trailers: 27730, 27731")).toBeTruthy();
    expect(screen.getByText("Another Samsara trailer fits 27730 too")).toBeTruthy();
  });

  it("lists nothing when every trailer is linked", async () => {
    getTrailerMatchSummary.mockResolvedValue({ provider: "samsara", total: 2, linked: 2, units: {}, unlinked: [] });
    await show();
    expect(screen.getByText("Samsara trailers: 2 · linked to TMS trailers: 2")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("a simulator room's count line names the simulator, not Samsara", async () => {
    getTrailerMatchSummary.mockResolvedValue({ provider: "simulator", total: 18, linked: 18, units: {}, unlinked: [] });
    await show();
    expect(screen.getByText("Simulator trailers: 18 · linked to TMS trailers: 18")).toBeTruthy();
    expect(document.body.textContent).not.toContain("Samsara");
  });

  it("says each state of the trailer list in its own sentence, never the vehicle list's; never a partial list", async () => {
    const cases: [answer: unknown, enabled: boolean, canEdit: boolean, text: string][] = [
      [{ error: "not_configured" }, false, true, "Save a connection to see how your trailers match the provider's trailers."],
      [{ error: "unavailable" }, true, true, "Could not load the trailer list. Samsara is not answering."],
      [{ error: "unavailable" }, false, true, "Turn the connection on to load the trailer list."],
      [{ error: "unavailable" }, false, false, "The connection is turned off."],
      [{ error: "rate_limited" }, true, true, "Could not load the trailer list. Samsara is limiting requests. Try again in a minute."],
      [{ error: "internal" }, true, true, "Could not load the trailer list. Samsara returned an error."],
      [{ error: "no_token" }, true, true, "Paste a Samsara API token to connect."],
    ];
    for (const [answer, enabled, canEdit, text] of cases) {
      cleanup();
      getTrailerMatchSummary.mockResolvedValueOnce(answer);
      await show(enabled, canEdit);
      expect(document.body.textContent, JSON.stringify(answer)).toBe(text);
      expect(screen.queryByRole("list")).toBeNull();
    }
  });

  it("a throw is the provider-error sentence, never the error's text", async () => {
    getTrailerMatchSummary.mockImplementation(async () => {
      throw new Error("secret-env-value");
    });
    await show();
    expect(document.body.textContent).toBe("Could not load the trailer list. Samsara returned an error.");
    expect(document.body.innerHTML).not.toContain("secret-env-value");
  });

  it("while the provider asks us to wait, says until when, in the room's zone", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-29T15:00:00Z"));
    try {
      getTrailerMatchSummary.mockResolvedValue({ error: "wait", waitUntil: "2026-11-29T18:00:00.000Z" });
      await show();
      expect(document.body.textContent).toBe("Samsara asked us to wait. Try again after Sun 11/29 12:00 PM.");
    } finally {
      vi.useRealTimers();
    }
  });
});
