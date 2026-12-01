// The personal time zone's helpers: which zone an event time is shown in, its
// short label, and that the formatter given that zone moves only event times.
import { displayZone, formatDayTime, formatTime, formatWindow, isUsTimezone, todayIn, usTimezoneName, zoneShortLabel } from "./datetime";

const ROOM = "America/Chicago";

describe("displayZone", () => {
  it("is the personal zone when one of the allowed zones is chosen", () => {
    expect(displayZone("America/Los_Angeles", ROOM)).toBe("America/Los_Angeles");
    expect(displayZone("Pacific/Honolulu", ROOM)).toBe("Pacific/Honolulu");
    expect(displayZone(ROOM, ROOM)).toBe(ROOM);
  });

  it("falls back to the room's zone without a personal one (null: follow the company)", () => {
    expect(displayZone(null, ROOM)).toBe(ROOM);
    expect(displayZone(undefined, "America/New_York")).toBe("America/New_York");
    expect(displayZone("", ROOM)).toBe(ROOM);
  });

  it("never takes a zone outside the list (a stray value is not trusted)", () => {
    expect(displayZone("Europe/Berlin", ROOM)).toBe(ROOM);
    expect(displayZone("America/Detroit", ROOM)).toBe(ROOM);
    expect(displayZone("Mars/Olympus", ROOM)).toBe(ROOM);
  });
});

describe("isUsTimezone", () => {
  it("accepts exactly the seven zones of organizations.timezone's check", () => {
    for (const z of ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"]) expect(isUsTimezone(z), z).toBe(true);
    for (const z of ["", "UTC", "america/chicago", "America/Detroit", null, undefined, 3, {}]) expect(isUsTimezone(z), String(z)).toBe(false);
  });
});

describe("zoneShortLabel and usTimezoneName", () => {
  it("names the zone the same in winter and summer", () => {
    const winter = new Date("2026-01-15T12:00:00Z");
    const summer = new Date("2026-07-15T12:00:00Z");
    for (const now of [winter, summer]) {
      expect(zoneShortLabel("America/Chicago", now)).toBe("CT");
      expect(zoneShortLabel("America/New_York", now)).toBe("ET");
      expect(zoneShortLabel("America/Los_Angeles", now)).toBe("PT");
      expect(zoneShortLabel("America/Phoenix", now)).toBe("MST");
    }
    expect(usTimezoneName("America/Denver")).toBe("Mountain");
    expect(usTimezoneName("Europe/Berlin")).toBe("Europe/Berlin");
  });
});

describe("an event time in the display zone", () => {
  // 2026-11-16 15:00 UTC: 09:00 in Chicago, 07:00 in Los Angeles.
  const iso = "2026-11-16T15:00:00Z";
  const now = new Date("2026-11-16T18:00:00Z");

  it("moves with the personal zone and stays in the room's without one", () => {
    expect(formatDayTime(iso, displayZone(null, ROOM), now)).toBe("Mon 11/16 9:00 AM");
    expect(formatDayTime(iso, displayZone("America/Los_Angeles", ROOM), now)).toBe("Mon 11/16 7:00 AM");
    expect(formatDayTime(iso, displayZone("America/New_York", ROOM), now, { zone: true })).toBe("Mon 11/16 10:00 AM EST");
  });

  it("a stop time keeps its place's zone whatever the person chose (the formatter is given the place's zone)", () => {
    const start = "2026-11-16T13:00:00Z";
    const end = "2026-11-16T20:00:00Z";
    const place = "America/New_York";
    expect(formatWindow(start, end, place, now)).toBe("Mon 11/16 8:00 AM–3:00 PM");
  });

  it("today stays the room's day near midnight, whatever the display zone shows", () => {
    // 05:30 UTC: still Nov 15 in Chicago, already 00:30 on Nov 16 in New York.
    const at = new Date("2026-11-16T05:30:00Z");
    expect(todayIn(ROOM, at)).toBe("2026-11-15");
    expect(formatDayTime(at.toISOString(), displayZone("America/New_York", ROOM), at)).toBe("Mon 11/16 12:30 AM");
  });

  it("DST edges: the spring-forward and fall-back hours read right in each zone", () => {
    // Spring forward 2027-03-14: 08:30 UTC is 3:30 AM CDT in Chicago (2:xx skipped), 12:30 AM PST in Los Angeles.
    const spring = "2027-03-14T08:30:00Z";
    expect(formatTime(spring, displayZone(null, ROOM), { zone: true })).toBe("3:30 AM CDT");
    expect(formatTime(spring, displayZone("America/Los_Angeles", ROOM), { zone: true })).toBe("12:30 AM PST");
    // Fall back 2026-11-01: 06:30 and 07:30 UTC are both 01:30 in Chicago (CDT, then CST); Phoenix has no DST.
    expect(formatTime("2026-11-01T06:30:00Z", ROOM, { zone: true })).toBe("1:30 AM CDT");
    expect(formatTime("2026-11-01T07:30:00Z", ROOM, { zone: true })).toBe("1:30 AM CST");
    expect(formatTime("2026-11-01T06:30:00Z", displayZone("America/Phoenix", ROOM), { zone: true })).toBe("11:30 PM MST");
    expect(formatTime("2026-11-01T07:30:00Z", displayZone("America/Phoenix", ROOM), { zone: true })).toBe("12:30 AM MST");
  });
});
