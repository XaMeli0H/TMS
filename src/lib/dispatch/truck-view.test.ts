import { STALE_POSITION_MIN } from "./eta";
import { MOVING_MPH, relativeAge, shortPlace, truckState } from "./truck-view";

describe("truckState", () => {
  it("moving from MOVING_MPH on a fresh fix; stopped below it or without a speed", () => {
    expect(MOVING_MPH).toBe(3);
    expect(truckState(0, 3)).toBe("moving");
    expect(truckState(0, 64)).toBe("moving");
    expect(truckState(0, 2.99)).toBe("stopped");
    expect(truckState(0, 0)).toBe("stopped");
    expect(truckState(5, null)).toBe("stopped");
  });

  it("offline without a fix or with one older than the limit; exactly at the limit is fresh", () => {
    expect(truckState(null, 60)).toBe("offline");
    expect(truckState(STALE_POSITION_MIN, 60)).toBe("moving");
    expect(truckState(STALE_POSITION_MIN + 1, 60)).toBe("offline");
    expect(truckState(STALE_POSITION_MIN + 1, 0)).toBe("offline");
  });
});

describe("shortPlace", () => {
  it("keeps 'City, ST' of an address that ends in one, with or without the ZIP", () => {
    expect(shortPlace("1200 W Jefferson St, Joliet, IL, 60431")).toBe("Joliet, IL");
    expect(shortPlace("1200 W Jefferson St, Joliet, IL 60431-1234")).toBe("Joliet, IL");
    expect(shortPlace("Pilot Travel Center, Gary, IN")).toBe("Gary, IN");
    expect(shortPlace("Joliet, IL")).toBe("Joliet, IL");
    expect(shortPlace("Toledo, OH, 43604, USA")).toBe("Toledo, OH");
  });

  it("keeps any other label as it is; null or blank is null", () => {
    expect(shortPlace("I-39 N")).toBe("I-39 N");
    expect(shortPlace("Yard, Gate 2, XX")).toBe("Yard, Gate 2, XX");
    expect(shortPlace("Toronto, ON, M5V")).toBe("Toronto, ON, M5V");
    expect(shortPlace(null)).toBeNull();
    expect(shortPlace("  ")).toBeNull();
  });
});

describe("relativeAge", () => {
  const now = new Date("2026-11-16T15:00:00Z");
  const ago = (min: number) => relativeAge(min, new Date(now.getTime() - min * 60_000).toISOString(), now, "America/Chicago");
  it("now, minutes, hours, days up to a week", () => {
    expect(ago(0)).toBe("now");
    expect(ago(1)).toBe("1 min ago");
    expect(ago(59)).toBe("59 min ago");
    expect(ago(60)).toBe("1 h ago");
    expect(ago(23 * 60 + 59)).toBe("23 h ago");
    expect(ago(24 * 60)).toBe("1 d ago");
    expect(ago(7 * 24 * 60)).toBe("7 d ago");
  });

  it("older than a week: the fix's day in the zone, with the year when it is another year's", () => {
    expect(ago(7 * 24 * 60 + 1)).toBe("Nov 9");
    expect(relativeAge(500_000, "2025-12-31T23:30:00Z", now, "America/Chicago")).toBe("Dec 31, 2025");
    expect(relativeAge(500_000, "2026-01-01T03:00:00Z", now, "America/Chicago")).toBe("Dec 31, 2025");
  });
});
