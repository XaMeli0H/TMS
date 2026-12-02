import { lastPage, pageRange, parsePageSize, rowsPerPage } from "./query";

describe("page size (spec 2026-12-01, B3)", () => {
  it("parses 50, 100, 150 and all; anything else is 50", () => {
    expect(parsePageSize("100")).toBe(100);
    expect(parsePageSize(100)).toBe(100);
    expect(parsePageSize("all")).toBe("all");
    expect(parsePageSize(7)).toBe(50);
    expect(parsePageSize(null)).toBe(50);
  });

  it("all is capped at 1,000 rows on one page", () => {
    expect(rowsPerPage("all")).toBe(1000);
    expect(pageRange(1, "all")).toEqual({ from: 0, to: 999 });
    expect(lastPage(5000, "all")).toBe(1);
  });

  it("pages by the chosen size, 50 by default", () => {
    expect(pageRange(2, 100)).toEqual({ from: 100, to: 199 });
    expect(pageRange(2)).toEqual({ from: 50, to: 99 });
    expect(lastPage(301, 150)).toBe(3);
    expect(lastPage(0)).toBe(1);
  });
});
