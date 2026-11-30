import { describe, expect, it } from "vitest";
import { ACCIDENT_LIST, ACCIDENT_LIST_COLUMNS } from "./list";
import { OPEN_ACCIDENT_STATUSES } from "./model";

describe("ACCIDENT_LIST", () => {
  it("the open tab covers the four open statuses, closed is its own tab", () => {
    expect(ACCIDENT_LIST.defaultTab).toBe("open");
    expect(Object.keys(ACCIDENT_LIST.tabs)).toEqual(["open", "closed", "all", "archived"]);
    expect(ACCIDENT_LIST.tabs.open).toEqual({ label: "Open", archived: false, in: { status: OPEN_ACCIDENT_STATUSES } });
    expect(ACCIDENT_LIST.tabs.closed).toEqual({ label: "Closed", archived: false, eq: { status: "closed" } });
  });

  it("filters by status and reads status_changed_at; days are not sort keys", () => {
    expect(ACCIDENT_LIST.filters?.status).toEqual({ column: "status" });
    expect(ACCIDENT_LIST_COLUMNS).toContain("status_changed_at");
    expect(Object.keys(ACCIDENT_LIST.sort)).not.toContain("days_open");
    expect(Object.keys(ACCIDENT_LIST.sort)).not.toContain("in_status");
  });
});
