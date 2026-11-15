import { weekRange } from "@/lib/dispatch/kpis";
import { dayHeading, plannerWeek, weekParam } from "./week";

const TZ = "America/Chicago";

describe("weekParam", () => {
  it("keeps a Monday", () => {
    expect(weekParam("2026-11-16", "2026-11-15")).toBe("2026-11-16");
    expect(weekParam("2025-12-29", "2026-11-15")).toBe("2025-12-29");
  });

  it("falls back to today's week for anything else", () => {
    // 2026-11-15 is a Sunday: its week starts on Monday 11/9.
    for (const v of [undefined, "", "2026-11-17", "2026-02-30", "2026-11-16T00:00", "next", " 2026-11-16"]) expect(weekParam(v, "2026-11-15"), String(v)).toBe("2026-11-09");
    expect(weekParam(undefined, "2026-11-16")).toBe("2026-11-16");
  });
});

describe("plannerWeek", () => {
  it("is Monday to Sunday with its neighbours, today's column and a label", () => {
    const w = plannerWeek(undefined, "2026-11-18", TZ);
    expect(w.monday).toBe("2026-11-16");
    expect(w.days).toEqual(["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"]);
    expect([w.prev, w.next, w.current]).toEqual(["2026-11-09", "2026-11-23", "2026-11-16"]);
    expect(w.isCurrent).toBe(true);
    expect(w.todayIndex).toBe(2);
    expect(w.label).toBe("Nov 16 – Nov 22, 2026");
  });

  it("another week has no today and is not current", () => {
    const w = plannerWeek("2026-11-23", "2026-11-18", TZ);
    expect(w.isCurrent).toBe(false);
    expect(w.todayIndex).toBeNull();
    expect(w.prev).toBe("2026-11-16");
  });

  it("has the room's local midnights as boundaries, the same week as the live map's", () => {
    const w = plannerWeek("2026-11-16", "2026-11-18", TZ);
    expect(w.boundaries).toHaveLength(8);
    expect(new Date(w.boundaries[0]).toISOString()).toBe("2026-11-16T06:00:00.000Z");
    const r = weekRange("2026-11-18", TZ);
    expect([new Date(w.boundaries[0]).toISOString(), new Date(w.boundaries[7]).toISOString()]).toEqual([r.gte, r.lt]);
    for (let i = 0; i < 7; i++) expect(w.boundaries[i + 1] - w.boundaries[i]).toBe(24 * 3_600_000);
  });

  it("a day is 25 hours on the night the clocks fall back, and the year turns inside a week", () => {
    const fall = plannerWeek("2026-10-26", "2026-10-28", TZ);
    expect(fall.boundaries[7] - fall.boundaries[6]).toBe(25 * 3_600_000); // Sunday 11/1
    const turn = plannerWeek("2026-12-28", "2026-12-30", TZ);
    expect(turn.days.at(-1)).toBe("2027-01-03");
    expect(turn.label).toBe("Dec 28, 2026 – Jan 3, 2027");
    expect(plannerWeek("2026-12-28", "2026-12-30", "America/Los_Angeles").boundaries[0]).toBe(Date.parse("2026-12-28T08:00:00Z"));
  });
});

describe("dayHeading", () => {
  it("names the weekday and month/day", () => {
    expect(dayHeading("2026-11-16")).toEqual({ weekday: "Mon", date: "11/16" });
    expect(dayHeading("2027-01-03")).toEqual({ weekday: "Sun", date: "1/3" });
  });
});
