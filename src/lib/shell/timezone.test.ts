import { initialTimezone, sameAsCompanyLabel, timezoneMenuModel, timezoneOptionLabel } from "./timezone";

const NOW = new Date("2026-11-16T12:00:00Z");

describe("timezoneMenuModel", () => {
  it("without a personal zone: the room's zone is shown and 'Same as company' is chosen", () => {
    const m = timezoneMenuModel(null, "America/Chicago", NOW);
    expect(m.shown).toBe("America/Chicago");
    expect(m.short).toBe("CT");
    expect(m.current).toBeNull();
    expect(m.title).toBe("Times are shown in Central time (CT), the company's zone");
    expect(m.options[0]).toEqual({ value: null, label: "Same as company (Central)" });
    expect(m.options.slice(1).map((o) => o.label)).toEqual(["Eastern (ET)", "Central (CT)", "Mountain (MT)", "Arizona (MST)", "Pacific (PT)", "Alaska (AKT)", "Hawaii (HST)"]);
  });

  it("with a personal zone: that zone is shown and chosen, even when it equals the room's", () => {
    const m = timezoneMenuModel("America/Los_Angeles", "America/Chicago", NOW);
    expect([m.shown, m.short, m.current]).toEqual(["America/Los_Angeles", "PT", "America/Los_Angeles"]);
    expect(m.title).toBe("Times are shown in Pacific time (PT)");
    const same = timezoneMenuModel("America/Chicago", "America/Chicago", NOW);
    expect(same.current).toBe("America/Chicago");
  });

  it("a stored zone outside the list falls back to the room's, as the session does", () => {
    const m = timezoneMenuModel("Europe/Berlin", "America/New_York", NOW);
    expect([m.shown, m.short, m.current]).toEqual(["America/New_York", "ET", null]);
  });
});

describe("labels", () => {
  it("names a zone and the company's zone", () => {
    expect(timezoneOptionLabel("America/Phoenix", NOW)).toBe("Arizona (MST)");
    expect(sameAsCompanyLabel("America/Denver")).toBe("Same as company (Mountain)");
  });
});

describe("initialTimezone (first sign-in)", () => {
  it("takes the browser's zone when it is allowed, else the room's", () => {
    expect(initialTimezone("America/Denver", "America/Chicago")).toBe("America/Denver");
    expect(initialTimezone("Europe/London", "America/Chicago")).toBe("America/Chicago");
    expect(initialTimezone("America/Detroit", "America/New_York")).toBe("America/New_York");
    expect(initialTimezone(null, "America/Chicago")).toBe("America/Chicago");
  });
});
