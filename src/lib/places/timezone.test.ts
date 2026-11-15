import { US_TIMEZONES } from "@/lib/format/datetime";
import { US_STATES } from "@/lib/format/us";
import { timezoneForState } from "./timezone";

describe("timezoneForState", () => {
  it("gives two-zone states their main zone", () => {
    const want = {
      IL: "America/Chicago",
      TX: "America/Chicago",
      TN: "America/Chicago",
      ND: "America/Chicago",
      KS: "America/Chicago",
      NE: "America/Chicago",
      IN: "America/New_York",
      MI: "America/New_York",
      KY: "America/New_York",
      FL: "America/New_York",
      DC: "America/New_York",
      OH: "America/New_York",
      CO: "America/Denver",
      ID: "America/Denver",
      AZ: "America/Phoenix",
      OR: "America/Los_Angeles",
      NV: "America/Los_Angeles",
      AK: "America/Anchorage",
      HI: "Pacific/Honolulu",
    };
    for (const [st, tz] of Object.entries(want)) expect(timezoneForState(st)).toBe(tz);
  });

  it("maps every state and DC to one of the US_TIMEZONES values", () => {
    for (const { code } of US_STATES) expect(US_TIMEZONES.map((t) => t.value)).toContain(timezoneForState(code));
  });

  it("accepts lower case and refuses an unknown code", () => {
    expect(timezoneForState("il")).toBe("America/Chicago");
    expect(timezoneForState(" tx ")).toBe("America/Chicago");
    expect(timezoneForState("XX")).toBeNull();
    expect(timezoneForState("")).toBeNull();
  });
});
