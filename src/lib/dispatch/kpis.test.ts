import { weekRange } from "./kpis";

describe("weekRange", () => {
  it("brief cases", () => {
    expect(weekRange("2026-11-14", "America/Chicago")).toEqual({ gte: "2026-11-09T06:00:00.000Z", lt: "2026-11-16T06:00:00.000Z" });
    expect(weekRange("2026-11-02", "America/Chicago")).toEqual({ gte: "2026-11-02T06:00:00.000Z", lt: "2026-11-09T06:00:00.000Z" });
  });
  it("Sunday belongs to the week that started on Monday", () => {
    expect(weekRange("2026-11-15", "America/Chicago")).toEqual({ gte: "2026-11-09T06:00:00.000Z", lt: "2026-11-16T06:00:00.000Z" });
  });
  it("a week that contains fall back is 169 hours long", () => {
    expect(weekRange("2026-10-28", "America/Chicago")).toEqual({ gte: "2026-10-26T05:00:00.000Z", lt: "2026-11-02T06:00:00.000Z" });
  });
  it("a week that contains spring forward is 167 hours long", () => {
    expect(weekRange("2026-03-04", "America/Chicago")).toEqual({ gte: "2026-03-02T06:00:00.000Z", lt: "2026-03-09T05:00:00.000Z" });
    expect(weekRange("2026-03-10", "America/Chicago")).toEqual({ gte: "2026-03-09T05:00:00.000Z", lt: "2026-03-16T05:00:00.000Z" });
  });
  it("other zones, across a year boundary", () => {
    expect(weekRange("2026-11-14", "America/Los_Angeles")).toEqual({ gte: "2026-11-09T08:00:00.000Z", lt: "2026-11-16T08:00:00.000Z" });
    expect(weekRange("2026-11-14", "Pacific/Honolulu")).toEqual({ gte: "2026-11-09T10:00:00.000Z", lt: "2026-11-16T10:00:00.000Z" });
    expect(weekRange("2027-01-01", "America/New_York")).toEqual({ gte: "2026-12-28T05:00:00.000Z", lt: "2027-01-04T05:00:00.000Z" });
  });
  it("refuses a malformed day or zone", () => {
    expect(() => weekRange("2026-11-31", "America/Chicago")).toThrow(RangeError);
    expect(() => weekRange("11/14/2026", "America/Chicago")).toThrow(RangeError);
    expect(() => weekRange("2026-11-14", "Mars/Olympus")).toThrow(RangeError);
    expect(() => weekRange("2026-11-14", "")).toThrow(RangeError);
  });
});
