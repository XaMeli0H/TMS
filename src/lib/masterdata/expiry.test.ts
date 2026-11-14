import { daysUntil, EXPIRY_WARN_DAYS, expiryTone } from "./expiry";

describe("expiry", () => {
  const today = "2026-11-14";

  it("expired is bad, within 30 days is warn, later is nothing", () => {
    expect(EXPIRY_WARN_DAYS).toBe(30);
    expect(expiryTone("2026-11-13", today)).toBe("bad");
    expect(expiryTone("2026-11-14", today)).toBe("warn");
    expect(expiryTone("2026-12-14", today)).toBe("warn"); // 30 days
    expect(expiryTone("2026-12-15", today)).toBeNull(); // 31 days
    expect(expiryTone(null, today)).toBeNull();
  });

  it("counts calendar days, across months and DST", () => {
    expect(daysUntil("2027-03-01", "2027-02-28")).toBe(1);
    expect(daysUntil("2026-11-02", "2026-10-31")).toBe(2);
    expect(daysUntil("2026-11-13", today)).toBe(-1);
  });
});
