import { errorMessage } from "@/lib/errors/messages";
import { addYears, dateRangeMessage, plausibleDateError, plausibleRange } from "./date-range";

const TODAY = "2026-11-17";

describe("plausibleRange (ACC-6)", () => {
  it("bounds each kind of date", () => {
    expect(plausibleRange("expiry", TODAY)).toEqual({ from: "1990-01-01", to: "2056-11-17" });
    expect(plausibleRange("planned", TODAY)).toEqual({ from: "1990-01-01", to: "2056-11-17" });
    expect(plausibleRange("birth", TODAY)).toEqual({ from: "1900-01-01", to: "2012-11-17" });
    expect(plausibleRange("happened", TODAY)).toEqual({ from: "1950-01-01", to: "2026-11-17" });
  });

  it("moves Feb 29 to Feb 28 in a year without one", () => {
    expect(addYears("2028-02-29", 30)).toBe("2058-02-28");
    expect(addYears("2028-02-29", 28)).toBe("2056-02-29");
    expect(addYears("2028-02-29", -14)).toBe("2014-02-28");
  });
});

describe("plausibleDateError", () => {
  it("refuses a slip of the year with its bounds, keeps the edges", () => {
    expect(plausibleDateError("1900-01-01", "expiry", TODAY)).toBe("date_out_of_range:1990-01-01:2056-11-17");
    expect(plausibleDateError("1990-01-01", "expiry", TODAY)).toBeNull();
    expect(plausibleDateError("2056-11-17", "expiry", TODAY)).toBeNull();
    expect(plausibleDateError("2056-11-18", "planned", TODAY)).toBe("date_out_of_range:1990-01-01:2056-11-17");
    expect(plausibleDateError("2020-05-01", "birth", TODAY)).toBe("date_out_of_range:1900-01-01:2012-11-17");
    expect(plausibleDateError("1949-12-31", "happened", TODAY)).toBe("date_out_of_range:1950-01-01:2026-11-17");
    expect(plausibleDateError(TODAY, "happened", TODAY)).toBeNull();
  });

  it("says the bounds in words through errorMessage", () => {
    expect(errorMessage("date_out_of_range:1990-01-01:2056-11-17")).toBe("Check the year: use a date between Jan 1, 1990 and Nov 17, 2056.");
    expect(dateRangeMessage("date_out_of_range:x:y")).toBeNull();
    expect(dateRangeMessage("invalid_date")).toBeNull();
    expect(errorMessage("date_out_of_range:1990-13-01:2056-11-17")).toBe("Something went wrong. Try again.");
  });
});
