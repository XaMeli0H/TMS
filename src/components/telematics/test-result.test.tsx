// Fix round 1, ruling 1: Test's refusals have their own sentences; the wait is
// said in the room's zone.
import { act, fireEvent, render, screen } from "@testing-library/react";

const test = vi.fn();
vi.mock("@/lib/actions/telematics", () => ({
  testTelematicsConnection: (...a: unknown[]) => test(...a),
  saveTelematicsConnection: vi.fn(async () => ({})),
  removeTelematicsToken: vi.fn(async () => ({})),
}));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => undefined }));

import { ConnectionDraft } from "./connection-draft";
import { ConnectionForm } from "./connection-form";
import { TestResult } from "./test-result";

async function click() {
  await act(async () => {
    fireEvent.submit(screen.getByRole("button", { name: "Test connection" }).closest("form") as HTMLFormElement);
  });
}

// Integration of fix wave W2: a dated time omits the year only in the current year, so the clock is
// frozen (Date only: the tests await findByText) (the 2026 expectations would read "…/26" from 2027 on).
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-14T18:00:00Z") });
});
afterAll(() => {
  vi.useRealTimers();
});

describe("TestResult", () => {
  it("says until when the provider asked us to wait", async () => {
    test.mockResolvedValue({ provider: "samsara", error: "wait", waitUntil: "2026-11-14T20:05:00.000Z" });
    render(<TestResult canEdit hasConnection tz="America/Chicago" />);
    await click();
    expect(await screen.findByText("Samsara asked us to wait. Try again after Sat 11/14 2:05 PM.")).toBeTruthy();
  });

  it("says a test just ran inside the 15 seconds", async () => {
    test.mockResolvedValue({ provider: "samsara", error: "test_cooldown" });
    render(<TestResult canEdit hasConnection tz="America/Chicago" />);
    await click();
    expect(await screen.findByText("A test just ran. Try again in a few seconds.")).toBeTruthy();
  });

  // ── Fix wave C-5 ──
  it("a test that finds Samsara silent says so, without talking of a sync", async () => {
    test.mockResolvedValue({ provider: "samsara", error: "unavailable" });
    render(<TestResult canEdit hasConnection tz="America/Chicago" />);
    await click();
    expect((await screen.findByRole("alert")).textContent).toBe("Samsara is not answering.");
  });

  // ── Stream P, P-3: a Test result never speaks of the next sync, for any code ──
  it("says what happened for a rate limit and for a provider error", async () => {
    test.mockResolvedValue({ provider: "samsara", error: "rate_limited" });
    const { unmount } = render(<TestResult canEdit hasConnection tz="America/Chicago" />);
    await click();
    expect((await screen.findByRole("alert")).textContent).toBe("Samsara is limiting requests. Try again in a minute.");
    unmount();
    test.mockResolvedValue({ provider: "samsara", error: "internal" });
    render(<TestResult canEdit hasConnection tz="America/Chicago" />);
    await click();
    expect((await screen.findByRole("alert")).textContent).toBe("Samsara returned an error.");
  });

  for (const code of ["auth", "licence", "rate_limited", "unavailable", "bad_response", "no_token", "internal", "not_configured", "test_cooldown", "audit_failed", "wait"]) {
    it(`the result for ${code} does not speak of a sync`, async () => {
      test.mockResolvedValue({ provider: "samsara", error: code });
      render(<TestResult canEdit hasConnection tz="America/Chicago" />);
      await click();
      expect((await screen.findByRole("alert")).textContent).not.toMatch(/sync/i);
    });
  }

  it("who can edit with nothing saved is told to save a connection; who cannot edit is told who can", () => {
    const { unmount } = render(<TestResult canEdit hasConnection={false} tz="America/Chicago" />);
    expect(screen.getByText("Save a connection to test it.")).toBeTruthy();
    expect(screen.queryByText("An admin with edit rights can test the connection.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Test connection" })).toBeNull();
    unmount();
    render(<TestResult canEdit={false} hasConnection tz="America/Chicago" />);
    expect(screen.getByText("An admin with edit rights can test the connection.")).toBeTruthy();
  });

  it("asks to save changes first only while the connection form has unsaved changes", () => {
    const form = { provider: "simulator" as const, region: "us" as const, isEnabled: true, version: "v", hasToken: false, canEdit: true };
    render(
      <ConnectionDraft>
        <ConnectionForm {...form} />
        <TestResult canEdit hasConnection tz="America/Chicago" />
      </ConnectionDraft>,
    );
    expect(screen.getByText("Tests the saved settings.")).toBeTruthy();
    expect(screen.queryByText(/Save changes first\./)).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Enabled" }));
    expect(screen.getByText("Tests the saved settings. Save changes first.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Enabled" }));
    expect(screen.getByText("Tests the saved settings.")).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "Provider" }), { target: { value: "samsara" } });
    expect(screen.getByText("Tests the saved settings. Save changes first.")).toBeTruthy();
  });
});
