import { ROOM_HEADROOM_MS, SYNC_BUDGET_MS, TELEMATICS_FETCH_TIMEOUT_MS, deadlineIn } from "./budget";

describe("budget constants", () => {
  it("has the agreed values", () => {
    expect(TELEMATICS_FETCH_TIMEOUT_MS).toBe(10_000);
    expect(SYNC_BUDGET_MS).toBe(50_000);
    expect(ROOM_HEADROOM_MS).toBe(25_000);
  });
});

describe("deadlineIn", () => {
  it("expires after the given milliseconds on the injected clock", () => {
    let t = 0;
    const d = deadlineIn(1000, () => t);
    expect(d.expired()).toBe(false);
    expect(d.remainingMs()).toBe(1000);
    t = 400;
    expect(d.remainingMs()).toBe(600);
    t = 1000;
    expect(d.expired()).toBe(true);
    expect(d.remainingMs()).toBe(0);
    t = 5000;
    expect(d.remainingMs()).toBe(0);
  });

  it.each([NaN, Infinity, -Infinity, -5])("fails closed for an invalid budget (%s): expired at once, nothing left", (ms) => {
    let t = 1_000;
    const d = deadlineIn(ms, () => t);
    expect(d.expired()).toBe(true);
    expect(d.remainingMs()).toBe(0);
    t = 2_000;
    expect(d.expired()).toBe(true);
    expect(d.remainingMs()).toBe(0);
  });

  it("counts from the moment it is created", () => {
    let t = 10_000;
    const d = deadlineIn(500, () => t);
    t = 10_499;
    expect(d.expired()).toBe(false);
    t = 10_500;
    expect(d.expired()).toBe(true);
  });
});
