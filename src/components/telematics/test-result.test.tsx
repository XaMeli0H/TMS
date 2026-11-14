// Fix round 1, ruling 1: Test's refusals have their own sentences; the wait is
// said in the room's zone.
import { act, fireEvent, render, screen } from "@testing-library/react";

const test = vi.fn();
vi.mock("@/lib/actions/telematics", () => ({ testTelematicsConnection: (...a: unknown[]) => test(...a) }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => undefined }));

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
    render(<TestResult canEdit tz="America/Chicago" />);
    await click();
    expect(await screen.findByText("Samsara asked us to wait. Try again after Sat 11/14 14:05.")).toBeTruthy();
  });

  it("says a test just ran inside the 15 seconds", async () => {
    test.mockResolvedValue({ provider: "samsara", error: "test_cooldown" });
    render(<TestResult canEdit tz="America/Chicago" />);
    await click();
    expect(await screen.findByText("A test just ran. Try again in a few seconds.")).toBeTruthy();
  });
});
