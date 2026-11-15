import { addDays, EXPIRATION_TABS, EXPIRATIONS_SCHEMA, EXPIRING_DAYS, expirationState, expirationStateText, expirationTone, isExpirationTab, tabRange } from "./expirations";

const TODAY = "2026-11-15";

describe("expirationState", () => {
  it("a paper is good through its date: expired from the next day", () => {
    expect(expirationState("2026-11-14", TODAY)).toBe("expired");
    expect(expirationState("2026-11-15", TODAY)).toBe("expiring");
  });

  it("expiring up to 30 days ahead, OK after", () => {
    expect(EXPIRING_DAYS).toBe(30);
    expect(expirationState("2026-12-15", TODAY)).toBe("expiring");
    expect(expirationState("2026-12-16", TODAY)).toBe("ok");
  });

  it("states in words and tones", () => {
    expect(expirationStateText("2025-01-01", TODAY)).toBe("Expired");
    expect(expirationStateText(TODAY, TODAY)).toBe("Expires today");
    expect(expirationStateText("2026-11-16", TODAY)).toBe("Expires tomorrow");
    expect(expirationStateText("2026-11-27", TODAY)).toBe("Expires in 12 days");
    expect(expirationStateText("2027-11-27", TODAY)).toBe("OK");
    expect([expirationTone("expired"), expirationTone("expiring"), expirationTone("ok")]).toEqual(["bad", "warn", null]);
  });
});

describe("addDays", () => {
  it("crosses months, years and leap days", () => {
    expect(addDays("2026-11-15", 30)).toBe("2026-12-15");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  });
});

describe("tabRange", () => {
  it("each tab is one range of expiry days that agrees with expirationState", () => {
    expect(tabRange("due", TODAY)).toEqual({ to: "2026-12-15" });
    expect(tabRange("expired", TODAY)).toEqual({ to: "2026-11-14" });
    expect(tabRange("expiring", TODAY)).toEqual({ from: "2026-11-15", to: "2026-12-15" });
    expect(tabRange("ok", TODAY)).toEqual({ from: "2026-12-16" });
    expect(tabRange("all", TODAY)).toEqual({});
    const within = (d: string, r: { from?: string; to?: string }) => (!r.from || d >= r.from) && (!r.to || d <= r.to);
    for (let n = -40; n <= 40; n++) {
      const day = addDays(TODAY, n);
      const state = expirationState(day, TODAY);
      expect(within(day, tabRange(state, TODAY))).toBe(true);
      expect(within(day, tabRange("due", TODAY))).toBe(state !== "ok");
    }
  });

  it("the schema lists the tabs, the default and the soonest-first sort", () => {
    expect(EXPIRATIONS_SCHEMA.tabs).toEqual(EXPIRATION_TABS.map((t) => t.key));
    expect(EXPIRATIONS_SCHEMA.defaultTab).toBe("due");
    expect(EXPIRATIONS_SCHEMA.defaultSort).toEqual({ key: "expires", dir: "asc" });
    expect(isExpirationTab("ok")).toBe(true);
    expect(isExpirationTab("archived")).toBe(false);
  });
});
