import { isFreshLinkSession, LINK_SESSION_MAX_AGE_S } from "./link-session";

const NOW = 1_800_000_000; // seconds

describe("isFreshLinkSession", () => {
  it("accepts a fresh otp, invite or recovery entry", () => {
    for (const method of ["otp", "invite", "recovery"]) {
      expect(isFreshLinkSession({ amr: [{ method, timestamp: NOW - 30 }] }, NOW)).toBe(true);
    }
  });

  it("accepts the link entry among others, at exactly the limit", () => {
    const claims = { amr: [{ method: "password", timestamp: NOW - 5 }, { method: "otp", timestamp: NOW - LINK_SESSION_MAX_AGE_S }] };
    expect(isFreshLinkSession(claims, NOW)).toBe(true);
  });

  it("refuses a password-only session", () => {
    expect(isFreshLinkSession({ amr: [{ method: "password", timestamp: NOW - 5 }] }, NOW)).toBe(false);
  });

  it("refuses an entry 11 minutes old", () => {
    expect(isFreshLinkSession({ amr: [{ method: "recovery", timestamp: NOW - 11 * 60 }] }, NOW)).toBe(false);
  });

  it("refuses a timestamp from the future (clock games)", () => {
    expect(isFreshLinkSession({ amr: [{ method: "otp", timestamp: NOW + 120 }] }, NOW)).toBe(false);
  });

  it("refuses malformed amr", () => {
    for (const claims of [null, undefined, {}, { amr: "otp" }, { amr: ["otp"] }, { amr: [{ method: "otp" }] }, { amr: [{ method: "otp", timestamp: "1800000000" }] }, { amr: [{ timestamp: NOW }] }, { amr: [null] }]) {
      expect(isFreshLinkSession(claims, NOW)).toBe(false);
    }
  });
});
