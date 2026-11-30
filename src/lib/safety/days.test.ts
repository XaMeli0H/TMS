import { describe, expect, it } from "vitest";
import { todayIn } from "@/lib/format/datetime";
import { accidentDays, caseLine } from "./days";

const tz = "America/Chicago";
const today = "2026-11-20";
// Noon local (CST, UTC-6) of the given day: stable against the DST change for the dates used here.
const noon = (date: string) => `${date}T18:00:00Z`;
const dayOffset = (n: number) => {
  return todayIn("UTC", new Date(Date.UTC(2026, 10, 20 - n)));
};
const openAt = (daysAgo: number, status: "open" | "waiting_police_report" | "waiting_insurance" | "in_repair", inStatusDays: number) => ({
  occurred_at: noon(dayOffset(daysAgo)),
  status,
  closed_at: null,
  status_changed_at: noon(dayOffset(inStatusDays)),
  created_at: noon(dayOffset(daysAgo)),
});
const closedAfter = (n: number) => ({
  occurred_at: noon(dayOffset(20)),
  status: "closed" as const,
  closed_at: noon(dayOffset(20 - n)),
  status_changed_at: noon(dayOffset(20 - n)),
  created_at: noon(dayOffset(20)),
});

describe("accidentDays", () => {
  it("counts calendar days in the room's zone across the DST change", () => {
    expect(
      accidentDays({ occurred_at: "2026-11-01T04:30:00Z" /* Oct 31 23:30 CDT */, status: "open", closed_at: null, status_changed_at: "2026-11-01T04:30:00Z" }, "2026-11-02", "America/Chicago"),
    ).toEqual({ open: 2, inStatus: 2 });
  });

  it("uses the local date, not the UTC date", () => {
    // 01:00 UTC on Nov 5 is still Nov 4 in Chicago.
    expect(accidentDays({ occurred_at: "2026-11-05T01:00:00Z", status: "open", closed_at: null, status_changed_at: "2026-11-05T01:00:00Z" }, "2026-11-05", tz).open).toBe(1);
  });

  it("freezes days open at the closing day and has no days in status when closed", () => {
    expect(accidentDays(closedAfter(3), today, tz)).toEqual({ open: 3, inStatus: null });
  });

  it("never goes negative for a future-dated accident", () => {
    expect(accidentDays(openAt(-1, "open", -1), today, tz)).toEqual({ open: 0, inStatus: 0 });
  });
});

describe("caseLine", () => {
  it("writes the case line", () => {
    expect(caseLine(openAt(0, "open", 0), today, tz)).toBe("Opened today");
    expect(caseLine(openAt(12, "waiting_insurance", 3), today, tz)).toBe("Open 12 days · Waiting on insurance for 3 days");
    expect(caseLine(openAt(1, "in_repair", 0), today, tz)).toBe("Open 1 day · In repair since today");
    expect(caseLine(openAt(5, "waiting_police_report", 1), today, tz)).toBe("Open 5 days · Waiting on police report for 1 day");
    expect(caseLine(openAt(4, "open", 4), today, tz)).toBe("Open 4 days");
    // Moved back to Open (or reopened): when, not "Open 4 days · Open for 2 days".
    expect(caseLine(openAt(4, "open", 2), today, tz)).toBe("Open 4 days · back to Open 2 days ago");
    expect(caseLine(openAt(4, "open", 1), today, tz)).toBe("Open 4 days · back to Open 1 day ago");
    expect(caseLine(openAt(4, "open", 0), today, tz)).toBe("Open 4 days · back to Open today");
    // Entered a day after the accident and never moved: status_changed_at equals created_at, no suffix.
    const entered = { ...openAt(28, "open", 27), created_at: noon(dayOffset(27)) };
    expect(caseLine(entered, today, tz)).toBe("Open 28 days");
    // Reopened later: status_changed_at after created_at.
    expect(caseLine({ ...entered, status_changed_at: noon(dayOffset(3)) }, today, tz)).toBe("Open 28 days · back to Open 3 days ago");
    expect(caseLine(closedAfter(15), today, tz)).toBe("Closed after 15 days");
    expect(caseLine(closedAfter(1), today, tz)).toBe("Closed after 1 day");
    expect(caseLine(closedAfter(0), today, tz)).toBe("Closed the same day");
  });
});
